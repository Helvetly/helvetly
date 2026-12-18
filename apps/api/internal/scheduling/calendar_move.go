package scheduling

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"time"

	"helvetly.com/api/internal/store"
)

// errBadMove: a time from the host's calendar Scheduling cannot hold (calsync pushes the session back over it).
var errBadMove = errors.New("scheduling: the calendar's time is not a valid session length")

// MoveFromCalendar applies a pushed session its host moved in their own calendar as the host's "this" reschedule
// (calsync.Mover): the client is emailed and the move audited with its source.
func (s *Service) MoveFromCalendar(ctx context.Context, workspaceID, occurrenceID string, startsAt, endsAt time.Time, source string) error {
	startsAt, endsAt = startsAt.UTC(), endsAt.UTC()
	minutes := int(endsAt.Sub(startsAt) / time.Minute)
	if minutes < 5 || minutes > 720 {
		return errBadMove
	}
	var ch Change
	err := s.db.Tx(ctx, func(q store.Q) error {
		if err := q.RequireFeature(ctx, workspaceID, store.FeatureScheduling); err != nil {
			return err
		}
		e, o, err := lockOccurrence(ctx, q, workspaceID, occurrenceID)
		if err != nil {
			return err
		}
		if !isOpen(o.Status) {
			return errClosed
		}
		if s.timeLocked(o) {
			return errTimeLocked
		}
		if e.RRule == nil { // a one-off's time lives on its event too, or its next edit would move it back
			l := startsAt.In(loadZone(e.TimeZone))
			e.StartsLocal = time.Date(l.Year(), l.Month(), l.Day(), l.Hour(), l.Minute(), 0, 0, time.UTC)
			e.DurationMinutes = minutes
			e.Sequence++
			e.UpdatedAt = s.now()
			if err := q.SaveSchedEvent(ctx, e); err != nil {
				return err
			}
		} else {
			o.IsException = true
		}
		s.retime(&o, startsAt, endsAt)
		o.Sequence++
		o.UpdatedAt = s.now()
		if err := q.SaveSchedOccurrence(ctx, o); err != nil {
			return err
		}
		if err := s.audit(ctx, q, workspaceID, o.HostUserID, "scheduling.moved_from_calendar", o.ID,
			map[string]any{"occurrence_id": o.ID, "source": source, "starts_at": startsAt, "ends_at": endsAt}); err != nil {
			return err
		}
		host := ""
		if o.HostUserID != nil {
			host = *o.HostUserID
		}
		ch = Change{Kind: ChangeUpdated, WorkspaceID: workspaceID, EventID: e.ID, OccurrenceIDs: []string{o.ID}, ActorID: host, Notify: true}
		return s.cal.Enqueue(ctx, q, workspaceID, []string{o.ID})
	})
	if err != nil {
		return err
	}
	s.tell(ctx, changes{ch})
	return nil
}

// MoveSeriesFromCalendar applies a series of adopted provider events its host moved in their own calendar (all events,
// or this and following) as one series edit (calsync.Mover): each session in starts goes to its new start for minutes,
// the series' rule moves with them, the client is told once and the move audited with its source. splitSeries is
// the provider's new series that carries the sessions on ("this and following"): the sessions split off into a new
// event, which adopts it on the connection in the same transaction; "" moves the whole series.
func (s *Service) MoveSeriesFromCalendar(ctx context.Context, workspaceID, connectionID, splitSeries string, starts map[string]time.Time,
	minutes int, source string) error {
	if minutes < 5 || minutes > 720 || len(starts) == 0 {
		return errBadMove
	}
	ids := make([]string, 0, len(starts))
	for id := range starts {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	var chs changes
	err := s.db.Tx(ctx, func(q store.Q) error {
		if err := q.RequireFeature(ctx, workspaceID, store.FeatureScheduling); err != nil {
			return err
		}
		e, _, err := lockOccurrence(ctx, q, workspaceID, ids[0])
		if err != nil {
			return err
		}
		if e.RRule == nil {
			return errBadMove
		}
		rows, err := q.SchedOccurrences(ctx, workspaceID, store.SchedOccurrenceFilter{EventID: e.ID})
		if err != nil {
			return err
		}
		// The edit is made on the earliest moved session that still follows the rule: the series moves by its shift.
		var o *store.SchedOccurrence
		found := 0
		for i, r := range rows {
			if _, ok := starts[r.ID]; !ok {
				continue
			}
			found++
			if isOpen(r.Status) && !s.timeLocked(r) &&
				(o == nil || o.IsException && !r.IsException || o.IsException == r.IsException && r.OriginalStart.Before(o.OriginalStart)) {
				o = &rows[i]
			}
		}
		if o == nil || found != len(ids) {
			return errClosed // a session of another series, or none left to move
		}
		ws, err := q.AdmissionWorkspace(ctx, workspaceID)
		if err != nil {
			return err
		}
		host := ""
		if o.HostUserID != nil {
			host = *o.HostUserID
		}
		sess := store.Session{Workspace: ws, User: store.User{ID: host}}
		at, _ := json.Marshal(starts[o.ID].In(loadZone(e.TimeZone)).Format("2006-01-02T15:04"))
		dur, _ := json.Marshal(minutes)
		body := map[string]json.RawMessage{"starts_local": at, "duration_minutes": dur}
		ch := moveChoices{decisions: map[string]decision{}}
		for id, t := range starts {
			ch.decisions[id] = decision{kind: decideMoveTo, at: t.UTC()}
		}
		var ed edit
		following := splitSeries != "" && o.OriginalStart.After(startsLocal(e).In(loadZone(e.TimeZone)))
		if following {
			ed, err = s.editFollowing(ctx, q, sess, e, *o, body, ch)
		} else {
			ed, err = s.editAll(ctx, q, sess, e, *o, body, ch)
		}
		if err != nil {
			return err
		}
		moved, err := q.SchedOccurrence(ctx, workspaceID, o.ID, false)
		if err != nil {
			return err
		}
		if splitSeries != "" {
			if err := q.SaveAdoptedSeries(ctx, connectionID, splitSeries, moved.EventID); err != nil {
				return err
			}
		}
		if err := s.audit(ctx, q, workspaceID, o.HostUserID, "scheduling.moved_from_calendar", moved.EventID,
			map[string]any{"event_id": moved.EventID, "occurrence_ids": ids, "source": source, "scope": map[bool]string{true: "following", false: "all"}[following]}); err != nil {
			return err
		}
		chs = ed.changes(workspaceID, moved.EventID, host, true)
		return s.cal.Enqueue(ctx, q, workspaceID, slices.Concat(ed.touched, ed.cancelled, ed.added))
	})
	if err != nil {
		return err
	}
	s.tell(ctx, chs)
	return nil
}
