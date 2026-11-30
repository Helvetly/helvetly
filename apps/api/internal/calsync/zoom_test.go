package calsync

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/billing/billingtest"
	"helvetly.com/api/internal/config"
	"helvetly.com/api/internal/store"
)

func TestZoomScopesOK(t *testing.T) {
	for _, tc := range []struct {
		granted string
		ok      bool
	}{
		{fakeZoomScopes, true},
		{"meeting:write:meeting:user meeting:update:meeting:user meeting:delete:meeting:user user:read:user:user", true},
		{"meeting:write user:read", true},
		{"meeting:write:meeting meeting:update:meeting user:read:user", false},
		{"meeting:write:meetingx meeting:update:meeting meeting:delete:meeting user:read:user", false},
		{"", false},
	} {
		if got := zoomScopesOK(strings.Fields(tc.granted)); got != tc.ok {
			t.Errorf("%q: %v", tc.granted, got)
		}
	}
}

func TestZoomMeetingBody(t *testing.T) {
	start := time.Date(2026, 12, 3, 9, 30, 0, 0, time.UTC)
	for _, tc := range []struct {
		name string
		m    zoomMeeting
		want map[string]any
	}{
		{"one-off", zoomMeeting{Topic: "Coaching", Start: start, Minutes: 45, TimeZone: "Europe/Zurich"},
			map[string]any{"type": 2, "start_time": "2026-12-03T09:30:00Z", "duration": 45, "timezone": "Europe/Zurich"}},
		{"series", zoomMeeting{Topic: "Coaching"}, map[string]any{"type": 3}},
		{"long topic", zoomMeeting{Topic: strings.Repeat("é", 250)}, map[string]any{"topic": strings.Repeat("é", 200)}},
	} {
		b := tc.m.body()
		for k, v := range tc.want {
			if b[k] != v {
				t.Errorf("%s: %s = %v, want %v", tc.name, k, b[k], v)
			}
		}
		if _, ok := b["start_time"]; ok == (tc.m.Start.IsZero()) {
			t.Errorf("%s: start_time present %v", tc.name, ok)
		}
	}
}

// zoomConnect runs Zoom's OAuth flow through the fake and returns where the callback lands.
func (e *env) zoomConnect(b *browser, query string) string {
	e.t.Helper()
	res := e.request(b, "GET", e.srv.URL+zoomPath+"/connect"+query, nil)
	res.Body.Close()
	if res.StatusCode != http.StatusFound {
		e.t.Fatalf("zoom connect: %d", res.StatusCode)
	}
	res = e.request(b, "GET", res.Header.Get("Location"), nil)
	res.Body.Close()
	callback := res.Header.Get("Location")
	if !strings.HasPrefix(callback, publicURL+zoomPath+"/callback?") {
		e.t.Fatalf("callback %q", callback)
	}
	return e.land(b, strings.Replace(callback, publicURL, e.srv.URL, 1))
}

func (e *env) zoomConnection(b *browser) store.ZoomConnection {
	e.t.Helper()
	c, err := e.st.ZoomConnection(context.Background(), b.ws, b.userID)
	if err != nil {
		e.t.Fatal(err)
	}
	return c
}

func (e *env) zoomGrants() int {
	e.fake.mu.Lock()
	defer e.fake.mu.Unlock()
	n := 0
	for _, g := range e.fake.grants {
		if g.provider == "zoom" {
			n++
		}
	}
	return n
}

func TestZoomConnect(t *testing.T) {
	e := newEnv(t)
	b := e.workspace(pro, "member")
	status, out := e.do(b, "GET", "/api/v1/scheduling/calendars", nil)
	if z, _ := out["zoom"].(map[string]any); status != 200 || z == nil || z["connection"] != nil {
		t.Fatalf("before: %d %v", status, out)
	}
	if got := e.zoomConnect(b, "?popup=1"); got != "/settings/scheduling?popup=1&zoom=connected" {
		t.Fatal(got)
	}
	_, out = e.do(b, "GET", "/api/v1/scheduling/calendars", nil)
	conn := out["zoom"].(map[string]any)["connection"].(map[string]any)
	if conn["account_email"] != "host@zoom.test" || conn["status"] != "active" || len(out["data"].([]any)) != 0 {
		t.Fatalf("after: %v", out)
	}
	c := e.zoomConnection(b)
	// sealed to this workspace, row and field
	refresh, err := e.svc.seal.open(c.WorkspaceID, c.ID, "refresh", c.RefreshToken)
	if err != nil || !strings.HasPrefix(refresh, "rt-") || strings.Contains(string(c.RefreshToken), refresh) {
		t.Fatalf("refresh token: %v", err)
	}
	if _, err := e.svc.seal.open(c.WorkspaceID, c.ID, "access", c.RefreshToken); err == nil {
		t.Fatal("a sealed token opened as another field")
	}
	if _, err := e.svc.seal.open("wsp_other", c.ID, "refresh", c.RefreshToken); err == nil {
		t.Fatal("a sealed token opened for another workspace")
	}
	if e.count(`SELECT count(*) FROM financial_events WHERE workspace_id = $1 AND kind = 'scheduling.zoom_connected'
		AND NOT payload::text LIKE '%host@zoom.test%'`, b.ws) != 1 {
		t.Fatal("connect not audited, or the account in the payload")
	}
	// another member of the workspace sees only their own
	other := e.member(b.ws, "member")
	if _, out := e.do(other, "GET", "/api/v1/scheduling/calendars", nil); out["zoom"].(map[string]any)["connection"] != nil {
		t.Fatalf("another member: %v", out)
	}
	// connecting the same account again keeps the row; another account while connected is refused
	if got := e.zoomConnect(b, ""); got != "/settings/scheduling?zoom=connected" || e.zoomConnection(b).ID != c.ID {
		t.Fatalf("again: %s", got)
	}
	e.fake.Account("zoom", FakeAccount{Subject: "z-2", Email: "two@zoom.test", Scope: fakeZoomScopes})
	if got := e.zoomConnect(b, ""); got != "/settings/scheduling?zoom_error=already_connected" {
		t.Fatalf("another account: %s", got)
	}
	// disconnect: the row goes at once and the grant is revoked
	grants := e.zoomGrants()
	if status, _ := e.do(b, "DELETE", zoomPath, nil); status != http.StatusNoContent {
		t.Fatalf("disconnect: %d", status)
	}
	if _, err := e.st.ZoomConnection(context.Background(), b.ws, b.userID); !errors.Is(err, store.ErrNotFound) || e.zoomGrants() != grants-1 {
		t.Fatalf("after disconnect: %v, grants %d → %d", err, grants, e.zoomGrants())
	}
	if e.count(`SELECT count(*) FROM financial_events WHERE workspace_id = $1 AND kind = 'scheduling.zoom_disconnected'`, b.ws) != 1 {
		t.Fatal("disconnect not audited")
	}
	if status, _ := e.do(b, "DELETE", zoomPath, nil); status != http.StatusNotFound {
		t.Fatalf("disconnect again: %d", status)
	}
}

func TestZoomConnectRefused(t *testing.T) {
	for _, tc := range []struct {
		name  string
		setup func(e *env, b *browser)
		land  func(e *env, b *browser) string
		want  string
	}{
		{"scopes missing", func(e *env, _ *browser) {
			e.fake.Account("zoom", FakeAccount{Subject: "z-1", Email: "a@zoom.test", Scope: "meeting:write:meeting user:read:user"})
		}, nil, "/settings/scheduling?zoom_error=scopes_missing"},
		{"cancelled", nil, func(e *env, b *browser) string {
			res := e.request(b, "GET", e.srv.URL+zoomPath+"/connect", nil)
			res.Body.Close()
			state := mustURL(res.Header.Get("Location")).Query().Get("state")
			return e.land(b, e.srv.URL+zoomPath+"/callback?error=access_denied&state="+state)
		}, "/settings/scheduling?zoom_error=cancelled"},
		{"no state cookie", nil, func(e *env, b *browser) string {
			return e.land(b, e.srv.URL+zoomPath+"/callback?code=x&state=y")
		}, "/settings/scheduling?zoom_error=expired"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e := newEnv(t)
			b := e.workspace(pro, "member")
			if tc.setup != nil {
				tc.setup(e, b)
			}
			var got string
			if tc.land != nil {
				got = tc.land(e, b)
			} else {
				got = e.zoomConnect(b, "")
			}
			if got != tc.want {
				t.Fatalf("got %s", got)
			}
			if _, err := e.st.ZoomConnection(context.Background(), b.ws, b.userID); !errors.Is(err, store.ErrNotFound) {
				t.Fatal("half-connected")
			}
		})
	}
	t.Run("without the plan feature", func(t *testing.T) {
		e := newEnv(t)
		b := e.workspace(pro, "member")
		billingtest.Without(t, e.st, b.ws, store.FeatureCalendarSync)
		if status, _ := e.do(b, "GET", zoomPath+"/connect", nil); status < 400 {
			t.Fatalf("connect without the feature: %d", status)
		}
	})
	t.Run("not configured", func(t *testing.T) {
		e := newEnvWith(t, func(c *config.Config) { c.Zoom = config.Zoom{} })
		b := e.workspace(pro, "member")
		if _, out := e.do(b, "GET", "/api/v1/scheduling/calendars", nil); out["zoom"] != nil {
			t.Fatalf("zoom offered: %v", out["zoom"])
		}
		if status, _ := e.do(b, "GET", zoomPath+"/connect", nil); status != http.StatusNotFound {
			t.Fatalf("connect: %d", status)
		}
		if _, _, err := e.svc.CreateMeeting(context.Background(), meetingOf(b, "zoom"), store.SchedOccurrence{}); !errors.Is(err, errZoomUnavailable) {
			t.Fatalf("meeting: %v", err)
		}
	})
}

// zoomSession makes a one-off online Zoom session hosted by b and its meeting, as scheduling does on save.
func (e *env) zoomSession(b *browser, start time.Time, rrule *string) (store.SchedOccurrence, string) {
	e.t.Helper()
	occ := e.session(b, b.userID, start)
	ev := meetingOf(b, "zoom")
	ev.RRule = rrule
	link, ref, err := e.svc.CreateMeeting(context.Background(), ev, occ)
	if err != nil {
		e.t.Fatal(err)
	}
	if _, err := e.raw.Exec(context.Background(), `UPDATE scheduling_events SET mode = 'online', meeting_provider = 'zoom',
		meeting_url = $2, meeting_ref = $3 WHERE id = $1`, occ.EventID, link, ref); err != nil {
		e.t.Fatal(err)
	}
	return occ, ref
}

func (e *env) zoomMeetings() []FakeEvent { return e.fake.Events("zoom", fakeZoomMeetings) }

func TestZoomMeetingLifecycle(t *testing.T) {
	e := newEnv(t)
	b := e.workspace(pro, "member")
	start := e.clock.Add(24 * time.Hour)
	if _, _, err := e.svc.CreateMeeting(context.Background(), meetingOf(b, "zoom"), store.SchedOccurrence{StartsAt: start}); !errors.Is(err, errZoomUnavailable) {
		t.Fatalf("without a connection: %v", err)
	}
	e.zoomConnect(b, "")
	occ, ref := e.zoomSession(b, start, nil)
	m := e.zoomMeetings()
	if len(m) != 1 || m[0].ID != ref || !m[0].Start.Equal(start) || !m[0].End.Equal(start.Add(time.Hour)) || m[0].Summary != "Coaching" {
		t.Fatalf("made %+v", m)
	}
	// the session moves and gets longer: the meeting follows
	later := start.Add(3 * time.Hour)
	occ = e.change(occ, func(o *store.SchedOccurrence) { o.StartsAt, o.EndsAt = later, later.Add(90*time.Minute) })
	e.svc.MeetingsChanged(context.Background(), b.ws, []string{occ.EventID}, nil)
	if m := e.zoomMeetings(); len(m) != 1 || !m[0].Start.Equal(later) || !m[0].End.Equal(later.Add(90*time.Minute)) || m[0].Summary != "Lesson · Müller AG" {
		t.Fatalf("moved %+v", m)
	}
	// cancelled: the meeting is deleted at Zoom and forgotten
	e.change(occ, func(o *store.SchedOccurrence) { o.Status = store.SchedCancelledOnTime })
	e.svc.MeetingsChanged(context.Background(), b.ws, nil, []string{occ.ID})
	if m := e.zoomMeetings(); len(m) != 0 || e.count(`SELECT count(*) FROM zoom_meetings WHERE workspace_id = $1`, b.ws) != 0 {
		t.Fatalf("after cancel %+v", m)
	}
	// a meeting already deleted at Zoom is no error
	occ2, ref2 := e.zoomSession(b, start, nil)
	e.fake.Remove("zoom", fakeZoomMeetings, ref2)
	if _, err := e.raw.Exec(context.Background(), `UPDATE scheduling_events SET meeting_provider = 'manual', meeting_url = NULL,
		meeting_ref = NULL WHERE id = $1`, occ2.EventID); err != nil {
		t.Fatal(err)
	}
	if err := e.svc.syncZoomMeetings(context.Background(), b.ws, []string{occ2.EventID}, nil); err != nil {
		t.Fatalf("provider changed: %v", err)
	}
	if e.count(`SELECT count(*) FROM zoom_meetings WHERE workspace_id = $1`, b.ws) != 0 {
		t.Fatal("the dropped meeting is still recorded")
	}
}

func TestZoomSeriesMeeting(t *testing.T) {
	e := newEnv(t)
	b := e.workspace(pro, "member")
	e.zoomConnect(b, "")
	start := e.clock.Add(24 * time.Hour)
	occ, ref := e.zoomSession(b, start, new("FREQ=WEEKLY"))
	m := e.zoomMeetings()
	if len(m) != 1 || m[0].ID != ref || !m[0].Start.IsZero() {
		t.Fatalf("a series gets one meeting without a fixed time: %+v", m)
	}
	// a moved session leaves it as it is; only once no session holds it is it deleted
	later := start.Add(2 * time.Hour)
	occ = e.change(occ, func(o *store.SchedOccurrence) { o.StartsAt, o.EndsAt = later, later.Add(time.Hour) })
	e.svc.MeetingsChanged(context.Background(), b.ws, []string{occ.EventID}, nil)
	if m := e.zoomMeetings(); len(m) != 1 || !m[0].Start.IsZero() {
		t.Fatalf("after a move %+v", m)
	}
	e.change(occ, func(o *store.SchedOccurrence) { o.Status = store.SchedDeclined })
	e.svc.MeetingsChanged(context.Background(), b.ws, []string{occ.EventID}, nil)
	if m := e.zoomMeetings(); len(m) != 0 {
		t.Fatalf("after the last session went %+v", m)
	}
}

func TestZoomTokens(t *testing.T) {
	e := newEnv(t)
	b := e.workspace(pro, "member")
	e.zoomConnect(b, "")
	start := e.clock.Add(24 * time.Hour)
	expire := func() {
		if _, err := e.raw.Exec(context.Background(), `UPDATE zoom_connections SET access_expires_at = $1`, e.clock.Add(-time.Minute)); err != nil {
			t.Fatal(err)
		}
	}
	before := e.zoomConnection(b)
	expire()
	if _, _, err := e.svc.CreateMeeting(context.Background(), meetingOf(b, "zoom"), store.SchedOccurrence{EventID: "sev_x", StartsAt: start,
		EndsAt: start.Add(time.Hour)}); err != nil {
		t.Fatalf("with an expired access token: %v", err)
	}
	after := e.zoomConnection(b)
	if string(after.AccessToken) == string(before.AccessToken) || !after.AccessExpiresAt.After(e.clock) {
		t.Fatal("the refreshed access token was not stored")
	}
	// Zoom failing: the session is told the link is unavailable
	e.fake.Fail("zoom", http.StatusInternalServerError)
	if _, _, err := e.svc.CreateMeeting(context.Background(), meetingOf(b, "zoom"), store.SchedOccurrence{EventID: "sev_y", StartsAt: start,
		EndsAt: start.Add(time.Hour)}); !errors.Is(err, ErrMeetingUnavailable) {
		t.Fatalf("provider failing: %v", err)
	}
	// the member removed the app in Zoom: the refresh is refused and the connection revoked
	e.fake.Revoke("zoom")
	expire()
	if _, _, err := e.svc.CreateMeeting(context.Background(), meetingOf(b, "zoom"), store.SchedOccurrence{EventID: "sev_z", StartsAt: start,
		EndsAt: start.Add(time.Hour)}); !errors.Is(err, errZoomUnavailable) {
		t.Fatalf("revoked: %v", err)
	}
	if c := e.zoomConnection(b); c.Status != "revoked" || c.RefreshToken != nil || c.AccessToken != nil {
		t.Fatalf("revoked connection kept %+v", c.Status)
	}
	// reconnecting makes it active again
	if got := e.zoomConnect(b, ""); got != "/settings/scheduling?zoom=connected" || e.zoomConnection(b).Status != "active" {
		t.Fatalf("reconnect: %s", got)
	}
}

func TestZoomLeaving(t *testing.T) {
	e := newEnv(t)
	b := e.workspace(pro, "member")
	other := e.member(b.ws, "member")
	e.zoomConnect(b, "")
	e.fake.Account("zoom", FakeAccount{Subject: "z-2", Email: "two@zoom.test", Scope: fakeZoomScopes})
	e.zoomConnect(other, "")
	if e.zoomGrants() != 2 {
		t.Fatalf("grants %d", e.zoomGrants())
	}
	done, err := e.svc.Leaving(context.Background(), b.ws, other.userID)
	if err != nil {
		t.Fatal(err)
	}
	done()
	if e.zoomGrants() != 1 {
		t.Fatal("the leaving member's grant was not revoked")
	}
	done, err = e.svc.Leaving(context.Background(), b.ws, "")
	if err != nil {
		t.Fatal(err)
	}
	done()
	if e.zoomGrants() != 0 {
		t.Fatal("a deleted workspace's grants were not revoked")
	}
}
