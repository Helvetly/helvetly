package heidi

import (
	"context"
	"encoding/json"
	"net/url"
	"strings"
	"testing"

	"helvetly.com/api/internal/store"
)

var owner = store.Session{Role: "owner"}

func TestPageHrefIsTheAllowlist(t *testing.T) {
	member := store.Session{Role: "member", Scopes: []string{"read:invoices"}}
	tests := []struct {
		sess  store.Session
		path  string
		query string
		want  string // "" = refused
	}{
		{owner, "/invoices", "status=overdue&kind=invoice", "/invoices?kind=invoice&status=overdue"},
		{owner, "/invoices", "id=inv_1", "/invoices?id=inv_1"},
		{owner, "/invoices", "redirect=https://evil.test", ""},
		{owner, "/invoices", "q=" + strings.Repeat("x", 201), ""},
		{owner, "/nowhere", "", ""},
		{owner, "https://evil.test", "", ""},
		{member, "/invoices", "status=paid", "/invoices?status=paid"},
		{member, "/invoices", "compose=new", ""}, // a form needs write
		{member, "/clients", "", ""},
		{member, "/settings/approvals", "", ""},
		{owner, "/settings/approvals", "", "/settings/approvals"},
		{member, "/account", "", "/account"},
	}
	for _, tc := range tests {
		query, _ := url.ParseQuery(tc.query)
		got, ok := pageHref(tc.sess, tc.path, query)
		if got != tc.want || ok != (tc.want != "") {
			t.Errorf("%s?%s: %q %v, want %q", tc.path, tc.query, got, ok, tc.want)
		}
	}
}

// The model chooses client_action from the catalogue and fills it as a tool call; what it returns is checked again.
func TestModelChosenClientActionIsValidated(t *testing.T) {
	tests := []struct {
		reply, want string // want: the action's JSON fragment; "" = no action
	}{
		{`{"action":"open_page","page":"/invoices","query":"id=inv_20","label":"Open 2026/IN/020","language":"","theme":"","answer":"Opens the invoice."}`, `"href":"/invoices?id=inv_20"`},
		{`{"action":"open_page","page":"/invoices","query":"next=https://evil.test","label":"Open","language":"","theme":"","answer":"Opens it."}`, ""},
		{`{"action":"open_page","page":"/admin","query":"","label":"Open","language":"","theme":"","answer":"Opens it."}`, ""},
		{`{"action":"set_language","page":"","query":"","label":"Deutsch","language":"de","theme":"","answer":"Switches to German."}`, `"id":"set_language"`},
		{`{"action":"set_theme","page":"","query":"","label":"Dark","language":"","theme":"dark","answer":"Dark theme."}`, `"value":"dark"`},
		{`{"action":"none","page":"","query":"","label":"","language":"","theme":"","answer":"Use Settings → Account."}`, ""},
	}
	for i, tc := range tests {
		s, mux, p, _ := modelFixture(t)
		s.SetAPI((&apiCalls{}).handler(hanaInvoices))
		p.scope = func(r ProviderRequest) (ProviderReply, error) {
			zero := int64(0)
			if !strings.Contains(r.Instructions, "- client_action: ") {
				t.Error("the catalogue has no client action")
			}
			return ProviderReply{Text: `{"in_scope":true,"reason":"ui","operation":"client_action","read_file":false,"file_names":[],"language":"en"}`, Tokens: &zero}, nil
		}
		var step ProviderRequest
		p.answer = func(_ context.Context, r ProviderRequest) (ProviderReply, error) {
			one := int64(1)
			step = r
			return ProviderReply{Text: tc.reply, Tokens: &one}, nil
		}
		w := chat(t, mux, "ui"+string(rune('a'+i)), "could you bring up that invoice 2026/IN/020 for me")
		body := w.Body.String()
		if w.Code != 200 || step.Schema == nil || step.Schema.Name != "heidi_client_action" {
			t.Fatalf("%d %s", w.Code, body)
		}
		var answer string
		_ = json.Unmarshal([]byte(tc.reply), &struct{ Answer *string }{&answer})
		if !strings.Contains(body, answer) || (tc.want == "") == strings.Contains(body, `"type":"actions"`) || (tc.want != "" && !strings.Contains(body, tc.want)) {
			t.Fatalf("%s:\n%s", tc.reply, body)
		}
	}
}
