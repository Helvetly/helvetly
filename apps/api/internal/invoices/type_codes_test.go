package invoices

import (
	"context"
	"net/http"
	"testing"
)

func TestTypeCodesSettings(t *testing.T) {
	e := newEnv(t)
	b, clientID := e.ready()
	var got struct{ Data Settings }
	e.do(b, "GET", "/api/v1/invoice-settings", nil, http.StatusOK, &got)
	if c := got.Data.TypeCodes; c["invoice"] != "INV" || c["credit_note"] != "CN" || c["quote"] != "Q" || c["contract"] != "C" {
		t.Fatalf("defaults: %v", c)
	}
	for _, tc := range []struct {
		name  string
		codes map[string]any
		field string
	}{
		{"too long", map[string]any{"invoice": "INVOICE"}, "type_codes.invoice"},
		{"a dash", map[string]any{"invoice": "IN-V"}, "type_codes.invoice"},
		{"blank", map[string]any{"invoice": " "}, "type_codes.invoice"},
		{"null", map[string]any{"invoice": nil}, "type_codes.invoice"},
		{"no such kind", map[string]any{"partial": "P"}, "type_codes.partial"},
		{"the same as another", map[string]any{"quote": "inv"}, "type_codes.quote"},
		{"two new the same", map[string]any{"invoice": "R", "credit_note": "R"}, "type_codes.credit_note"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e.fails(b, "PUT", "/api/v1/invoice-settings", map[string]any{"type_codes": tc.codes},
				http.StatusUnprocessableEntity, "validation_failed", tc.field)
		})
	}
	e.fails(b, "PUT", "/api/v1/invoice-settings", map[string]any{"type_codes": []string{"INV"}},
		http.StatusUnprocessableEntity, "validation_failed", "type_codes")

	// counters go by series: a code changed mid-year continues the sequence, and issued numbers keep theirs
	e.do(b, "PUT", "/api/v1/invoice-settings", map[string]any{"number_format": "{TYPE}-{YYYY}-{NNN}"}, http.StatusOK, nil)
	first := e.issued(b, clientID, map[string]any{"issue_date": "2026-03-01"})
	e.do(b, "PUT", "/api/v1/invoice-settings", map[string]any{"type_codes": map[string]any{"invoice": " in ", "credit_note": "GS"}}, http.StatusOK, &got)
	if got.Data.TypeCodes["invoice"] != "IN" || got.Data.TypeCodes["credit_note"] != "GS" || got.Data.TypeCodes["quote"] != "Q" {
		t.Fatalf("saved: %v", got.Data.TypeCodes)
	}
	second := e.issued(b, clientID, map[string]any{"issue_date": "2026-03-02"})
	partial := e.issued(b, clientID, map[string]any{"issue_date": "2026-03-02", "kind": "partial"})
	var firstNow Invoice
	e.do(b, "GET", "/api/v1/invoices/"+first.ID, nil, http.StatusOK, &struct{ Data *Invoice }{&firstNow})
	if *first.Number != "INV-2026-001" || *firstNow.Number != "INV-2026-001" || *second.Number != "IN-2026-002" ||
		*partial.Number != "IN-2026-003" {
		t.Fatalf("numbers: %s (now %s), %s, %s", *first.Number, *firstNow.Number, *second.Number, *partial.Number)
	}
	// a swap back is allowed: INV was free again, and the series goes on
	e.do(b, "PUT", "/api/v1/invoice-settings", map[string]any{"type_codes": map[string]any{"invoice": "INV"}}, http.StatusOK, nil)
	if third := e.issued(b, clientID, map[string]any{"issue_date": "2026-03-03"}); *third.Number != "INV-2026-004" {
		t.Fatalf("back to INV: %s", *third.Number)
	}
	quote, err := e.svc.QuoteNumber(context.Background(), e.st.Q, b.workspace, "2026-03-01", 1)
	if err != nil || quote != "Q-2026-001" {
		t.Fatalf("quote: %q, %v", quote, err)
	}

	var audited int
	if err := e.raw.QueryRow(context.Background(), `SELECT count(*) FROM financial_events WHERE workspace_id = $1
		AND kind = 'workspace.type_codes_changed'`, b.workspace).Scan(&audited); err != nil || audited != 2 {
		t.Fatalf("audited %d times: %v", audited, err)
	}
	// saving other settings leaves the codes and logs nothing
	e.do(b, "PUT", "/api/v1/invoice-settings", map[string]any{"default_terms_days": 20}, http.StatusOK, &got)
	if got.Data.TypeCodes["credit_note"] != "GS" {
		t.Fatalf("kept: %v", got.Data.TypeCodes)
	}
}

func TestTypeCodesNumberQuotesAndContracts(t *testing.T) {
	e := newEnv(t)
	b, _ := e.ready()
	ctx := context.Background()
	e.do(b, "PUT", "/api/v1/invoice-settings", map[string]any{"type_codes": map[string]any{"quote": "OF", "contract": "V"}}, http.StatusOK, nil)
	for _, tc := range []struct{ format, quote, contract string }{
		{"{YYYY}-{NNN}", "OF-2026-007", "V-2026-007"}, // the default formats print the codes too
		{"{YYYY}/{TYPE}/{NNN}", "2026/OF/007", "2026/V/007"},
	} {
		e.do(b, "PUT", "/api/v1/invoice-settings", map[string]any{"number_format": tc.format}, http.StatusOK, nil)
		q, err := e.svc.QuoteNumber(ctx, e.st.Q, b.workspace, "2026-03-01", 7)
		c, err2 := e.svc.ContractNumber(ctx, e.st.Q, b.workspace, "2026-03-01", 7)
		if err != nil || err2 != nil || q != tc.quote || c != tc.contract {
			t.Errorf("%s: %q %q (%v %v), want %q %q", tc.format, q, c, err, err2, tc.quote, tc.contract)
		}
	}
}
