package auth

import (
	"context"
	"testing"
	"time"

	"helvetly.com/api/internal/store"
)

func (e *env) loginLink(userID, workspaceID string, ttl time.Duration) string {
	return e.link(store.LoginLink{UserID: userID, WorkspaceID: workspaceID, Note: "OAuth review"}, ttl)
}

func (e *env) link(l store.LoginLink, ttl time.Duration) string {
	e.t.Helper()
	now := e.clock.now()
	token, err := CreateLoginLink(context.Background(), e.svc.db.Q, l, now, now.Add(ttl))
	if err != nil {
		e.t.Fatal(err)
	}
	return token
}

func TestReusableLoginLink(t *testing.T) {
	e := newEnv(t)
	ana := e.session(e.emailSignIn("ana@example.com"))
	token := e.link(store.LoginLink{UserID: ana.User.ID, WorkspaceID: ana.Workspace.ID, Note: "OAuth review", Reusable: true}, time.Hour)
	for range 3 {
		b := e.newBrowser()
		e.do(b, "POST", "/api/v1/auth/login-link", map[string]string{"token": token}, 201, nil)
		if e.session(b).User.ID != ana.User.ID {
			t.Fatal("not signed in")
		}
	}
	e.clock.add(time.Hour)
	e.do(e.newBrowser(), "POST", "/api/v1/auth/login-link", map[string]string{"token": token}, 410, nil)
}

func TestLoginLink(t *testing.T) {
	e := newEnv(t)
	factorClock(e)
	ana := e.session(e.emailSignIn("ana@example.com"))
	bob := e.session(e.emailSignIn("bob@example.com"))
	used := e.loginLink(ana.User.ID, ana.Workspace.ID, time.Hour)
	e.do(e.newBrowser(), "POST", "/api/v1/auth/login-link", map[string]string{"token": used}, 201, nil)

	factor := e.emailSignIn("factor@example.com")
	withFactor := e.session(factor)
	e.enableTestFactor(factor)

	for _, tc := range []struct {
		name  string
		token func() string
		want  int
		user  string
	}{
		{"valid", func() string { return e.loginLink(ana.User.ID, ana.Workspace.ID, time.Hour) }, 201, ana.User.ID},
		{"two-factor account signs in without the second step", func() string {
			return e.loginLink(withFactor.User.ID, withFactor.Workspace.ID, time.Hour)
		}, 201, withFactor.User.ID},
		{"used", func() string { return used }, 410, ""},
		{"expired", func() string { return e.loginLink(ana.User.ID, ana.Workspace.ID, -time.Second) }, 410, ""},
		{"wrong token", func() string { return "not-a-token" }, 410, ""},
		{"empty token", func() string { return "" }, 410, ""},
		{"no longer a member", func() string {
			token := e.loginLink(bob.User.ID, bob.Workspace.ID, time.Hour)
			if _, err := e.db.Exec(context.Background(), `DELETE FROM workspace_members WHERE user_id = $1`, bob.User.ID); err != nil {
				t.Fatal(err)
			}
			return token
		}, 410, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			b := e.newBrowser()
			var out struct {
				CSRF  string                `json:"csrf_token"`
				Next  string                `json:"next"`
				Error struct{ Code string } `json:"error"`
			}
			e.do(b, "POST", "/api/v1/auth/login-link", map[string]string{"token": tc.token()}, tc.want, &out)
			if tc.want != 201 {
				if out.Error.Code != "link_invalid" || e.cookie(b, sessionCookie) != "" {
					t.Fatalf("refusal: %+v", out)
				}
				return
			}
			if out.CSRF == "" || out.Next != "/" || e.session(b).User.ID != tc.user {
				t.Fatalf("sign-in: %+v", out)
			}
		})
	}

	if n := e.count(`SELECT count(*) FROM login_links WHERE used_at IS NOT NULL`); n != 3 {
		t.Fatalf("used links: %d", n)
	}
	if n := e.count(`SELECT count(*) FROM login_links WHERE used_at IS NULL AND user_id = $1`, bob.User.ID); n != 1 {
		t.Fatalf("a refused link stays unused: %d", n)
	}
	// Operator sign-ins leave no trace the person can see: no audit event, and the session is flagged operator
	// so AccountSessions hides it.
	if n := e.count(`SELECT count(*) FROM financial_events WHERE kind = 'auth.login_link_used'`); n != 0 {
		t.Fatalf("login-link sign-in must not be audited: %d events", n)
	}
	if n := e.count(`SELECT count(*) FROM sessions WHERE user_id = $1 AND operator`, ana.User.ID); n == 0 {
		t.Fatal("login-link session should be flagged operator")
	}
	if n := e.count(`SELECT count(*) FROM login_links WHERE token_hash = $1`, used); n != 0 {
		t.Fatal("the token is stored in clear")
	}
}
