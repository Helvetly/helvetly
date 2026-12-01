package scheduling

import (
	"context"
	"errors"
	"net/http"
	"testing"
	"time"

	"helvetly.com/api/internal/store"
)

// batch is one workspace with a client, the owner as host, the scheduling notifier on (the bell only) and a
// series or one-off maker.
type batch struct {
	*env
	b      *browser
	ws     store.Workspace
	client string
}

func newBatch(t *testing.T) *batch {
	e := newEnv(t)
	b := e.workspace()
	e.svc.SetNotifier(NewEmails(e.svc, nil, nil, nil))
	ws, err := e.st.AdmissionWorkspace(context.Background(), b.workspace)
	if err != nil {
		t.Fatal(err)
	}
	return &batch{env: e, b: b, ws: ws, client: e.client(b, "anna@mueller.example")}
}

// series makes a series of the client from start (Zurich wall clock) with recurrence and returns its sessions.
func (x *batch) series(start string, recurrence map[string]any, extra map[string]any) created {
	body := map[string]any{"client_id": x.client, "title": "Lesson", "starts_local": start, "duration_minutes": 60}
	if recurrence != nil {
		body["recurrence"] = recurrence
	}
	for k, v := range extra {
		body[k] = v
	}
	return x.create(x.b, body)
}

func (x *batch) settings(body map[string]any) {
	x.do(x.b, "PUT", "/api/v1/scheduling/settings", body, http.StatusOK, nil)
}

func (x *batch) cancel(ids []string, makeUp, dryRun bool) (CancelResult, error) {
	return x.svc.RequestCancelMany(context.Background(), x.ws, x.client, "", "anna@mueller.example",
		CancelManyInput{OccurrenceIDs: ids, Reason: "Holiday", MakeUp: makeUp, DryRun: dryRun})
}

func (x *batch) count(sql string, args ...any) int {
	x.t.Helper()
	var n int
	if err := x.db.QueryRow(context.Background(), sql, args...).Scan(&n); err != nil {
		x.t.Fatal(err)
	}
	return n
}

func (x *batch) notifications(event string) int {
	return x.count(`SELECT count(*) FROM notifications WHERE workspace_id = $1 AND event = $2`, x.ws.ID, event)
}

func ids(occs []Occurrence) []string {
	out := make([]string, len(occs))
	for i, o := range occs {
		out[i] = o.ID
	}
	return out
}

// Now is Monday 16 Nov 2026, 10:00 in Zurich; the default policy gives 24 hours' notice.
func TestCancelManyOutcomes(t *testing.T) {
	x := newBatch(t)
	late := x.series("2026-11-17T09:00", nil, nil).Data.Occurrences[0]  // in 23 hours
	free := x.series("2026-11-20T09:00", nil, nil).Data.Occurrences[0]  // on time
	gone := x.series("2026-11-23T09:00", nil, nil).Data.Occurrences[0]  // cancelled before
	begun := x.series("2026-11-16T09:30", nil, nil).Data.Occurrences[0] // started at 09:30, still open
	other := x.create(x.b, map[string]any{"client_id": x.env.client(x.b, ""), "title": "Theirs", "starts_local": "2026-11-25T09:00",
		"duration_minutes": 60}).Data.Occurrences[0]
	if _, err := x.cancel([]string{gone.ID}, false, false); err != nil {
		t.Fatal(err)
	}

	t.Run("a started session refuses the whole batch", func(t *testing.T) {
		_, err := x.cancel([]string{free.ID, begun.ID}, false, false)
		if !errors.Is(err, errCancelStarted) {
			t.Fatalf("err %v", err)
		}
		if x.occurrence(x.b, free.ID).Status != store.SchedScheduled ||
			x.count(`SELECT count(*) FROM scheduling_requests WHERE occurrence_id = $1`, free.ID) != 0 {
			t.Fatal("rolled back: the on-time session stays and no request is kept")
		}
	})
	t.Run("another client's session is not found", func(t *testing.T) {
		if _, err := x.cancel([]string{free.ID, other.ID}, false, false); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("err %v", err)
		}
	})
	t.Run("a dry run changes nothing", func(t *testing.T) {
		res, err := x.cancel([]string{free.ID, late.ID}, false, true)
		if err != nil || len(res.Sessions) != 2 || x.occurrence(x.b, free.ID).Status != store.SchedScheduled ||
			x.notifications("scheduling.cancelled_by_client")+x.notifications("scheduling.cancel_requested") != 1 {
			t.Fatalf("dry run: %+v %v", res, err)
		}
	})

	res, err := x.cancel([]string{late.ID, free.ID, gone.ID}, false, false)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]CancelOutcome{}
	for _, s := range res.Sessions {
		got[s.OccurrenceID] = s
	}
	for _, c := range []struct {
		id, result string
		late       bool
	}{{late.ID, "requested", true}, {free.ID, "cancelled", false}, {gone.ID, "skipped", false}} {
		if g := got[c.id]; g.Result != c.result || g.Late != c.late {
			t.Errorf("%s: %+v, want %s late=%v", c.id, g, c.result, c.late)
		}
	}
	if s := x.occurrence(x.b, free.ID).Status; s != store.SchedCancelledOnTime {
		t.Fatalf("on time: %s", s)
	}
	if s := x.occurrence(x.b, late.ID); s.Status != store.SchedScheduled || s.Request == nil || !s.Request.Late || deref(s.Request.Note) != "Holiday" {
		t.Fatalf("late waits for the business, with the reason: %+v", s.Request)
	}
	// The first cancel (gone) told the host once; this batch once more, as a request since one waits.
	if n := x.notifications("scheduling.cancel_requested"); n != 1 {
		t.Fatalf("one notification for the batch, got %d", n)
	}
	if n := x.count(`SELECT count(*) FROM notifications WHERE event = 'scheduling.cancel_requested' AND data->>'reason' = 'Holiday'
		AND (data->>'count')::int = 2 AND (data->>'late_count')::int = 1`); n != 1 {
		t.Fatal("the notification names both sessions, the late one and the reason")
	}
}

func TestCancelManyParticipant(t *testing.T) {
	x := newBatch(t)
	x.exec(`UPDATE clients SET is_company = true WHERE id = $1`, x.client)
	x.exec(`INSERT INTO client_contacts (id, client_id, workspace_id, name, email, roles, portal_enabled, created_at, updated_at)
		VALUES ('con_p', $1, $2, 'Lorenzo', 'lorenzo@example.com', '{participant}', true, now(), now())`, x.client, x.ws.ID)
	theirs := x.series("2026-11-20T09:00", nil, map[string]any{"participant_contact_id": "con_p"}).Data.Occurrences[0]
	company := x.series("2026-11-21T09:00", nil, nil).Data.Occurrences[0]
	as := func(ids ...string) error {
		_, err := x.svc.RequestCancelMany(context.Background(), x.ws, x.client, "con_p", "lorenzo@example.com",
			CancelManyInput{OccurrenceIDs: ids, Reason: "Ill"})
		return err
	}
	if err := as(theirs.ID, company.ID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("someone else's session: %v", err)
	}
	if err := as(theirs.ID); err != nil || x.occurrence(x.b, theirs.ID).Status != store.SchedCancelledOnTime {
		t.Fatalf("their own: %v", err)
	}
}

func (e *env) exec(sql string, args ...any) {
	e.t.Helper()
	if _, err := e.db.Exec(context.Background(), sql, args...); err != nil {
		e.t.Fatal(err)
	}
}

func TestCancelManyMakeUp(t *testing.T) {
	day := func(o Occurrence) string { return o.StartsAt.In(zurich).Format(time.DateOnly) }
	for _, c := range []struct {
		name       string
		recurrence map[string]any
		makeUp     *string // the series' own setting
		offer      bool    // the workspace's
		holiday    string
		take       bool
		offered    bool
		want       []string // the dates added
		rule       string
	}{
		{name: "count grows", recurrence: map[string]any{"freq": "weekly", "count": 3}, offer: true, take: true, offered: true,
			want: []string{"2026-12-11"}, rule: "FREQ=WEEKLY;BYDAY=FR;COUNT=4"},
		{name: "until moves past a day off", recurrence: map[string]any{"freq": "weekly", "until": "2026-12-04"}, offer: true,
			holiday: "2026-12-11", take: true, offered: true, want: []string{"2026-12-18"}, rule: "FREQ=WEEKLY;BYDAY=FR;UNTIL=20261218T225959Z"},
		{name: "declined", recurrence: map[string]any{"freq": "weekly", "count": 3}, offer: true, offered: true},
		{name: "the series turns it off", recurrence: map[string]any{"freq": "weekly", "count": 3}, offer: true, makeUp: ptr("off")},
		{name: "the series turns it on", recurrence: map[string]any{"freq": "weekly", "count": 3}, makeUp: ptr("on"), take: true,
			offered: true, want: []string{"2026-12-11"}, rule: "FREQ=WEEKLY;BYDAY=FR;COUNT=4"},
		{name: "workspace off", recurrence: map[string]any{"freq": "weekly", "count": 3}},
		{name: "open-ended has no end", recurrence: map[string]any{"freq": "weekly"}, offer: true},
		{name: "one-off", offer: true},
	} {
		t.Run(c.name, func(t *testing.T) {
			x := newBatch(t)
			x.settings(map[string]any{"cancel_policy": policyOf2(c.offer)})
			if c.holiday != "" {
				x.do(x.b, "PUT", "/api/v1/scheduling/holidays", map[string]any{"days": []map[string]any{{"date": c.holiday, "name": "Off"}}}, http.StatusOK, nil)
			}
			made := x.series("2026-11-20T09:00", c.recurrence, map[string]any{"skip_holidays": true})
			if c.makeUp != nil {
				x.do(x.b, "PUT", "/api/v1/scheduling/events/"+made.Data.Event.ID+"/make-up", map[string]any{"make_up": *c.makeUp}, http.StatusOK, nil)
			}
			first := made.Data.Occurrences[0]
			if c.take && !c.offered {
				t.Fatal("bad case")
			}
			if !c.offered {
				if _, err := x.cancel([]string{first.ID}, true, false); err == nil {
					t.Fatal("make_up refused when not offered")
				}
			}
			// The portal previews with the box ticked: the dates show whenever a series offers them.
			preview, err := x.cancel([]string{first.ID}, true, true)
			if err != nil || preview.MakeUpOffered != c.offered || len(preview.MakeUps) != map[bool]int{true: 1}[c.offered] {
				t.Fatalf("preview: %+v %v", preview, err)
			}
			before := len(x.list(x.b, "from=2026-11-01T00:00:00Z&to=2027-02-01T00:00:00Z"))
			res, err := x.cancel([]string{first.ID}, c.take, false)
			if err != nil {
				t.Fatal(err)
			}
			for i, m := range res.MakeUps {
				if m.StartsAt.In(zurich).Format(time.DateOnly) != c.want[i] || m.Pending {
					t.Fatalf("make-up %d: %+v", i, m)
				}
			}
			all := x.list(x.b, "from=2026-11-01T00:00:00Z&to=2027-02-01T00:00:00Z")
			if len(all)-before != len(c.want) {
				t.Fatalf("added %d, want %v", len(all)-before, c.want)
			}
			if len(c.want) > 0 {
				last := all[len(all)-1]
				if day(last) != c.want[len(c.want)-1] || last.EventID != made.Data.Event.ID || last.Status != store.SchedScheduled {
					t.Fatalf("the make-up belongs to the series: %+v", last)
				}
				var ev struct{ Data Event }
				x.do(x.b, "GET", "/api/v1/scheduling/events/"+made.Data.Event.ID, nil, http.StatusOK, &ev)
				if ev.Data.Recurrence.RRule != c.rule {
					t.Fatalf("rule %s, want %s", ev.Data.Recurrence.RRule, c.rule)
				}
			}
			choice := map[bool]string{true: "added", false: "declined"}[c.take]
			if !c.offered {
				choice = ""
			}
			if n := x.count(`SELECT count(*) FROM notifications WHERE event = 'scheduling.cancelled_by_client' AND coalesce(data->>'make_up', '') = $1`, choice); n != 1 {
				t.Fatalf("the host hears once that make-up was %q", choice)
			}
		})
	}
}

// A late request keeps the client's wish; approving it adds the make-up session.
func TestMakeUpOnApproval(t *testing.T) {
	x := newBatch(t)
	x.settings(map[string]any{"cancel_policy": "move_to_end"})
	made := x.series("2026-11-17T09:00", map[string]any{"freq": "weekly", "count": 2}, nil) // 17 and 24 Nov
	res, err := x.cancel([]string{made.Data.Occurrences[0].ID}, true, false)
	if err != nil || len(res.MakeUps) != 1 || !res.MakeUps[0].Pending || res.Sessions[0].Result != "requested" {
		t.Fatalf("late: %+v %v", res, err)
	}
	if n := len(x.list(x.b, "from=2026-11-01T00:00:00Z&to=2027-02-01T00:00:00Z")); n != 2 {
		t.Fatalf("nothing added before approval: %d", n)
	}
	o := x.occurrence(x.b, made.Data.Occurrences[0].ID)
	if !o.Request.MakeUp {
		t.Fatalf("the request keeps the wish: %+v", o.Request)
	}
	x.do(x.b, "POST", "/api/v1/scheduling/requests/"+o.Request.ID+"/approve", map[string]any{}, http.StatusOK, nil)
	all := x.list(x.b, "from=2026-11-01T00:00:00Z&to=2027-02-01T00:00:00Z")
	if len(all) != 3 || all[2].StartsAt.In(zurich).Format(time.DateOnly) != "2026-12-01" {
		t.Fatalf("approved: %+v", all)
	}
	if x.occurrence(x.b, o.ID).Status != store.SchedCancelledLate {
		t.Fatal("a late cancellation stays late with a make-up")
	}
}

// Cancelling every session of a series that would go on ends it there, so no new ones appear later.
func TestCancelWholeOpenSeries(t *testing.T) {
	x := newBatch(t)
	made := x.series("2026-11-20T09:00", map[string]any{"freq": "monthly"}, nil)
	if _, err := x.cancel(ids(made.Data.Occurrences), false, false); err != nil {
		t.Fatal(err)
	}
	var ev struct{ Data Event }
	x.do(x.b, "GET", "/api/v1/scheduling/events/"+made.Data.Event.ID, nil, http.StatusOK, &ev)
	if ev.Data.Recurrence.Until == "" {
		t.Fatalf("the series ends: %+v", ev.Data.Recurrence)
	}
	x.at(fixedNow.AddDate(1, 0, 0))
	x.svc.MaterialiseTick(context.Background())
	if n := x.count(`SELECT count(*) FROM scheduling_occurrences WHERE event_id = $1 AND status = 'scheduled'`, made.Data.Event.ID); n != 0 {
		t.Fatalf("the daily job made %d more", n)
	}
}
