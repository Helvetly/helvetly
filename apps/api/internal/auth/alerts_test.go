package auth

import (
	"context"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/store"
)

func TestSignupAlertText(t *testing.T) {
	at := time.Date(2026, 12, 3, 23, 5, 0, 0, time.UTC)
	got := signupAlert(store.User{Name: "Ann <Müller> & *Co_", Email: "ann@example.com"}, providerGoogle, "Europe/Zurich", "de-CH", at)
	want := "New sign-up\nUser: Ann <Müller> & *Co_ <ann@example.com>\nMethod: Google\n" +
		"Time: 2026-12-03 23:05 UTC (2026-12-04 00:05 Europe/Zurich)\nTime zone: Europe/Zurich\nBrowser locale: de-CH"
	if got != want {
		t.Fatalf("got %q\nwant %q", got, want)
	}
	// Unknown pieces are left out, UTC gets no local copy.
	if got, want := signupAlert(store.User{Email: "bo@example.com"}, "passkey", "UTC", "", at),
		"New sign-up\nUser: bo@example.com\nTime: 2026-12-03 23:05 UTC\nTime zone: UTC"; got != want {
		t.Fatalf("got %q\nwant %q", got, want)
	}
}

func TestSetupAlertText(t *testing.T) {
	signed, at := time.Date(2026, 12, 3, 9, 0, 0, 0, time.UTC), time.Date(2026, 12, 3, 9, 12, 0, 0, time.UTC)
	got := setupAlert("Workspace: Acme GmbH\nOwner: Ann <ann@example.com>", "CH", "Europe/Zurich", "de", "fr-CH", &signed, at)
	want := "Workspace set up\nWorkspace: Acme GmbH\nOwner: Ann <ann@example.com>\nCountry: CH\nTime zone: Europe/Zurich\n" +
		"Language: de\nBrowser locale: fr-CH\nSigned up: 2026-12-03 09:00 UTC (10:00 Europe/Zurich)\nSet up: 2026-12-03 09:12 UTC (10:12 Europe/Zurich)"
	if got != want {
		t.Fatalf("got %q\nwant %q", got, want)
	}
	if got, want := setupAlert("Workspace: Acme", "", "", "", "", nil, at), "Workspace set up\nWorkspace: Acme\nSet up: 2026-12-03 09:12 UTC"; got != want {
		t.Fatalf("got %q\nwant %q", got, want)
	}
}

func TestParseBrowserLocale(t *testing.T) {
	for value, want := range map[string]string{
		"sr-Latn-RS":             "sr-Latn-RS",
		"fr-ch":                  "fr-CH",
		"":                       "",
		"de-CH,en;q=0.8":         "",
		"de\nOwner: Eve":         "",
		strings.Repeat("a", 256): "",
	} {
		if got := parseBrowserLocale(value); got != want {
			t.Errorf("parseBrowserLocale(%q) = %q, want %q", value, got, want)
		}
	}
}

// Finishing the welcome queues one alert with the workspace's real name, country and zone.
func TestOnboardingQueuesSetupAlert(t *testing.T) {
	e := newEnv(t)
	e.svc.db.EnableAdminAlerts()
	ctx := context.Background()
	owner := e.emailSignIn("owner@example.com")
	ws := e.session(owner).Workspace
	if _, err := e.db.Exec(ctx, `UPDATE workspaces SET name = 'Acme GmbH', timezone = 'Europe/Zurich' WHERE id = $1`, ws.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := e.db.Exec(ctx, `INSERT INTO invoice_settings (workspace_id, settings, updated_at) VALUES ($1, '{"seller": {"name": "Acme GmbH", "country": "CH"}}', now())`, ws.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := e.db.Exec(ctx, `DELETE FROM admin_alerts`); err != nil {
		t.Fatal(err)
	}
	e.svc.CompleteOnboarding = func(ctx context.Context, _ string, mark func(q store.Q) error) error { return e.svc.db.Tx(ctx, mark) }
	acceptance := onboardingAcceptance(e, owner)
	acceptance["browser_locale"] = "fr-CH"
	e.do(owner, "POST", "/api/v1/session/onboarded", acceptance, 204, nil)
	e.do(owner, "POST", "/api/v1/session/onboarded", onboardingAcceptance(e, owner), 204, nil) // already done: no second alert

	var count int
	var message string
	if err := e.db.QueryRow(ctx, `SELECT count(*), coalesce(max(message), '') FROM admin_alerts`).Scan(&count, &message); err != nil {
		t.Fatal(err)
	}
	var signed time.Time
	if err := e.db.QueryRow(ctx, `SELECT created_at FROM users WHERE email = 'owner@example.com'`).Scan(&signed); err != nil {
		t.Fatal(err)
	}
	want := setupAlert("Workspace: Acme GmbH\nOwner: owner@example.com", "CH", "Europe/Zurich", "", "fr-CH", &signed, e.clock.now())
	if count != 1 || message != want {
		t.Fatalf("queued %d alerts, last %q, want one %q", count, message, want)
	}
}
