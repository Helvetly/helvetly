package documents

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"mime/multipart"
	"net/http"
	"testing"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/uploads"
)

func TestMigrateReceiptDocumentKeepsIdentity(t *testing.T) {
	t.Run("recorded origin", func(t *testing.T) { testMigrateReceiptDocument(t, false) })
	t.Run("legacy origin", func(t *testing.T) { testMigrateReceiptDocument(t, true) })
}

func testMigrateReceiptDocument(t *testing.T, legacy bool) {
	t.Helper()
	e := newEnv(t)
	owner := e.workspace()
	ctx, now := t.Context(), time.Now().UTC()
	expense := store.Expense{ID: auth.NewID("exp"), Source: "manual", Kind: "business", Currency: "CHF", AmountMode: "gross",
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
	if err := e.st.CreateDocument(ctx, owner.workspace, owner.user, store.Document{ID: id, FolderID: &folder.ID,
		Name: receipt.Name, Size: receipt.Size, ContentType: receipt.ContentType, SHA256: &sum, ObjectKey: key,
		CreatedAt: now, ReceiptOriginID: origin}); err != nil {
		t.Fatal(err)
	}
	if err := e.st.AddDocumentLink(ctx, owner.workspace, id, "expense", expense.ID, owner.user, now); err != nil {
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
		if err := form.Close(); err != nil {
			t.Fatal(err)
		}
		res, raw := e.send(owner, "POST", path, &body, form.FormDataContentType(), append(headers, "If-Match", version)...)
		if res.StatusCode != want {
			t.Fatalf("migration: %d, want %d: %s", res.StatusCode, want, raw)
		}
	}
	version := readVersion()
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
	finalize(version, http.StatusAccepted)
	finalize(version, http.StatusAccepted)
	finalize(`"stale"`, http.StatusPreconditionFailed)
	got, err := e.st.Document(ctx, owner.workspace, id)
	if err != nil || got.Name != name || got.FolderID == nil || *got.FolderID != folder.ID || got.ObjectKey == key || len(got.Links) != 1 || got.Links[0].ID != expense.ID {
		t.Fatalf("migrated document lost identity, placement or link: %+v (%v)", got, err)
	}
	if err := e.raw.QueryRow(ctx, `SELECT receipt_origin_id FROM documents WHERE id=$1`, id).Scan(&origin); err != nil || origin != receiptID {
		t.Fatalf("stored source receipt: %q (%v)", origin, err)
	}
	res, raw := e.send(owner, "GET", "/api/v1/documents/"+id+"/content", nil, "")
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
	if err := e.st.FinishPrivateReceiptPurge(ctx, queued, lease); err != nil {
		t.Fatal(err)
	}
	finalize(version, http.StatusNoContent)
}
