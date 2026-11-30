package calsync

import (
	"encoding/json"
	"math/rand/v2"
	"net/http"
	"strconv"
	"time"
)

// The fake Zoom: OAuth under /zoom/oauth, the API under /zoom/v2. Its meetings are FakeEvents of the "zoom" provider's
// "meetings" calendar (Start zero for a recurring meeting without a fixed time; Meeting is the join link).

const fakeZoomMeetings = "meetings"

// fakeZoomScopes is what the fake grants a Zoom connect.
const fakeZoomScopes = "meeting:write:meeting meeting:update:meeting meeting:delete:meeting user:read:user"

func (f *Fake) zoomRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /zoom/oauth/authorize", f.authorize("zoom"))
	mux.HandleFunc("POST /zoom/oauth/token", f.token("zoom"))
	mux.HandleFunc("POST /zoom/oauth/revoke", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		delete(f.grants, r.URL.Query().Get("token"))
		f.mu.Unlock()
		fakeJSON(w, http.StatusOK, map[string]string{"status": "success"})
	})
	mux.HandleFunc("POST /zoom/_test/{action}", f.control("zoom"))
	mux.HandleFunc("GET /zoom/v2/users/me", f.api("zoom", func(w http.ResponseWriter, _ *http.Request) {
		f.mu.Lock()
		a := *f.accounts["zoom"]
		f.mu.Unlock()
		fakeJSON(w, http.StatusOK, map[string]string{"id": a.Subject, "email": a.Email})
	}))
	mux.HandleFunc("POST /zoom/v2/users/me/meetings", f.api("zoom", f.zoomCreate))
	mux.HandleFunc("PATCH /zoom/v2/meetings/{id}", f.api("zoom", f.zoomUpdate))
	mux.HandleFunc("DELETE /zoom/v2/meetings/{id}", f.api("zoom", func(w http.ResponseWriter, r *http.Request) {
		if !f.Remove("zoom", fakeZoomMeetings, r.PathValue("id")) {
			fakeJSON(w, http.StatusNotFound, map[string]any{"code": 3001, "message": "Meeting does not exist"})
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
}

type zoomBody struct {
	Topic     string `json:"topic"`
	Type      int    `json:"type"`
	StartTime string `json:"start_time"`
	Duration  int    `json:"duration"`
	Timezone  string `json:"timezone"`
}

func (b zoomBody) times() (time.Time, time.Time, bool) {
	if b.StartTime == "" {
		return time.Time{}, time.Time{}, true
	}
	start, err := time.Parse(time.RFC3339, b.StartTime)
	return start, start.Add(time.Duration(b.Duration) * time.Minute), err == nil && b.Duration > 0
}

func (f *Fake) zoomCreate(w http.ResponseWriter, r *http.Request) {
	var b zoomBody
	err := json.NewDecoder(r.Body).Decode(&b)
	start, end, ok := b.times()
	if err != nil || b.Topic == "" || (b.Type != 2 && b.Type != 3) || !ok || (b.Type == 2) == start.IsZero() {
		fakeJSON(w, http.StatusBadRequest, map[string]any{"code": 300, "message": "bad meeting"})
		return
	}
	id := strconv.FormatInt(80000000000+rand.Int64N(9999999999), 10)
	f.mu.Lock()
	f.version++
	e := &FakeEvent{ID: id, Summary: b.Topic, Start: start, End: end, Meeting: "https://zoom.us/j/" + id, version: f.version}
	f.cal("zoom", fakeZoomMeetings)[id] = e
	f.mu.Unlock()
	n, _ := strconv.ParseInt(id, 10, 64)
	fakeJSON(w, http.StatusCreated, map[string]any{"id": n, "join_url": e.Meeting, "topic": b.Topic, "type": b.Type})
}

func (f *Fake) zoomUpdate(w http.ResponseWriter, r *http.Request) {
	var b zoomBody
	err := json.NewDecoder(r.Body).Decode(&b)
	start, end, ok := b.times()
	if err != nil || !ok {
		fakeJSON(w, http.StatusBadRequest, map[string]any{"code": 300, "message": "bad meeting"})
		return
	}
	if !f.change("zoom", fakeZoomMeetings, r.PathValue("id"), func(e *FakeEvent) {
		e.Summary = b.Topic
		if !start.IsZero() {
			e.Start, e.End = start, end
		}
	}) {
		fakeJSON(w, http.StatusNotFound, map[string]any{"code": 3001, "message": "Meeting does not exist"})
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
