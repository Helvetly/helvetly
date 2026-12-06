package expenses

import (
	"context"
	"testing"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

// An imported expense whose receipt was kept without a Document (a ZIP entry before the fix) gets its Document in
// Expenses/<year>/<category>, audited, once; an expense entered by hand is left as it is.
func TestFileImportedReceipts(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	owner := e.workspace()
	travel := e.categories(owner)["6640"]
	imported, manual := e.create(owner, complete(travel.ID)), e.create(owner, complete(travel.ID))
	if _, err := e.raw.Exec(ctx, `UPDATE expenses SET source = 'import' WHERE id = $1`, imported.ID); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{imported.ID, manual.ID} {
		r := store.Receipt{ID: auth.NewID("rcp"), Name: "sbb.pdf", Size: int64(len(pdf)), ContentType: "application/pdf",
			CreatedAt: time.Now(), ObjectKey: "workspaces/" + owner.workspace + "/expenses/" + id + "/receipt.pdf"}
		if err := e.st.CreateReceipt(ctx, owner.workspace, id, owner.user, r); err != nil {
			t.Fatal(err)
		}
		e.files.mu.Lock()
		e.files.objects[r.ObjectKey] = pdf
		e.files.mu.Unlock()
	}

	for range 2 { // the second run finds nothing left
		e.svc.FileImportedReceipts(ctx)
	}

	folder, err := e.st.ExistingExpenseYearFolder(ctx, owner.workspace, &travel.ID, 2026)
	if err != nil || folder == "" {
		t.Fatalf("folder %q, %v", folder, err)
	}
	docs, err := e.st.ExpenseDocuments(ctx, owner.workspace, imported.ID)
	if err != nil || len(docs) != 1 || docs[0].FolderID == nil || *docs[0].FolderID != folder {
		t.Fatalf("imported expense's documents %+v, %v; want one in %s", docs, err, folder)
	}
	e.files.mu.Lock()
	stored := e.files.objects[owner.workspace+"/documents/"+docs[0].ID]
	e.files.mu.Unlock()
	if string(stored) != string(pdf) {
		t.Fatalf("document copy %q", stored)
	}
	if docs, err := e.st.ExpenseDocuments(ctx, owner.workspace, manual.ID); err != nil || len(docs) != 0 {
		t.Fatalf("manual expense's documents %+v, %v", docs, err)
	}
	var n int
	if err := e.raw.QueryRow(ctx, `SELECT count(*) FROM financial_events WHERE workspace_id = $1
		AND kind = 'documents.folder_repaired' AND subject_id = $2`, owner.workspace, imported.ID).Scan(&n); err != nil || n != 1 {
		t.Fatalf("%d repair events, %v", n, err)
	}
}

// A startup scan can pick a receipt just before the owner enables the private upload policy.
func TestFileImportedReceiptSkipsPrivateWorkspace(t *testing.T) {
	e := newEnv(t)
	owner := e.workspace()
	ctx := t.Context()
	expense := e.create(owner, complete(e.categories(owner)["6640"].ID))
	if _, err := e.raw.Exec(ctx, `UPDATE expenses SET source = 'import' WHERE id = $1`, expense.ID); err != nil {
		t.Fatal(err)
	}
	receipt := store.Receipt{ID: auth.NewID("rcp"), Name: "legacy.pdf", ContentType: "application/pdf",
		Size: int64(len(pdf)), CreatedAt: time.Now(), ObjectKey: owner.workspace + "/expenses/" + expense.ID + "/receipt.pdf"}
	if err := e.st.CreateReceipt(ctx, owner.workspace, expense.ID, owner.user, receipt); err != nil {
		t.Fatal(err)
	}
	e.files.mu.Lock()
	e.files.objects[receipt.ObjectKey] = pdf
	e.files.mu.Unlock()
	selected, err := e.st.UnfiledImportedReceipts(ctx, "", 10)
	if err != nil || len(selected) != 1 {
		t.Fatalf("repair candidates: %v (%v)", selected, err)
	}
	if err := e.st.RequirePrivateDocumentUploads(ctx, owner.workspace); err != nil {
		t.Fatal(err)
	}
	if err := e.svc.fileImportedReceipt(ctx, selected[0]); err != nil {
		t.Fatal(err)
	}
	if candidates, err := e.st.UnfiledImportedReceipts(ctx, "", 10); err != nil || len(candidates) != 0 {
		t.Fatalf("private workspace selected for repair: %v (%v)", candidates, err)
	}
	if docs, err := e.st.ExpenseDocuments(ctx, owner.workspace, expense.ID); err != nil || len(docs) != 0 {
		t.Fatalf("private workspace acquired plaintext documents: %v (%v)", docs, err)
	}
	if got := e.files.count(); got != 1 {
		t.Fatalf("private workspace stored %d objects, want only the original", got)
	}
}
