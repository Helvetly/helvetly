package heidi

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"testing"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/openapi"
	"helvetly.com/api/internal/store"
)

// Everything the API does, Heidi does (MCP offers every operation: internal/mcp TestToolsListForScopedToken with
// read:* and write:*). An operation Heidi leaves out is in HeidiExcluded with its reason; a new one is Heidi's, in the
// catalogue the model chooses from under its MCP title.
func TestEveryAPIOperationIsAnMCPToolAndHeidis(t *testing.T) {
	owner := store.Session{Role: "owner"}
	names := operationNames(owner)
	tools := catalogue(owner, false)
	documented := map[string]bool{}
	for _, op := range openapi.Operations {
		documented[op.ID] = true
		reason, excluded := HeidiExcluded[op.ID]
		heidi, in := workspaceOps[op.ID]
		switch {
		case excluded && strings.TrimSpace(reason) == "":
			t.Errorf("%s is excluded without a reason", op.ID)
		case excluded && in:
			t.Errorf("%s is excluded and offered", op.ID)
		case !excluded && !in:
			t.Errorf("%s is neither Heidi's nor in HeidiExcluded", op.ID)
		case excluded:
		case !slices.Contains(names, op.ID):
			t.Errorf("%s is not in the owner's operation list", op.ID)
		case (!heidi.JSONOnly || heidi.Upload) && op.ID != "get_document_content":
			t.Errorf("%s answers a file or takes an upload: exclude it with a reason", op.ID)
		case !slices.ContainsFunc(tools, func(t tool) bool { return t.name == op.ID && strings.TrimSpace(t.title) != "" }):
			t.Errorf("%s is not in the model's tool catalogue with a title", op.ID)
		}
	}
	for id := range HeidiExcluded {
		if !documented[id] {
			t.Errorf("HeidiExcluded names %s, which is no API operation", id)
		}
	}
}

// The owner's conversation: Heidi advised a credit note for half of a paid invoice, the owner asked "can you create
// it?". The model reads the follow-up against the conversation and chooses create_credit_note; the card shows the
// exact amounts, VAT and effects, the confirmed card creates and issues it, and the model words the outcome and offers
// the refund from the record as it is now.
func TestCreditNoteFollowUpIsPreparedAndIssued(t *testing.T) {
	s, mux, p, _ := modelFixture(t)
	invoice := map[string]any{"id": "inv_20", "number": "2026/IN/020", "kind": "invoice", "status": "paid", "currency": "CHF", "language": "en",
		"vat_mode": "exclusive", "client": map[string]string{"name": "Mia Muster"}, "net_total": "1490.84", "vat_total": "120.76", "total": "1611.60",
		"rounding_amount": "0.00", "payable_total": "1611.60", "amount_paid": "1611.60", "amount_credited": "0.00", "amount_refunded": "0.00",
		"vat_breakdown": []any{map[string]string{"category": "S", "rate": "8.1", "taxable_amount": "1490.84", "vat_amount": "120.76"}}}
	var writes []string
	s.SetAPI(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if plannerSettings(w, r) {
			return
		}
		switch {
		case r.Method == "GET" && r.URL.Path == "/api/v1/invoices" && r.URL.Query().Get("search") == "2026/IN/020":
			auth.WriteJSON(w, 200, map[string]any{"data": []any{invoice}, "meta": map[string]int{"total": 1}})
		case r.Method == "GET" && r.URL.Path == "/api/v1/invoices/inv_20":
			auth.WriteJSON(w, 200, map[string]any{"data": invoice})
		case r.Method == "POST" && r.URL.Path == "/api/v1/invoices/inv_20/credit-note":
			writes = append(writes, r.URL.Path)
			auth.WriteJSON(w, 201, map[string]any{"data": map[string]string{"id": "inv_cn"}})
		case r.Method == "POST" && r.URL.Path == "/api/v1/invoices/inv_cn/issue":
			writes = append(writes, r.URL.Path)
			invoice["refund_due"], invoice["amount_credited"] = "805.80", "805.80"
			auth.WriteJSON(w, 200, map[string]any{"data": map[string]string{"id": "inv_cn", "number": "2026/CN/001", "currency": "CHF", "payable_total": "805.80"}})
		default:
			auth.WriteJSON(w, 200, map[string]any{"data": []any{}})
		}
	}))
	p.scope = func(r ProviderRequest) (ProviderReply, error) {
		if !strings.Contains(r.Instructions, "- create_credit_note: [write] ") {
			t.Error("the catalogue does not offer the credit note")
		}
		if len(r.History) > 0 && strings.Contains(r.History[len(r.History)-1].Text, "Shall I prepare the credit note?") {
			return structured(map[string]any{"in_scope": true, "operation": "create_credit_note"})
		}
		return structured(map[string]any{"in_scope": true, "operation": "list_invoices"})
	}
	const outcome = "Credit note `2026/CN/001` for CHF 805.80 is issued. `2026/IN/020` now has CHF 805.80 to pay back: shall I record the refund once you have sent it?"
	const advice = "For 2026/IN/020 (CHF 1,611.60, paid), issue a credit note for the cancelled half (CHF 805.80), then record the refund once you have paid it. Shall I prepare the credit note?"
	p.answer = func(_ context.Context, r ProviderRequest) (ProviderReply, error) {
		switch {
		case r.Schema == nil && strings.Contains(r.Instructions, "The user just confirmed a change"):
			for _, want := range []string{`"number":"2026/CN/001"`, `"refund_due":"805.80"`, `"succeeded":true`} {
				if !strings.Contains(r.Message, want) {
					t.Errorf("the outcome lacks %s: %s", want, r.Message)
				}
			}
			return ProviderReply{Text: outcome, Tokens: new(int64(3))}, nil
		case r.Schema.Name == "heidi_arguments" && strings.Contains(r.Instructions, "Prepare list_invoices"):
			return structured(map[string]string{"arguments_json": `{"params":{"search":"2026/IN/020"}}`})
		case r.Schema.Name == "heidi_next":
			return structured(map[string]string{"operation": "none", "answer": advice})
		}
		if r.Schema.Name != "heidi_arguments" || !strings.Contains(r.Instructions, "Prepare create_credit_note") {
			t.Errorf("not preparing the credit note: %s %.300s", r.Schema.Name, r.Instructions[strings.Index(r.Instructions, "Prepare"):])
			return structured(map[string]string{"operation": "none", "answer": "?"})
		}
		if !strings.Contains(r.Message, "inv_20") || !strings.Contains(r.Instructions, "body.percent or body.amount") || !strings.Contains(r.Instructions, "Never say you cannot") {
			t.Errorf("the invoice from the earlier turn or the partial-credit hint is missing")
		}
		args, _ := json.Marshal(map[string]any{"params": map[string]string{"id": "inv_20"}, "body": map[string]string{"amount": "805.80", "reason": "Half of the order cancelled"}, "issue": true})
		return structured(map[string]string{"arguments_json": string(args), "review": "Credit note for half of 2026/IN/020 (CHF 805.80), issued now. You send the money back yourself.", "confirm_label": "Create and issue credit note"})
	}
	if w := chat(t, mux, "credit", "Client cancelled half of 2026/IN/020, what should I do?"); w.Code != 200 || !strings.Contains(w.Body.String(), "Shall I prepare") {
		t.Fatalf("%d %s", w.Code, w.Body)
	}
	w := chat(t, mux, "credit", "can you create it? I will send money back by my own")
	c := findConfirmation(t, w)
	card, _ := json.Marshal(c)
	for _, want := range []string{"2026/IN/020 · Mia Muster", `"credit_total","to":"CHF 805.80"`, `"credit_vat","to":"CHF 60.38 (8.1%)"`, `"credit_net","to":"CHF 745.42"`, `"refund_due_after","to":"CHF 805.80"`, `"kind":"number"`, `"kind":"pdf"`, `"kind":"financial"`} {
		if !strings.Contains(string(card), want) {
			t.Errorf("card lacks %s: %s", want, card)
		}
	}
	if len(writes) != 0 {
		t.Fatalf("wrote before confirmation: %v", writes)
	}
	out := call(mux, "POST", "/api/v1/heidi/chat/confirm", `{"conversation_id":"credit","confirmation_id":"`+c.ID+`","approved":true,"digest":"`+c.Digest+`"}`, "application/json")
	if out.Code != 200 || !slices.Equal(writes, []string{"/api/v1/invoices/inv_20/credit-note", "/api/v1/invoices/inv_cn/issue"}) || !strings.Contains(out.Body.String(), "2026/CN/001") ||
		// The logical next step is offered in the model's words, not taken: the refund the owner sends herself.
		!strings.Contains(out.Body.String(), outcome) || !strings.Contains(out.Body.String(), `"generated_by":"model"`) {
		t.Fatalf("%d %s writes=%v", out.Code, out.Body, writes)
	}
}

// A change the member's role refuses stays in the catalogue, marked; when the model chooses it nothing is prepared and
// the answer is told the missing permission, so it says why instead of "I can't".
func TestARefusedChangeSaysWhy(t *testing.T) {
	member := store.Session{Role: "member", Scopes: []string{"read:invoices"}}
	if !slices.ContainsFunc(catalogue(member, false), func(t tool) bool {
		return t.name == "void_invoice" && strings.Contains(t.title, "not allowed for this member's role: needs write:invoices")
	}) {
		t.Fatal("the refused write is not marked in the catalogue")
	}
}

// An ambiguous request gets one focused question with the options, never a refusal or a guess.
func TestAnAmbiguousCreditNoteGetsAClarifyingQuestion(t *testing.T) {
	s, mux, p, _ := modelFixture(t)
	s.SetAPI(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !plannerSettings(w, r) {
			auth.WriteJSON(w, 200, map[string]any{"data": []any{}})
		}
	}))
	p.scope = func(ProviderRequest) (ProviderReply, error) {
		return structured(map[string]any{"in_scope": true, "operation": "create_credit_note"})
	}
	const question = "50% of the whole invoice, or only some lines? Shall I also record the refund, and on which date?"
	p.answer = func(_ context.Context, r ProviderRequest) (ProviderReply, error) {
		if !strings.Contains(r.Instructions, "name the options and the default") || !strings.Contains(r.Instructions, "instead of refusing or guessing") {
			t.Error("the planner is not told to ask with options")
		}
		return structured(map[string]string{"question": question})
	}
	w := chat(t, mux, "ambiguous", "Make a credit note for half of 2026/IN/020")
	if w.Code != 200 || !strings.Contains(w.Body.String(), question) || strings.Contains(w.Body.String(), `"type":"confirmation"`) {
		t.Fatalf("%d %s", w.Code, w.Body)
	}
}

// Voiding a paid invoice is refused by the API; the model sees it in the record and proposes the credit note instead.
func TestVoidingAPaidInvoiceProposesACreditNote(t *testing.T) {
	s, mux, p, _ := modelFixture(t)
	paid := map[string]any{"id": "inv_21", "number": "2026/IN/021", "status": "paid", "currency": "CHF", "total": "100.00", "payable_total": "100.00", "amount_paid": "100.00"}
	s.SetAPI(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case plannerSettings(w, r):
		case r.Method == "GET" && r.URL.Path == "/api/v1/invoices" && r.URL.Query().Get("search") == "2026/IN/021":
			auth.WriteJSON(w, 200, map[string]any{"data": []any{paid}, "meta": map[string]int{"total": 1}})
		case r.Method == "GET" && r.URL.Path == "/api/v1/invoices/inv_21":
			auth.WriteJSON(w, 200, map[string]any{"data": paid})
		case r.Method != "GET":
			t.Errorf("wrote %s %s", r.Method, r.URL.Path)
		default:
			auth.WriteJSON(w, 200, map[string]any{"data": []any{}})
		}
	}))
	p.scope = func(ProviderRequest) (ProviderReply, error) {
		return structured(map[string]any{"in_scope": true, "operation": "void_invoice"})
	}
	p.answer = func(_ context.Context, r ProviderRequest) (ProviderReply, error) {
		switch {
		case strings.Contains(r.Instructions, "Prepare void_invoice"):
			if !strings.Contains(r.Instructions, "an invoice with payments cannot be voided: credit it") {
				t.Error("the model is not told it may choose a better change")
			}
			return structured(map[string]string{"lookup": "create_credit_note"})
		case strings.Contains(r.Instructions, "Prepare create_credit_note"):
			return structured(map[string]string{"arguments_json": `{"params":{"id":"inv_21"},"body":{},"issue":true}`, "review": "2026/IN/021 is paid, so it can't be voided. A credit note for the whole invoice reverses it; you then refund CHF 100.00.", "confirm_label": "Create and issue credit note"})
		}
		t.Errorf("unexpected step %.80s", r.Instructions)
		return structured(map[string]string{"operation": "none", "answer": "?"})
	}
	c := findConfirmation(t, chat(t, mux, "void-paid", "Void invoice 2026/IN/021"))
	if c.ConfirmLabel != "Create and issue credit note" || !strings.Contains(c.Body, "can't be voided") || !strings.Contains(c.Target, "2026/IN/021") {
		t.Fatalf("%+v", c)
	}
}

// Steps are a numbered list and identifiers inline code (a chip the platform copies on click): the instructions ask
// for it, and the model's text reaches the platform unchanged; the renderer draws the list.
func TestHowToAnswersAreNumberedStepsWithCopyableIdentifiers(t *testing.T) {
	_, mux, p, _ := modelFixture(t)
	p.scope = func(ProviderRequest) (ProviderReply, error) {
		return structured(map[string]any{"in_scope": true, "operation": "none"})
	}
	const steps = "Credit the cancelled half with a credit note:\n\n1. Open the invoice `2026/IN/020`.\n2. Click **Create credit note**.\n3. Click **Issue**."
	p.answer = func(_ context.Context, r ProviderRequest) (ProviderReply, error) {
		if !strings.Contains(r.Instructions, "numbered Markdown list") || !strings.Contains(r.Instructions, "identifiers in inline code") {
			t.Error("the answer is not shaped as steps with copyable identifiers")
		}
		return ProviderReply{Text: steps, Tokens: new(int64(4))}, nil
	}
	w := chat(t, mux, "steps", "Jak wystawić korektę do połowy faktury?")
	want, _ := json.Marshal(steps)
	if !strings.Contains(w.Body.String(), string(want)) {
		t.Fatalf("%d %s", w.Code, w.Body)
	}
}

// "Create an invoice" with nothing else: the model reads the real clients and asks which one and what to bill,
// offering them; nothing is invented and no card is shown until it has the values.
func TestCreateAnInvoiceAsksWithRealOptions(t *testing.T) {
	s, mux, p, _ := modelFixture(t)
	s.SetAPI(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case plannerSettings(w, r):
		case r.Method == "GET" && r.URL.Path == "/api/v1/clients":
			auth.WriteJSON(w, 200, map[string]any{"data": []any{map[string]string{"id": "cl_1", "name": "Mia Muster"}, map[string]string{"id": "cl_2", "name": "Hana AG"}}, "meta": map[string]int{"total": 2}})
		case r.Method != "GET":
			t.Errorf("wrote %s %s", r.Method, r.URL.Path)
		default:
			auth.WriteJSON(w, 200, map[string]any{"data": []any{}})
		}
	}))
	p.scope = func(ProviderRequest) (ProviderReply, error) {
		return structured(map[string]any{"in_scope": true, "operation": "create_invoice", "language": "pl"})
	}
	const question = "Dla kogo ma być faktura: Mia Muster czy Hana AG? I co mam na niej ująć?"
	p.answer = func(_ context.Context, r ProviderRequest) (ProviderReply, error) {
		switch {
		case strings.Contains(r.Instructions, "Prepare create_invoice"):
			if !strings.Contains(r.Instructions, "read the real options first") {
				t.Error("the planner is not told to read the options before asking")
			}
			return structured(map[string]string{"lookup": "list_clients"})
		case strings.Contains(r.Instructions, "Prepare list_clients"):
			return structured(map[string]string{"arguments_json": `{"params":{}}`})
		case r.Schema != nil && r.Schema.Name == "heidi_next":
			if !strings.Contains(r.Message, "Hana AG") {
				t.Error("the clients were not read")
			}
			return structured(map[string]string{"operation": "none", "answer": question})
		}
		t.Errorf("unexpected step %.80s", r.Instructions)
		return structured(map[string]string{"operation": "none", "answer": "?"})
	}
	w := chat(t, mux, "new-invoice", "heidi stwórz fakturę")
	if w.Code != 200 || !strings.Contains(w.Body.String(), question) || strings.Contains(w.Body.String(), `"type":"confirmation"`) {
		t.Fatalf("%d %s", w.Code, w.Body)
	}
}
