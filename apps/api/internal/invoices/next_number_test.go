package invoices

import (
	"net/http"
	"testing"
)

func TestNextNumberPreview(t *testing.T) {
	e := newEnv(t)
	year := e.today()[:4]
	tests := []struct {
		name  string
		draft func(b *browser, clientID string) string // the draft to preview, in a fresh workspace
		want  string
	}{
		{"first invoice", func(b *browser, clientID string) string {
			return e.draft(b, clientID, nil).ID
		}, year + "-001"},
		{"after an issued one", func(b *browser, clientID string) string {
			e.issued(b, clientID, nil)
			return e.draft(b, clientID, nil).ID
		}, year + "-002"},
		{"skips numbers imported invoices took", func(b *browser, clientID string) string {
			sess, docID := e.importSession(b)
			for _, n := range []string{"-001", "-002"} {
				data := importData(t, map[string]any{"number": year + n, "issue_date": e.today(), "due_date": e.today()})
				if _, err := importOnce(e, sess, clientID, data, &docID); err != nil {
					t.Fatal(err)
				}
				docID = e.document(b.workspace, sess.User.ID, "original"+n+".pdf")
			}
			return e.draft(b, clientID, nil).ID
		}, year + "-003"},
		{"credit note has its own prefixed series", func(b *browser, clientID string) string {
			inv := e.issued(b, clientID, nil)
			return e.invoice(b, "POST", "/api/v1/invoices/"+inv.ID+"/credit-note",
				map[string]any{"lines": []any{line("1", "10")}}, http.StatusCreated).ID
		}, "CN-" + year + "-001"},
		{"proforma", func(b *browser, clientID string) string {
			return e.draft(b, clientID, map[string]any{"kind": "proforma"}).ID
		}, "PF-" + year + "-001"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			b, clientID := e.ready()
			id := tc.draft(b, clientID)
			var got struct{ Data struct{ Number string } }
			e.do(b, "GET", "/api/v1/invoices/"+id+"/next-number", nil, http.StatusOK, &got)
			e.do(b, "GET", "/api/v1/invoices/"+id+"/next-number", nil, http.StatusOK, &got) // a peek takes nothing
			if got.Data.Number != tc.want {
				t.Fatalf("preview %q, want %q", got.Data.Number, tc.want)
			}
			if issued := e.invoice(b, "POST", "/api/v1/invoices/"+id+"/issue", nil, http.StatusOK); *issued.Number != tc.want {
				t.Fatalf("issued as %q after previewing %q", *issued.Number, tc.want)
			}
			e.fails(b, "GET", "/api/v1/invoices/"+id+"/next-number", nil, http.StatusConflict, "invalid_state")
		})
	}
	b, _ := e.ready()
	e.fails(b, "GET", "/api/v1/invoices/inv_missing/next-number", nil, http.StatusNotFound, "not_found")
}
