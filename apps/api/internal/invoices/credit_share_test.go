package invoices

import (
	"net/http"
	"testing"
)

// A partial credit by percent or amount: the owner's case, CHF 1,611.60 paid, half cancelled, credits exactly 805.80.
func TestCreditNoteByPercentOrAmount(t *testing.T) {
	e := newEnv(t)
	b, client := e.ready()
	for _, c := range []struct {
		name  string
		extra map[string]any
		body  map[string]any
		want  string
	}{
		{"half by percent", nil, map[string]any{"percent": "50"}, "805.80"},
		{"half by amount", nil, map[string]any{"amount": "805.80", "reason": "Teilstornierung"}, "805.80"},
		{"two rates by amount", map[string]any{"lines": []any{rated("1", "1000.00", "S", "8.1"), rated("1", "500.00", "S", "2.6")}}, map[string]any{"amount": "700.00"}, "700.00"},
		{"gross prices by percent", map[string]any{"vat_mode": "inclusive", "lines": []any{line("3", "333.35")}}, map[string]any{"percent": "33.33"}, "333.30"},
	} {
		t.Run(c.name, func(t *testing.T) {
			extra := c.extra
			if extra == nil {
				extra = map[string]any{"lines": []any{line("1", "1490.84")}}
			}
			src := e.issued(b, client, extra)
			cn := e.invoice(b, "POST", path(src.ID, "credit-note"), c.body, http.StatusCreated)
			if cn.PayableTotal != c.want || cn.Kind != "credit_note" {
				t.Fatalf("credit %s %s, want %s (invoice %s)", cn.Kind, cn.PayableTotal, c.want, src.PayableTotal)
			}
			e.invoice(b, "POST", path(cn.ID, "issue"), nil, http.StatusOK)
		})
	}
	src := e.issued(b, client, nil)
	e.fails(b, "POST", path(src.ID, "credit-note"), map[string]any{"percent": "50", "amount": "1"}, http.StatusUnprocessableEntity, "validation_failed", "percent")
	e.fails(b, "POST", path(src.ID, "credit-note"), map[string]any{"percent": "0"}, http.StatusUnprocessableEntity, "validation_failed", "percent")
	e.fails(b, "POST", path(src.ID, "credit-note"), map[string]any{"amount": "9999.00"}, http.StatusUnprocessableEntity, "validation_failed", "lines")
}
