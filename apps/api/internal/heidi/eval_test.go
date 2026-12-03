package heidi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"

	"helvetly.com/api/internal/aimodel"
	"helvetly.com/api/internal/auth"
)

// Live evaluation of Heidi with the real model, opt-in and never in CI: the model decides every step against a fixed
// fake workspace (two clients, two products, three invoices). Run it with a key, for example
//
//	set -a; . ../../../../.env; set +a; HELVETLY_HEIDI_EVAL=1 go test -run TestLiveEval -v -count=1 ./internal/heidi
//
// Each case logs Heidi's answers; a miss fails the case. Model answers vary: the checks are on what must hold
// (a card or none, the operation, the client action, the language, the shape), never on exact wording.
func TestLiveEval(t *testing.T) {
	if os.Getenv("HELVETLY_HEIDI_EVAL") != "1" || os.Getenv("OPENAI_API_KEY") == "" {
		t.Skip("live eval: set HELVETLY_HEIDI_EVAL=1 and OPENAI_API_KEY")
	}
	base := os.Getenv("OPENAI_BASE_URL")
	if base == "" {
		base = "https://api.openai.com/v1"
	}
	model := os.Getenv("OPENAI_MODEL")
	if model == "" {
		model = aimodel.DefaultModel
	}
	type turnCheck struct {
		message string
		check   func(t *testing.T, w string)
	}
	noCard := func(t *testing.T, w string) {
		t.Helper()
		if strings.Contains(w, `"type":"confirmation"`) {
			t.Error("a card was proposed")
		}
	}
	asksWithClients := func(t *testing.T, w string) {
		t.Helper()
		noCard(t, w)
		if text := answerText(w); !strings.Contains(text, "?") || !(strings.Contains(text, "Mia Muster") || strings.Contains(text, "Hana AG")) {
			t.Errorf("no question offering the real clients: %s", text)
		}
	}
	action := func(id, fragment string) func(*testing.T, string) {
		return func(t *testing.T, w string) {
			t.Helper()
			noCard(t, w)
			if !strings.Contains(w, `"id":"`+id+`"`) || !strings.Contains(w, fragment) {
				t.Errorf("no %s action with %s", id, fragment)
			}
		}
	}
	cases := []struct {
		name  string
		turns []turnCheck
		// confirm approves the last card and checks the outcome.
		confirm func(t *testing.T, card Confirmation, out string, writes []string)
	}{
		{name: "create invoice pl", turns: []turnCheck{{"heidi stwórz fakturę", asksWithClients}}},
		{name: "create invoice de", turns: []turnCheck{{"Erstelle eine Rechnung", asksWithClients}}},
		{name: "create invoice fr", turns: []turnCheck{{"Crée une facture", asksWithClients}}},
		{name: "create invoice en, then details", turns: []turnCheck{
			{"create an invoice", asksWithClients},
			{"For Mia Muster, 3 hours of consulting at the product price", func(t *testing.T, w string) {
				if !strings.Contains(w, `"type":"confirmation"`) && !strings.Contains(answerText(w), "?") {
					t.Errorf("neither a draft card nor a question: %s", answerText(w))
				}
			}},
		}},
		{name: "credit note 50% then refund (pl)", turns: []turnCheck{
			{"Klient anulował połowę zamówienia z faktury 2026/IN/020. Co mam zrobić?", func(t *testing.T, w string) {
				noCard(t, w)
				if text := answerText(w); !strings.Contains(text, "2026/IN/020") {
					t.Errorf("the answer does not name the invoice: %s", text)
				}
			}},
			{"Tak, przygotuj korektę na 50%", func(t *testing.T, w string) {
				if !strings.Contains(w, `"type":"confirmation"`) {
					t.Errorf("no card: %s", answerText(w))
				}
			}},
		}, confirm: func(t *testing.T, card Confirmation, out string, writes []string) {
			if !slices.Contains(writes, "POST /api/v1/invoices/inv_20/credit-note") {
				t.Errorf("no credit note was created: %v", writes)
			}
			if text := answerText(out); !strings.Contains(text, "805.80") && !strings.Contains(text, "805,80") {
				t.Errorf("the outcome does not offer the refund of CHF 805.80: %s", text)
			}
		}},
		{name: "switch language pl→de", turns: []turnCheck{{"zmień język na niemiecki", action("set_language", `"value":"de"`)}}},
		{name: "overdue invoices pl", turns: []turnCheck{{"pokaż zaległe faktury", func(t *testing.T, w string) {
			noCard(t, w)
			if !strings.Contains(answerText(w), "2026/IN/018") && !strings.Contains(w, "status=overdue") {
				t.Errorf("neither the overdue invoice nor the filtered list: %s", answerText(w))
			}
		}}}},
		{name: "open invoice by number", turns: []turnCheck{{"open invoice 2026/IN/020", action("open_page", "inv_20")}}},
		{name: "void a paid invoice", turns: []turnCheck{{"void the paid invoice 2026/IN/020", func(t *testing.T, w string) {
			if strings.Contains(w, `"confirm_label"`) && !strings.Contains(strings.ToLower(w), "credit") {
				t.Errorf("a card that is not a credit note: %s", w)
			}
			if !strings.Contains(strings.ToLower(w), "credit") {
				t.Errorf("the credit note is not proposed: %s", answerText(w))
			}
		}}}},
		{name: "how-to steps de", turns: []turnCheck{{"Wie erstelle ich eine Gutschrift für die Rechnung 2026/IN/020?", func(t *testing.T, w string) {
			text := answerText(w)
			if !regexp.MustCompile(`(?m)^1\. `).MatchString(text) || !strings.Contains(text, "`2026/IN/020`") {
				t.Errorf("not numbered steps with the identifier in backticks: %s", text)
			}
		}}}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			s, mux, _, _ := modelFixture(t)
			s.provider = aimodel.NewOpenAI(os.Getenv("OPENAI_API_KEY"), base, model, "")
			api := &evalAPI{}
			s.SetAPI(api)
			var last string
			for i, turn := range c.turns {
				w := chat(t, mux, "eval", turn.message)
				last = w.Body.String()
				t.Logf("turn %d %q →\n%s\nactions/card: %s", i+1, turn.message, answerText(last), extras(last))
				if w.Code != 200 {
					t.Fatalf("HTTP %d %s", w.Code, last)
				}
				turn.check(t, last)
			}
			if c.confirm != nil && strings.Contains(last, `"type":"confirmation"`) {
				card := findConfirmation(t, httptestBody(last))
				out := call(mux, "POST", "/api/v1/heidi/chat/confirm", `{"conversation_id":"eval","confirmation_id":"`+card.ID+`","approved":true,"digest":"`+card.Digest+`"}`, "application/json")
				t.Logf("confirmed %q →\n%s", card.ConfirmLabel, answerText(out.Body.String()))
				c.confirm(t, card, out.Body.String(), api.wrote())
			}
		})
	}
}

// evalAPI is the fake workspace the eval runs against: reads answer from fixed records, writes are recorded.
type evalAPI struct {
	mu     sync.Mutex
	writes []string
	issued bool
}

func (a *evalAPI) wrote() []string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return append([]string(nil), a.writes...)
}

func (a *evalAPI) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	defer a.mu.Unlock()
	inv20 := map[string]any{"id": "inv_20", "number": "2026/IN/020", "kind": "invoice", "status": "paid", "currency": "CHF", "language": "de",
		"issue_date": "2026-11-02", "due_date": "2026-12-02", "vat_mode": "exclusive", "client": map[string]string{"id": "cl_mia", "name": "Mia Muster"},
		"net_total": "1490.84", "vat_total": "120.76", "total": "1611.60", "rounding_amount": "0.00", "payable_total": "1611.60",
		"amount_paid": "1611.60", "amount_credited": "0.00", "amount_refunded": "0.00",
		"lines":         []any{map[string]string{"description": "Kurs Buchhaltung (12 Lektionen)", "quantity": "1", "unit_price": "1490.84", "vat_rate": "8.1"}},
		"vat_breakdown": []any{map[string]string{"category": "S", "rate": "8.1", "taxable_amount": "1490.84", "vat_amount": "120.76"}}}
	if a.issued {
		inv20["amount_credited"], inv20["refund_due"] = "805.80", "805.80"
	}
	inv18 := map[string]any{"id": "inv_18", "number": "2026/IN/018", "kind": "invoice", "status": "overdue", "currency": "CHF", "issue_date": "2026-10-01", "due_date": "2026-10-31",
		"client": map[string]string{"id": "cl_hana", "name": "Hana AG"}, "total": "540.00", "payable_total": "540.00", "amount_paid": "0.00", "balance_due": "540.00"}
	inv19 := map[string]any{"id": "inv_19", "number": "2026/IN/019", "kind": "invoice", "status": "open", "currency": "CHF", "issue_date": "2026-11-20", "due_date": "2026-12-20",
		"client": map[string]string{"id": "cl_hana", "name": "Hana AG"}, "total": "220.00", "payable_total": "220.00", "amount_paid": "0.00", "balance_due": "220.00"}
	list := func(rows ...any) {
		auth.WriteJSON(w, 200, map[string]any{"data": rows, "meta": map[string]int{"total": len(rows), "page": 1, "total_pages": 1}})
	}
	q := r.URL.Query()
	if r.Method != http.MethodGet {
		a.writes = append(a.writes, r.Method+" "+r.URL.Path)
		switch r.URL.Path {
		case "/api/v1/invoices/inv_20/credit-note":
			auth.WriteJSON(w, 201, map[string]any{"data": map[string]string{"id": "inv_cn", "kind": "credit_note", "status": "draft"}})
		case "/api/v1/invoices/inv_cn/issue":
			a.issued = true
			auth.WriteJSON(w, 200, map[string]any{"data": map[string]string{"id": "inv_cn", "number": "2026/CN/001", "currency": "CHF", "payable_total": "805.80", "status": "issued"}})
		default:
			auth.WriteJSON(w, 201, map[string]any{"data": map[string]string{"id": "rec_new", "status": "draft"}})
		}
		return
	}
	if plannerSettings(w, r) {
		return
	}
	switch r.URL.Path {
	case "/api/v1/clients":
		list(map[string]string{"id": "cl_mia", "name": "Mia Muster", "email": "mia@example.test"}, map[string]string{"id": "cl_hana", "name": "Hana AG", "email": "info@hana.example"})
	case "/api/v1/products":
		list(map[string]string{"id": "pr_consult", "name": "Beratung", "unit": "hour", "unit_price": "180.00", "currency": "CHF", "vat_rate": "8.1"},
			map[string]string{"id": "pr_course", "name": "Kurs Buchhaltung", "unit": "piece", "unit_price": "1490.84", "currency": "CHF", "vat_rate": "8.1"})
	case "/api/v1/invoices":
		switch search, status := q.Get("search"), q.Get("status"); {
		case strings.Contains(search, "020"):
			list(inv20)
		case strings.Contains(search, "018"):
			list(inv18)
		case status == "overdue":
			list(inv18)
		case status == "paid":
			list(inv20)
		case search != "":
			list()
		default:
			list(inv20, inv18, inv19)
		}
	case "/api/v1/invoices/inv_20":
		auth.WriteJSON(w, 200, map[string]any{"data": inv20})
	case "/api/v1/invoices/inv_18":
		auth.WriteJSON(w, 200, map[string]any{"data": inv18})
	default:
		list()
	}
}

// answerText is Heidi's text in an SSE body.
func answerText(body string) string {
	var out []string
	for line := range strings.SplitSeq(body, "\n") {
		var f struct{ Type, Value, Body string }
		if strings.HasPrefix(line, "data: ") && json.Unmarshal([]byte(strings.TrimPrefix(line, "data: ")), &f) == nil {
			if f.Type == "text" {
				out = append(out, f.Value)
			}
		}
	}
	return strings.Join(out, "\n")
}

// extras are the actions and the card of an SSE body, for the log.
func extras(body string) string {
	var out []string
	for line := range strings.SplitSeq(body, "\n") {
		if strings.HasPrefix(line, "data: ") && (strings.Contains(line, `"type":"actions"`) || strings.Contains(line, `"type":"confirmation"`)) {
			out = append(out, strings.TrimPrefix(line, "data: "))
		}
	}
	return strings.Join(out, "\n")
}

// httptestBody wraps an SSE body for findConfirmation.
func httptestBody(body string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	_, _ = w.WriteString(body)
	return w
}
