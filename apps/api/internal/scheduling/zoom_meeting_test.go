package scheduling

import (
	"context"
	"slices"
	"sync"
	"testing"
	"time"

	"helvetly.com/api/internal/schedpolicy"
	"helvetly.com/api/internal/store"
)

// zoomCalendar makes Zoom links and records what scheduling tells it after each write.
type zoomCalendar struct {
	mu      sync.Mutex
	made    []store.SchedEvent
	changed [][]string // event ids, then occurrence ids
}

func (c *zoomCalendar) Enqueue(context.Context, store.Q, string, []string) error { return nil }
func (c *zoomCalendar) Busy(context.Context, store.Q, string, []string, time.Time, time.Time) ([]schedpolicy.Block, error) {
	return nil, nil
}

func (c *zoomCalendar) CreateMeeting(_ context.Context, e store.SchedEvent, _ store.SchedOccurrence) (string, string, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if e.MeetingProvider == nil || *e.MeetingProvider != "zoom" {
		return "", "", ErrNoConnection
	}
	c.made = append(c.made, e)
	return "https://zoom.us/j/8123456789", "8123456789", nil
}

func (c *zoomCalendar) MeetingsChanged(_ context.Context, _ string, eventIDs, occurrenceIDs []string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.changed = append(c.changed, append(slices.Clone(eventIDs), occurrenceIDs...))
}

func TestZoomMeeting(t *testing.T) {
	e := newEnv(t)
	cal := &zoomCalendar{}
	e.svc.SetCalendar(cal)
	b := e.workspace()
	c := e.client(b, "")
	out := e.create(b, map[string]any{"client_id": c, "title": "Coaching", "starts_local": "2026-12-01T09:00", "duration_minutes": 45,
		"mode": "online", "meeting": map[string]any{"provider": "zoom"}, "recurrence": map[string]any{"freq": "weekly", "count": 3}})
	ev := out.Data.Event
	if ev.Meeting == nil || ev.Meeting.Provider != "zoom" || ev.Meeting.URL == nil || *ev.Meeting.URL != "https://zoom.us/j/8123456789" {
		t.Fatalf("meeting %+v", ev.Meeting)
	}
	if len(cal.made) != 1 || cal.made[0].RRule == nil || cal.made[0].TimeZone == "" {
		t.Fatalf("one meeting for the series, made with its rule and zone: %+v", cal.made)
	}
	// every committed change is handed on, so a cancelled session's meeting can go
	occ := out.Data.Occurrences[0].ID
	e.do(b, "POST", "/api/v1/scheduling/occurrences/"+occ+"/cancel", map[string]any{"as": "on_time"}, 200, nil)
	cal.mu.Lock()
	defer cal.mu.Unlock()
	last := cal.changed[len(cal.changed)-1]
	if !slices.Contains(last, ev.ID) || !slices.Contains(last, occ) {
		t.Fatalf("told %v", cal.changed)
	}
}

func TestZoomWithoutConnection(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	c := e.client(b, "")
	e.fails(b, "POST", "/api/v1/scheduling/events", map[string]any{"client_id": c, "title": "x", "starts_local": "2026-12-01T09:00",
		"duration_minutes": 60, "mode": "online", "meeting": map[string]any{"provider": "zoom"}}, 422, "meeting_provider")
	e.fails(b, "POST", "/api/v1/scheduling/events", map[string]any{"client_id": c, "title": "x", "starts_local": "2026-12-01T09:00",
		"duration_minutes": 60, "mode": "online", "meeting": map[string]any{"provider": "webex"}}, 422, "validation_failed")
}
