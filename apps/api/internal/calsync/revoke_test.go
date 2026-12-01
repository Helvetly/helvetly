package calsync

import (
	"context"
	"net/http"
	"testing"
	"time"
)

// A grant revoked at the provider: the connection ends revoked, its busy times go, its member is told once, and a
// reconnect brings the busy times back.
func TestRevokedGrantFound(t *testing.T) {
	for _, tc := range []struct {
		name          string
		accessExpired bool // the refresh is refused (invalid_grant), else the provider answers 401
		find          func(e *env, b *browser) int
	}{
		{"check on page load, refused refresh", true, func(e *env, b *browser) int { return checkRevoked(t, e, b) }},
		{"check on page load, refused access token", false, func(e *env, b *browser) int { return checkRevoked(t, e, b) }},
		{"sync now", true, func(e *env, b *browser) int {
			if status, out := e.do(b, "POST", "/api/v1/scheduling/calendars/"+e.connection(b, "google").ID+"/sync", nil); status != http.StatusAccepted {
				t.Fatalf("sync now: %d %v", status, out)
			}
			return 1
		}},
		{"import", false, func(e *env, _ *browser) int { e.makeDue(); e.svc.ImportTick(context.Background()); return 1 }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e := newEnv(t)
			b := e.workspace(pro, "member")
			e.connect(b, "google")
			c := e.connection(b, "google")
			start := e.clock.Add(24 * time.Hour)
			e.fake.AddEvent("google", e.fake.PrimaryCalendar("google"), start, start.Add(time.Hour), false)
			e.svc.ImportTick(context.Background())
			if n := e.count(`SELECT count(*) FROM calendar_busy WHERE connection_id = $1`, c.ID); n != 1 {
				t.Fatalf("imported %d", n)
			}
			e.fake.Revoke("google")
			if tc.accessExpired {
				if _, err := e.raw.Exec(context.Background(), `UPDATE calendar_connections SET access_expires_at = $2 WHERE id = $1`, c.ID, e.clock); err != nil {
					t.Fatal(err)
				}
			}
			if got := tc.find(e, b); got != 1 {
				t.Fatalf("revoked %d", got)
			}
			c = e.connection(b, "google")
			if c.Status != "revoked" || c.RefreshToken != nil {
				t.Fatalf("connection %+v", c)
			}
			if n := e.count(`SELECT count(*) FROM calendar_busy WHERE connection_id = $1`, c.ID); n != 0 {
				t.Fatalf("busy left %d", n)
			}
			e.makeDue()
			e.svc.ImportTick(context.Background()) // found again by nothing: still one notification
			if got := checkRevoked(t, e, b); got != 0 {
				t.Fatalf("checked again %d", got)
			}
			if n := e.notifications(b.userID, "scheduling.calendar_disconnected"); n != 1 {
				t.Fatalf("notified %d", n)
			}
			if got := e.connect(b, "google"); got != "/settings/scheduling?calendar=connected" {
				t.Fatal(got)
			}
			e.svc.ImportTick(context.Background())
			if n := e.count(`SELECT count(*) FROM calendar_busy WHERE connection_id = $1`, c.ID); n != 1 {
				t.Fatalf("after reconnecting %d", n)
			}
		})
	}
}

// The page-load check asks the provider about a connection at most once a minute.
func TestCheckRateLimited(t *testing.T) {
	e := newEnv(t)
	b := e.workspace(pro, "member")
	e.connect(b, "google")
	if got := checkRevoked(t, e, b); got != 0 {
		t.Fatalf("active: %d", got)
	}
	e.fake.Revoke("google")
	if got := checkRevoked(t, e, b); got != 0 || e.connection(b, "google").Status != "active" {
		t.Fatalf("checked again within the minute: %d", got)
	}
}

func checkRevoked(t *testing.T, e *env, b *browser) int {
	t.Helper()
	status, out := e.do(b, "POST", "/api/v1/scheduling/calendars/check", nil)
	if status != http.StatusOK {
		t.Fatalf("check: %d %v", status, out)
	}
	n, _ := out["revoked"].(float64)
	return int(n)
}
