package portal

import (
	"context"
	"testing"
	"time"
)

func TestPreferencesOfTheClientsLogin(t *testing.T) {
	e := newEnv(t)
	c, csrf := e.signIn("ana@acme.ch")
	// Nothing chosen: the browser's interface language, the business's language of emails (the settings' default).
	if res, out := e.do("GET", "/preferences", nil, c, ""); res.StatusCode != 200 || out["portal_language"] != nil || out["email_language"] != "de" {
		t.Fatalf("defaults: %d %v", res.StatusCode, out)
	}
	res, out := e.do("PUT", "/preferences", map[string]any{"portal_language": "sv", "email_language": "it"}, c, csrf)
	if res.StatusCode != 200 || out["portal_language"] != "sv" || out["email_language"] != "it" {
		t.Fatalf("put: %d %v", res.StatusCode, out)
	}
	if _, out := e.do("GET", "/session", nil, c, ""); out["language"] != "sv" {
		t.Fatalf("session language: %v", out["language"])
	}
	cl, err := e.store.Q.Client(context.Background(), "wsp_a", "cli_1")
	if err != nil || cl.Language == nil || *cl.Language != "it" || cl.LanguageChosenAt == nil {
		t.Fatalf("client language: %v %+v", err, cl)
	}
	var n int
	if err := e.raw.QueryRow(context.Background(), `SELECT count(*) FROM financial_events WHERE kind = 'portal.email_language_chosen'
		AND subject_id = 'cli_1' AND payload->>'to' = 'it' AND payload->>'from' = ''`).Scan(&n); err != nil || n != 1 {
		t.Fatalf("audited: %v %d", err, n)
	}
	// The same language again is not a change; null clears the interface language only.
	if res, out := e.do("PUT", "/preferences", map[string]any{"portal_language": nil, "email_language": "it"}, c, csrf); res.StatusCode != 200 ||
		out["portal_language"] != nil || out["email_language"] != "it" {
		t.Fatalf("clear: %d %v", res.StatusCode, out)
	}
	if err := e.raw.QueryRow(context.Background(), `SELECT count(*) FROM financial_events WHERE kind = 'portal.email_language_chosen'`).Scan(&n); err != nil || n != 1 {
		t.Fatalf("unchanged audited again: %v %d", err, n)
	}
	// The sign-in code now comes in the client's language.
	e.do("POST", "/auth/start", map[string]string{"email": "ana@acme.ch"}, nil, "")
	if e.auth.language != "it" {
		t.Fatalf("code language: %q", e.auth.language)
	}
}

// Each login has its own: the same address's other client, and other clients, are untouched.
func TestPreferencesStayWithTheirLogin(t *testing.T) {
	e := newEnv(t)
	c, csrf := e.signIn("ana@acme.ch")
	e.do("PUT", "/preferences", map[string]any{"portal_language": "fr", "email_language": "fr"}, c, csrf)
	res, _ := e.do("POST", "/session/client", map[string]string{"client_id": "cli_2"}, c, csrf)
	c2 := sessionCookie_(res)
	if _, out := e.do("GET", "/preferences", nil, c2, ""); out["portal_language"] != nil || out["email_language"] != "de" {
		t.Fatalf("other client of the address: %v", out)
	}
	bob, _ := e.signIn("bob@beta.ch")
	if _, out := e.do("GET", "/preferences", nil, bob, ""); out["portal_language"] != nil || out["email_language"] != "de" {
		t.Fatalf("other login: %v", out)
	}
	for _, id := range []string{"cli_2", "cli_3"} {
		if cl, err := e.store.Q.Client(context.Background(), "wsp_a", id); err != nil || cl.Language != nil {
			t.Fatalf("%s: %v %v", id, err, cl.Language)
		}
	}
}

func TestPreferencesValidation(t *testing.T) {
	e := newEnv(t)
	c, csrf := e.signIn("ana@acme.ch")
	for name, body := range map[string]map[string]any{
		"unknown portal language":   {"portal_language": "pl"},
		"portal language not text":  {"portal_language": 3},
		"email not in client email": {"email_language": "nl"},
		"email cleared":             {"email_language": nil},
	} {
		res, out := e.do("PUT", "/preferences", body, c, csrf)
		if res.StatusCode != 422 {
			t.Fatalf("%s: %d %v", name, res.StatusCode, out)
		}
	}
	if res, _ := e.do("PUT", "/preferences", map[string]any{"portal_language": "de"}, c, ""); res.StatusCode != 403 {
		t.Fatalf("csrf: %d", res.StatusCode)
	}
	if _, out := e.do("GET", "/preferences", nil, c, ""); out["portal_language"] != nil {
		t.Fatalf("nothing saved: %v", out)
	}
}

// A participant keeps their own interface language; the client's language of emails is not theirs to read or change.
func TestPreferencesOfAParticipant(t *testing.T) {
	e := newEnv(t)
	e.participants()
	c, csrf := e.signIn("lorenzo@eurochem.ch")
	if res, out := e.do("PUT", "/preferences", map[string]any{"portal_language": "it"}, c, csrf); res.StatusCode != 200 ||
		out["portal_language"] != "it" || out["email_language"] != nil {
		t.Fatalf("participant: %d %v", res.StatusCode, out)
	}
	if res, _ := e.do("PUT", "/preferences", map[string]any{"email_language": "fr"}, c, csrf); res.StatusCode != 403 {
		t.Fatalf("participant email language: %d", res.StatusCode)
	}
	if cl, err := e.store.Q.Client(context.Background(), "wsp_a", "cli_1"); err != nil || cl.Language != nil {
		t.Fatalf("client language changed: %v %v", err, cl.Language)
	}
	ana, _ := e.signIn("ana@acme.ch")
	if _, out := e.do("GET", "/session", nil, ana, ""); out["language"] != "" {
		t.Fatalf("the company's own login keeps its own: %v", out["language"])
	}
}

// A member who changes the client's language takes over the choice; saving it unchanged keeps the client's.
func TestMemberLanguageChangeClearsTheClientsChoice(t *testing.T) {
	e := newEnv(t)
	c, csrf := e.signIn("ana@acme.ch")
	e.do("PUT", "/preferences", map[string]any{"email_language": "fr"}, c, csrf)
	ctx, now := context.Background(), time.Now()
	if _, err := e.store.Q.UpdateClient(ctx, "wsp_a", "cli_1", map[string]any{"language": "fr", "city": "Bern"}, now); err != nil {
		t.Fatal(err)
	}
	if cl, _ := e.store.Q.Client(ctx, "wsp_a", "cli_1"); cl.LanguageChosenAt == nil {
		t.Fatal("unchanged language lost the client's choice")
	}
	if _, err := e.store.Q.UpdateClient(ctx, "wsp_a", "cli_1", map[string]any{"language": "de"}, now); err != nil {
		t.Fatal(err)
	}
	if cl, _ := e.store.Q.Client(ctx, "wsp_a", "cli_1"); cl.LanguageChosenAt != nil || *cl.Language != "de" {
		t.Fatalf("member's change: %v %v", cl.LanguageChosenAt, *cl.Language)
	}
}
