package scheduling

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/store"
)

func policyOf2(moveToEnd bool) string {
	if moveToEnd {
		return "move_to_end"
	}
	return "cancel"
}

// A new workspace moves a cancelled session of a series to its end; the policy takes only its two values.
func TestCancelPolicySetting(t *testing.T) {
	x := newBatch(t)
	var got struct{ Data store.SchedSettings }
	x.do(x.b, "GET", "/api/v1/scheduling/settings", nil, http.StatusOK, &got)
	if got.Data.CancelPolicy != "move_to_end" {
		t.Fatalf("default %q", got.Data.CancelPolicy)
	}
	x.do(x.b, "PUT", "/api/v1/scheduling/settings", map[string]any{"cancel_policy": "later"}, http.StatusUnprocessableEntity, nil)
	x.settings(map[string]any{"cancel_policy": "cancel"})
	x.do(x.b, "GET", "/api/v1/scheduling/settings", nil, http.StatusOK, &got)
	if got.Data.CancelPolicy != "cancel" {
		t.Fatalf("saved %q", got.Data.CancelPolicy)
	}
}

// A member cancelling one session of a series sees the policy's answer and the date it would gain, and their choice
// applies at once: a make-up at the end, audited and named in the client's cancellation email, or a plain cancel.
// Now is Monday 16 Nov 2026, 10:00 in Zurich.
func TestMemberCancelMakeUp(t *testing.T) {
	for _, c := range []struct {
		name       string
		policy     string
		override   *string
		recurrence map[string]any
		scope      string
		makeUp     bool
		available  bool
		def        bool
		status     int
		added      string // the date gained, "" for none
	}{
		{name: "policy moves to the end", policy: "move_to_end", recurrence: map[string]any{"freq": "weekly", "count": 3},
			makeUp: true, available: true, def: true, status: http.StatusOK, added: "2026-12-11"},
		{name: "member just cancels against the policy", policy: "move_to_end", recurrence: map[string]any{"freq": "weekly", "count": 3},
			available: true, def: true, status: http.StatusOK},
		{name: "policy just cancels, member moves it anyway", policy: "cancel", recurrence: map[string]any{"freq": "weekly", "count": 3},
			makeUp: true, available: true, status: http.StatusOK, added: "2026-12-11"},
		{name: "the series overrides the policy", policy: "cancel", override: ptr("on"), recurrence: map[string]any{"freq": "weekly", "count": 3},
			available: true, def: true, status: http.StatusOK},
		{name: "open-ended series has no end", policy: "move_to_end", recurrence: map[string]any{"freq": "weekly"},
			makeUp: true, status: http.StatusUnprocessableEntity},
		{name: "one-off", policy: "move_to_end", makeUp: true, status: http.StatusUnprocessableEntity},
		{name: "only for a single session", policy: "move_to_end", recurrence: map[string]any{"freq": "weekly", "count": 3},
			scope: "following", makeUp: true, available: true, def: true, status: http.StatusUnprocessableEntity},
	} {
		t.Run(c.name, func(t *testing.T) {
			x := newBatch(t)
			x.settings(map[string]any{"cancel_policy": c.policy})
			made := x.series("2026-11-20T09:00", c.recurrence, nil)
			if c.override != nil {
				x.do(x.b, "PUT", "/api/v1/scheduling/events/"+made.Data.Event.ID+"/make-up", map[string]any{"make_up": *c.override}, http.StatusOK, nil)
			}
			first := made.Data.Occurrences[0]
			var choice struct{ Data MakeUpChoice }
			x.do(x.b, "GET", "/api/v1/scheduling/occurrences/"+first.ID+"/make-up", nil, http.StatusOK, &choice)
			if choice.Data.Available != c.available || choice.Data.Default != c.def ||
				c.available && (choice.Data.StartsAt == nil || choice.Data.StartsAt.In(zurich).Format(time.DateOnly) != "2026-12-11") {
				t.Fatalf("preview %+v", choice.Data)
			}
			before := len(x.list(x.b, "from=2026-11-01T00:00:00Z&to=2027-02-01T00:00:00Z"))
			scope := c.scope
			if scope == "" {
				scope = "this"
			}
			x.do(x.b, "POST", "/api/v1/scheduling/occurrences/"+first.ID+"/cancel",
				map[string]any{"scope": scope, "make_up": c.makeUp, "reason": "Ill"}, c.status, nil)
			if c.status != http.StatusOK {
				if x.occurrence(x.b, first.ID).Status != store.SchedScheduled {
					t.Fatal("a refused cancel changes nothing")
				}
				return
			}
			all := x.list(x.b, "from=2026-11-01T00:00:00Z&to=2027-02-01T00:00:00Z")
			added := len(all) - before
			if c.added == "" {
				if added != 0 || x.count(`SELECT count(*) FROM financial_events WHERE kind = 'scheduling.make_up_added'`) != 0 {
					t.Fatalf("nothing added: %d", added)
				}
				return
			}
			day := func(o Occurrence) string { return o.StartsAt.In(zurich).Format(time.DateOnly) }
			last := all[len(all)-1]
			if added != 1 || day(last) != c.added || last.EventID != made.Data.Event.ID || last.Status != store.SchedScheduled {
				t.Fatalf("added %d: %+v", added, last)
			}
			if n := x.count(`SELECT count(*) FROM financial_events WHERE kind = 'scheduling.make_up_added' AND payload->>'by' = 'member'`); n != 1 {
				t.Fatalf("audited %d", n)
			}
		})
	}
}

// The client's cancellation email names the session added at the end, and its invitation follows; with notify off
// neither goes.
func TestMemberCancelMakeUpEmail(t *testing.T) {
	for _, notify := range []bool{true, false} {
		t.Run(map[bool]string{true: "notify", false: "quiet"}[notify], func(t *testing.T) { memberCancelEmail(t, notify) })
	}
}

func memberCancelEmail(t *testing.T, notify bool) {
	e := newEnv(t)
	box, _ := e.withEmails()
	b := e.workspace()
	client := e.clientIn(b, "anna@mueller.example", "en")
	made := e.create(b, map[string]any{"client_id": client, "title": "Lesson", "starts_local": "2026-11-20T09:00",
		"duration_minutes": 60, "recurrence": map[string]any{"freq": "weekly", "count": 3}})
	box.take()
	e.do(b, "POST", "/api/v1/scheduling/occurrences/"+made.Data.Occurrences[0].ID+"/cancel",
		map[string]any{"make_up": true, "notify": notify}, http.StatusOK, nil)
	sent := box.take()
	if !notify {
		if len(sent) != 0 {
			t.Fatalf("notify off sent %d", len(sent))
		}
		return
	}
	if len(sent) != 2 || sent[0].Calendar.Method != "CANCEL" || sent[1].Calendar.Method != "REQUEST" {
		t.Fatalf("want the cancellation, then the invitation: %+v", sent)
	}
	contains(t, "text", sent[0].Text, "In its place, a session is added at the end of the series.", "Added at the end: Fri, 11 Dec 2026")
	if strings.Contains(sent[1].Text, "Added at the end") {
		t.Fatal("the invitation is a plain invitation")
	}
}
