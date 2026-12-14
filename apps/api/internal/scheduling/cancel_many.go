package scheduling

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/notifications"
	"helvetly.com/api/internal/recur"
	"helvetly.com/api/internal/schedpolicy"
	"helvetly.com/api/internal/store"
)

// A client cancels several sessions at once in the portal (a whole series, a period, or one), always with a reason,
// and may take make-up sessions at the end of a series that offers them.

// MaxCancelMany caps one batch: a weekly series for ten years.
const MaxCancelMany = recur.MaxOccurrences

var errCancelStarted = auth.Error(http.StatusConflict, "occurrence_started",
	"One of the sessions has already started, so it can't be cancelled here. Refresh the list and try again.", nil)

// CancelManyInput is a client's batch: the sessions, the reason (1–500 characters), whether they take the make-up
// sessions offered, and whether it is only a preview (run and rolled back).
type CancelManyInput struct {
	OccurrenceIDs []string
	Reason        string
	MakeUp        bool
	DryRun        bool
}

// CancelOutcome is one session of the batch: "cancelled" (on time, approved at once), "requested" (waiting for the
// business, late or not approved automatically) or "skipped" (closed already, or it has an open request).
type CancelOutcome struct {
	OccurrenceID string   `json:"occurrence_id"`
	Result       string   `json:"result"`
	Late         bool     `json:"late"`
	Request      *Request `json:"request"`
}

// MakeUp is a session a series gains at its end: added now, or (Pending) once the business approves the late
// request it stands for.
type MakeUp struct {
	SeriesID string    `json:"series_id"`
	StartsAt time.Time `json:"starts_at"`
	EndsAt   time.Time `json:"ends_at"`
	Pending  bool      `json:"pending"`
}

// CancelResult answers a batch. MakeUpOffered: a session of it belongs to a series that offers make-up sessions.
type CancelResult struct {
	Sessions      []CancelOutcome `json:"sessions"`
	MakeUpOffered bool            `json:"make_up_offered"`
	MakeUps       []MakeUp        `json:"make_ups"`
}

// hasEnd: a series that ends (by count or date) can gain a session at its end; a one-off or an open-ended one cannot.
func hasEnd(e store.SchedEvent) bool {
	r := ruleOf(e)
	return r != nil && (r.Count > 0 || r.Until != nil)
}

// offersMakeUp: a cancelled session of the series moves to its end by default, by the series' own choice, else the
// workspace's cancellation policy; never for a one-off or an open-ended series.
func offersMakeUp(set store.SchedSettings, e store.SchedEvent) bool {
	if !hasEnd(e) {
		return false
	}
	if e.MakeUp != nil {
		return *e.MakeUp == "on"
	}
	return set.CancelPolicy == "move_to_end"
}

// farFuture bounds an expansion that only its count ends.
var farFuture = time.Date(3000, 1, 1, 0, 0, 0, 0, time.UTC)

// makeUpDates are the n starts the series gains at its end, the rule's next dates after its last (days off left
// out as the series leaves them out), and the rule that ends n sessions later: COUNT grows by n, or UNTIL moves to the
// last new date. ok is false for a one-off, an open-ended series, or past recur.MaxOccurrences.
func makeUpDates(e store.SchedEvent, holidays schedpolicy.DateSet, n int) ([]time.Time, recur.Rule, bool) {
	r := ruleOf(e)
	if r == nil || r.Count == 0 && r.Until == nil || n < 1 {
		return nil, recur.Rule{}, false
	}
	zone := loadZone(e.TimeZone)
	var skip func(recur.Date) bool
	if e.SkipHolidays {
		skip = holidays.Has
	}
	expand := func(r recur.Rule) []time.Time {
		return recur.Expand(r, startsLocal(e), zone, skip, time.Time{}, farFuture, recur.MaxOccurrences)
	}
	before := expand(*r)
	longer := *r
	longer.Until, longer.Count = nil, len(before)+n
	if longer.Count > recur.MaxOccurrences {
		return nil, recur.Rule{}, false
	}
	after := expand(longer)
	if len(after) != longer.Count {
		return nil, recur.Rule{}, false
	}
	dates := after[len(before):]
	if r.Until != nil {
		longer = *r
		until := recur.DateOf(dates[n-1].In(zone))
		longer.Until = &until
	}
	return dates, longer, true
}

// addMakeUps extends the series by n sessions at its end and makes them (scheduled, the series' host, place and
// meeting), queued for the calendars and audited; nothing when the series has no end.
func (s *Service) addMakeUps(ctx context.Context, q store.Q, e store.SchedEvent, n int, actorID string) ([]string, error) {
	holidays, err := holidaySet(ctx, q, e.WorkspaceID)
	if err != nil {
		return nil, err
	}
	if _, rule, ok := makeUpDates(e, holidays, n); ok {
		setRule(&e, &rule)
	} else {
		return nil, nil
	}
	e.Sequence++
	e.UpdatedAt = s.now()
	if err := q.SaveSchedEvent(ctx, e); err != nil {
		return nil, err
	}
	rows, err := q.SchedOccurrences(ctx, e.WorkspaceID, store.SchedOccurrenceFilter{EventID: e.ID})
	if err != nil {
		return nil, err
	}
	zone := loadZone(e.TimeZone)
	taken := map[recur.Date]bool{}
	for _, row := range rows {
		taken[recur.DateOf(row.OriginalStart.In(zone))] = true
	}
	if _, err := s.materialise(ctx, q, e, s.now(), taken, store.SchedScheduled); err != nil {
		return nil, err
	}
	after, err := q.SchedOccurrences(ctx, e.WorkspaceID, store.SchedOccurrenceFilter{EventID: e.ID})
	if err != nil {
		return nil, err
	}
	var added []string
	for _, x := range after {
		if !slices.ContainsFunc(rows, func(b store.SchedOccurrence) bool { return b.ID == x.ID }) {
			added = append(added, x.ID)
		}
	}
	by := "member"
	if actorID == "" {
		by = "client"
	}
	var actor *string
	if actorID != "" {
		actor = &actorID
	}
	if err := s.audit(ctx, q, e.WorkspaceID, actor, "scheduling.make_up_added", e.ID,
		map[string]any{"event_id": e.ID, "occurrence_ids": added, "count": len(added), "by": by}); err != nil {
		return nil, err
	}
	return added, s.cal.Enqueue(ctx, q, e.WorkspaceID, added)
}

// RequestCancelMany cancels the client's sessions at once, all or nothing: each is asked about as RequestCancel asks
// about one (on time and auto-approved cancels, else it waits for the business), with the same reason. A session
// closed already or with an open request is skipped; another client's (or, for a participant, someone else's) is
// ErrNotFound; one that has started refuses the batch (409 occurrence_started). With MakeUp, each series that offers
// make-up sessions gains one at its end per session cancelled now; a late request keeps the wish until approved.
// The client gets one email per series, each host one notification for the whole batch.
func (s *Service) RequestCancelMany(ctx context.Context, ws store.Workspace, clientID, participantID, email string,
	in CancelManyInput) (CancelResult, error) {
	ids := slices.Clone(in.OccurrenceIDs)
	slices.Sort(ids) // one lock order, whoever asks
	ids = slices.Compact(ids)
	var out CancelResult
	var cs changes
	err := s.db.Tx(ctx, func(q store.Q) error {
		out = CancelResult{Sessions: []CancelOutcome{}, MakeUps: []MakeUp{}}
		cs = nil
		if err := q.RequireFeature(ctx, ws.ID, store.FeatureScheduling); err != nil {
			return err
		}
		set, err := q.SchedulingSettings(ctx, ws.ID)
		if err != nil {
			return err
		}
		events := map[string]store.SchedEvent{}
		var order []string // events in the order first met
		cancelled, pending := map[string]int{}, map[string]int{}
		var cancelledIDs, asked []string
		for _, id := range ids {
			e, o, err := lockOccurrence(ctx, q, ws.ID, id)
			if err != nil {
				return err
			}
			if o.ClientID != clientID || participantID != "" && deref(e.ParticipantContactID) != participantID {
				return store.ErrNotFound
			}
			if !isOpen(o.Status) {
				out.Sessions = append(out.Sessions, CancelOutcome{OccurrenceID: o.ID, Result: "skipped", Late: o.Late})
				continue
			}
			if !o.StartsAt.After(s.now()) {
				return errCancelStarted
			}
			if _, err := q.OpenSchedRequest(ctx, ws.ID, o.ID); err == nil {
				out.Sessions = append(out.Sessions, CancelOutcome{OccurrenceID: o.ID, Result: "skipped"})
				continue
			} else if !isNotFound(err) {
				return err
			}
			if _, ok := events[e.ID]; !ok {
				events[e.ID] = e
				order = append(order, e.ID)
			}
			offered := offersMakeUp(set, e)
			out.MakeUpOffered = out.MakeUpOffered || offered
			req, err := s.askCancel(ctx, q, ws, set, e, &o, clientID, email, &in.Reason, in.MakeUp && offered)
			if err != nil {
				return err
			}
			view := requestView(req)
			res := CancelOutcome{OccurrenceID: o.ID, Result: "requested", Late: req.Late, Request: &view}
			asked = append(asked, o.ID)
			if req.Status == "approved" {
				res.Result = "cancelled"
				cancelledIDs = append(cancelledIDs, o.ID)
				if req.MakeUp {
					cancelled[e.ID]++
				}
			} else if req.MakeUp {
				pending[e.ID]++
			}
			out.Sessions = append(out.Sessions, res)
		}
		if in.MakeUp && !out.MakeUpOffered && !in.DryRun { // a preview asks whether any is offered
			return validationFailed(map[string]string{"make_up": "These sessions can't be added at the end of a series."})
		}
		holidays, err := holidaySet(ctx, q, ws.ID)
		if err != nil {
			return err
		}
		var madeIDs []string
		for _, id := range order {
			e := events[id]
			now, later := cancelled[id], pending[id]
			if dates, _, ok := makeUpDates(e, holidays, now+later); ok {
				for i, t := range dates {
					out.MakeUps = append(out.MakeUps, MakeUp{SeriesID: id, StartsAt: t, EndsAt: t.Add(duration(e)), Pending: i >= now})
				}
			}
			if now == 0 {
				if err := s.endIfEmpty(ctx, q, e, holidays); err != nil {
					return err
				}
				continue
			}
			added, err := s.addMakeUps(ctx, q, e, now, "")
			if err != nil {
				return err
			}
			madeIDs = append(madeIDs, added...)
			cs.add(Change{Kind: ChangeInvited, WorkspaceID: ws.ID, EventID: id, OccurrenceIDs: added, Notify: true, HostTold: true})
		}
		if in.DryRun {
			return errDryRun
		}
		// One email per series to the client (Emails.sessions groups by event), one notification per host.
		cs = append(changes{{Kind: ChangeCancelled, WorkspaceID: ws.ID, OccurrenceIDs: cancelledIDs, Notify: true, HostTold: true,
			MakeUpIDs: madeIDs}}, cs...)
		choice := ""
		if out.MakeUpOffered {
			choice = "declined"
			if in.MakeUp {
				choice = "added"
			}
		}
		cs.add(Change{Kind: ChangeClientCancelled, WorkspaceID: ws.ID, OccurrenceIDs: asked, CancelReason: in.Reason,
			MakeUp: choice, MakeUpIDs: madeIDs})
		return nil
	})
	if errors.Is(err, errDryRun) {
		return out, nil
	}
	if err != nil {
		return CancelResult{}, err
	}
	s.tell(ctx, cs)
	return out, nil
}

// notifyHosts tells each host (owners and admins for sessions without one) once about a client's batch: the
// sessions cancelled or waiting for them, the reason, and what became of the make-up sessions.
func (e *Emails) notifyHosts(ctx context.Context, c Change) error {
	return e.s.db.Tx(ctx, func(q store.Q) error {
		ws, err := q.AdmissionWorkspace(ctx, c.WorkspaceID)
		if err != nil {
			return err
		}
		members, err := q.SchedMembers(ctx, c.WorkspaceID)
		if err != nil {
			return err
		}
		zone := ws.Location()
		when := func(o store.SchedOccurrence) string { return formatWhen("en", o.StartsAt, o.EndsAt, zone, zone) }
		// span: a session's times, so the notification is worded in each reader's language (when is the English).
		span := func(o store.SchedOccurrence) map[string]any {
			return map[string]any{"starts_at": o.StartsAt.UTC().Format(time.RFC3339), "ends_at": o.EndsAt.UTC().Format(time.RFC3339),
				"when": when(o)}
		}
		type group struct {
			to                        store.NotifyTo
			first                     store.SchedOccurrence
			event                     store.SchedEvent
			sessions                  []map[string]any
			pending, late, pendingAdd int
			makeUps                   []string
			makeUpSpans               []map[string]any
		}
		groups := map[string]*group{}
		var keys []string
		groupOf := func(host *string) *group {
			key := ""
			if host != nil {
				if _, ok := members[*host]; ok {
					key = *host
				}
			}
			g, ok := groups[key]
			if !ok {
				g = &group{to: store.NotifyTo{Roles: notifications.Managers}}
				if key != "" {
					g.to = store.NotifyTo{UserIDs: []string{key}}
				}
				groups[key] = g
				keys = append(keys, key)
			}
			return g
		}
		clientID := ""
		for _, id := range c.OccurrenceIDs {
			o, err := q.SchedOccurrence(ctx, c.WorkspaceID, id, false)
			if err != nil {
				return err
			}
			ev, err := q.SchedEvent(ctx, c.WorkspaceID, o.EventID, false)
			if err != nil {
				return err
			}
			clientID = o.ClientID
			g := groupOf(o.HostUserID)
			if len(g.sessions) == 0 {
				g.first, g.event = o, ev
			}
			state, late := "cancelled", false
			if isOpen(o.Status) {
				state = "requested"
				g.pending++
				if req, err := q.OpenSchedRequest(ctx, c.WorkspaceID, o.ID); err == nil {
					late = req.Late
					if req.MakeUp {
						g.pendingAdd++
					}
				} else if !isNotFound(err) {
					return err
				}
				if late {
					g.late++
				}
			}
			session := span(o)
			session["occurrence_id"], session["title"], session["state"], session["late"] = o.ID, sessionTitle(ev, o), state, late
			g.sessions = append(g.sessions, session)
		}
		for _, id := range c.MakeUpIDs {
			o, err := q.SchedOccurrence(ctx, c.WorkspaceID, id, false)
			if err != nil {
				return err
			}
			g := groupOf(o.HostUserID)
			g.makeUps = append(g.makeUps, when(o))
			g.makeUpSpans = append(g.makeUpSpans, span(o))
		}
		if clientID == "" {
			return nil
		}
		clients, err := q.SchedClients(ctx, c.WorkspaceID, []string{clientID})
		if err != nil {
			return err
		}
		for _, key := range keys {
			g := groups[key]
			if len(g.sessions) == 0 {
				continue // make-up sessions of a host none of whose sessions were cancelled: told with the rest
			}
			event := "scheduling.cancelled_by_client"
			switch {
			case c.Kind == ChangeClientReplied:
				event = "scheduling.client_replied"
			case g.pending > 0:
				event = "scheduling.cancel_requested"
			}
			makeUp := c.MakeUp
			if makeUp == "added" && len(g.makeUps) == 0 && g.pendingAdd == 0 {
				makeUp = "" // this host's series offered none
			}
			data := map[string]any{"occurrence_id": g.first.ID, "title": sessionTitle(g.event, g.first), "client_id": clientID,
				"client_name": clients[clientID].Name, "starts_at": g.first.StartsAt.UTC().Format(time.RFC3339), "ends_at": g.first.EndsAt.UTC().Format(time.RFC3339), "when": when(g.first),
				"count": len(g.sessions), "sessions": g.sessions, "reason": c.CancelReason, "late": g.late > 0,
				"late_count": g.late, "pending_count": g.pending, "make_up": makeUp, "make_up_dates": g.makeUps, "make_ups": g.makeUpSpans,
				"make_up_pending": g.pendingAdd}
			if c.Reply != "" {
				data["answer"] = c.Reply
			}
			if err := notifications.Notify(ctx, q, c.WorkspaceID, event, data, g.to, e.s.now()); err != nil {
				return err
			}
		}
		return nil
	})
}

// MakeUpChoice is what cancelling one session of a series offers the member: Available when the series has an end,
// Default the policy's answer (the series', else the workspace's), and the session it would gain at its end.
type MakeUpChoice struct {
	Available bool       `json:"available"`
	Default   bool       `json:"default"`
	StartsAt  *time.Time `json:"starts_at"`
	EndsAt    *time.Time `json:"ends_at"`
}

// getMakeUp previews the make-up session that cancelling this session would add at its series' end.
func (s *Service) getMakeUp(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	ctx := r.Context()
	var out MakeUpChoice
	err := s.db.Tx(ctx, func(q store.Q) error {
		o, err := q.SchedOccurrence(ctx, sess.Workspace.ID, r.PathValue("id"), false)
		if err != nil {
			return err
		}
		e, err := q.SchedEvent(ctx, sess.Workspace.ID, o.EventID, false)
		if err != nil {
			return err
		}
		set, err := q.SchedulingSettings(ctx, sess.Workspace.ID)
		if err != nil {
			return err
		}
		holidays, err := holidaySet(ctx, q, sess.Workspace.ID)
		if err != nil {
			return err
		}
		if dates, _, ok := makeUpDates(e, holidays, 1); ok && isOpen(o.Status) {
			end := dates[0].Add(duration(e))
			out = MakeUpChoice{Available: true, Default: offersMakeUp(set, e), StartsAt: &dates[0], EndsAt: &end}
		}
		return nil
	})
	if err != nil {
		return err
	}
	auth.WriteJSON(w, http.StatusOK, data(out))
	return nil
}

// putEventMakeUp sets whether a series offers make-up sessions: "on", "off", or null to follow the workspace.
func (s *Service) putEventMakeUp(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	var body map[string]json.RawMessage
	if !s.auth.Decode(w, r, &body) {
		return nil
	}
	if err := decode(body, "make_up"); err != nil {
		return err
	}
	var value *string
	if raw, ok := body["make_up"]; !ok || !isNull(raw) && (json.Unmarshal(raw, &value) != nil || value == nil || *value != "on" && *value != "off") {
		return validationFailed(map[string]string{"make_up": "Choose on, off or null (the workspace's setting)."})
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
		if e.RRule == nil {
			return validationFailed(map[string]string{"make_up": "Only a series has make-up sessions."})
		}
		e.MakeUp, e.UpdatedAt = value, s.now()
		if err := q.SaveSchedEvent(ctx, e); err != nil {
			return err
		}
		if err := s.audit(ctx, q, sess.Workspace.ID, &sess.User.ID, "scheduling.settings_changed", e.ID,
			map[string]any{"event_id": e.ID, "make_up": value}); err != nil {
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

// endIfEmpty ends a series whose every upcoming session the client just cancelled, at its last session, so the daily
// job makes no more: only one that would still make some (open-ended, or ending past what exists).
func (s *Service) endIfEmpty(ctx context.Context, q store.Q, e store.SchedEvent, holidays schedpolicy.DateSet) error {
	r := ruleOf(e)
	if r == nil || e.MaterialisedUntil == nil {
		return nil
	}
	rows, err := q.SchedOccurrences(ctx, e.WorkspaceID, store.SchedOccurrenceFilter{EventID: e.ID})
	if err != nil || len(rows) == 0 || slices.ContainsFunc(rows, func(o store.SchedOccurrence) bool { return isOpen(o.Status) }) {
		return err
	}
	if len(slotStarts(e, holidays, *e.MaterialisedUntil, farFuture)) == 0 {
		return nil
	}
	zone := loadZone(e.TimeZone)
	last := recur.DateOf(slices.MaxFunc(rows, func(a, b store.SchedOccurrence) int { return a.OriginalStart.Compare(b.OriginalStart) }).OriginalStart.In(zone))
	r.Count, r.Until = 0, &last
	setRule(&e, r)
	e.UpdatedAt = s.now()
	return q.SaveSchedEvent(ctx, e)
}
