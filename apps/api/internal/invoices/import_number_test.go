package invoices

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/http"
	"testing"
)

// An invoice imported as issued elsewhere keeps its own number. When that number is one the workspace's own series
// will reach, the next issue must skip it, never fail on the duplicate (which would block the series for the year).
func TestIssueSkipsNumberTakenByImportedInvoice(t *testing.T) {
	e := newEnv(t)
	b, clientID := e.ready()
	sess, docID := e.importSession(b)
	year := e.today()[:4]
	for _, n := range []string{year + "-001", year + "-002"} {
		if _, err := importOnce(e, sess, clientID, importData(t, map[string]any{"number": n, "issue_date": e.today(),
			"due_date": e.today()}), &docID); err != nil {
			t.Fatal(err)
		}
	}
	before, err := e.st.LegacyInvoiceNumberDigest(t.Context(), b.workspace)
	if err != nil {
		t.Fatal(err)
	}
	first := e.issued(b, clientID, nil)
	second := e.issued(b, clientID, map[string]any{"kind": "partial"}) // shares the invoice series
	if *first.Number != year+"-003" || *second.Number != year+"-004" {
		t.Fatalf("numbers %s, %s: want %s-003, %s-004", *first.Number, *second.Number, year, year)
	}
	if got := e.invoice(b, "GET", path(first.ID), nil, http.StatusOK); got.Status != "open" {
		t.Fatalf("status %s", got.Status)
	}
	numbers, err := e.st.LegacyInvoiceNumbers(t.Context(), b.workspace, "")
	if err != nil || len(numbers) != 4 {
		t.Fatalf("legacy migration inventory: %+v, %v", numbers, err)
	}
	seen := map[string]bool{}
	for _, row := range numbers {
		seen[row.Number] = true
	}
	for _, suffix := range []string{"-001", "-002", "-003", "-004"} {
		if !seen[year+suffix] {
			t.Fatal("missing legacy number", year+suffix)
		}
	}
	next, err := e.st.LegacyInvoiceNumbers(t.Context(), b.workspace, numbers[2].ID)
	if err != nil || len(next) != 1 || next[0] != numbers[3] {
		t.Fatalf("legacy cursor: %+v, %v", next, err)
	}

	after, err := e.st.LegacyInvoiceNumberDigest(t.Context(), b.workspace)
	if err != nil || before == after {
		t.Fatalf("issue changed inventory without changing digest: %v", err)
	}
	var expected [sha256.Size]byte
	for _, row := range numbers {
		expected = sha256.Sum256(append(expected[:], fmt.Sprintf("%s\x00%s\x00", row.ID, row.Number)...))
	}
	if after != hex.EncodeToString(expected[:]) {
		t.Fatal("migration pages and snapshot disagree")
	}

}
