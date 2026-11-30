package engagements

import (
	"context"
	"net/http"
	"testing"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

type beyondOut struct {
	Error struct {
		Code    string `json:"code"`
		Details struct {
			Over   string `json:"over"`
			Agreed string `json:"agreed"`
			Done   bool   `json:"done"`
		} `json:"details"`
	} `json:"error"`
}

func TestEntryBeyondEngagementNeedsAllowOverage(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	// 5 h a month; 3 h already logged in November.
	eng := e.create(b, input(e.client(b), map[string]any{"quantity": "5"}))
	path := "/api/v1/engagements/" + eng.ID + "/entries"
	e.do(b, "POST", path, map[string]any{"quantity": "3", "date": "2026-11-02"}, http.StatusCreated, nil)

	for _, c := range []struct {
		name     string
		body     map[string]any
		status   int
		over     string
		used     string // the period's used after a logged entry
		badField string
	}{
		{name: "within what is left", body: map[string]any{"quantity": "1"}, status: 201, used: "4"},
		{name: "exactly what is left", body: map[string]any{"quantity": "1"}, status: 201, used: "5"},
		{name: "nothing left", body: map[string]any{"quantity": "2"}, status: 409, over: "2"},
		{name: "allowed", body: map[string]any{"quantity": "2", "allow_overage": true}, status: 201, used: "7"},
		{name: "over again", body: map[string]any{"quantity": "0.5", "allow_overage": false}, status: 409, over: "0.5"},
		{name: "not a flag", body: map[string]any{"quantity": "1", "allow_overage": "yes"}, status: 422, badField: "allow_overage"},
	} {
		body := map[string]any{"date": "2026-11-10"}
		for k, v := range c.body {
			body[k] = v
		}
		switch c.status {
		case 201:
			var out entryOut
			e.do(b, "POST", path, body, 201, &out)
			if out.Data.Period.Used != c.used {
				t.Fatalf("%s: used %s, want %s", c.name, out.Data.Period.Used, c.used)
			}
		case 409:
			var out beyondOut
			e.do(b, "POST", path, body, 409, &out)
			if out.Error.Code != "beyond_engagement" || out.Error.Details.Over != c.over || out.Error.Details.Agreed != "5" || out.Error.Details.Done {
				t.Fatalf("%s: %+v", c.name, out.Error)
			}
		default:
			e.fails(b, "POST", path, body, c.status, "validation_failed", c.badField)
		}
	}
	// An edit is not a new entry: it is not asked about.
	var list struct {
		Data []struct{ ID string } `json:"data"`
	}
	e.do(b, "GET", path, nil, 200, &list)
	e.do(b, "PATCH", path+"/"+list.Data[0].ID, map[string]any{"quantity": "4"}, 200, nil)
}

func TestCompleteAndReopen(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	eng := e.create(b, input(e.client(b), map[string]any{"quantity": "5"}))
	base := "/api/v1/engagements/" + eng.ID
	member := e.join(b.workspace, "member")

	var out one
	e.do(member, "POST", base+"/complete", nil, 200, &out)
	if out.Data.Status != "done" {
		t.Fatalf("status %s", out.Data.Status)
	}
	e.do(b, "POST", base+"/complete", nil, 200, &out) // a retry
	var raw struct {
		Data struct {
			DoneOn *string `json:"done_on"`
		} `json:"data"`
	}
	e.do(b, "GET", base, nil, 200, &raw)
	if raw.Data.DoneOn == nil || *raw.Data.DoneOn != "2026-11-16" {
		t.Fatalf("done_on %v", raw.Data.DoneOn)
	}

	// Listed as done only.
	for _, c := range []struct {
		status string
		want   int
	}{{"done", 1}, {"active", 0}, {"active,done", 1}, {"", 0}} {
		var list struct {
			Data []struct{ ID string } `json:"data"`
		}
		q := ""
		if c.status != "" {
			q = "?status=" + c.status
		}
		e.do(b, "GET", "/api/v1/engagements"+q, nil, 200, &list)
		if len(list.Data) != c.want {
			t.Fatalf("status %q: %d listed, want %d", c.status, len(list.Data), c.want)
		}
	}

	// Logging on a done engagement asks, even with plenty left.
	var refused beyondOut
	e.do(b, "POST", base+"/entries", map[string]any{"quantity": "1"}, 409, &refused)
	if refused.Error.Code != "beyond_engagement" || !refused.Error.Details.Done || refused.Error.Details.Over != "0" {
		t.Fatalf("%+v", refused.Error)
	}
	e.do(b, "POST", base+"/entries", map[string]any{"quantity": "1", "allow_overage": true}, 201, nil)

	// Scheduling's counted sessions are never asked.
	ctx := context.Background()
	ws := store.Workspace{ID: b.workspace, Timezone: "Europe/Zurich"}
	if err := e.st.Tx(ctx, func(q store.Q) error {
		return AddEntry(ctx, q, ws, eng.ID, store.EngagementEntry{ID: auth.NewID("ent"), Date: "2026-11-16", Quantity: 9000}, fixedNow)
	}); err != nil {
		t.Fatal(err)
	}

	e.do(member, "POST", base+"/reopen", nil, 200, &out)
	if out.Data.Status != "active" {
		t.Fatalf("reopened %s", out.Data.Status)
	}
	e.do(b, "POST", base+"/reopen", nil, 200, nil) // a retry

	// Only active or ended engagements can be marked done.
	scheduled := e.create(b, input(e.client(b), map[string]any{"start_date": "2026-12-01"}))
	// Not started: no current period, its first one as next_period.
	var next struct {
		Data struct {
			Status        string `json:"status"`
			CurrentPeriod *struct{ ID string }
			NextPeriod    *struct {
				StartsOn string `json:"starts_on"`
				EndsOn   string `json:"ends_on"`
				State    string `json:"state"`
			} `json:"next_period"`
		} `json:"data"`
	}
	e.do(b, "GET", "/api/v1/engagements/"+scheduled.ID, nil, 200, &next)
	if n := next.Data; n.Status != "scheduled" || n.CurrentPeriod != nil || n.NextPeriod == nil ||
		n.NextPeriod.StartsOn != "2026-12-01" || n.NextPeriod.EndsOn != "2026-12-31" || n.NextPeriod.State != "upcoming" {
		t.Fatalf("scheduled view %+v %+v", n, n.NextPeriod)
	}
	if eng := e.create(b, input(e.client(b), nil)); eng.CurrentPeriod == nil {
		t.Fatal("a started engagement has a current period")
	}
	e.fails(b, "POST", "/api/v1/engagements/"+scheduled.ID+"/complete", nil, 409, "not_completable")
	e.do(b, "POST", base+"/cancel", map[string]any{"cancelled_on": "2026-11-30"}, 200, nil)
	e.do(b, "POST", base+"/complete", nil, 200, &out) // cancelled for a later day: still active today
	if out.Data.Status != "done" {
		t.Fatalf("status %s", out.Data.Status)
	}
}

func TestDoneOpensNoLaterPeriods(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	eng := e.create(b, input(e.client(b), nil))
	if _, err := e.pool.Exec(context.Background(), `UPDATE engagements SET done_on = '2026-11-20' WHERE id = $1`, eng.ID); err != nil {
		t.Fatal(err)
	}
	ws := store.Workspace{ID: b.workspace, Timezone: "Europe/Zurich"}
	ctx := context.Background()
	if err := e.st.Tx(ctx, func(q store.Q) error {
		en, err := q.Engagement(ctx, ws.ID, eng.ID, true)
		if err != nil {
			return err
		}
		_, err = ensurePeriods(ctx, q, en, "2027-02-10")
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if rows := e.periodRows(eng.ID); len(rows) != 1 {
		t.Fatalf("periods %v", rows)
	}
}
