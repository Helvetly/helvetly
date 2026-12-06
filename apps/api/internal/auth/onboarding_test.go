package auth

import (
	"context"
	"testing"
	"time"

	"helvetly.com/api/internal/store"
)

// The owner sees the welcome until it is finished. People who join a workspace never do.
func TestOnboarding(t *testing.T) {
	e := newEnv(t)
	owner := e.emailSignIn("owner@example.com")
	ws := e.session(owner).Workspace.ID
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := e.db.Exec(context.Background(), sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	// join puts a new person's session into the owner's workspace with `role`, as an invitation would.
	join := func(email, role string) *browser {
		b := e.emailSignIn(email)
		id := e.session(b).User.ID
		exec(`INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES ($1, $2, $3, now())`, ws, id, role)
		exec(`UPDATE sessions SET workspace_id = $1 WHERE user_id = $2`, ws, id)
		return b
	}
	member, admin := join("member@example.com", "member"), join("admin@example.com", "admin")
	e.svc.CompleteOnboarding = func(ctx context.Context, _ string, mark func(q store.Q) error) error { return e.svc.db.Tx(ctx, mark) }

	for _, tc := range []struct {
		name      string
		client    *browser
		onboarded bool
	}{
		{"a new account's owner sees it", owner, false},
		{"an invited member doesn't", member, true},
		{"an invited admin doesn't", admin, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := e.session(tc.client).Onboarded; got != tc.onboarded {
				t.Fatalf("onboarded %v, want %v", got, tc.onboarded)
			}
		})
	}

	for _, tc := range []struct {
		name   string
		client *browser
		body   any
		want   int
	}{
		{"signed out", e.newBrowser(), nil, 401},
		{"without the CSRF token", &browser{c: owner.c}, nil, 403},
		{"a member", member, nil, 403},
		{"the owner", owner, onboardingAcceptance(e, owner), 204},
		{"again", owner, nil, 204},
		{"an admin", admin, onboardingAcceptance(e, owner), 204},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e.do(tc.client, "POST", "/api/v1/session/onboarded", tc.body, tc.want, nil)
		})
	}
	if e.session(owner).Onboarded != true {
		t.Fatal("finished: not shown again")
	}

	// Another workspace the person creates is new: its welcome shows, though the first one's is done.
	exec(`INSERT INTO workspaces (id, name, timezone, created_at) VALUES ('wsp_second', 'Second', 'UTC', now())`)
	id := e.session(owner).User.ID
	exec(`INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES ('wsp_second', $1, 'owner', now())`, id)
	exec(`UPDATE sessions SET workspace_id = 'wsp_second' WHERE user_id = $1`, id)
	if e.session(owner).Onboarded {
		t.Fatal("a second workspace gets its own welcome")
	}
	// An existing workspace remains complete without recording a new acceptance.
	exec(`UPDATE workspaces SET onboarded_at = now() WHERE id = 'wsp_second'`)
	e.do(owner, "POST", "/api/v1/session/onboarded", nil, 204, nil)
	var legacy bool
	if err := e.db.QueryRow(context.Background(), `SELECT accepted_terms_by IS NULL AND accepted_terms_version IS NULL FROM workspaces WHERE id = 'wsp_second'`).Scan(&legacy); err != nil {
		t.Fatal(err)
	}
	if !legacy || !e.session(owner).Onboarded {
		t.Fatal("existing workspace lost its completion or gained an acceptance")
	}
}

// The welcome cannot be finished around its company step: the server checks the stored details before it marks the
// workspace done, refuses when it cannot check, and leaves a workspace that is already done alone.
func TestOnboardingWithoutAdminAlertsDoesNotReadInvoiceSettings(t *testing.T) {
	e := newEnv(t)
	owner := e.emailSignIn("private-owner@example.com")
	workspace := e.session(owner).Workspace.ID
	acceptance := onboardingAcceptance(e, owner)
	if _, err := e.db.Exec(t.Context(), "ALTER TABLE invoice_settings RENAME TO unused_invoice_settings"); err != nil {
		t.Fatal(err)
	}
	e.svc.CompleteOnboarding = func(ctx context.Context, _ string, mark func(q store.Q) error) error {
		return e.svc.db.Tx(ctx, mark)
	}
	e.do(owner, "POST", "/api/v1/session/onboarded", acceptance, 204, nil)
	var onboarded bool
	if err := e.db.QueryRow(t.Context(), "SELECT onboarded_at IS NOT NULL FROM workspaces WHERE id=$1", workspace).Scan(&onboarded); err != nil || !onboarded {
		t.Fatalf("workspace onboarding completed=%t: %v", onboarded, err)
	}
}

func TestOnboardingNeedsTheCompanyDetails(t *testing.T) {
	e := newEnv(t)
	owner := e.emailSignIn("owner@example.com")
	acceptance := onboardingAcceptance(e, owner)
	finish := func(want int) {
		t.Helper()
		e.do(owner, "POST", "/api/v1/session/onboarded", acceptance, want, nil)
		if want != 204 && e.session(owner).Onboarded {
			t.Fatal("onboarded without its company details")
		}
	}
	finish(503) // nothing wired: refused, not skipped
	e.svc.CompleteOnboarding = func(context.Context, string, func(q store.Q) error) error {
		return Error(422, "validation_failed", "Check the highlighted fields.", map[string]any{"fields": map[string]string{"seller.city": "This is required."}})
	}
	finish(422)
	e.svc.CompleteOnboarding = func(ctx context.Context, _ string, mark func(q store.Q) error) error { return e.svc.db.Tx(ctx, mark) }
	finish(204)
	if !e.session(owner).Onboarded {
		t.Fatal("complete details: not onboarded")
	}
	e.svc.CompleteOnboarding = func(context.Context, string, func(q store.Q) error) error { t.Error("checked again"); return nil }
	finish(204)
}

func TestOnboardingRequiresCurrentTermsAcceptance(t *testing.T) {
	e := newEnv(t)
	owner := e.emailSignIn("owner@example.com")
	session := e.session(owner)
	acceptance := onboardingAcceptance(e, owner)
	checks := 0
	e.svc.CompleteOnboarding = func(ctx context.Context, _ string, mark func(q store.Q) error) error {
		checks++
		return e.svc.db.Tx(ctx, mark)
	}
	for _, tc := range []struct {
		name string
		body any
		code string
	}{
		{"no body", nil, "onboarding_terms_required"},
		{"missing acceptance", map[string]string{}, "onboarding_terms_required"},
		{"outdated acceptance", map[string]string{"accepted_terms_version": "old"}, "onboarding_terms_changed"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var result struct{ Error struct{ Code string } }
			e.do(owner, "POST", "/api/v1/session/onboarded", tc.body, 422, &result)
			if result.Error.Code != tc.code || checks != 0 || e.session(owner).Onboarded {
				t.Fatalf("got error %q after %d company checks", result.Error.Code, checks)
			}
		})
	}
	e.do(owner, "POST", "/api/v1/session/onboarded", acceptance, 204, nil)
	var actor, version string
	var acceptedAt time.Time
	if err := e.db.QueryRow(context.Background(), `SELECT accepted_terms_by, accepted_terms_version, onboarded_at FROM workspaces WHERE id = $1`, session.Workspace.ID).Scan(&actor, &version, &acceptedAt); err != nil {
		t.Fatal(err)
	}
	wantAcceptedAt := e.svc.now().Truncate(time.Microsecond) // PostgreSQL timestamp precision.
	if !acceptedAt.Equal(wantAcceptedAt) {
		t.Fatalf("acceptance time %v, want %v", acceptedAt, wantAcceptedAt)
	}
	if checks != 1 || actor != session.User.ID || version != acceptance["accepted_terms_version"] || !e.session(owner).Onboarded {
		t.Fatalf("unexpected acceptance: %q, %q at %v after %d company checks", actor, version, acceptedAt, checks)
	}
}

func onboardingAcceptance(e *env, owner *browser) map[string]string {
	e.t.Helper()
	var session struct {
		Version string `json:"onboarding_terms_version"`
	}
	e.do(owner, "GET", "/api/v1/session", nil, 200, &session)
	if session.Version == "" {
		e.t.Fatal("the session must advertise the current legal version")
	}
	return map[string]string{"accepted_terms_version": session.Version}
}
