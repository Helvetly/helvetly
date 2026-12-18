package scheduling

import (
	"testing"

	"helvetly.com/api/internal/store"
)

// An online session never has an address: saving one drops it, and a session switched to online keeps none.
func TestOnlineSessionHasNoAddress(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	c := e.client(b, "")
	online := e.create(b, map[string]any{"client_id": c, "title": "Call", "starts_local": "2026-12-01T09:00", "duration_minutes": 60,
		"mode": "online", "location": "Lüssiweg 2B, 6300 Zug", "meeting": map[string]any{"provider": "manual", "url": "https://zoom.us/j/1"}})
	if online.Data.Event.Location != nil || online.Data.Occurrences[0].Location != nil || online.Data.Occurrences[0].Meeting == nil {
		t.Fatalf("online %+v / %+v", online.Data.Event, online.Data.Occurrences[0])
	}

	live := e.create(b, map[string]any{"client_id": c, "title": "Lesson", "starts_local": "2026-12-02T09:00", "duration_minutes": 60,
		"mode": "live", "location": "Bahnhofstrasse 1, Zürich", "recurrence": map[string]any{"freq": "weekly", "count": 2}})
	if live.Data.Event.Location == nil {
		t.Fatalf("live %+v", live.Data.Event)
	}
	occ := live.Data.Occurrences[0].ID
	e.do(b, "PATCH", "/api/v1/scheduling/occurrences/"+occ, map[string]any{"scope": "all", "mode": "online",
		"meeting": map[string]any{"provider": "manual", "url": "https://zoom.us/j/2"}}, 200, nil)
	if o := e.occurrence(b, occ); o.Location != nil || o.Meeting == nil {
		t.Fatalf("switched %+v", o)
	}

	var et struct{ Data store.SchedEventType }
	e.do(b, "POST", "/api/v1/scheduling/event-types", map[string]any{"name": "Online", "duration_minutes": 30, "mode": "online",
		"location": "Lüssiweg 2B, 6300 Zug"}, 201, &et)
	if et.Data.Location != nil {
		t.Fatalf("event type %+v", et.Data)
	}
}
