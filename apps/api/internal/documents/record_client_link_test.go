package documents

import (
	"context"
	"slices"
	"testing"
	"time"
)

func (a *autoEnv) clientLinks(doc string) []string {
	a.e.t.Helper()
	var got []string
	if err := a.e.raw.QueryRow(context.Background(), `SELECT coalesce(array_agg(target_id ORDER BY target_id), '{}') FROM document_links
		WHERE document_id = $1 AND target_type = 'client'`, doc).Scan(&got); err != nil {
		a.e.t.Fatal(err)
	}
	return got
}

// Each record's file is linked to the record's client when it is filed; the portal shows it with its record.
func TestRecordFilesLinkTheirClient(t *testing.T) {
	a := newAutoEnv(t)
	ctx := context.Background()
	for _, tc := range []struct {
		name   string
		make   func() string
		client string
		via    string // "" when the portal shows it with no record
	}{
		{"sent quote revision", func() string {
			d := a.file("")
			q := a.quote(a.beta, "2026/Q/010", "quotes/other.pdf")
			a.exec(`INSERT INTO quote_revisions (workspace_id, quote_id, revision, sent_to, snapshot, pdf_key, created_at)
				VALUES ($1, $2, 1, '{}', '{}', $3, now())`, a.b.workspace, q, a.key(d.ID))
			if err := a.e.st.AutoTag(ctx, a.b.workspace, d.ID, time.Now()); err != nil { // AddQuoteRevision's tagging
				t.Fatal(err)
			}
			return d.ID
		}, a.beta, "quote"},
		{"contract from a quote", func() string { return a.contract("2026/Q/011", "2026/C/011").ID }, a.acme, ""},
		{"signed copy of a contract", func() string {
			original := a.contract("2026/Q/012", "2026/C/012")
			signed := a.file("")
			a.exec(`INSERT INTO signature_requests (id, workspace_id, document_id, signed_document_id, title, signing_order, status,
					original_key, original_sha256, page_count, expires_at, created_at, updated_at)
				VALUES ('sig_link', $1, $2, $3, 'Contract', 'parallel', 'pending', 'k', repeat('a', 64), 1, now(), now(), now())`,
				a.b.workspace, original.ID, signed.ID)
			if err := a.e.st.CompleteSignatureRequest(ctx, "sig_link", signed.ID, "abc", time.Now()); err != nil {
				t.Fatal(err)
			}
			return signed.ID
		}, a.acme, "signature"},
		{"plain file", func() string { return a.file("").ID }, "", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			id := tc.make()
			want := []string{}
			if tc.client != "" {
				want = []string{tc.client}
			}
			if got := a.clientLinks(id); !slices.Equal(got, want) {
				t.Fatalf("client links %v, want %v", got, want)
			}
			seen, err := a.e.st.DocumentRecordShares(ctx, a.b.workspace, id)
			if err != nil {
				t.Fatal(err)
			}
			if tc.via == "" && len(seen) != 0 || tc.via != "" && (len(seen) != 1 || seen[0].ClientID != tc.client || seen[0].Via != tc.via) {
				t.Fatalf("seen in the portal by %+v, want %s via %q", seen, tc.client, tc.via)
			}
		})
	}
}

// The start-up backfill links the files from before once; a link a person removes afterwards stays removed, also
// through another backfill.
func TestBackfillLinksRecordFilesOnce(t *testing.T) {
	a := newAutoEnv(t)
	ctx := context.Background()
	inv := a.file(a.e.recordFolder(a.b, a.acme, "invoices", 2026))
	a.e.invoice(a.b, a.acme, "invoice", "2026/IN/043", 2026, inv.ID)
	// As 00126 finds it: tagged before, never linked.
	a.exec(`DELETE FROM document_links WHERE document_id = $1 AND target_type = 'client'`, inv.ID)
	a.exec(`UPDATE documents SET auto_linked_client = NULL, record_tags_current = false WHERE id = $1`, inv.ID)
	for run := range 2 {
		if err := a.e.svc.BackfillAutoTags(ctx); err != nil {
			t.Fatal(err)
		}
		if got := a.clientLinks(inv.ID); !slices.Equal(got, []string{a.acme}) {
			t.Fatalf("run %d: client links %v", run, got)
		}
		a.exec(`UPDATE documents SET record_tags_current = false WHERE id = $1`, inv.ID)
	}
	a.e.do(a.b, "DELETE", "/api/v1/documents/"+inv.ID+"/links/client/"+a.acme, nil, 200, nil)
	a.exec(`UPDATE documents SET record_tags_current = false WHERE id = $1`, inv.ID)
	if err := a.e.svc.BackfillAutoTags(ctx); err != nil {
		t.Fatal(err)
	}
	if got := a.clientLinks(inv.ID); len(got) != 0 {
		t.Fatalf("an unlinked client came back: %v", got)
	}
}
