package invoices

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"github.com/jackc/pgx/v5/pgconn"
	"helvetly.com/api/internal/store"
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

	legacyDraft := e.draft(b, clientID, map[string]any{"reference": "before cutover"})
	writer, err := e.raw.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer writer.Rollback(t.Context())
	if _, err := writer.Exec(t.Context(), "UPDATE invoices SET number=number || '-pending' WHERE id=$1", first.ID); err != nil {
		t.Fatal(err)
	}
	var busy *pgconn.PgError
	if _, err := e.raw.Exec(t.Context(), "SELECT id FROM workspaces WHERE id=$1 FOR UPDATE NOWAIT", b.workspace); !errors.As(err, &busy) || busy.Code != "55P03" {
		t.Fatalf("uncommitted legacy write did not exclude cutover: %v", err)
	}
	if err := writer.Rollback(t.Context()); err != nil {
		t.Fatal(err)
	}
	oldCounters, err := e.st.LegacyInvoiceCounters(t.Context(), b.workspace)
	if err != nil {
		t.Fatal(err)
	}
	if err := e.st.RaiseInvoiceCounter(t.Context(), b.workspace, "invoice", 0, 9007199254740993); err != nil {
		t.Fatal(err)
	}
	counters, err := e.st.LegacyInvoiceCounters(t.Context(), b.workspace)
	if err != nil || len(counters) == 0 || counters[0].Sequence != "9007199254740993" {
		t.Fatalf("legacy counters: %+v, %v", counters, err)
	}
	var tags [][]byte
	for _, row := range numbers {
		tag := sha256.Sum256([]byte(row.Number))
		tags = append(tags, tag[:])
	}
	missing := sha256.Sum256([]byte("missing"))
	initial := make([]byte, 64)
	initial[0] = 1
	for _, tc := range []struct {
		digest      string
		tags        [][]byte
		reserve, ok bool
	}{
		{after, tags, false, false}, {before, tags, true, false}, {after, tags[:3], false, false},
		{after, append(append([][]byte{}, tags[:3]...), missing[:]), false, false}, {after, tags, false, true},
	} {
		if err := e.st.Tx(t.Context(), func(q store.Q) error {
			if tc.reserve {
				for _, tag := range tags {
					ok, err := q.ReserveLegacyInvoiceNumber(t.Context(), b.workspace, tag)
					if err != nil || !ok {
						t.Fatalf("reserve: %t, %v", ok, err)
					}
				}
			}
			if tc.ok {
				ok, err := q.CloseLegacyNumbering(t.Context(), b.workspace, tc.digest, tc.tags, oldCounters, initial)
				if err != nil || ok {
					t.Fatalf("stale counters: %t, %v", ok, err)
				}
				ok, err = q.CloseLegacyNumbering(t.Context(), b.workspace, tc.digest, tc.tags, counters, initial)
				if err != nil || ok {
					t.Fatalf("cutover without numbering root: %t %v", ok, err)
				}
				if ok, err := q.AddPrivateRevisionTx(t.Context(), b.workspace, sess.User.ID, "00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002", make([]byte, 4427), "invoice-numbering"); err != nil || !ok {
					t.Fatalf("numbering root: %t %v", ok, err)
				}
				if ok, err := q.CloseLegacyNumbering(t.Context(), b.workspace, tc.digest, tc.tags, counters, initial[:20]); err != nil || ok {
					t.Fatalf("invalid counter: %t %v", ok, err)
				}

			}
			ok, err := q.CloseLegacyNumbering(t.Context(), b.workspace, tc.digest, tc.tags, counters, initial)
			if ok != tc.ok {
				t.Errorf("cutover with digest %s: %t", tc.digest, ok)
			}
			return err
		}); err != nil {
			t.Fatal(err)
		}
	}
	if err := e.st.Tx(t.Context(), func(q store.Q) error {
		ok, err := q.CloseLegacyNumbering(t.Context(), b.workspace, after, tags, counters, initial)
		if err != nil || !ok {
			t.Fatalf("exact cutover retry: %t %v", ok, err)
		}
		changed := bytes.Clone(initial)
		changed[1]++
		ok, err = q.CloseLegacyNumbering(t.Context(), b.workspace, after, tags, counters, changed)
		if err != nil || ok {
			t.Fatalf("changed cutover retry: %t %v", ok, err)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	var revision int64
	var cipher []byte
	if err := e.raw.QueryRow(t.Context(), "SELECT private_counter_revision,private_counter_envelope FROM workspaces WHERE id=$1", b.workspace).Scan(&revision, &cipher); err != nil || revision != 1 || !bytes.Equal(cipher, initial) {
		t.Fatalf("initial counter: %d %v", revision, err)
	}
	_, err = e.raw.Exec(t.Context(), "UPDATE invoices SET number=number || '-changed' WHERE id=$1", first.ID)
	e.fails(b, http.MethodPost, "/api/v1/invoices", map[string]any{
		"client_id": clientID, "lines": []any{line("1", "42.00")},
	}, http.StatusConflict, "private_invoice_required")
	e.fails(b, http.MethodPatch, path(legacyDraft.ID), map[string]any{"reference": "after cutover"},
		http.StatusConflict, "private_invoice_required")
	var reference string
	if err := e.raw.QueryRow(t.Context(), "SELECT reference FROM invoices WHERE id=$1", legacyDraft.ID).Scan(&reference); err != nil || reference != "before cutover" {
		t.Fatalf("pending legacy draft changed: %q (%v)", reference, err)
	}
	var constraint *pgconn.PgError
	if !errors.As(err, &constraint) || constraint.Code != "23514" {
		t.Fatalf("legacy number after cutover: %v", err)
	}
	if err := e.st.RaiseInvoiceCounter(t.Context(), b.workspace, "invoice", 0, 9007199254740994); !errors.As(err, &constraint) || constraint.Code != "23514" {
		t.Fatalf("counter after cutover: %v", err)
	}

}
