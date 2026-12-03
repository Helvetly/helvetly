package invoices

import (
	"context"
	"net/http"
	"slices"
	"testing"
	"time"

	"helvetly.com/api/internal/mail"
)

// Files from Documents go out with the invoice email when the member can read them; another workspace's, HR files,
// trashed ones and too many bytes are refused before anything is sent, and the delivery keeps their names.
func TestSendExtraAttachments(t *testing.T) {
	e := newEnv(t)
	b, clientID := e.ready()
	inv := e.issued(b, clientID, nil)
	path := "/api/v1/invoices/" + inv.ID + "/send"
	ctx, owner := context.Background(), e.userID(b)
	stored := func(ws, name string) string {
		id := e.document(ws, owner, name)
		e.files.objects["workspaces/"+ws+"/documents/"+id] = []byte("PDF bytes")
		return id
	}
	terms, offer := stored(b.workspace, "Terms.pdf"), stored(b.workspace, "Offer.pdf")
	hr := stored(b.workspace, "payslip.pdf")
	if _, err := e.raw.Exec(ctx, `UPDATE documents SET hr_private = true WHERE id = $1`, hr); err != nil {
		t.Fatal(err)
	}
	trashed := stored(b.workspace, "old.pdf")
	if _, err := e.st.TrashDocument(ctx, b.workspace, trashed, owner, "2026-01-01", time.Now()); err != nil {
		t.Fatal(err)
	}
	other := e.workspace()
	foreign := e.document(other.workspace, e.userID(other), "theirs.pdf")
	big1, big2 := stored(b.workspace, "scan-1.pdf"), stored(b.workspace, "scan-2.pdf")
	if _, err := e.raw.Exec(ctx, `UPDATE documents SET size = 13 << 20 WHERE id = ANY($1)`, []string{big1, big2}); err != nil {
		t.Fatal(err)
	}

	refused := []struct {
		name, code, field string
		ids               []string
	}{
		{"another workspace's file", "validation_failed", "document_ids.1", []string{terms, foreign}},
		{"HR file", "validation_failed", "document_ids.0", []string{hr}},
		{"file in the trash", "validation_failed", "document_ids.0", []string{trashed}},
		{"missing file", "validation_failed", "document_ids.0", []string{"doc_missing"}},
		{"too many files", "validation_failed", "document_ids", slices.Repeat([]string{terms}, 11)},
		{"too large together", "attachments_too_large", "", []string{big1, big2}},
	}
	for _, tc := range refused {
		t.Run(tc.name, func(t *testing.T) {
			sent := len(e.mail.sent)
			var fields []string
			if tc.field != "" {
				fields = append(fields, tc.field)
			}
			e.fails(b, "POST", path, map[string]any{"document_ids": tc.ids}, http.StatusUnprocessableEntity, tc.code, fields...)
			if len(e.mail.sent) != sent {
				t.Fatal("a refused send went out")
			}
		})
	}

	e.do(b, "POST", path, map[string]any{"document_ids": []string{terms, offer, terms}}, http.StatusOK, nil)
	m := e.mail.sent[len(e.mail.sent)-1]
	if names := attachmentNames(m); len(names) != 3 || !slices.Equal(names[1:], []string{"Terms.pdf", "Offer.pdf"}) ||
		string(m.Attachments[1].Data) != "PDF bytes" {
		t.Fatalf("attachments: %v", names)
	}
	var emails struct {
		Data []struct {
			Kind        string   `json:"kind"`
			Attachments []string `json:"attachments"`
		}
	}
	e.do(b, "GET", "/api/v1/invoices/"+inv.ID+"/emails", nil, http.StatusOK, &emails)
	if len(emails.Data) == 0 || !slices.Equal(emails.Data[0].Attachments, []string{"Terms.pdf", "Offer.pdf"}) {
		t.Fatalf("emails: %+v", emails.Data)
	}

	// Without Documents access a member attaches only the client's own files.
	member := e.join(b.workspace, "member")
	if _, err := e.raw.Exec(ctx, `UPDATE workspace_members SET scopes = ARRAY['read:invoices', 'write:invoices'] WHERE workspace_id = $1 AND user_id = $2`,
		b.workspace, e.userID(member)); err != nil {
		t.Fatal(err)
	}
	e.fails(member, "POST", path, map[string]any{"document_ids": []string{terms}}, http.StatusUnprocessableEntity, "validation_failed", "document_ids.0")
	if err := e.st.AddDocumentLink(ctx, b.workspace, terms, "client", clientID, owner, time.Now()); err != nil {
		t.Fatal(err)
	}
	e.do(member, "POST", path, map[string]any{"document_ids": []string{terms}}, http.StatusOK, nil)
	if names := attachmentNames(e.mail.sent[len(e.mail.sent)-1]); !slices.Equal(names[1:], []string{"Terms.pdf"}) {
		t.Fatalf("client file: %v", names)
	}
}

func attachmentNames(m mail.Message) []string {
	names := make([]string, len(m.Attachments))
	for i, a := range m.Attachments {
		names[i] = a.Name
	}
	return names
}
