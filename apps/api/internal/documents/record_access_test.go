package documents

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

func TestFiledRecordDocumentAccess(t *testing.T) {
	a := newAutoEnv(t)
	e, owner, ctx := a.e, a.b, t.Context()
	member := e.join(owner.workspace, "member")
	folder := e.folder(owner, "Records", nil)
	ordinary := a.file(folder.ID)
	invoice, payment, refund := e.paidInvoice(owner, a.acme, "2026-03-04")
	archived, imported := a.file(folder.ID), a.file(folder.ID)
	a.exec(`UPDATE invoices SET pdf_key = $2, source_document_id = $3 WHERE id = $1`, invoice, a.key(archived.ID), imported.ID)
	quote, revision := a.file(folder.ID), a.file(folder.ID)
	quoteID := a.quote(a.acme, "2026/Q/041", a.key(quote.ID))
	a.exec(`INSERT INTO quote_revisions (workspace_id, quote_id, revision, sent_to, snapshot, pdf_key, created_at)
		VALUES ($1, $2, 1, '{}', '{}', $3, now())`, owner.workspace, quoteID, a.key(revision.ID))
	// Filed records are linked to their client: the record's access decides, not the client's.
	for _, d := range []store.Document{archived, imported, quote, revision} {
		if got := a.retag(d.ID).Links; !slices.ContainsFunc(got, func(l store.DocumentLink) bool { return l.Type == "client" }) {
			t.Fatalf("%s is not linked to its client: %+v", d.ID, got)
		}
	}
	contract := a.contract("2026/Q/042", "2026/C/041")
	signed := a.file(folder.ID)
	a.exec(`INSERT INTO signature_requests (id, workspace_id, document_id, signed_document_id, title, signing_order, status,
		original_key, original_sha256, page_count, expires_at, created_at, updated_at, completed_at)
		VALUES ($1, $2, $3, $4, 'Contract', 'parallel', 'completed', 'k', repeat('a', 64), 1, now(), now(), now(), now())`,
		"sig_access", owner.workspace, contract.ID, signed.ID)
	receipt, paymentFile, refundFile, clientFile := a.file(folder.ID), a.file(folder.ID), a.file(folder.ID), a.file(folder.ID)
	legacyReceipt := a.file(folder.ID)
	expense := e.expense(owner, "", "2026-03-04")
	a.exec(`INSERT INTO expense_receipts (id, expense_id, workspace_id, object_key, name, size, content_type, created_at)
		VALUES ($1,$2,$3,$4,'Receipt.pdf',1,'application/pdf',now())`, "erp_access", expense, owner.workspace, a.key(legacyReceipt.ID))
	for _, link := range []struct{ id, kind, target string }{
		{receipt.ID, "expense", expense},
		{paymentFile.ID, "payment", payment},
		{refundFile.ID, "refund", refund},
		{clientFile.ID, "client", a.acme},
	} {
		if err := e.st.AddDocumentLink(ctx, owner.workspace, link.id, link.kind, link.target, owner.user, time.Now()); err != nil {
			t.Fatal(err)
		}
	}
	engagementFile := a.file(folder.ID)
	engagement := &store.Engagement{ID: auth.NewID("eng"), ClientID: a.acme, Title: "Translation", Quantity: 30500,
		Billing: "advance", PriceBasis: "net", UnitPrice: 12050, Currency: "CHF", VATCategory: "S", VATRate: 810,
		StartDate: "2026-01-31", Recurrence: "monthly", Interval: 1, DocumentID: &engagementFile.ID}
	if err := e.st.CreateEngagement(ctx, owner.workspace, engagement, time.Now()); err != nil {
		t.Fatal(err)
	}
	var firstCopy one[store.Document]
	e.do(owner, "POST", "/api/v1/documents/"+archived.ID+"/copy", map[string]any{}, 201, &firstCopy)
	privateID := auth.NewID("doc")
	if err := e.st.CreateDocument(ctx, owner.workspace, owner.user, store.Document{
		ID: privateID, Name: "Private payroll.pdf", ContentType: "application/pdf", HRPrivate: true,
		ObjectKey: "hr/" + privateID, Size: 1, CreatedAt: time.Now(),
	}); err != nil {
		t.Fatal(err)
	}
	setScope := func(scopes ...string) {
		t.Helper()
		if err := e.st.SetMemberRole(ctx, owner.workspace, member.user, "member", scopes); err != nil {
			t.Fatal(err)
		}
	}
	for _, tc := range []struct {
		name, id, scope string
	}{
		{"issued invoice", archived.ID, "read:invoices"},
		{"imported original", imported.ID, "read:invoices"},
		{"copy", firstCopy.Data.ID, "read:invoices"},
		{"payment attachment", paymentFile.ID, "read:invoices"},
		{"refund attachment", refundFile.ID, "read:invoices"},
		{"quote", quote.ID, "read:invoices"},
		{"quote revision", revision.ID, "read:invoices"},
		{"contract", contract.ID, "read:invoices"},
		{"signed contract", signed.ID, "read:invoices"},
		{"expense receipt", receipt.ID, "read:expenses"},
		{"legacy expense receipt", legacyReceipt.ID, "read:expenses"},
		{"client file", clientFile.ID, "read:clients"},
		{"engagement attachment", engagementFile.ID, "read:engagements"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := "/api/v1/documents/" + tc.id
			var link one[struct{ ID, Token string }]
			e.do(owner, "POST", path+"/share-links", map[string]any{}, 201, &link)
			e.do(owner, "POST", path+"/shares", map[string]any{"client_id": a.acme}, 204, nil)
			setScope("write:documents")
			var list one[[]store.Document]
			e.do(member, "GET", "/api/v1/documents", nil, 200, &list)
			if len(list.Data) != 1 || list.Data[0].ID != ordinary.ID {
				t.Fatalf("visible files: %v", list.Data)
			}
			for _, suffix := range []string{"", "/download", "/content", "/shares", "/share-links"} {
				e.do(member, "GET", path+suffix, nil, 404, nil)
			}
			e.do(member, "POST", path+"/copy", map[string]any{}, 404, nil)
			e.do(member, "POST", path+"/share-links", map[string]any{}, 404, nil)
			e.do(member, "DELETE", path+"/share-links?id="+link.Data.ID, nil, 404, nil)
			e.do(member, "POST", path+"/shares", map[string]any{"client_id": a.beta}, 404, nil)
			e.do(member, "DELETE", path+"/shares?client_id="+a.acme, nil, 404, nil)
			form := url.Values{"token": {link.Data.Token}}.Encode()
			for _, tc := range []struct {
				recipient *browser
				status    int
			}{{member, 404}, {nil, 200}} {
				resp, _ := e.send(tc.recipient, "POST", "/api/v1/public/document-share/download",
					bytes.NewBufferString(form), "application/x-www-form-urlencoded")
				if resp.StatusCode != tc.status {
					t.Fatalf("existing public share status %d, want %d", resp.StatusCode, tc.status)
				}
			}
			setScope("read:documents", tc.scope)
			e.do(member, "GET", path, nil, 200, nil)
			e.do(member, "GET", path+"/download", nil, http.StatusFound, nil)
			e.do(member, "GET", path+"/shares", nil, 200, nil)
			e.do(member, "GET", path+"/share-links", nil, 200, nil)
		})
	}
	setScope("write:documents")
	e.do(member, "GET", "/api/v1/documents/"+privateID, nil, 404, nil)
	e.do(owner, "GET", "/api/v1/documents/"+privateID+"/download", nil, 404, nil)
	e.do(owner, "POST", "/api/v1/documents/"+privateID+"/share-links", map[string]any{}, 404, nil)
	var folders one[[]store.Folder]
	e.do(member, "GET", "/api/v1/documents/folders", nil, 200, &folders)
	i := slices.IndexFunc(folders.Data, func(f store.Folder) bool { return f.ID == folder.ID })
	if i < 0 || folders.Data[i].TotalFiles != 1 {
		t.Fatalf("folder totals: %+v", folders.Data)
	}
	var groups one[struct{ Groups []store.DocumentGroup }]
	e.do(member, "GET", "/api/v1/documents/groups?group=type", nil, 200, &groups)
	if len(groups.Data.Groups) != 1 || groups.Data.Groups[0].Count != 1 {
		t.Fatalf("groups: %+v", groups.Data.Groups)
	}
	resp, raw := e.send(member, "GET", "/api/v1/documents/groups/zip", nil, "")
	if resp.StatusCode != 200 {
		t.Fatalf("ZIP: %d %s", resp.StatusCode, raw)
	}
	files := readZip(t, raw)
	for name := range files {
		if !strings.HasSuffix(name, "/"+ordinary.Name) && name != ordinary.Name {
			t.Errorf("ZIP includes %s", name)
		}
	}
	if len(files) != 1 {
		t.Fatalf("ZIP includes %d files, want 1", len(files))
	}
	setScope("read:documents", "read:invoices")
	var queued one[store.ZipExport]
	e.do(member, "POST", "/api/v1/documents/groups/zip", nil, 202, &queued)
	e.svc.ZipExportsTick(ctx)
	path := "/api/v1/documents/exports/" + queued.Data.ID + "/download"
	e.do(member, "GET", path, nil, http.StatusFound, nil)
	setScope("read:documents")
	e.fails(member, "GET", path, nil, http.StatusGone, "zip_expired")

	setScope("read:documents", "read:invoices")
	e.do(member, "POST", "/api/v1/documents/groups/zip", nil, 202, &queued)
	setScope("read:documents")
	e.svc.ZipExportsTick(ctx)
	e.files.proxy = true
	resp, raw = e.send(member, "GET", "/api/v1/documents/exports/"+queued.Data.ID+"/download", nil, "")
	if resp.StatusCode != 200 || len(readZip(t, raw)) != 1 {
		t.Fatalf("queued ZIP after scope change: %d", resp.StatusCode)
	}
}

func TestFiledQuotePublicShareUsesBearerScopes(t *testing.T) {
	a := newAutoEnv(t)
	e, owner, ctx := a.e, a.b, t.Context()
	member := e.join(owner.workspace, "member")
	if err := e.st.SetMemberRole(ctx, owner.workspace, member.user, "member", []string{"read:documents", "read:invoices", "read:api"}); err != nil {
		t.Fatal(err)
	}
	doc := a.file("")
	a.quote(a.acme, "2026/Q/031", a.key(doc.ID))
	var link one[struct{ Token string }]
	e.do(owner, "POST", "/api/v1/documents/"+doc.ID+"/share-links", map[string]any{}, 201, &link)
	form := url.Values{"token": {link.Data.Token}}.Encode()

	for _, tc := range []struct {
		scopes []string
		want   int
	}{
		{[]string{"read:documents"}, http.StatusNotFound},
		{[]string{"read:quotes"}, http.StatusNotFound},
		{[]string{"read:documents", "read:invoices"}, http.StatusNotFound},
		{[]string{"read:documents", "read:quotes"}, http.StatusOK},
	} {
		secret := auth.NewID("hvt")
		hash := sha256.Sum256([]byte(secret))
		token := store.APIToken{ID: auth.NewID("tok"), Name: "Test document share", Prefix: secret[:8],
			Workspace: store.TokenSpace{ID: owner.workspace}, Scopes: tc.scopes, CreatedAt: time.Now()}
		if ok, err := e.st.CreateAPIToken(ctx, token, member.user, hex.EncodeToString(hash[:])); err != nil || !ok {
			t.Fatalf("creating API token: %v, %v", ok, err)
		}
		resp, _ := e.send(nil, "POST", "/api/v1/public/document-share/download", bytes.NewBufferString(form),
			"application/x-www-form-urlencoded", "Authorization", "Bearer "+secret)
		if resp.StatusCode != tc.want {
			t.Fatalf("bearer scopes %v: %d, want %d", tc.scopes, resp.StatusCode, tc.want)
		}
	}
}

func TestCopyKeepsSourceRestrictionsWhenOriginalIsTrashed(t *testing.T) {
	a := newAutoEnv(t)
	e, owner := a.e, a.b
	member := e.join(owner.workspace, "member")
	if err := e.st.SetMemberRole(t.Context(), owner.workspace, member.user, "member", []string{"read:documents"}); err != nil {
		t.Fatal(err)
	}
	original := a.file("")
	a.quote(a.acme, "2026/Q/032", a.key(original.ID))
	var copy one[store.Document]
	e.do(owner, "POST", "/api/v1/documents/"+original.ID+"/copy", map[string]any{}, 201, &copy)
	a.exec(`UPDATE documents SET deleted_at = now() WHERE id = $1`, original.ID)
	path := "/api/v1/documents/" + copy.Data.ID
	e.do(member, "GET", path, nil, http.StatusNotFound, nil)
	e.do(member, "GET", path+"/download", nil, http.StatusNotFound, nil)
	e.do(owner, "GET", path+"/download", nil, http.StatusFound, nil)
}
