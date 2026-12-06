package auth

import (
	"bytes"
	"context"
	"crypto/rand"
	"errors"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"helvetly.com/api/internal/store"
)

func TestRegistrationWithPrivateSchema(t *testing.T) {
	ctx := t.Context()
	base := os.Getenv("HELVETLY_TEST_DATABASE_URL")
	if base == "" {
		base = "postgres://helvetly:helvetly@localhost:5433/helvetly?sslmode=disable"
	}
	admin, err := pgxpool.New(ctx, base)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(admin.Close)
	schema := "test_" + strings.ToLower(rand.Text())
	if _, err := admin.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if _, err := admin.Exec(cleanup, "DROP SCHEMA "+schema+" CASCADE"); err != nil {
			t.Errorf("remove test schema: %v", err)
		}
	})
	dsn, err := url.Parse(base)
	if err != nil {
		t.Fatal(err)
	}
	params := dsn.Query()
	params.Set("search_path", schema)
	dsn.RawQuery = params.Encode()
	st, err := store.OpenPrivate(ctx, dsn.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(st.Close)
	raw, err := pgxpool.New(ctx, dsn.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(raw.Close)
	e := authEnv(t, st, raw)

	request, err := http.NewRequestWithContext(ctx, http.MethodGet, e.srv.URL+"/api/v1/session", nil)
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Authorization", "Bearer hvt_test")
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusForbidden {
		t.Fatalf("API token unsupported in the private preview: got %d", response.StatusCode)
	}

	e.do(e.newBrowser(), http.MethodPost, "/api/v1/auth/login-link", map[string]string{"token": "unused"}, http.StatusNotFound, nil)

	owner := e.emailSignIn("private-owner@example.com")
	session := e.session(owner)
	if session.PrivatePreview == nil || !*session.PrivatePreview {
		t.Fatal("compact session must report private_preview=true")
	}
	if session.Role != "owner" || session.Onboarded {
		t.Fatalf("first session: %+v", session)
	}
	if required, err := st.PrivateDocumentUploadsRequired(ctx, session.Workspace.ID); err != nil || !required {
		t.Fatalf("private uploads required=%t: %v", required, err)
	}
	e.do(owner, http.MethodPost, "/api/v1/session/onboarded", onboardingAcceptance(e, owner), http.StatusNoContent, nil)
	if !e.session(owner).Onboarded {
		t.Fatal("workspace onboarding did not finish")
	}
	reopened, err := store.OpenPrivate(ctx, dsn.String())
	if err != nil {
		t.Fatal(err)
	}
	reopened.Close()
	if standard, err := store.Open(ctx, dsn.String()); err == nil {
		standard.Close()
		t.Fatal("standard migration accepted a private schema")
	}

	key := newSoftKey(t)
	var challenge challengeOut
	e.do(owner, http.MethodPost, "/api/v1/account/passkeys/start", map[string]any{}, http.StatusOK, &challenge)
	e.do(owner, http.MethodPost, "/api/v1/account/passkeys/finish", map[string]any{
		"challenge_id": challenge.ID, "name": "Private preview", "response": key.create(challenge.Options),
	}, http.StatusCreated, nil)
	passkey := e.passkeySignIn(key, 1, key.key, http.StatusCreated, nil)
	if got := e.session(passkey); got.User.ID != session.User.ID || got.Workspace.ID != session.Workspace.ID {
		t.Fatalf("passkey selected another account or workspace: %+v", got)
	}
	provider, err := e.svc.googleProvider(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(provider.oauth.Scopes, []string{"openid", "email"}) {
		t.Fatalf("compact Google login requested unexpected scopes: %v", provider.oauth.Scopes)
	}
	identity := fakeIdentity{Sub: "private-google", Email: "google@example.com", Name: "Google owner"}
	google := e.mustGoogleSignIn(identity, "")
	recipient := e.session(google)
	if recipient.Role != "owner" || recipient.Workspace.ID == session.Workspace.ID {
		t.Fatalf("Google registration selected wrong workspace: %+v", recipient)
	}

	e.do(google, http.MethodPatch, "/api/v1/account", map[string]string{"name": "Private name"}, http.StatusNotFound, nil)
	// Even a provider returning profile claims on later logins cannot write them.
	e.mustGoogleSignIn(identity, "")
	var name, avatar string
	if err := raw.QueryRow(ctx, `SELECT name, avatar_url FROM users WHERE id=$1`, recipient.User.ID).Scan(&name, &avatar); err != nil || name != "" || avatar != "" {
		t.Fatalf("compact account retained a plaintext profile: %v", err)
	}

	var tables int
	if err := raw.QueryRow(ctx, `SELECT count(*) FROM pg_tables WHERE schemaname=current_schema()`).Scan(&tables); err != nil || tables != 15 {
		t.Fatalf("private schema tables=%d: %v", tables, err)
	}
	var hasLoginLinks bool
	if err := raw.QueryRow(ctx, `SELECT to_regclass('login_links') IS NOT NULL`).Scan(&hasLoginLinks); err != nil || hasLoginLinks {
		t.Fatalf("private schema retains the operator login-link table: %v", err)
	}
	const record, revision = "00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"
	envelope := bytes.Repeat([]byte{2}, 4427)
	if ok, err := st.AddPrivateRevision(ctx, session.Workspace.ID, session.User.ID, record, revision, envelope, "expenses"); err != nil || !ok {
		t.Fatalf("write private revision: %t, %v", ok, err)
	}
	got, err := st.PrivateRevision(ctx, session.Workspace.ID, session.User.ID, record, revision, []string{"expenses"})
	if err != nil || !bytes.Equal(got, envelope) {
		t.Fatalf("read private revision: %v", err)
	}

	workspace, user := session.Workspace.ID, session.User.ID
	grant := bytes.Repeat([]byte{2}, 6432)
	if ok, err := st.GrantPrivateRevision(ctx, workspace, user, record, revision, recipient.User.ID, "expenses", grant); err != nil || ok {
		t.Fatalf("grant to a non-member: %t, %v", ok, err)
	}
	if err := st.AddMember(ctx, workspace, recipient.User.ID, "member", e.clock.now()); err != nil {
		t.Fatal(err)
	}
	if ok, err := st.GrantPrivateRevision(ctx, workspace, user, record, revision, recipient.User.ID, "expenses", grant); err != nil || !ok {
		t.Fatalf("grant to a member: %t, %v", ok, err)
	}
	got, err = st.GrantedPrivateRevision(ctx, workspace, recipient.User.ID, record, revision, "expenses")
	if err != nil || !bytes.Equal(got, bytes.Join([][]byte{grant, envelope}, nil)) {
		t.Fatalf("read encrypted grant: %v", err)
	}
	if _, err := raw.Exec(ctx, "DELETE FROM workspace_members WHERE workspace_id=$1 AND user_id=$2", workspace, recipient.User.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := st.GrantedPrivateRevision(ctx, workspace, recipient.User.ID, record, revision, "expenses"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("departed member retained the grant: %v", err)
	}
}
