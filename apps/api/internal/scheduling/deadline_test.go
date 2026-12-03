package scheduling

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/schedpolicy"
	"helvetly.com/api/internal/store"
)

var (
	fridayBefore = map[string]any{"kind": "week", "weekday": 5, "time": "18:00"}
	noNotice     = map[string]any{"kind": "notice", "notice_minutes": 0}
)

// The workspace's policy is one object; leaving it out keeps it, and the notice and cut-off fields still change its
// rule (and mirror it), so a workspace that never saved one goes on as before.
func TestCancelDeadlineSettings(t *testing.T) {
	x := newBatch(t)
	var got struct {
		Data struct {
			store.SchedSettings
			PolicyText string `json:"policy_text"`
		}
	}
	x.do(x.b, "GET", "/api/v1/scheduling/settings", nil, http.StatusOK, &got)
	if p := got.Data.CancelDeadline; p == nil || p.Rule.Kind != "notice" || p.Rule.NoticeMinutes != 1440 || !p.SkipHolidays || p.Weekend != nil {
		t.Fatalf("default %+v", got.Data.CancelDeadline)
	}

	x.do(x.b, "PUT", "/api/v1/scheduling/settings", map[string]any{"cancel_deadline": map[string]any{
		"rule": fridayBefore, "weekend": map[string]any{"kind": "month", "day": 0, "time": "24:00"}, "skip_holidays": false}},
		http.StatusOK, &got)
	if got.Data.NoticeMinutes != 0 || got.Data.CutoffTime != nil || got.Data.CutoffSkipsHolidays ||
		!strings.HasPrefix(got.Data.PolicyText, "Sessions on weekdays: free cancellation until Friday 18:00") {
		t.Fatalf("saved %+v %q", got.Data.SchedSettings, got.Data.PolicyText)
	}

	x.settings(map[string]any{"booking_mode": "clients"})
	x.do(x.b, "GET", "/api/v1/scheduling/settings", nil, http.StatusOK, &got)
	if p := got.Data.CancelDeadline; p.Rule.Kind != "week" || p.Weekend == nil || p.Weekend.Kind != "month" {
		t.Fatalf("another field changed the policy: %+v", p)
	}

	x.settings(map[string]any{"cutoff_time": "14:00", "notice_minutes": 1440})
	x.do(x.b, "GET", "/api/v1/scheduling/settings", nil, http.StatusOK, &got)
	if p := got.Data.CancelDeadline; p.Rule.Kind != "cutoff" || p.Rule.Time != "14:00" || len(p.Rule.Days) != 5 ||
		p.Rule.NoticeMinutes != 1440 || p.Weekend == nil {
		t.Fatalf("the cut-off fields set the rule, the weekend rule stays: %+v", p)
	}

	for body, field := range map[string]map[string]any{
		"cancel_deadline.rule.weekday": {"rule": map[string]any{"kind": "week", "weekday": 9, "time": "18:00"}},
		"cancel_deadline.weekend.time": {"rule": noNotice, "weekend": map[string]any{"kind": "month", "time": "25:00"}},
		"cancel_deadline.rule.kind":    {"rule": map[string]any{"kind": "year"}},
	} {
		fields := x.fails(x.b, "PUT", "/api/v1/scheduling/settings", map[string]any{"cancel_deadline": field}, http.StatusUnprocessableEntity,
			"validation_failed")
		if fields[body] == "" {
			t.Errorf("%s: fields %v", body, fields)
		}
	}
}

// Every lateness check takes the series' own policy, else its event type's, else the workspace's, and a weekend
// session its weekend rule. Now is Monday 16 Nov 2026, 10:00 in Zurich: the Friday before is 13 Nov, already past.
func TestCancelDeadlineOverrides(t *testing.T) {
	for _, c := range []struct {
		name                string
		workspace, typ      map[string]any // nil: the workspace's default (24 hours), no type
		series              map[string]any
		start               string
		late                bool
		policyText          string // "" for a plain notice the portal words itself
		clearSeriesOverride bool
	}{
		{name: "workspace notice: on time", start: "2026-11-19T09:00"},
		{name: "workspace week rule: late", workspace: map[string]any{"rule": fridayBefore}, start: "2026-11-19T09:00", late: true,
			policyText: "Free cancellation until Friday 18:00 of the week before."},
		{name: "the event type's own rule wins over the workspace's", typ: map[string]any{"rule": fridayBefore}, start: "2026-11-19T09:00",
			late: true, policyText: "Free cancellation until Friday 18:00 of the week before."},
		{name: "the series' own rule wins over its type's", typ: map[string]any{"rule": fridayBefore},
			series: map[string]any{"rule": noNotice}, start: "2026-11-19T09:00"},
		{name: "a series back on the default follows its type", typ: map[string]any{"rule": fridayBefore},
			series: map[string]any{"rule": noNotice}, clearSeriesOverride: true, start: "2026-11-19T09:00", late: true,
			policyText: "Free cancellation until Friday 18:00 of the week before."},
		{name: "weekday session of a split policy", workspace: map[string]any{"rule": noNotice, "weekend": fridayBefore},
			start: "2026-11-20T09:00", policyText: "Sessions on weekdays: free cancellation until the session starts. " +
				"Sessions on weekends: free cancellation until Friday 18:00 of the week before."},
		{name: "weekend session of a split policy", workspace: map[string]any{"rule": noNotice, "weekend": fridayBefore},
			start: "2026-11-21T09:00", late: true, policyText: "Sessions on weekdays: free cancellation until the session starts. " +
				"Sessions on weekends: free cancellation until Friday 18:00 of the week before."},
	} {
		t.Run(c.name, func(t *testing.T) {
			x := newBatch(t)
			if c.workspace != nil {
				x.settings(map[string]any{"cancel_deadline": c.workspace})
			}
			extra := map[string]any{}
			if c.typ != nil {
				var et struct{ Data store.SchedEventType }
				x.do(x.b, "POST", "/api/v1/scheduling/event-types", map[string]any{"name": "Lesson", "duration_minutes": 60,
					"cancel_deadline": c.typ}, http.StatusCreated, &et)
				if et.Data.CancelDeadline == nil || et.Data.CancelDeadline.Rule.Kind != c.typ["rule"].(map[string]any)["kind"] {
					t.Fatalf("type %+v", et.Data.CancelDeadline)
				}
				extra["event_type_id"] = et.Data.ID
			}
			made := x.series(c.start, map[string]any{"freq": "weekly", "count": 2}, extra)
			id := made.Data.Event.ID
			if c.series != nil {
				var ev struct{ Data Event }
				x.do(x.b, "PUT", "/api/v1/scheduling/events/"+id+"/cancel-deadline", map[string]any{"cancel_deadline": c.series},
					http.StatusOK, &ev)
				if ev.Data.CancelDeadline == nil {
					t.Fatal("the series keeps no policy")
				}
			}
			if c.clearSeriesOverride {
				x.do(x.b, "PUT", "/api/v1/scheduling/events/"+id+"/cancel-deadline", map[string]any{"cancel_deadline": nil}, http.StatusOK, nil)
			}
			first := made.Data.Occurrences[0]

			list, err := x.svc.ClientSessions(context.Background(), x.ws, x.client, "", "", "upcoming", "en")
			if err != nil || len(list) == 0 {
				t.Fatal(err, list)
			}
			s := list[0]
			if s.Deadline == nil || x.svc.now().After(*s.Deadline) != c.late || deref(s.PolicyText) != c.policyText {
				t.Fatalf("portal deadline %v, text %q", s.Deadline, deref(s.PolicyText))
			}

			// The client's reschedule request, then their cancellation, are late as the policy says.
			req, err := x.svc.RequestReschedule(context.Background(), x.ws, x.client, first.ID, "anna@mueller.example",
				[]time.Time{first.StartsAt.Add(48 * time.Hour)}, nil)
			if err != nil || req.Late != c.late {
				t.Fatalf("reschedule late %v (%v), want %v", req.Late, err, c.late)
			}
			x.exec(`DELETE FROM scheduling_requests WHERE id = $1`, req.ID)
			res, err := x.cancel([]string{first.ID}, false, true)
			if err != nil || len(res.Sessions) != 1 || res.Sessions[0].Late != c.late {
				t.Fatalf("batch cancel %+v (%v)", res.Sessions, err)
			}

			// A member's cancel marks it late as the policy says.
			x.do(x.b, "POST", "/api/v1/scheduling/occurrences/"+first.ID+"/cancel", map[string]any{"scope": "this", "reason": "Ill"},
				http.StatusOK, nil)
			if o := x.occurrence(x.b, first.ID); o.Late != c.late {
				t.Fatalf("member cancel late %v, want %v", o.Late, c.late)
			}
		})
	}
}

// An event type's policy is checked like the workspace's, and null takes it back to the workspace's.
func TestEventTypeCancelDeadline(t *testing.T) {
	x := newBatch(t)
	fields := x.fails(x.b, "POST", "/api/v1/scheduling/event-types", map[string]any{"name": "Lesson", "duration_minutes": 60,
		"cancel_deadline": map[string]any{"rule": map[string]any{"kind": "month", "day": 40, "time": "18:00"}}},
		http.StatusUnprocessableEntity, "validation_failed")
	if fields["cancel_deadline.rule.day"] == "" {
		t.Fatalf("fields %v", fields)
	}
	var et struct{ Data store.SchedEventType }
	x.do(x.b, "POST", "/api/v1/scheduling/event-types", map[string]any{"name": "Lesson", "duration_minutes": 60,
		"cancel_deadline": map[string]any{"rule": map[string]any{"kind": "month", "day": 0, "time": "24:00"}, "skip_holidays": true}},
		http.StatusCreated, &et)
	if want := (schedpolicy.Policy{Rule: schedpolicy.Rule{Kind: "month", Time: "24:00"}, SkipHolidays: true}); et.Data.CancelDeadline == nil ||
		et.Data.CancelDeadline.Rule.Kind != want.Rule.Kind || et.Data.CancelDeadline.Rule.Time != want.Rule.Time {
		t.Fatalf("created %+v", et.Data.CancelDeadline)
	}
	x.do(x.b, "PATCH", "/api/v1/scheduling/event-types/"+et.Data.ID, map[string]any{"cancel_deadline": nil}, http.StatusOK, &et)
	if et.Data.CancelDeadline != nil {
		t.Fatalf("null keeps %+v", et.Data.CancelDeadline)
	}
}
