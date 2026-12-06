package documents

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"slices"
	"testing"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/uploads"
)

func TestPrivateDocumentInClientFolderSkipsAutomaticMetadata(t *testing.T) {
	e := newEnv(t)
	owner := e.workspace()
	client := e.client(owner, "Confidential Corporation")
	folder, err := e.st.ClientRecordFolder(t.Context(), owner.workspace, client, "documents", time.Now().Year(), owner.user, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	plain := e.uploaded(owner, "standard.pdf", pdf, "folder_id", folder)
	if !slices.Contains(plain.Tags, "confidential-corporation") {
		t.Fatalf("standard document lost its client tag: %v", plain.Tags)
	}
	const name = "c05c93f1-f4d1-47db-b4db-b256a563df18.9ad82ea0-0cb2-48ca-8de5-4a96912bf1b8.json"
	payload := make([]byte, 4427)
	payload[0] = 2
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	part, err := form.CreateFormFile("file", name)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := io.WriteString(part, uploads.PrivateFilePrefix(name)+base64.StdEncoding.EncodeToString(payload)+`"}`); err != nil {
		t.Fatal(err)
	}
	if err := form.WriteField("client_id", client); err != nil {
		t.Fatal(err)
	}
	if err := form.WriteField("folder_id", folder); err != nil {
		t.Fatal(err)
	}
	if err := form.Close(); err != nil {
		t.Fatal(err)
	}
	res, raw := e.send(owner, "POST", "/api/v1/documents", &body, form.FormDataContentType(),
		"X-Helvetly-Workspace", owner.workspace, "X-Helvetly-User", owner.user)
	var out one[store.Document]
	if res.StatusCode != http.StatusCreated || json.Unmarshal(raw, &out) != nil {
		t.Fatalf("encrypted upload: %d %s", res.StatusCode, raw)
	}
	if len(out.Data.Tags) != 0 || len(out.Data.Links) != 1 || out.Data.Links[0].ID != client {
		t.Fatalf("unexpected metadata after upload: %+v", out.Data)
	}
	f := e.folder(owner, "Destination", nil)
	e.do(owner, "PATCH", "/api/v1/documents/"+out.Data.ID, map[string]any{"folder_id": f.ID}, http.StatusOK, nil)
	copied := one[store.Document]{}
	e.do(owner, "POST", "/api/v1/documents/"+out.Data.ID+"/copy", map[string]any{}, http.StatusCreated, &copied)
	e.do(owner, "POST", "/api/v1/documents/"+copied.Data.ID+"/links", map[string]any{"type": "client", "id": client}, http.StatusCreated, nil)
	if got := e.get(owner, copied.Data.ID); len(got.Tags) != 0 {
		t.Fatalf("copy acquired tags when linked: %v", got.Tags)
	}
}

func TestPrivateUploadPolicyRejectsPlainDocumentCopies(t *testing.T) {
	e := newEnv(t)
	owner := e.workspace()
	plain := e.uploaded(owner, "legacy.pdf", pdf)
	path := "/api/v1/documents/" + plain.ID + "/copy"
	body := map[string]any{}
	e.do(owner, "POST", path, body, http.StatusCreated, nil)

	const name = "c05c93f1-f4d1-47db-b4db-b256a563df18.9ad82ea0-0cb2-48ca-8de5-4a96912bf1b8.json"
	payload := make([]byte, 4427)
	payload[0] = 2
	envelope := uploads.PrivateFilePrefix(name) + base64.StdEncoding.EncodeToString(payload) + `"}`
	sealed := e.uploaded(owner, name, envelope)
	if err := e.st.RequirePrivateDocumentUploads(t.Context(), owner.workspace); err != nil {
		t.Fatal(err)
	}
	before := e.files.count()
	e.fails(owner, "POST", path, body, http.StatusConflict, "private_upload_required")
	if e.files.count() != before || e.list(owner, "").Meta.Total != before {
		t.Fatal("refused copy left a document or an object")
	}
	if _, err := e.raw.Exec(t.Context(), "UPDATE documents SET name='legacy private label.json' WHERE id=$1", sealed.ID); err != nil {
		t.Fatal(err)
	}
	var copied one[store.Document]
	e.do(owner, "POST", "/api/v1/documents/"+sealed.ID+"/copy", body, http.StatusCreated, &copied)
	got := e.get(owner, copied.Data.ID)
	if got.ID == sealed.ID || got.Name != name || got.SHA256 == nil || sealed.SHA256 == nil || *got.SHA256 != *sealed.SHA256 {
		t.Fatalf("encrypted copy changed the envelope: %+v", got)
	}
}

func TestPrivateDocumentRejectsPlainMetadataChanges(t *testing.T) {
	e := newEnv(t)
	owner := e.workspace()
	const name = "c05c93f1-f4d1-47db-b4db-b256a563df18.9ad82ea0-0cb2-48ca-8de5-4a96912bf1b8.json"
	payload := make([]byte, 4427)
	payload[0] = 2
	file := e.uploaded(owner, name, uploads.PrivateFilePrefix(name)+base64.StdEncoding.EncodeToString(payload)+`"}`)
	path := "/api/v1/documents/" + file.ID
	e.fails(owner, "PATCH", path, map[string]any{"tags": []string{"confidential"}}, http.StatusConflict, "private_metadata_required")
	e.fails(owner, "PATCH", path, map[string]any{"name": "secret.pdf"}, http.StatusConflict, "private_name_required")
	e.do(owner, "POST", "/api/v1/documents/organize/apply", map[string]any{"items": []map[string]any{
		{"document_id": file.ID, "folder": "Confidential", "tags": []string{"confidential"}},
	}}, http.StatusOK, nil)
	e.do(owner, "POST", "/api/v1/documents/organize/undo", map[string]any{"previous": []map[string]any{
		{"document_id": file.ID, "folder_id": nil, "tags": []string{"confidential"}},
	}}, http.StatusOK, nil)
	if unchanged := e.get(owner, file.ID); unchanged.Name != name || unchanged.FolderID != nil || len(unchanged.Tags) != 0 {
		t.Fatalf("plaintext metadata changed: %+v", unchanged)
	}
	folder := e.folder(owner, "Move destination", nil)
	e.do(owner, "PATCH", path, map[string]any{"folder_id": folder.ID}, http.StatusOK, nil)
	if moved := e.get(owner, file.ID); moved.FolderID == nil || *moved.FolderID != folder.ID || moved.Name != name {
		t.Fatalf("private move did not preserve the opaque name: %+v", moved)
	}
}

func TestMigrateReceiptDocumentKeepsIdentity(t *testing.T) {
	t.Run("recorded origin", func(t *testing.T) { testMigrateReceiptDocument(t, "manual", false) })
	t.Run("legacy origin", func(t *testing.T) { testMigrateReceiptDocument(t, "manual", true) })
	t.Run("imported draft", func(t *testing.T) { testMigrateReceiptDocument(t, "import", true) })
}

func testMigrateReceiptDocument(t *testing.T, source string, legacy bool) {
	t.Helper()
	e := newEnv(t)
	owner := e.workspace()
	ctx, now := t.Context(), time.Now().UTC()
	expense := store.Expense{ID: auth.NewID("exp"), Source: source, Kind: "business", Currency: "CHF", AmountMode: "gross",
		EntryMode: "single", InputTax: "none", PaymentStatus: "unpaid", ExchangeRate: 1000000,
		Base: store.ExpenseBase{Currency: "CHF"}, CreatedBy: &store.Person{ID: owner.user}}
	if err := e.st.CreateExpense(ctx, owner.workspace, &expense, now); err != nil {
		t.Fatal(err)
	}
	id, receiptID := auth.NewID("doc"), auth.NewID("rcp")
	key := owner.workspace + "/documents/" + id
	sum := fmt.Sprintf("%x", sha256.Sum256([]byte(pdf)))
	receipt := store.Receipt{ID: receiptID, Name: "receipt.pdf", Size: int64(len(pdf)), ContentType: "application/pdf",
		SHA256: sum, ObjectKey: "workspaces/" + owner.workspace + "/expenses/" + expense.ID + "/" + receiptID + "/receipt.pdf", CreatedAt: now}
	if err := e.st.CreateReceipt(ctx, owner.workspace, expense.ID, owner.user, receipt); err != nil {
		t.Fatal(err)
	}
	root := e.folder(owner, "Receipts", nil)
	folder := e.folder(owner, "2026", &root.ID)
	origin := receiptID
	if legacy {
		origin = ""
	}
	documentCreated := now
	if source == "import" {
		documentCreated = now.Add(-time.Minute)
	}
	if err := e.st.CreateDocument(ctx, owner.workspace, owner.user, store.Document{ID: id, FolderID: &folder.ID,
		Name: receipt.Name, Size: receipt.Size, ContentType: receipt.ContentType, SHA256: &sum, ObjectKey: key,
		CreatedAt: documentCreated, ReceiptOriginID: origin}); err != nil {
		t.Fatal(err)
	}
	if err := e.st.AddDocumentLink(ctx, owner.workspace, id, "expense", expense.ID, owner.user, now); err != nil {
		t.Fatal(err)
	}
	if _, err := e.raw.Exec(ctx, `UPDATE documents SET tags=ARRAY['manual','customer-name','receipt'],
		auto_tags=ARRAY['customer-name','receipt'], removed_auto_tags=ARRAY['former-customer'],
		locked_tags=ARRAY['receipt'], filed_kind='receipt' WHERE id=$1`, id); err != nil {
		t.Fatal(err)
	}
	if err := e.files.Put(ctx, key, bytes.NewBufferString(pdf), int64(len(pdf)), "application/pdf", receipt.Name); err != nil {
		t.Fatal(err)
	}
	path := "/api/v1/documents/" + id + "/private-migration"
	headers := []string{"X-Helvetly-Workspace", owner.workspace, "X-Helvetly-User", owner.user}
	readVersion := func() string {
		t.Helper()
		res, raw := e.send(owner, "GET", path, nil, "", headers...)
		if res.StatusCode != http.StatusNoContent || res.Header.Get("ETag") == "" {
			t.Fatalf("read version: %d %s", res.StatusCode, raw)
		}
		return res.Header.Get("ETag")
	}
	const name = "c05c93f1-f4d1-47db-b4db-b256a563df18.9ad82ea0-0cb2-48ca-8de5-4a96912bf1b8.json"
	payload := make([]byte, 4427)
	payload[0] = 2
	encrypted := uploads.PrivateFilePrefix(name) + base64.StdEncoding.EncodeToString(payload) + `"}`
	var grants []store.ReceiptDocumentGrant
	var links []store.ReceiptDocumentLink
	finalize := func(version string, want int) {
		t.Helper()
		var body bytes.Buffer
		form := multipart.NewWriter(&body)
		part, err := form.CreateFormFile("file", name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := part.Write([]byte(encrypted)); err != nil {
			t.Fatal(err)
		}
		if len(grants) != 0 {
			data, err := json.Marshal(grants)
			if err != nil {
				t.Fatal(err)
			}
			if err := form.WriteField("grants", string(data)); err != nil {
				t.Fatal(err)
			}
		}
		if len(links) != 0 {
			data, err := json.Marshal(links)
			if err != nil {
				t.Fatal(err)
			}
			if err := form.WriteField("links", string(data)); err != nil {
				t.Fatal(err)
			}
		}
		if err := form.Close(); err != nil {
			t.Fatal(err)
		}
		res, raw := e.send(owner, "POST", path, &body, form.FormDataContentType(), append(headers, "If-Match", version)...)
		if res.StatusCode != want {
			t.Fatalf("migration: %d, want %d: %s", res.StatusCode, want, raw)
		}
	}
	version := readVersion()
	if source == "import" {
		batch := store.ImportBatch{ID: "imp_migration", WorkspaceID: owner.workspace, UserID: owner.user, Kind: "expenses"}
		file := store.ImportFile{ID: "imf_migration", WorkspaceID: owner.workspace, DocumentID: &id, ObjectKey: &key, Status: "done"}
		if err := e.st.CreateImportBatch(ctx, batch, []store.ImportFile{file}, now); err != nil {
			t.Fatal(err)
		}
		finalize(version, http.StatusConflict)
		if removed, err := e.st.DeleteImportBatch(ctx, owner.workspace, owner.user, batch.ID); err != nil || !removed {
			t.Fatalf("discard import source reference: %t %v", removed, err)
		}
	}
	if legacy {
		other := receipt
		other.ID = auth.NewID("rcp")
		other.ObjectKey = "workspaces/" + owner.workspace + "/expenses/" + expense.ID + "/" + other.ID + "/receipt.pdf"
		if err := e.st.CreateReceipt(ctx, owner.workspace, expense.ID, owner.user, other); err != nil {
			t.Fatal(err)
		}
		finalize(version, http.StatusConflict)
		if err := e.st.DeleteReceipt(ctx, expense.ID, other.ID); err != nil {
			t.Fatal(err)
		}
	}
	client := e.client(owner, "Acme")
	if err := e.st.ShareDocument(ctx, owner.workspace, id, client, owner.user, now); err != nil {
		t.Fatal(err)
	}
	finalize(version, http.StatusConflict)
	if got := e.files.count(); got != 1 {
		t.Fatalf("aborted migration left %d objects", got)
	}
	if err := e.st.UnshareDocument(ctx, owner.workspace, id, client); err != nil {
		t.Fatal(err)
	}
	if changed, err := e.st.ShareFolder(ctx, owner.workspace, root.ID, client, "", owner.user, 0, now, nil); err != nil || !changed {
		t.Fatalf("share source folder: %t %v", changed, err)
	}
	finalize(version, http.StatusConflict)
	if removed, err := e.st.UnshareFolder(ctx, owner.workspace, root.ID, client, ""); err != nil || !removed {
		t.Fatalf("unshare source folder: %t %v", removed, err)
	}
	if err := e.st.UpdateDocument(ctx, owner.workspace, id, "renamed.pdf", &folder.ID, now.Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
	finalize(version, http.StatusPreconditionFailed)
	version = readVersion()
	e.files.mu.Lock()
	e.files.openErr = errors.New("storage readback unavailable")
	e.files.mu.Unlock()
	finalize(version, http.StatusInternalServerError)
	e.files.mu.Lock()
	e.files.openErr = nil
	e.files.mu.Unlock()
	if got := readVersion(); got != version || e.files.count() != 1 {
		t.Fatal("failed storage readback changed the source or left a staged object")
	}
	expiry := now.Add(time.Hour).Truncate(time.Second)
	if err := e.st.ShareDocument(ctx, owner.workspace, id, client, owner.user, now, &expiry); err != nil {
		t.Fatal(err)
	}
	participant := auth.NewID("contact")
	if _, err := e.raw.Exec(ctx, `INSERT INTO client_contacts (id, client_id, workspace_id,name,roles,created_at,updated_at)
		VALUES ($1,$2,$3,'A recipient',ARRAY['participant'],$4,$4)`, participant, client, owner.workspace, now); err != nil {
		t.Fatal(err)
	}
	if err := e.st.ShareDocumentWithParticipant(ctx, owner.workspace, id, client, participant, owner.user, now); err != nil {
		t.Fatal(err)
	}
	inherited := e.client(owner, "Folder client")
	if changed, err := e.st.ShareFolder(ctx, owner.workspace, root.ID, inherited, "", owner.user, 0, now, nil); err != nil || !changed {
		t.Fatalf("share to folder client: %t %v", changed, err)
	}
	grants = []store.ReceiptDocumentGrant{
		{Client: client, Envelope: bytes.Repeat([]byte{2}, 6432)},
		{Client: client, Participant: "wrong-participant", Envelope: append([]byte{2}, bytes.Repeat([]byte{3}, 6431)...)},
		{Client: inherited, Envelope: append([]byte{2}, bytes.Repeat([]byte{4}, 6431)...)},
	}
	finalize(version, http.StatusConflict)
	if got := readVersion(); got != version || e.files.count() != 1 {
		t.Fatal("wrong recipient did not roll back the object swap")
	}
	var written bool
	if err := e.raw.QueryRow(ctx, `SELECT private_grant IS NOT NULL FROM document_shares WHERE document_id=$1`, id).Scan(&written); err != nil || written {
		t.Fatalf("wrong recipient left a grant: %v %v", written, err)
	}
	grants[1].Participant = participant
	linkPath := "/api/v1/documents/" + id + "/share-links"
	var publicLink one[struct{ ID string }]
	e.do(owner, "POST", linkPath, map[string]any{}, http.StatusCreated, &publicLink)
	finalize(version, http.StatusConflict)
	if _, err := e.raw.Exec(ctx, `UPDATE document_share_links SET expires_at=$2 WHERE id=$1`, publicLink.Data.ID, now.Add(-time.Minute)); err != nil {
		t.Fatal(err)
	}
	var rotating one[struct{ ID, Token string }]
	e.do(owner, "POST", linkPath, map[string]any{"single_use": true, "expires_in_seconds": 3600}, http.StatusCreated, &rotating)
	replacementToken := bytes.Repeat([]byte{9}, 32)
	replacementHash := sha256.Sum256(replacementToken)
	links = []store.ReceiptDocumentLink{{
		ID: "dsl_wrong", TokenHash: replacementHash[:], Grant: bytes.Repeat([]byte{8}, 60),
	}}
	finalize(version, http.StatusConflict)
	if got := readVersion(); got != version || e.files.count() != 1 {
		t.Fatal("invalid link rotation did not roll back the object swap")
	}
	var beforeExpiry time.Time
	if err := e.raw.QueryRow(ctx, `SELECT expires_at FROM document_share_links WHERE id=$1`, rotating.Data.ID).Scan(&beforeExpiry); err != nil {
		t.Fatal(err)
	}
	links[0].ID = rotating.Data.ID
	folderPath := "/api/v1/documents/folders/" + root.ID + "/share-links"
	var standardFolderLink one[struct{ ID string }]
	e.do(owner, "POST", folderPath, map[string]any{}, http.StatusCreated, &standardFolderLink)
	if linked, err := e.st.ReceiptHasPublicFolderLink(ctx, owner.workspace, id, now); err != nil || !linked {
		t.Fatalf("standard folder link missing from preflight: %t %v", linked, err)
	}
	finalize(version, http.StatusConflict)
	e.do(owner, "DELETE", folderPath+"?id="+standardFolderLink.Data.ID, nil, http.StatusNoContent, nil)

	// A private link to a sibling revision never gave the recipient access to this receipt.
	sibling := e.uploaded(owner, name, encrypted, "folder_id", folder.ID)
	payloadForFolder := map[string]any{"private_files": map[string]any{
		sibling.ID: map[string]any{"object_digest": *sibling.SHA256, "private_grant": bytes.Repeat([]byte{6}, 60)},
	}}
	res, raw := e.send(owner, "POST", folderPath, payloadForFolder, "", headers...)
	var privateFolderLink one[struct{ ID, Token string }]
	if res.StatusCode != http.StatusCreated || json.Unmarshal(raw, &privateFolderLink) != nil {
		t.Fatalf("create private sibling link: %d %s", res.StatusCode, raw)
	}
	if linked, err := e.st.ReceiptHasPublicFolderLink(ctx, owner.workspace, id, now); err != nil || linked {
		t.Fatalf("private sibling link blocked preflight: %t %v", linked, err)
	}
	finalize(version, http.StatusAccepted)
	folderForm := url.Values{"token": {privateFolderLink.Data.Token}}
	res, raw = e.send(nil, "POST", "/api/v1/public/folder-share", bytes.NewBufferString(folderForm.Encode()), "application/x-www-form-urlencoded")
	var folderTree struct{ Files []store.SharedFolderFile }
	if res.StatusCode != http.StatusOK || json.Unmarshal(raw, &folderTree) != nil ||
		len(folderTree.Files) != 1 || folderTree.Files[0].ID != sibling.ID {
		t.Fatalf("migration changed private folder link scope: %d %s", res.StatusCode, raw)
	}
	if err := e.st.UpdateDocument(ctx, owner.workspace, sibling.ID, sibling.Name, nil, now); err != nil {
		t.Fatal(err)
	}
	finalize(version, http.StatusAccepted)
	grants[1].Envelope[1] ^= 1
	finalize(version, http.StatusPreconditionFailed)
	grants[1].Envelope[1] ^= 1
	finalize(`"stale"`, http.StatusPreconditionFailed)
	var rotatedExpiry time.Time
	if err := e.raw.QueryRow(ctx, `SELECT expires_at FROM document_share_links WHERE id=$1`, rotating.Data.ID).Scan(&rotatedExpiry); err != nil || !rotatedExpiry.Equal(beforeExpiry) {
		t.Fatalf("rotation changed link expiry: %s %v", rotatedExpiry, err)
	}
	openLink := func(token, mode string, want int) {
		t.Helper()
		form := url.Values{"token": {token}, "private": {mode}}
		res, raw := e.send(nil, "POST", "/api/v1/public/document-share/download",
			bytes.NewBufferString(form.Encode()), "application/x-www-form-urlencoded")
		if res.StatusCode != want || want == http.StatusOK && string(raw) != encrypted {
			t.Fatalf("link download: %d, want %d", res.StatusCode, want)
		}
	}
	openLink(rotating.Data.Token, "", http.StatusNotFound)
	newToken := base64.RawURLEncoding.EncodeToString(replacementToken)
	openLink(newToken, "1", http.StatusOK)
	openLink(newToken, "1", http.StatusNotFound)
	got, err := e.st.Document(ctx, owner.workspace, id)
	if err != nil || got.Name != name || got.FolderID == nil || *got.FolderID != folder.ID || got.ObjectKey == key || len(got.Links) != 1 || got.Links[0].ID != expense.ID {
		t.Fatalf("migrated document lost identity, placement or link: %+v (%v)", got, err)
	}
	var clean bool
	if err := e.raw.QueryRow(ctx, `SELECT tags=ARRAY['manual'] AND auto_tags='{}' AND removed_auto_tags='{}'
		AND locked_tags='{}' AND filed_kind IS NULL FROM documents WHERE id=$1`, id).Scan(&clean); err != nil || !clean {
		t.Fatalf("migrated receipt retained automatic metadata: clean=%t (%v)", clean, err)
	}
	if err := e.raw.QueryRow(ctx, `SELECT receipt_origin_id FROM documents WHERE id=$1`, id).Scan(&origin); err != nil || origin != receiptID {
		t.Fatalf("stored source receipt: %q (%v)", origin, err)
	}
	for _, grant := range grants {
		envelope, err := e.st.PortalPrivateGrant(ctx, owner.workspace, id, grant.Client, grant.Participant, got.ObjectKey, now)
		if err != nil || !bytes.Equal(envelope, grant.Envelope) {
			t.Fatalf("grant for %q: %v", grant.Participant, err)
		}
		if _, err := e.st.PortalPrivateGrant(ctx, owner.workspace, id, grant.Client, grant.Participant, key, now); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("new grant authorized plaintext for %q: %v", grant.Participant, err)
		}
	}
	files, err := e.st.SharedDocuments(ctx, owner.workspace, inherited)
	if err != nil || len(files) != 1 || files[0].ID != id || !files[0].PrivateGrant {
		t.Fatalf("folder recipient's encrypted listing: %v (%v)", files, err)
	}
	if err := e.st.UpdateDocument(ctx, owner.workspace, id, name, nil, now); err != nil {
		t.Fatal(err)
	}
	if _, err := e.st.PortalPrivateGrant(ctx, owner.workspace, id, inherited, "", got.ObjectKey, now); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("moving the object outside the shared folder left access: %v", err)
	}
	if err := e.st.UpdateDocument(ctx, owner.workspace, id, name, &folder.ID, now); err != nil {
		t.Fatal(err)
	}
	if removed, err := e.st.UnshareFolder(ctx, owner.workspace, root.ID, inherited, ""); err != nil || !removed {
		t.Fatalf("revoke folder share: %t %v", removed, err)
	}
	if changed, err := e.st.ShareFolder(ctx, owner.workspace, root.ID, inherited, "", owner.user, 0, now.Add(time.Minute), nil); err != nil || !changed {
		t.Fatalf("recreate folder share: %t %v", changed, err)
	}
	if _, err := e.st.PortalPrivateGrant(ctx, owner.workspace, id, inherited, "", got.ObjectKey, now); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("new folder share revived a revoked envelope: %v", err)
	}
	files, err = e.st.SharedDocuments(ctx, owner.workspace, inherited)
	if err != nil || len(files) != 0 {
		t.Fatalf("new folder share listed a file without a grant: %v (%v)", files, err)
	}
	var after time.Time
	if err := e.raw.QueryRow(ctx, `SELECT expires_at FROM document_shares WHERE document_id=$1`, id).Scan(&after); err != nil || !after.Equal(expiry) {
		t.Fatalf("share expiry changed to %s: %v", after, err)
	}
	res, raw = e.send(owner, "GET", "/api/v1/documents/"+id+"/content", nil, "")
	if res.StatusCode != http.StatusOK || string(raw) != encrypted {
		t.Fatal("migrated document did not serve the encrypted object")
	}
	queued, lease, err := e.st.ClaimPrivateReceiptPurge(ctx, time.Now(), time.Now().Add(time.Minute))
	if err != nil || queued != key {
		t.Fatalf("wrong plaintext object queued: %q %v", queued, err)
	}
	if err := e.files.Delete(ctx, queued); err != nil {
		t.Fatal(err)
	}
	if err := e.st.FinishPrivateReceiptPurge(ctx, queued, lease, time.Now()); err != nil {
		t.Fatal(err)
	}
	finalize(version, http.StatusNoContent)
}
