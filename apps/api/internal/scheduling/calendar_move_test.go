package scheduling

import (
	"context"
	"sync"
	"testing"
	"time"
)

type heard struct {
	mu sync.Mutex
	cs []Change
}

func (h *heard) Changed(_ context.Context, c Change) {
	h.mu.Lock()
	h.cs = append(h.cs, c)
	h.mu.Unlock()
}

func TestMoveFromCalendar(t *testing.T) {
	e := newEnv(t)
	h := &heard{}
	e.svc.SetNotifier(h)
	b := e.workspace()
	c := e.client(b, "anna@mueller.example")
	ctx := context.Background()
	one := e.create(b, map[string]any{"client_id": c, "title": "Intro", "starts_local": "2026-12-01T09:00", "duration_minutes": 60})
	series := e.create(b, map[string]any{"client_id": c, "title": "Weekly", "starts_local": "2026-12-02T09:00", "duration_minutes": 60,
		"recurrence": map[string]any{"freq": "weekly", "interval": 1, "count": 4}})

	tests := []struct {
		name       string
		id         string
		start, end time.Time
		exception  bool
	}{
		{"one-off", one.Data.Occurrences[0].ID, mustTime("2026-12-01T13:00:00Z"), mustTime("2026-12-01T14:30:00Z"), false},
		{"one of a series", series.Data.Occurrences[1].ID, mustTime("2026-12-10T15:00:00Z"), mustTime("2026-12-10T16:00:00Z"), true},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			before := e.occurrence(b, tc.id)
			if err := e.svc.MoveFromCalendar(ctx, b.workspace, tc.id, tc.start, tc.end, "google"); err != nil {
				t.Fatal(err)
			}
			got := e.occurrence(b, tc.id)
			if !got.StartsAt.Equal(tc.start) || !got.EndsAt.Equal(tc.end) || got.Status != "rescheduled" || got.IsException != tc.exception ||
				got.Sequence != before.Sequence+1 || !got.OriginalStart.Equal(before.OriginalStart) {
				t.Fatalf("moved %+v", got)
			}
			h.mu.Lock()
			last := h.cs[len(h.cs)-1]
			h.mu.Unlock()
			if last.Kind != ChangeUpdated || last.OccurrenceIDs[0] != tc.id || !last.Notify || last.ActorID != b.user {
				t.Fatalf("told %+v", last)
			}
		})
	}
	// a one-off keeps its new time through a later edit of another field
	e.do(b, "PATCH", "/api/v1/scheduling/occurrences/"+one.Data.Occurrences[0].ID, map[string]any{"title": "Renamed"}, 200, nil)
	if got := e.occurrence(b, one.Data.Occurrences[0].ID); !got.StartsAt.Equal(tests[0].start) || !got.EndsAt.Equal(tests[0].end) {
		t.Fatalf("an edit moved it back: %+v", got)
	}
	var audited int
	if err := e.db.QueryRow(ctx, `SELECT count(*) FROM financial_events WHERE workspace_id = $1 AND kind = 'scheduling.moved_from_calendar'
		AND payload->>'source' = 'google'`, b.workspace).Scan(&audited); err != nil || audited != 2 {
		t.Fatalf("audited %d: %v", audited, err)
	}

	refused := []struct {
		name       string
		ws, id     string
		start, end time.Time
	}{
		{"too short", b.workspace, series.Data.Occurrences[2].ID, mustTime("2026-12-16T08:00:00Z"), mustTime("2026-12-16T08:02:00Z")},
		{"over 12 hours", b.workspace, series.Data.Occurrences[2].ID, mustTime("2026-12-16T08:00:00Z"), mustTime("2026-12-16T21:00:00Z")},
		{"another workspace", e.workspace().workspace, series.Data.Occurrences[2].ID, mustTime("2026-12-16T10:00:00Z"), mustTime("2026-12-16T11:00:00Z")},
	}
	for _, tc := range refused {
		if err := e.svc.MoveFromCalendar(ctx, tc.ws, tc.id, tc.start, tc.end, "microsoft"); err == nil {
			t.Errorf("%s: moved", tc.name)
		}
	}
	e.do(b, "POST", "/api/v1/scheduling/occurrences/"+series.Data.Occurrences[3].ID+"/cancel", map[string]any{"scope": "this", "notify": false}, 200, nil)
	if err := e.svc.MoveFromCalendar(ctx, b.workspace, series.Data.Occurrences[3].ID, mustTime("2026-12-23T10:00:00Z"),
		mustTime("2026-12-23T11:00:00Z"), "google"); err == nil {
		t.Fatal("a cancelled session was moved")
	}
}

// TestMoveSeriesFromCalendar: a series its host moved in their calendar (all events, or this and following) is one
// series edit: each session goes to its new time with the rule, the client is told once, a split's new event adopts the
// provider's new series and the move is audited with its source.
func TestMoveSeriesFromCalendar(t *testing.T) {
	tests := []struct {
		name  string
		from  int // the first session moved
		split string
		shift time.Duration
	}{
		{name: "all events, new time", shift: 2 * time.Hour},
		{name: "all events, new day", shift: 24 * time.Hour},
		{name: "this and following", from: 2, split: "cal|rec1_R", shift: time.Hour},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			e := newEnv(t)
			h := &heard{}
			e.svc.SetNotifier(h)
			b := e.workspace()
			c := e.client(b, "anna@mueller.example")
			ctx := context.Background()
			e.exec(`INSERT INTO calendar_connections (id, workspace_id, user_id, provider, account_email, external_account_id, created_at,
				updated_at) VALUES ('cco_1', $1, $2, 'google', 'anna@gmail.test', 'sub1', now(), now())`, b.workspace, b.user)
			series := e.create(b, map[string]any{"client_id": c, "title": "Weekly", "starts_local": "2026-12-02T09:00", "duration_minutes": 60,
				"recurrence": map[string]any{"freq": "weekly", "interval": 1, "count": 4}})
			occs := series.Data.Occurrences
			starts := map[string]time.Time{}
			for _, o := range occs[tc.from:] {
				starts[o.ID] = o.StartsAt.Add(tc.shift)
			}
			h.mu.Lock()
			h.cs = nil
			h.mu.Unlock()
			if err := e.svc.MoveSeriesFromCalendar(ctx, b.workspace, "cco_1", tc.split, starts, 60, "google"); err != nil {
				t.Fatal(err)
			}
			moved := e.occurrence(b, occs[tc.from].ID).EventID
			if (tc.split != "") != (moved != occs[0].EventID) {
				t.Fatalf("moved into event %s, split %q", moved, tc.split)
			}
			for i, o := range occs {
				got := e.occurrence(b, o.ID)
				want, ok := starts[o.ID]
				if !ok {
					want = o.StartsAt
				}
				if !got.StartsAt.Equal(want) || !got.EndsAt.Equal(want.Add(time.Hour)) || got.IsException {
					t.Fatalf("session %d: %+v, want %v", i, got, want)
				}
				if i < tc.from && got.EventID != o.EventID || i >= tc.from && got.EventID != moved {
					t.Fatalf("session %d in event %s", i, got.EventID)
				}
			}
			h.mu.Lock()
			told := h.cs
			h.mu.Unlock()
			if len(told) != 1 || told[0].Kind != ChangeUpdated || len(told[0].OccurrenceIDs) != len(starts) || !told[0].Notify || told[0].ActorID != b.user {
				t.Fatalf("told %+v", told)
			}
			if tc.split != "" {
				var adopted string
				if err := e.db.QueryRow(ctx, `SELECT event_id FROM calendar_adopted_series WHERE connection_id = 'cco_1' AND series_id = $1`,
					tc.split).Scan(&adopted); err != nil || adopted != moved || told[0].EndedEventID != occs[0].EventID {
					t.Fatalf("split adopted by %q (%v), ended %q", adopted, err, told[0].EndedEventID)
				}
			}
			var audited int
			if err := e.db.QueryRow(ctx, `SELECT count(*) FROM financial_events WHERE workspace_id = $1 AND kind = 'scheduling.moved_from_calendar'
				AND payload->>'source' = 'google' AND payload->>'event_id' = $2`, b.workspace, moved).Scan(&audited); err != nil || audited != 1 {
				t.Fatalf("audited %d: %v", audited, err)
			}
		})
	}

	e := newEnv(t)
	b := e.workspace()
	c := e.client(b, "anna@mueller.example")
	one := e.create(b, map[string]any{"client_id": c, "title": "Intro", "starts_local": "2026-12-01T09:00", "duration_minutes": 60})
	if err := e.svc.MoveSeriesFromCalendar(context.Background(), b.workspace, "cco_1", "", map[string]time.Time{
		one.Data.Occurrences[0].ID: mustTime("2026-12-01T13:00:00Z")}, 60, "google"); err == nil {
		t.Fatal("a one-off moved as a series")
	}
}
