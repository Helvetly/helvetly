package invoices

import (
	"context"
	"net/http"
	"slices"
	"testing"
	"time"

	"helvetly.com/api/internal/store"
)

// An invoice's file is linked to the invoice's client once it is issued (in Helvetly or imported as issued
// elsewhere, credit notes too), and the client sees it in the portal with the invoice, never as a second shared file.
// A draft's original is not linked, and a link a person removed is not added again.
func TestRecordDocumentsLinkTheClient(t *testing.T) {
	e := newEnv(t)
	b, client := e.ready()
	ctx := context.Background()
	fileOf := func(id string) string {
		t.Helper()
		var doc string
		if err := e.raw.QueryRow(ctx, `SELECT d.id FROM documents d JOIN invoices i ON i.workspace_id = d.workspace_id
			AND (i.source_document_id = d.id OR i.pdf_key = d.object_key) WHERE i.id = $1`, id).Scan(&doc); err != nil {
			t.Fatal(err)
		}
		return doc
	}
	clientsOf := func(doc string) []string {
		t.Helper()
		var got []string
		if err := e.raw.QueryRow(ctx, `SELECT coalesce(array_agg(target_id ORDER BY target_id), '{}') FROM document_links
			WHERE document_id = $1 AND target_type = 'client'`, doc).Scan(&got); err != nil {
			t.Fatal(err)
		}
		return got
	}
	seenWith := func(doc string) []store.RecordShare {
		t.Helper()
		got, err := e.st.DocumentRecordShares(ctx, b.workspace, doc)
		if err != nil {
			t.Fatal(err)
		}
		if shares, err := e.st.DocumentShares(ctx, b.workspace, doc); err != nil || len(shares) != 0 {
			t.Fatalf("shared as a file too: %v %v", shares, err)
		}
		return got
	}

	issued := e.issued(b, client, nil)
	note := e.derived(b, issued.ID, "credit_note", nil)
	e.invoice(b, "POST", "/api/v1/invoices/"+note+"/issue", nil, http.StatusOK)
	sess, original := e.importSession(b)
	imported, err := importOnce(e, sess, client, importData(t, nil), &original)
	if err != nil {
		t.Fatal(err)
	}
	for name, id := range map[string]string{"issued": issued.ID, "credit note": note, "imported original": imported} {
		doc := fileOf(id)
		if got := clientsOf(doc); !slices.Equal(got, []string{client}) {
			t.Fatalf("%s: client links %v", name, got)
		}
		if got := seenWith(doc); len(got) != 1 || got[0].ClientID != client || got[0].Via != "invoice" {
			t.Fatalf("%s: seen in the portal by %+v", name, got)
		}
	}

	// A file linked to a draft is the draft's.
	draftOriginal := e.document(b.workspace, sess.User.ID, "Entwurf.pdf")
	if err := e.st.AddDocumentLink(ctx, b.workspace, draftOriginal, "invoice", e.draft(b, client, nil).ID, sess.User.ID, time.Now()); err != nil {
		t.Fatal(err)
	}
	if got := clientsOf(draftOriginal); len(got) != 0 {
		t.Fatalf("a draft's original is linked: %v", got)
	}
	if got := seenWith(draftOriginal); len(got) != 0 {
		t.Fatalf("a draft's original is in the portal: %+v", got)
	}

	// A person unlinks the client: renaming the file or the start-up backfill does not bring it back.
	doc := fileOf(issued.ID)
	if err := e.st.RemoveDocumentLink(ctx, b.workspace, doc, "client", client, time.Now()); err != nil {
		t.Fatal(err)
	}
	if _, err := e.raw.Exec(ctx, `UPDATE documents SET record_tags_current = false WHERE id = $1`, doc); err != nil {
		t.Fatal(err)
	}
	if err := e.st.AutoTag(ctx, b.workspace, doc, time.Now()); err != nil {
		t.Fatal(err)
	}
	if got := clientsOf(doc); len(got) != 0 {
		t.Fatalf("a removed client link came back: %v", got)
	}
}

// In participants mode the invoice addressed to a participant stays the company's: its file is linked to the company,
// and the portal shows it with the invoice (to the participant on the Invoices page), never as a participant share.
func TestParticipantInvoiceFileLinksTheCompany(t *testing.T) {
	e := newEnv(t)
	b, client := e.ready()
	e.participantClient(client)
	ctx := context.Background()
	inv := e.invoice(b, "POST", "/api/v1/invoices/"+e.addressedDraft(b, client, "con_l").ID+"/issue", nil, http.StatusOK)
	var doc string
	if err := e.raw.QueryRow(ctx, `SELECT d.id FROM documents d JOIN invoices i ON i.pdf_key = d.object_key WHERE i.id = $1`, inv.ID).Scan(&doc); err != nil {
		t.Fatal(err)
	}
	var linked []string
	if err := e.raw.QueryRow(ctx, `SELECT coalesce(array_agg(target_id), '{}') FROM document_links WHERE document_id = $1 AND target_type = 'client'`,
		doc).Scan(&linked); err != nil || !slices.Equal(linked, []string{client}) {
		t.Fatalf("client links %v %v", linked, err)
	}
	if got, err := e.st.DocumentParticipantShares(ctx, b.workspace, doc); err != nil || len(got) != 0 {
		t.Fatalf("participant shares %+v %v", got, err)
	}
	if got, err := e.st.DocumentRecordShares(ctx, b.workspace, doc); err != nil || len(got) != 1 || got[0].ClientID != client {
		t.Fatalf("seen in the portal by %+v %v", got, err)
	}
}
