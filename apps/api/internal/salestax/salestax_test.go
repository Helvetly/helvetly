package salestax_test

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/config"
	"helvetly.com/api/internal/salestax"
	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/store/storetest"
)

type fakeStripe struct {
	mu        sync.Mutex
	created   int
	submitted bool
}

func (f *fakeStripe) CreateAccount(context.Context, string, string, string, string) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.created++
	return "acct_" + rand.Text()[:8], nil
}
func (f *fakeStripe) OnboardingLink(_ context.Context, account, returnURL, _ string) (string, error) {
	return "https://connect.stripe.test/" + account + "?return=" + returnURL, nil
}
func (f *fakeStripe) Account(context.Context, string) (salestax.AccountState, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return salestax.AccountState{DetailsSubmitted: f.submitted, TaxActive: f.submitted}, nil
}
func (f *fakeStripe) AccountSession(context.Context, string) (string, error) {
	return "accs_secret", nil
}
func (f *fakeStripe) Calculate(context.Context, string, salestax.Input, string) (store.SalesTax, error) {
	return store.SalesTax{}, nil
}
func (f *fakeStripe) RecordTransaction(context.Context, string, string, string, string) (string, error) {
	return "", nil
}
func (f *fakeStripe) Reverse(context.Context, string, string, string, bool, store.Money, string) (string, error) {
	return "", nil
}

type env struct {
	t   *testing.T
	st  *store.Store
	srv *httptest.Server
	svc *salestax.Service
}

func newEnv(t *testing.T, stripe salestax.Stripe) *env {
	t.Parallel()
	st, _ := storetest.New(t)
	discard := slog.New(slog.NewTextHandler(io.Discard, nil))
	a, err := auth.New(config.Config{PublicURL: "https://helvetly.example.com", SecretKey: bytes.Repeat([]byte{7}, 32), SessionTTL: time.Hour}, st, discard)
	if err != nil {
		t.Fatal(err)
	}
	svc := salestax.New(st, a, stripe, "https://helvetly.example.com", "pk_test_x", discard)
	mux := http.NewServeMux()
	svc.Register(mux)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return &env{t: t, st: st, srv: srv, svc: svc}
}

type browser struct{ token, csrf, workspace string }

func (e *env) workspace(country string) *browser {
	e.t.Helper()
	ctx, now := context.Background(), time.Now()
	ws := auth.NewID("wsp")
	if err := e.st.CreateWorkspace(ctx, store.Workspace{ID: ws, Name: "Acme"}, "America/Los_Angeles", now); err != nil {
		e.t.Fatal(err)
	}
	if err := e.st.PutInvoiceSettings(ctx, ws, map[string]any{"seller": map[string]any{"country": country}}, now); err != nil {
		e.t.Fatal(err)
	}
	return e.join(ws, "owner")
}

func (e *env) join(ws, role string) *browser {
	e.t.Helper()
	ctx, now := context.Background(), time.Now()
	u := store.User{ID: auth.NewID("usr"), Email: strings.ToLower(rand.Text()) + "@example.com", Name: "Anna"}
	b := &browser{token: rand.Text(), csrf: rand.Text(), workspace: ws}
	sum := sha256.Sum256([]byte(b.token))
	for _, err := range []error{e.st.CreateUser(ctx, u, now), e.st.AddMember(ctx, ws, u.ID, role, now),
		e.st.CreateSession(ctx, auth.NewID("ses"), hex.EncodeToString(sum[:]), b.csrf, u.ID, ws, now, now.Add(time.Hour))} {
		if err != nil {
			e.t.Fatal(err)
		}
	}
	return b
}

func (e *env) do(b *browser, method, path string, want int) map[string]any {
	e.t.Helper()
	req, err := http.NewRequest(method, e.srv.URL+path, nil)
	if err != nil {
		e.t.Fatal(err)
	}
	req.AddCookie(&http.Cookie{Name: "helvetly_session", Value: b.token})
	req.Header.Set("X-CSRF-Token", b.csrf)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	if res.StatusCode != want {
		e.t.Fatalf("%s %s: %d, want %d: %s", method, path, res.StatusCode, want, raw)
	}
	out := map[string]any{}
	_ = json.Unmarshal(raw, &out)
	if data, ok := out["data"].(map[string]any); ok {
		return data
	}
	return out
}

func (e *env) events(ws, kind string) int {
	e.t.Helper()
	entries, err := e.st.AuditEntries(context.Background(), ws, store.AuditFilter{}, 100)
	if err != nil {
		e.t.Fatal(err)
	}
	n := 0
	for _, en := range entries {
		if en.Kind == kind {
			n++
		}
	}
	return n
}

const path = "/api/v1/workspace/sales-tax"

func TestOnlyUSSellers(t *testing.T) {
	e := newEnv(t, &fakeStripe{})
	b := e.workspace("CH")
	if got := e.do(b, "GET", path, http.StatusOK); got["available"] != false || got["status"] != "not_connected" {
		t.Fatalf("a Swiss workspace: %v", got)
	}
	if got := e.do(b, "POST", path+"/connect", http.StatusConflict); got["error"].(map[string]any)["code"] != "sales_tax_unavailable" {
		t.Fatalf("connect: %v", got)
	}
}

func TestWithoutStripe(t *testing.T) {
	e := newEnv(t, nil)
	b := e.workspace("US")
	if got := e.do(b, "GET", path, http.StatusOK); got["available"] != false {
		t.Fatalf("no Stripe: %v", got)
	}
	e.do(b, "POST", path+"/connect", http.StatusServiceUnavailable)
}

func TestConnectOnboardDisconnect(t *testing.T) {
	stripe := &fakeStripe{}
	e := newEnv(t, stripe)
	b := e.workspace("US")
	if got := e.do(b, "GET", path, http.StatusOK); got["available"] != true || got["status"] != "not_connected" {
		t.Fatalf("before: %v", got)
	}
	member := e.join(b.workspace, "member")
	e.do(member, "POST", path+"/connect", http.StatusForbidden)

	link := e.do(b, "POST", path+"/connect", http.StatusOK)["url"].(string)
	if !strings.Contains(link, "return=https://helvetly.example.com/settings/company?sales_tax=return#sales-tax") {
		t.Fatalf("link: %s", link)
	}
	e.do(b, "POST", path+"/connect", http.StatusOK) // a second click continues onboarding of the same account
	got := e.do(b, "GET", path, http.StatusOK)
	if stripe.created != 1 || got["status"] != "onboarding" || got["tax_active"] != false || got["publishable_key"] != "pk_test_x" {
		t.Fatalf("onboarding: %v, %d accounts", got, stripe.created)
	}
	if e.events(b.workspace, "sales_tax.connected") != 1 {
		t.Fatal("connect not audited once")
	}

	stripe.submitted = true // Stripe's account.updated after onboarding
	acc, err := e.st.WorkspaceStripeAccount(context.Background(), b.workspace)
	if err != nil {
		t.Fatal(err)
	}
	if err := e.svc.AccountUpdated(context.Background(), acc.AccountID); err != nil {
		t.Fatal(err)
	}
	if acc, _ = e.st.WorkspaceStripeAccount(context.Background(), b.workspace); !acc.DetailsSubmitted {
		t.Fatal("account.updated not applied")
	}
	if got := e.do(b, "GET", path, http.StatusOK); got["status"] != "connected" || got["tax_active"] != true || got["account_id"] != acc.AccountID {
		t.Fatalf("connected: %v", got)
	}
	if got := e.do(b, "POST", path+"/session", http.StatusOK); got["client_secret"] != "accs_secret" {
		t.Fatalf("session: %v", got)
	}

	e.do(member, "DELETE", path, http.StatusForbidden)
	e.do(b, "DELETE", path, http.StatusNoContent)
	e.do(b, "DELETE", path, http.StatusNoContent)
	if got := e.do(b, "GET", path, http.StatusOK); got["status"] != "not_connected" || e.events(b.workspace, "sales_tax.disconnected") != 1 {
		t.Fatalf("after disconnect: %v", got)
	}
	e.do(b, "POST", path+"/session", http.StatusNotFound)
}
