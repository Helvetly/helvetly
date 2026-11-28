package imports

import (
	"net/http/httptest"
	"strings"
	"testing"

	"helvetly.com/api/internal/aimodel"
	"helvetly.com/api/internal/billing"
	"helvetly.com/api/internal/billing/billingtest"
)

// TestReceiptAIIsAProFeature: every path that imports receipts or reads one with the model (bulk import, import from
// Documents, the expense form's autofill and reading a draft's receipts again) is refused on Free and Basic with the
// plan answer naming Pro, before the model is asked, and works on Pro.
func TestReceiptAIIsAProFeature(t *testing.T) {
	paths := []struct {
		name string
		ok   int
		call func(e *env) *httptest.ResponseRecorder
	}{
		{"bulk import", 201, func(e *env) *httptest.ResponseRecorder {
			return e.upload("expenses", map[string][]byte{"r.png": pngBytes(e.t)})
		}},
		{"import from documents", 201, func(e *env) *httptest.ResponseRecorder {
			id := e.document("ws_a", "doc_receipt", "receipt.txt", []byte("Migros CHF 108.10"), false)
			return e.do("POST", "/api/v1/imports/documents", map[string]any{"document_ids": []string{id}})
		}},
		{"receipt autofill", 200, func(e *env) *httptest.ResponseRecorder {
			return e.preview("request-0001", pngBytes(e.t), nil)
		}},
		{"read a draft's receipts", 200, func(e *env) *httptest.ResponseRecorder {
			return e.reread(e.draftWithReceipts("ws_a", pngBytes(e.t)), "request-0001")
		}},
	}
	for _, plan := range []string{billing.Free, billing.Basic, billing.Pro} {
		for _, p := range paths {
			t.Run(plan+"/"+p.name, func(t *testing.T) {
				e := newEnv(t)
				billingtest.Wire(t, e.db)
				if plan != billing.Free {
					billingtest.On(t, e.db, "ws_a", plan)
				}
				e.consent("ws_a", "usr_a")
				e.model.replies = []func(aimodel.Request) (aimodel.Reply, error){answer(receiptReply)}
				w := p.call(e)
				if plan == billing.Pro {
					if w.Code != p.ok {
						t.Fatalf("%d %s, want %d", w.Code, w.Body, p.ok)
					}
					return
				}
				if w.Code != 403 || code(w) != "feature_not_in_plan" ||
					!strings.Contains(w.Body.String(), `"feature":"ai_import"`) || !strings.Contains(w.Body.String(), `"required_plan":"pro"`) {
					t.Fatalf("%d %s, want 403 feature_not_in_plan ai_import pro", w.Code, w.Body)
				}
				if len(e.model.seen) != 0 {
					t.Fatalf("the model was asked %d times", len(e.model.seen))
				}
			})
		}
	}
}
