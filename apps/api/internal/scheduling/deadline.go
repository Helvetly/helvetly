package scheduling

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/schedpolicy"
	"helvetly.com/api/internal/store"
)

// deadline is the last moment a session of e starting at start can be cancelled on time, by policyFor.
func (s *Service) deadline(ctx context.Context, q store.Q, ws store.Workspace, set store.SchedSettings, e store.SchedEvent,
	start time.Time) (time.Time, error) {
	policy, err := policyFor(ctx, q, set, e)
	if err != nil {
		return time.Time{}, err
	}
	holidays, err := holidaySet(ctx, q, ws.ID)
	if err != nil {
		return time.Time{}, err
	}
	return schedpolicy.Deadline(start, policy, holidays, ws.Location()), nil
}

// policyFor is the free-cancellation policy of e's sessions: the series' own, else its event type's, else the
// workspace's. Every lateness check and every policy text a client reads of a session goes through it.
func policyFor(ctx context.Context, q store.Q, set store.SchedSettings, e store.SchedEvent) (schedpolicy.Policy, error) {
	if e.CancelDeadline != nil {
		return *e.CancelDeadline, nil
	}
	if e.EventTypeID != nil {
		t, err := q.SchedEventType(ctx, e.WorkspaceID, *e.EventTypeID)
		if err != nil && !isNotFound(err) {
			return schedpolicy.Policy{}, err
		}
		if err == nil && t.CancelDeadline != nil {
			return *t.CancelDeadline, nil
		}
	}
	return workspacePolicy(set), nil
}

// workspacePolicy is the workspace's own policy (the store fills it for every workspace).
func workspacePolicy(set store.SchedSettings) schedpolicy.Policy {
	if set.CancelDeadline == nil {
		return schedpolicy.Policy{Rule: set.LegacyRule(), SkipHolidays: set.CutoffSkipsHolidays}
	}
	return *set.CancelDeadline
}

// readDeadline reads an event type's or a series' own policy from raw: a policy, or null for the workspace's.
func readDeadline(f form, raw json.RawMessage) *schedpolicy.Policy {
	if isNull(raw) {
		return nil
	}
	var p schedpolicy.Policy
	if json.Unmarshal(raw, &p) != nil {
		f.fail("cancel_deadline", "Choose a cancellation deadline, or null for the workspace's.")
		return nil
	}
	for k, msg := range schedpolicy.Problems(p, "cancel_deadline.") {
		f.fail(k, msg)
	}
	return &p
}

// putEventCancelDeadline sets a series' (or a one-off's) own free-cancellation policy, or null to follow its event
// type's, else the workspace's. Lateness already fixed on requests and cancellations stays as it was.
func (s *Service) putEventCancelDeadline(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	var body map[string]json.RawMessage
	if !s.auth.Decode(w, r, &body) {
		return nil
	}
	if err := decode(body, "cancel_deadline"); err != nil {
		return err
	}
	raw, ok := body["cancel_deadline"]
	if !ok {
		return validationFailed(map[string]string{"cancel_deadline": "Choose a cancellation deadline, or null for the workspace's."})
	}
	f := form{}
	value := readDeadline(f, raw)
	if err := f.err(); err != nil {
		return err
	}
	ctx := r.Context()
	var out Event
	err := s.db.Tx(ctx, func(q store.Q) error {
		if err := q.RequireFeature(ctx, sess.Workspace.ID, store.FeatureScheduling); err != nil {
			return err
		}
		e, err := q.SchedEvent(ctx, sess.Workspace.ID, r.PathValue("id"), true)
		if err != nil {
			return err
		}
		e.CancelDeadline, e.UpdatedAt = value, s.now()
		if err := q.SaveSchedEvent(ctx, e); err != nil {
			return err
		}
		if err := s.audit(ctx, q, sess.Workspace.ID, &sess.User.ID, "scheduling.settings_changed", e.ID,
			map[string]any{"event_id": e.ID, "cancel_deadline": value}); err != nil {
			return err
		}
		res, err := s.resolve(ctx, q, e.WorkspaceID, []store.SchedEvent{e}, nil)
		out = res.event(e)
		return err
	})
	if err != nil {
		return err
	}
	auth.WriteJSON(w, http.StatusOK, data(out))
	return nil
}
