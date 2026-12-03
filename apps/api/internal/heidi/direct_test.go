package heidi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

// apiCalls is a fake platform API that records every request and fails the test on a write it did not expect.
type apiCalls struct {
	mu     sync.Mutex
	writes []string
}

func (a *apiCalls) wrote() []string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return slices.Clone(a.writes)
}

func (a *apiCalls) handler(reads func(w http.ResponseWriter, r *http.Request) bool) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			a.mu.Lock()
			a.writes = append(a.writes, r.Method+" "+r.URL.Path)
			a.mu.Unlock()
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if plannerSettings(w, r) || reads(w, r) {
			return
		}
		auth.WriteJSON(w, 200, map[string]any{"data": []any{}, "meta": map[string]int{"total": 0}})
	})
}

func hanaInvoices(w http.ResponseWriter, r *http.Request) bool {
	q := r.URL.Query()
	switch {
	case r.URL.Path == "/api/v1/clients" && q.Get("search") == "Hana Janekova":
		auth.WriteJSON(w, 200, map[string]any{"data": []any{map[string]string{"id": "cli_hana", "name": "Hana Janekova"}}, "meta": map[string]int{"total": 1}})
	case r.URL.Path == "/api/v1/invoices" && q.Get("client_id") == "cli_hana":
		auth.WriteJSON(w, 200, map[string]any{"data": []any{
			map[string]string{"id": "inv_20", "number": "2026/IN/020", "issue_date": "2026-03-02", "total": "1611.60", "currency": "CHF"},
			map[string]string{"id": "inv_07", "number": "2025/IN/007", "issue_date": "2025-09-01", "total": "480.00", "currency": "CHF"},
		}, "meta": map[string]int{"total": 2}})
	case r.URL.Path == "/api/v1/invoices/inv_20":
		items := []any{}
		for i := range 6 {
			items = append(items, map[string]any{"seq": i + 1, "due_date": "2026-0" + string(rune('3'+i)) + "-01", "amount": "268.60", "effective": "268.60", "paid": "268.60", "open": "0.00", "status": "paid"})
		}
		auth.WriteJSON(w, 200, map[string]any{"data": map[string]any{"id": "inv_20", "number": "2026/IN/020", "client": map[string]string{"id": "cli_hana", "name": "Hana Janekova"},
			"currency": "CHF", "total": "1611.60", "amount_paid": "1611.60", "amount_refunded": "0.00", "status": "paid", "instalments": map[string]any{"interval": "monthly", "items": items}}})
	default:
		return false
	}
	return true
}

// The owner's question: advice on a client's own invoice. The model reads its way to the record (the client, her
// invoices, the latest one in full) before it answers, and gets the exact refund figure to quote; nothing is changed.
func TestRefundAdviceResolvesTheClientsLatestInvoiceFirst(t *testing.T) {
	s, mux, p, _ := modelFixture(t)
	calls := &apiCalls{}
	s.SetAPI(calls.handler(hanaInvoices))
	p.scope = func(ProviderRequest) (ProviderReply, error) {
		return structured(map[string]any{"in_scope": true, "operation": "list_clients", "language": "pl"})
	}
	var general int
	var final ProviderRequest
	p.answer = func(_ context.Context, r ProviderRequest) (ProviderReply, error) {
		switch {
		case r.Schema == nil:
			general++
			return ProviderReply{Text: "First find out whether the instalments were one invoice or several…", Tokens: new(int64(4))}, nil
		case strings.Contains(r.Instructions, "Prepare list_clients"):
			return structured(map[string]string{"arguments_json": `{"params":{"search":"Hana Janekova"}}`})
		case strings.Contains(r.Instructions, "Prepare list_invoices"):
			return structured(map[string]string{"arguments_json": `{"params":{"client_id":"cli_hana","sort":"-issue_date"}}`})
		case strings.Contains(r.Instructions, "Prepare get_invoice"):
			return structured(map[string]string{"arguments_json": `{"params":{"id":"inv_20"}}`})
		case !strings.Contains(r.Message, "cli_hana"):
			t.Errorf("the client was not read: %.300s", r.Message)
		case !strings.Contains(r.Message, "2026/IN/020"):
			return structured(map[string]string{"operation": "list_invoices"})
		case !strings.Contains(r.Message, `"interval":"monthly"`):
			return structured(map[string]string{"operation": "get_invoice"})
		}
		final = r
		return structured(map[string]string{"operation": "none", "answer": "Hana Janekova's latest invoice 2026/IN/020 (CHF 1'611.60) was paid in 6 instalments of CHF 268.60. Refunding the last 3 is CHF 805.80: create a credit note for CHF 805.80 on 2026/IN/020, then Record refund. Shall I prepare the credit note draft?"})
	}
	question := "Mam taką sytuację: mam fakturę dla Hana Janekova wygenerowaną jakiś czas temu. Zapłaciła wszystko w ratach, ale musiała przerwać kurs i muszę zwrócić część kwoty za ostatnie 3 raty. Co polecasz?"
	w := chat(t, mux, "refund", question)
	body := w.Body.String()
	if w.Code != 200 || general != 0 || !strings.Contains(body, "CHF 805.80") || !strings.Contains(body, "Shall I prepare") {
		t.Fatalf("%d general=%d %s", w.Code, general, body)
	}
	if !strings.Contains(final.Message, `"amount":"805.80","last":3`) || !strings.Contains(final.Instructions, "Never answer with branches") || !strings.Contains(final.Instructions, "offering to do the next step") {
		t.Errorf("the final answer lacks the exact figure or the direct-answer rules: %.400s", final.Message)
	}
	if strings.Contains(body, `"type":"confirmation"`) || len(calls.wrote()) != 0 {
		t.Fatalf("advice proposed or made a change: %v %s", calls.wrote(), body)
	}
}

func TestAddTailTotalsAreExactPerSchedule(t *testing.T) {
	raw := `{"data":{"instalments":{"interval":"monthly","items":[{"amount":"0.10","effective":"0.10","paid":"0.10"},{"amount":"0.20","effective":"0.20","paid":"0.00"},{"amount":"333.33","effective":"333.34","paid":"0.00"}]}}}`
	facts, err := workspaceFacts(store.Session{Role: "owner"}, "get_invoice", json.RawMessage(raw))
	if err != nil || !strings.Contains(string(facts), `"last_n_totals":[{"amount":"333.34","last":1,"paid":"0.00"},{"amount":"333.54","last":2,"paid":"0.00"},{"amount":"333.64","last":3,"paid":"0.10"}]`) {
		t.Fatal(string(facts), err)
	}
}

// writeHarness proposes one write through the planner and returns the confirmation shown.
func proposeWrite(t *testing.T, mux http.Handler, p *testProvider, conversation, operation, arguments string) Confirmation {
	t.Helper()
	p.scope = func(ProviderRequest) (ProviderReply, error) {
		return structured(map[string]any{"in_scope": true, "operation": operation})
	}
	p.answer = func(_ context.Context, r ProviderRequest) (ProviderReply, error) {
		return structured(map[string]string{"arguments_json": arguments, "review": "Review of " + operation, "confirm_label": operation})
	}
	return findConfirmation(t, chat(t, mux, conversation, "please "+operation))
}

func decide(mux http.Handler, conversation string, c Confirmation, approved bool, digest string) *httptest.ResponseRecorder {
	body, _ := json.Marshal(map[string]any{"conversation_id": conversation, "confirmation_id": c.ID, "approved": approved, "digest": digest})
	return call(mux, http.MethodPost, "/api/v1/heidi/chat/confirm", string(body), "application/json")
}

func TestDeleteClientConfirmationSaysExactlyWhatGoes(t *testing.T) {
	s, mux, p, _ := modelFixture(t)
	calls := &apiCalls{}
	s.SetAPI(calls.handler(func(w http.ResponseWriter, r *http.Request) bool {
		if r.URL.Path != "/api/v1/clients/cli_alba" {
			return false
		}
		auth.WriteJSON(w, 200, map[string]any{"data": map[string]any{"id": "cli_alba", "name": "Alba GmbH", "email": "office@alba.test"}})
		return true
	}))
	c := proposeWrite(t, mux, p, "delete", "delete_client", `{"params":{"id":"cli_alba"}}`)
	kinds := []string{}
	for _, e := range c.Effects {
		kinds = append(kinds, e.Kind+":"+e.Detail)
	}
	if c.Tone != "destructive" || c.Target != "Alba GmbH" || len(c.Changes) != 0 || c.Digest == "" ||
		!slices.Equal(kinds, []string{"delete:Alba GmbH", "portal_sign_out:", "sessions_cancelled:"}) {
		t.Fatalf("confirmation %+v", c)
	}
	// "Do it" in the chat is no approval: the pending confirmation must be answered.
	if w := chat(t, mux, "delete", "tak, zrób to"); w.Code != 409 || len(calls.wrote()) != 0 {
		t.Fatalf("follow-up: %d %v %s", w.Code, calls.wrote(), w.Body)
	}
	if w := decide(mux, "delete", c, true, ""); w.Code != 409 || len(calls.wrote()) != 0 {
		t.Fatalf("approval without the digest: %d %v", w.Code, calls.wrote())
	}
	if w := decide(mux, "delete", c, true, c.Digest); w.Code != 200 || !slices.Equal(calls.wrote(), []string{"DELETE /api/v1/clients/cli_alba"}) {
		t.Fatalf("approved: %d %v %s", w.Code, calls.wrote(), w.Body)
	}
}

func TestAChangedProposalNeedsANewConfirmation(t *testing.T) {
	s, mux, sess, _, raw := fixtureRaw(t)
	tokens := int64(4)
	p := &testProvider{input: 5, answer: func(context.Context, ProviderRequest) (ProviderReply, error) {
		return ProviderReply{Text: "", Tokens: &tokens}, nil
	}}
	s.provider = p
	grant(t, mux)
	calls := &apiCalls{}
	s.SetAPI(calls.handler(func(http.ResponseWriter, *http.Request) bool { return false }))
	c := proposeWrite(t, mux, p, "tamper", "update_client", `{"params":{"id":"cli_a"},"body":{"name":"Alba"}}`)
	if len(c.Changes) != 1 || c.Changes[0].Field != "name" || c.Changes[0].To != "Alba" {
		t.Fatalf("changes %+v", c.Changes)
	}
	// The stored operation is changed after it was shown (another client, another value): the shown digest no longer fits.
	if _, err := raw.Exec(context.Background(), `UPDATE heidi_confirmations SET payload = jsonb_set(payload, '{command,body}', '{"name":"Mallory"}') WHERE id = $1`, c.ID); err != nil {
		t.Fatal(err)
	}
	if w := decide(mux, "tamper", c, true, c.Digest); w.Code != 409 || !strings.Contains(w.Body.String(), "confirmation_changed") || len(calls.wrote()) != 0 {
		t.Fatalf("changed body approved: %d %v %s", w.Code, calls.wrote(), w.Body)
	}
	// Declining needs no digest and writes nothing.
	if w := decide(mux, "tamper", c, false, ""); w.Code != 200 || len(calls.wrote()) != 0 {
		t.Fatalf("decline: %d %s", w.Code, w.Body)
	}
	// An expired one is refused even with its digest.
	c = proposeWrite(t, mux, p, "late", "update_client", `{"params":{"id":"cli_a"},"body":{"name":"Alba"}}`)
	s.now = func() time.Time { return time.Now().Add(6 * time.Minute) }
	if w := decide(mux, "late", c, true, c.Digest); w.Code != 409 || len(calls.wrote()) != 0 {
		t.Fatalf("expired: %d %s", w.Code, w.Body)
	}
	_ = sess
}

// Every kind of write the planner can propose stops at a confirmation, and the dispatcher itself refuses a write
// that does not come from an approved confirmation.
func TestEveryWriteKindWaitsForConfirmation(t *testing.T) {
	for id, op := range workspaceOps {
		if op.Method != http.MethodGet && !op.Write {
			t.Errorf("%s changes data (%s) but is not marked as a write", id, op.Method)
		}
	}
	cases := []struct{ operation, arguments, effect string }{
		{"create_client", `{"body":{"name":"Alba"}}`, ""},
		{"update_client", `{"params":{"id":"cli_a"},"body":{"name":"Alba"}}`, ""},
		{"delete_client", `{"params":{"id":"cli_a"}}`, "delete"},
		{"archive_client", `{"params":{"id":"cli_a"}}`, ""},
		{"issue_invoice", `{"params":{"id":"inv_a"}}`, "number"},
		{"send_invoice", `{"params":{"id":"inv_a"},"body":{"to":["hana@example.test"]}}`, "email"},
		{"record_payment", `{"params":{"id":"inv_a"},"body":{"amount":"100.00","date":"2026-11-30"}}`, "financial"},
		{"record_refund", `{"params":{"id":"inv_a"},"body":{"amount":"805.80","date":"2026-11-30"}}`, "financial"},
		{"create_credit_note", `{"params":{"id":"inv_a"},"body":{"reason":"Course stopped"}}`, ""},
		{"void_invoice", `{"params":{"id":"inv_a"},"body":{"reason":"duplicate"}}`, "irreversible"},
		{"delete_invoice", `{"params":{"id":"inv_a"}}`, "delete"},
		{"cancel_session", `{"params":{"id":"occ_a"},"body":{"scope":"this"}}`, ""},
	}
	s, mux, p, _ := modelFixture(t)
	calls := &apiCalls{}
	s.SetAPI(calls.handler(func(http.ResponseWriter, *http.Request) bool { return false }))
	sess := store.Session{ID: "ses_heidi", Role: "owner", User: store.User{ID: "usr_heidi"}, Workspace: store.Workspace{ID: "ws_heidi"}}
	for _, tc := range cases {
		t.Run(tc.operation, func(t *testing.T) {
			if !workspaceOps[tc.operation].Write {
				t.Fatalf("%s is not a write", tc.operation)
			}
			var cmd workspaceCommand
			if err := json.Unmarshal([]byte(tc.arguments), &cmd); err != nil {
				t.Fatal(err)
			}
			cmd.Operation = tc.operation
			r := httptest.NewRequest(http.MethodPost, "/api/v1/heidi/chat", nil)
			if _, err := s.execute(r, sess, cmd); !strings.Contains(errText(err), "confirmation_required") {
				t.Fatalf("unconfirmed dispatch: %v", err)
			}
			c := proposeWrite(t, mux, p, "w_"+tc.operation, tc.operation, tc.arguments)
			found := tc.effect == ""
			for _, e := range c.Effects {
				found = found || e.Kind == tc.effect
			}
			if c.Digest == "" || !found || len(calls.wrote()) != 0 {
				t.Fatalf("confirmation %+v writes %v", c, calls.wrote())
			}
			if w := decide(mux, "w_"+tc.operation, c, false, ""); w.Code != 200 || len(calls.wrote()) != 0 {
				t.Fatalf("declined %d %v", w.Code, calls.wrote())
			}
		})
	}
}

func errText(err error) string {
	if status, code, message, ok := auth.Describe(err); ok {
		return http.StatusText(status) + " " + code + " " + message
	}
	if err == nil {
		return ""
	}
	return err.Error()
}
