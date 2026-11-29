package billing_test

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
	"regexp"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/billing"
	"helvetly.com/api/internal/billing/billingtest"
	"helvetly.com/api/internal/clients"
	"helvetly.com/api/internal/config"
	"helvetly.com/api/internal/mcp"
	"helvetly.com/api/internal/openapi"
	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/store/storetest"
)

// requiredPlan is the offer's access matrix for the gated features: the cheapest plan with each.
var requiredPlan = map[string]string{
	store.FeatureHeidi: billing.Pro, store.FeatureDocumentTemplates: billing.Pro, store.FeatureSimpleSignatures: billing.Pro,
	store.FeatureVATReturns: billing.Pro, store.FeatureInvoiceCorrections: billing.Pro, store.FeatureExpenses: billing.Basic,
	store.FeatureLedgerExports: billing.Pro, store.FeatureDataExport: billing.Pro, store.FeatureAutomations: billing.Pro,
	store.FeatureInvoiceReminders: billing.Pro, store.FeatureInvoiceInstalments: billing.Pro,
	store.FeatureEngagementAutomation: billing.Pro, store.FeatureClientPortal: billing.Business,
	store.FeatureCustomPortalDomain: billing.Business,
	store.FeatureEInvoiceXML:        billing.Business,
}

var rank = map[string]int{billing.Basic: 0, billing.Pro: 1, billing.Business: 2}

type caller struct{ workspace, cookie, csrf, token string }

// newGateEnv serves the guard as main does (MCP tool calls go back through it) in front of handlers that answer 2xx,
// so a 2xx means the request got past the plan.
func newGateEnv(t *testing.T) (*store.Store, *httptest.Server, func(plan string) caller) {
	t.Helper()
	t.Parallel()
	st, raw := storetest.New(t)
	cfg := config.Config{PublicURL: "https://helvetly.example.com", SecretKey: bytes.Repeat([]byte{7}, 32), SessionTTL: time.Hour,
		Stripe: config.Stripe{SecretKey: "sk_test_x"}}
	discard := slog.New(slog.NewTextHandler(io.Discard, nil))
	a, err := auth.New(cfg, st, discard)
	if err != nil {
		t.Fatal(err)
	}
	a.BearerRoutes = openapi.BearerRoutes("POST /api/mcp")
	billingtest.Wire(t, st)
	svc, err := billing.New(context.Background(), st, a, cfg, discard) // the guard reads the session; the gate is the same
	if err != nil {
		t.Fatal(err)
	}
	a.TokenResources = []string{"clients"}
	a.APIRate = svc.APIRate
	mux := http.NewServeMux()
	a.Register(mux)
	clientRoutes := http.NewServeMux()
	clients.New(st, a, nil, discard).Register(clientRoutes)
	mux.Handle("GET /api/v1/clients", clientRoutes)
	mux.Handle("POST /api/v1/clients", clientRoutes)
	m := mcp.New(a, openapi.Operations)
	m.Register(mux)
	mux.HandleFunc("POST /api/v1/", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusCreated) })
	for _, method := range []string{"GET", "PATCH", "PUT", "DELETE"} {
		mux.HandleFunc(method+" /api/v1/", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) })
	}
	guarded := svc.Guard(mux)
	m.SetAPI(guarded)
	srv := httptest.NewServer(guarded)
	t.Cleanup(srv.Close)
	ctx := context.Background()
	return st, srv, func(plan string) caller {
		t.Helper()
		ws, now := auth.NewID("wsp"), time.Now()
		u := store.User{ID: auth.NewID("usr"), Email: strings.ToLower(rand.Text()) + "@example.com", Name: "Anna"}
		c := caller{workspace: ws, cookie: rand.Text(), csrf: rand.Text(), token: "hvt_" + rand.Text()}
		cookie, token := sha256.Sum256([]byte(c.cookie)), sha256.Sum256([]byte(c.token))
		for _, err := range []error{
			st.CreateWorkspace(ctx, store.Workspace{ID: ws, Name: "Acme"}, "UTC", now),
			st.CreateUser(ctx, u, now),
			st.AddMember(ctx, ws, u.ID, "owner", now),
			st.CreateSession(ctx, auth.NewID("ses"), hex.EncodeToString(cookie[:]), c.csrf, u.ID, ws, now, now.Add(time.Hour)),
		} {
			if err != nil {
				t.Fatal(err)
			}
		}
		if _, err := raw.Exec(ctx, `INSERT INTO api_tokens (id, user_id, workspace_id, name, scopes, token_hash, prefix, created_at)
			VALUES ($1, $2, $3, 'ci', '{read:*,write:*}', $4, $5, now())`, auth.NewID("tok"), u.ID, ws, hex.EncodeToString(token[:]), c.token[:8]); err != nil {
			t.Fatal(err)
		}
		if plan != "" {
			billingtest.On(t, st, ws, plan)
		}
		return c
	}
}

func call(t *testing.T, srv *httptest.Server, c caller, bearer bool, method, path string, body any) (int, map[string]any) {
	t.Helper()
	raw, _ := json.Marshal(body)
	req, _ := http.NewRequest(method, srv.URL+path, bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	if bearer {
		req.Header.Set("Authorization", "Bearer "+c.token)
	} else {
		req.AddCookie(&http.Cookie{Name: "helvetly_session", Value: c.cookie})
		req.Header.Set("X-CSRF-Token", c.csrf)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(res.Body).Decode(&out)
	return res.StatusCode, out
}

var pathParam = regexp.MustCompile(`\{[a-z_]+\}`)

// TestGatedRoutesByPlan: every gated route on Basic, Pro and Business, through a browser session and, where the public
// catalogue has the operation, an API token. A plan without the feature answers 403 feature_not_in_plan naming the
// cheapest plan with it (the offer's matrix); one with it gets past the guard. API tokens keep 402 plan_required.
func TestGatedRoutesByPlan(t *testing.T) {
	_, srv, workspace := newGateEnv(t)
	public := map[string]bool{}
	for _, op := range openapi.Operations {
		public[op.Method+" "+op.Path] = true
	}
	refused := map[bool]int{} // by bearer
	for _, plan := range []string{billing.Basic, billing.Pro, billing.Business} {
		c := workspace(plan)
		for pattern, feature := range billing.GatedRoutes() {
			if feature == billing.APIAccess {
				continue
			}
			need, ok := requiredPlan[string(feature)]
			if !ok {
				t.Fatalf("%s: gated by %s, which the matrix does not list", pattern, feature)
			}
			method, path, _ := strings.Cut(pattern, " ")
			path = pathParam.ReplaceAllString(path, "x1")
			for _, bearer := range []bool{false, true} {
				if bearer && !public[pattern] {
					continue
				}
				code, body := call(t, srv, c, bearer, method, path, map[string]any{})
				if rank[plan] >= rank[need] {
					if code >= 400 {
						t.Errorf("%s on %s (bearer %v): %d %v", pattern, plan, bearer, code, body)
					}
					continue
				}
				refused[bearer]++
				e, _ := body["error"].(map[string]any)
				d, _ := e["details"].(map[string]any)
				if code != http.StatusForbidden || e["code"] != "feature_not_in_plan" || d["feature"] != string(feature) ||
					d["plan"] != plan || d["required_plan"] != need {
					t.Errorf("%s on %s (bearer %v): %d %v", pattern, plan, bearer, code, body)
				}
			}
		}
	}
	// Basic and Pro together refuse every gated route once at least; the token reaches the public ones.
	aboveBasic := 0
	for _, feature := range billing.GatedRoutes() {
		if feature != billing.APIAccess && rank[requiredPlan[string(feature)]] > rank[billing.Basic] {
			aboveBasic++
		}
	}
	if refused[false] < aboveBasic || refused[true] < 15 {
		t.Fatalf("refusals: session %d, token %d of %d routes", refused[false], refused[true], len(billing.GatedRoutes()))
	}
	// Free and Basic cannot open the ledger.
	none := workspace("")
	if code, body := call(t, srv, none, false, http.MethodGet, "/api/v1/ledger", nil); code != http.StatusForbidden {
		t.Fatalf("no plan: %d %v", code, body)
	}

}

func TestBasicPersonalAPITokenAndDowngrade(t *testing.T) {
	st, srv, workspace := newGateEnv(t)
	basic := workspace(billing.Basic)
	input := map[string]any{"name": "Client integration", "scopes": []string{"write:clients"}}
	code, body := call(t, srv, basic, false, http.MethodPost, "/api/v1/account/tokens", input)
	data, _ := body["data"].(map[string]any)
	token, _ := data["token"].(string)
	if code != http.StatusCreated || !strings.HasPrefix(token, "hvt_") {
		t.Fatalf("create token on Basic: HTTP %d, code %v", code, body["error"])
	}
	basic.token = token

	const name = "Shared REST and MCP client"
	code, body = call(t, srv, basic, true, http.MethodPost, "/api/v1/clients", map[string]any{"name": name})
	if code != http.StatusCreated {
		t.Fatalf("REST create with Basic token: %d %v", code, body)
	}

	assertReads := func(plan string) {
		t.Helper()
		code, body := call(t, srv, basic, true, http.MethodGet, "/api/v1/clients", nil)
		list, _ := body["data"].([]any)
		var first map[string]any
		if len(list) != 0 {
			first, _ = list[0].(map[string]any)
		}
		if code != http.StatusOK || len(list) != 1 || first["name"] != name {
			t.Fatalf("REST list on %s: %d %v", plan, code, body)
		}
		result := mcpCall(t, srv, basic, http.MethodGet, "/api/v1/clients")
		if result["isError"] == true || !strings.Contains(textOf(result), name) {
			t.Fatalf("MCP list on %s: %v", plan, result)
		}
	}
	assertReads(billing.Basic)

	ctx, now := t.Context(), time.Now()
	if err := st.ApplySubscription(ctx, basic.workspace, "cus_"+basic.workspace, store.Subscription{
		ID: "sub_" + basic.workspace, Status: "canceled", Plan: billing.Basic, Interval: "month", PlanExpiresAt: &now,
	}, now); err != nil {
		t.Fatal(err)
	}
	for _, c := range []caller{basic, workspace("")} {
		code, body := call(t, srv, c, false, http.MethodPost, "/api/v1/account/tokens", input)
		failure, _ := body["error"].(map[string]any)
		details, _ := failure["details"].(map[string]any)
		if code != http.StatusPaymentRequired || failure["code"] != "plan_required" || details["required_plan"] != billing.Basic {
			t.Errorf("create token on Free: HTTP %d, %v", code, failure)
		}
	}
	assertReads(billing.Free)
}

// TestGatesFollowTheWorkspace: one person in a Basic and a Business workspace gets each workspace's answer, through
// the session, the API token and an MCP tool call; the readers of what Basic already has are never gated.
func TestGatesFollowTheWorkspace(t *testing.T) {
	_, srv, workspace := newGateEnv(t)
	basic, business := workspace(billing.Basic), workspace(billing.Business)
	for _, c := range []caller{basic, business} {
		want := http.StatusOK
		if c == basic {
			want = http.StatusForbidden
		}
		if code, _ := call(t, srv, c, true, http.MethodGet, "/api/v1/vat-return", nil); code != want {
			t.Errorf("VAT return through a token: %d, want %d", code, want)
		}
		got := mcpCall(t, srv, c, http.MethodGet, "/api/v1/vat-return")
		if isError, _ := got["isError"].(bool); isError != (c == basic) {
			t.Errorf("VAT return through MCP: %v", got)
		}
		if c == basic && !strings.Contains(textOf(got), "feature_not_in_plan") {
			t.Errorf("MCP refusal: %v", got)
		}
	}
	for _, path := range []string{"/api/v1/expenses", "/api/v1/signatures", "/api/v1/templates", "/api/v1/heidi/conversations",
		"/api/v1/invoices/x1/transmissions", "/api/v1/expenses/x1/receipts/x2"} {
		if code, body := call(t, srv, basic, false, http.MethodGet, path, nil); code != http.StatusOK {
			t.Errorf("GET %s on Basic: %d %v", path, code, body)
		}
	}
	for _, path := range []string{"/api/v1/expenses/x1", "/api/v1/templates/x1", "/api/v1/documents/x1/shares"} {
		if code, body := call(t, srv, basic, false, http.MethodDelete, path, nil); code != http.StatusOK {
			t.Errorf("DELETE %s on Basic: %d %v", path, code, body)
		}
	}
}

func mcpCall(t *testing.T, srv *httptest.Server, c caller, method, path string) map[string]any {
	t.Helper()
	name := ""
	for _, op := range openapi.Operations {
		if op.Method == method && op.Path == path {
			name = op.ID
		}
	}
	if name == "" {
		t.Fatalf("no operation %s %s", method, path)
	}
	args := map[string]any{"body": map[string]any{}}
	if method == http.MethodGet { // a read takes no body
		args = map[string]any{}
	}
	code, body := call(t, srv, c, true, http.MethodPost, "/api/mcp", map[string]any{"jsonrpc": "2.0", "id": 1,
		"method": "tools/call", "params": map[string]any{"name": name, "arguments": args}})
	result, _ := body["result"].(map[string]any)
	if code != http.StatusOK || result == nil {
		t.Fatalf("mcp %s: %d %v", name, code, body)
	}
	return result
}

func textOf(result map[string]any) string {
	content, _ := result["content"].([]any)
	if len(content) == 0 {
		return ""
	}
	first, _ := content[0].(map[string]any)
	text, _ := first["text"].(string)
	return text
}
