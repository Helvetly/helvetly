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
// read:* and write:*). An operation Heidi leaves out is in HeidiExcluded with its reason; a new one is Heidi's, and its
// words must reach it.
func TestEveryAPIOperationIsAnMCPToolAndHeidis(t *testing.T) {
	owner := store.Session{Role: "owner"}
	names := operationNames(owner)
	phrases := map[string]string{"bulk_documents": "move these documents to the Archive folder"}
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
		case heidi.Write:
			phrase := phrases[op.ID]
			if phrase == "" {
				phrase = "please " + strings.ReplaceAll(op.ID, "_", " ")
			}
			if allowed, _ := requestedWrites(owner, phrase, ""); !slices.Contains(allowed, op.ID) {
				t.Errorf("%s: %q does not reach it (add its verb to actionVerbs and its record to recordNouns)", op.ID, phrase)
			}
		}
	}
	for from, ways := range betterWays {
		for _, b := range ways {
			if !workspaceOps[from].Write || !workspaceOps[b.op].Write {
				t.Errorf("betterWays %s → %s: not both Heidi writes", from, b.op)
			}
		}
	}
	for id := range HeidiExcluded {
		if !documented[id] {
			t.Errorf("HeidiExcluded names %s, which is no API operation", id)
		}
	}
}

// Natural requests in the UI languages (and Polish) pick their operation first, so a classifier that heard advice
// still prepares the change; how-to questions and comparisons open none.
func TestNaturalRequestsSelectTheirOperation(t *testing.T) {
	owner := store.Session{Role: "owner"}
	const offer = "Issue a credit note for the cancelled part (CHF 805.80), then record the refund once you have paid it. Shall I prepare the credit note?"
	for _, c := range []struct{ message, offer, want string }{
		{"can you create it? I will send money back by my own", offer, "create_credit_note"},
		{"yes please", offer, "create_credit_note"},
		{"Kannst du sie erstellen?", "Ich empfehle eine Gutschrift über CHF 805.80.", "create_credit_note"},
		{"Can you create a credit note for half of 2026/IN/020?", "", "create_credit_note"},
		{"Erstelle eine Gutschrift über 50% zu Rechnung 2026/IN/020", "", "create_credit_note"},
		{"Peux-tu créer un avoir de 805.80 pour la facture 2026/IN/020 ?", "", "create_credit_note"},
		{"Puoi creare una nota di credito per la fattura 2026/IN/020?", "", "create_credit_note"},
		{"Maak een creditnota voor factuur 2026/IN/020", "", "create_credit_note"},
		{"Skapa en kreditnota för faktura 2026/IN/020", "", "create_credit_note"},
		{"Vytvoř dobropis k faktuře 2026/IN/020", "", "create_credit_note"},
		{"Wystaw fakturę korygującą do 2026/IN/020 na 50%", "", "create_credit_note"},
		{"I paid back CHF 805.80 to the client today, record the refund on 2026/IN/020", "", "record_refund"},
		{"Ich habe dem Kunden 805.80 zurücküberwiesen, erfasse die Rückerstattung", "", "record_refund"},
		{"J'ai remboursé 805.80 au client, enregistre le remboursement", "", "record_refund"},
		{"Zwróciłem klientowi 805.80, zapisz zwrot", "", "record_refund"},
		{"Void invoice 2026/IN/021", "", "void_invoice"},
		{"Storniere die Rechnung 2026/IN/021", "", "void_invoice"},
		{"Annule la facture 2026/IN/021", "", "void_invoice"},
		{"Send a payment reminder for 2026/IN/019", "", "send_invoice_dunning"},
		{"Schick eine Mahnung für Rechnung 2026/IN/019", "", "send_invoice_dunning"},
		{"Invia un sollecito per la fattura 2026/IN/019", "", "send_invoice_dunning"},
		{"Mark invoice 2026/IN/018 as paid", "", "mark_invoice_paid"},
		{"Marque la facture 2026/IN/018 comme payée", "", "mark_invoice_paid"},
		{"Markeer factuur 2026/IN/018 als betaald", "", "mark_invoice_paid"},
		{"Add an expense of CHF 42.50 for train tickets today", "", "create_expense"},
		{"Erfasse eine Ausgabe von 42.50 CHF für Zugbillette", "", "create_expense"},
		{"Aggiungi una spesa di 42,50 CHF per il treno", "", "create_expense"},
		{"Dodaj wydatek 42,50 CHF za bilety", "", "create_expense"},
	} {
		allowed, _ := requestedWrites(owner, c.message, c.offer)
		if len(allowed) == 0 || allowed[0] != c.want {
			t.Errorf("%q: %v, want %s first", c.message, allowed[:min(4, len(allowed))], c.want)
		}
	}
	for _, message := range []string{"Porównaj klientów z załącznikiem", "Which invoices are overdue?", "Was hat der Kunde bezahlt?"} {
		if allowed, _ := requestedWrites(owner, message, offer); len(allowed) > 0 {
			t.Errorf("%q opens %v", message, allowed)
		}
	}
	for message, want := range map[string]bool{"can you create it? I will send money back by my own": true, "Void invoice 2026/IN/021": true,
		"Ich habe dem Kunden 805.80 zurücküberwiesen, erfasse die Rückerstattung": true, "Wystaw fakturę korygującą do 2026/IN/020": true,
		"Client cancelled half of 2026/IN/020, what should I do?": false, "The client cancelled the session": false} {
		if asksToAct(message) != want {
			t.Errorf("asksToAct(%q) = %v", message, !want)
		}
	}
	if !howTo.MatchString("How do I create a credit note?") || !howTo.MatchString("Wie erstelle ich eine Gutschrift?") {
		t.Error("how-to questions are not recognised")
	}
}

// The owner's conversation: Heidi advised a credit note for half of a paid invoice, the owner asked "can you create
// it?" and the classifier heard advice. Heidi now prepares it with the exact amounts, VAT and effects, and the
// confirmed card creates and issues it.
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
	// The classifier hears advice both times, as in production.
	p.scope = func(ProviderRequest) (ProviderReply, error) {
		return structured(map[string]any{"in_scope": true, "operation": "none"})
	}
	const advice = "For 2026/IN/020 (CHF 1,611.60, paid), issue a credit note for the cancelled half (CHF 805.80), then record the refund once you have paid it. Shall I prepare the credit note?"
	p.answer = func(_ context.Context, r ProviderRequest) (ProviderReply, error) {
		switch {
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
		// The logical next step is offered, not taken: the refund the owner sends herself.
		!strings.Contains(out.Body.String(), "`2026/IN/020` now has CHF 805.80 to pay back. Once you have sent it, shall I record the refund?") {
		t.Fatalf("%d %s writes=%v", out.Code, out.Body, writes)
	}
}

// A change the member's role refuses is named with the missing permission instead of "I can't".
func TestARefusedChangeSaysWhy(t *testing.T) {
	member := store.Session{Role: "member", Scopes: []string{"read:invoices"}}
	allowed, denied := requestedWrites(member, "Void invoice 2026/IN/021", "")
	if len(allowed) != 0 || !slices.Contains(denied, "void_invoice") || !strings.Contains(blockedNote(denied), "write:invoices") {
		t.Fatalf("allowed %v denied %v: %s", allowed, denied, blockedNote(denied))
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

// Voiding a paid invoice is refused by the API; Heidi proposes the credit note instead, ready to confirm.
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
			if !strings.Contains(r.Instructions, "create_credit_note (an invoice with payments cannot be voided") {
				t.Error("the better way is not offered")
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
// for it, and steps a model still runs together in one paragraph are put on their own lines.
func TestHowToAnswersAreNumberedStepsWithCopyableIdentifiers(t *testing.T) {
	_, mux, p, _ := modelFixture(t)
	p.scope = func(ProviderRequest) (ProviderReply, error) {
		return structured(map[string]any{"in_scope": true, "operation": "none"})
	}
	p.answer = func(_ context.Context, r ProviderRequest) (ProviderReply, error) {
		if !strings.Contains(r.Instructions, "numbered Markdown list") || !strings.Contains(r.Instructions, "identifiers in inline code") {
			t.Error("the answer is not shaped as steps with copyable identifiers")
		}
		return ProviderReply{Text: "Credit the cancelled half with a credit note: 1. Open the invoice `2026/IN/020`. 2. Click **Create credit note**. 3. Click **Issue**.", Tokens: new(int64(4))}, nil
	}
	w := chat(t, mux, "steps", "How do I credit half of an invoice?")
	if !strings.Contains(w.Body.String(), `credit note:\n\n1. Open the invoice `+"`2026/IN/020`"+`.\n2. Click **Create credit note**.\n3. Click **Issue**.`) {
		t.Fatalf("%d %s", w.Code, w.Body)
	}
	for in, want := range map[string]string{
		"Die Zahlung kam am 1. Dezember und am 2. Januar.": "Die Zahlung kam am 1. Dezember und am 2. Januar.",
		"1. Open it.\n2. Click Issue.":                     "1. Open it.\n2. Click Issue.",
		"Do this: 1. Open. 2. Click **Issue**.":            "Do this:\n\n1. Open.\n2. Click **Issue**.",
	} {
		if got := numberedSteps(in); got != want {
			t.Errorf("numberedSteps(%q) = %q", in, got)
		}
	}
}
