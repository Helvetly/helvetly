package expenses

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"testing"
	"time"

	"helvetly.com/api/internal/store"
)

func TestPrivateExpenseDraftMigration(t *testing.T) {
	e := newEnv(t)
	ctx := t.Context()
	owner := e.workspace()
	admin := e.join(owner.workspace, "admin")
	plain := e.create(owner, map[string]any{"supplier_name": "Private source example"})
	source := "/api/v1/expenses/" + plain.ID
	const record = "00000000-0000-4000-8000-000000000021"
	const revision = "00000000-0000-4000-8000-000000000022"
	ciphertext := make([]byte, 4427)
	ciphertext[0] = 2
	digest := sha256.Sum256(ciphertext)
	body := map[string]string{"record": record, "revision": revision, "digest": hex.EncodeToString(digest[:])}
	version := func() string {
		t.Helper()
		res, raw := e.send(owner, "GET", source, nil, "")
		if tag := res.Header.Get("ETag"); res.StatusCode == http.StatusOK && tag != "" {
			return tag
		}
		t.Fatalf("draft version missing: %d %s", res.StatusCode, raw)
		return ""
	}
	finalize := func(actor *browser, tag string, want int) {
		t.Helper()
		res, raw := e.send(actor, "POST", source+"/private-migration", body, "", http.Header{
			"X-Helvetly-Workspace": {actor.workspace},
			"X-Helvetly-User":      {actor.user},
			"If-Match":             {tag},
		})
		if res.StatusCode != want {
			t.Fatalf("migration: %d want %d: %s", res.StatusCode, want, raw)
		}
	}
	initial := version()
	finalize(admin, initial, http.StatusForbidden)
	finalize(owner, initial, http.StatusConflict)
	if ok, err := e.st.AddPrivateRevision(t.Context(), owner.workspace, owner.user, record, revision, ciphertext, "expenses"); err != nil || !ok {
		t.Fatalf("store private revision: %t %v", ok, err)
	}
	e.do(owner, "PATCH", source, map[string]any{"note": "Changed after verification"}, http.StatusOK, nil)
	finalize(owner, initial, http.StatusPreconditionFailed)
	batch := store.ImportBatch{ID: "imp_migration", WorkspaceID: owner.workspace, UserID: owner.user, Kind: "expenses"}
	file := store.ImportFile{ID: "imf_migration", BatchID: batch.ID, WorkspaceID: owner.workspace, Status: "done"}
	if err := e.st.CreateImportBatch(ctx, batch, []store.ImportFile{file}, e.svc.now()); err != nil {
		t.Fatal(err)
	}
	imported := store.ImportRecord{ID: "imr_migration", Kind: "expenses", Data: map[string]json.RawMessage{
		"supplier_name": json.RawMessage(`"Private source example"`),
	}, Issues: map[string]string{}}
	if err := e.st.InsertImportRecords(ctx, file, []store.ImportRecord{imported}, e.svc.now()); err != nil {
		t.Fatal(err)
	}
	imported.Status, imported.EntityID = "created", &plain.ID
	if err := e.st.SaveImportRecord(ctx, imported, e.svc.now()); err != nil {
		t.Fatal(err)
	}
	if _, err := e.raw.Exec(ctx, "UPDATE expenses SET source='import' WHERE id=$1", plain.ID); err != nil {
		t.Fatal(err)
	}
	current := version()
	finalize(owner, current, http.StatusConflict)
	if removed, err := e.st.DeleteImportBatch(ctx, owner.workspace, owner.user, batch.ID); err != nil || !removed {
		t.Fatalf("discard import history: %t %v", removed, err)
	}
	finalize(owner, current, http.StatusNoContent)
	finalize(owner, current, http.StatusNoContent)
	var originals int
	if err := e.raw.QueryRow(t.Context(), "SELECT count(*) FROM expenses WHERE workspace_id=$1 AND id=$2", owner.workspace, plain.ID).Scan(&originals); err != nil || originals != 0 {
		t.Fatalf("plaintext row retained: %d %v", originals, err)
	}
	got, err := e.st.PrivateRevision(t.Context(), owner.workspace, owner.user, record, revision, []string{"expenses"})
	if err != nil || !bytes.Equal(got, ciphertext) {
		t.Fatalf("encrypted revision lost: %v", err)
	}
	attached := e.create(owner, map[string]any{})
	if response := e.upload(owner, attached.ID, "receipt.pdf", pdf); response.StatusCode != http.StatusCreated {
		t.Fatalf("add receipt: %d", response.StatusCode)
	}
	if _, err := e.raw.Exec(ctx, "UPDATE expenses SET source='import' WHERE id=$1", attached.ID); err != nil {
		t.Fatal(err)
	}
	const attachedRecord = "00000000-0000-4000-8000-000000000023"
	if ok, err := e.st.AddPrivateRevision(t.Context(), owner.workspace, owner.user, attachedRecord, revision, ciphertext, "expenses"); err != nil || !ok {
		t.Fatalf("store snapshot of expense with receipt: %t %v", ok, err)
	}
	body["record"] = attachedRecord
	source = "/api/v1/expenses/" + attached.ID
	statusPath := "/api/v1/private-records/" + owner.workspace + "/" + attachedRecord + "/" + revision + "/expense-migration"
	checkStatus := func(actor *browser, code int, state string) {
		t.Helper()
		res, raw := e.send(actor, "GET", statusPath, nil, "", http.Header{
			"X-Helvetly-Workspace": {actor.workspace}, "X-Helvetly-User": {actor.user},
		})
		if res.StatusCode != code || res.Header.Get("Cache-Control") != "no-store" {
			t.Fatalf("migration status: %d (%s), cache %q", res.StatusCode, raw, res.Header.Get("Cache-Control"))
		}
		if code == http.StatusOK {
			var body map[string]string
			if err := json.Unmarshal(raw, &body); err != nil || len(body) != 1 || body["status"] != state {
				t.Fatalf("migration status: %s, want %q (%v)", raw, state, err)
			}
		}
	}
	checkStatus(admin, http.StatusNotFound, "")
	checkStatus(owner, http.StatusOK, "copy")
	attachedVersion := version()
	finalize(owner, attachedVersion, http.StatusConflict)
	e.do(owner, "GET", source, nil, http.StatusOK, nil)
	keys := e.files.receiptKeys()
	if len(keys) != 1 {
		t.Fatal("migration changed the receipt object")
	}
	var document string
	if err := e.raw.QueryRow(ctx, `DELETE FROM document_links WHERE target_type='expense' AND target_id=$1 RETURNING document_id`, attached.ID).Scan(&document); err != nil {
		t.Fatal(err)
	}
	finalize(owner, attachedVersion, http.StatusPreconditionFailed)
	attachedVersion = version()
	finalize(owner, attachedVersion, http.StatusConflict) // an unlinked copy still exists
	if _, err := e.raw.Exec(ctx, `UPDATE documents SET sha256=repeat('a',64) WHERE id=$1`, document); err != nil {
		t.Fatal(err)
	}
	finalize(owner, attachedVersion, http.StatusConflict) // the copy retains its receipt origin
	var copyKey string
	if err := e.raw.QueryRow(ctx, `DELETE FROM documents WHERE workspace_id=$1 AND id=$2 RETURNING object_key`, owner.workspace, document).Scan(&copyKey); err != nil {
		t.Fatal(err)
	}
	if err := e.files.Delete(ctx, copyKey); err != nil {
		t.Fatal(err)
	}
	now := e.svc.now()
	until := now.Add(time.Minute)
	if err := e.st.RequestRetention(ctx, store.RetentionRequest{
		WorkspaceID: owner.workspace, Key: keys[0], Until: &until,
	}, now); err != nil {
		t.Fatal(err)
	}
	finalize(owner, attachedVersion, http.StatusConflict)
	e.svc.now = func() time.Time { return until }
	checkRetention := func(want bool) {
		t.Helper()
		var exists bool
		if err := e.raw.QueryRow(ctx, "SELECT EXISTS (SELECT FROM object_retention WHERE object_key=$1)", keys[0]).Scan(&exists); err != nil || exists != want {
			t.Fatalf("retention row exists: %t, want %t: %v", exists, want, err)
		}
	}
	finalize(owner, attachedVersion, http.StatusAccepted)
	checkStatus(owner, http.StatusOK, "pending")
	e.do(owner, "GET", source, nil, http.StatusNotFound, nil)
	finalize(owner, attachedVersion, http.StatusAccepted)
	if !e.svc.purgePrivateReceipt(ctx, func(_ context.Context, key string) error {
		if key != keys[0] {
			t.Fatalf("queued object = %q, want %q", key, keys[0])
		}
		return errors.New("storage unavailable")
	}) {
		t.Fatal("missing queued original")
	}
	if e.svc.purgePrivateReceipt(ctx, e.files.Delete) || len(e.files.receiptKeys()) != 1 {
		t.Fatal("failed cleanup did not back off")
	}
	checkRetention(true)
	finalize(owner, attachedVersion, http.StatusAccepted)
	e.svc.now = func() time.Time { return until.Add(10 * time.Minute) }
	if !e.svc.purgePrivateReceipt(ctx, e.files.Delete) || len(e.files.receiptKeys()) != 0 {
		t.Fatal("retry did not purge the original")
	}
	checkRetention(false)
	finalize(owner, attachedVersion, http.StatusNoContent)
	checkStatus(owner, http.StatusOK, "complete")
	checkStatus(admin, http.StatusNotFound, "")
}

func TestLegacyReceiptDocumentMigrationInventory(t *testing.T) {
	e := newEnv(t)
	owner := e.workspace()
	draft := e.create(owner, map[string]any{})
	if response := e.upload(owner, draft.ID, "original.pdf", pdf); response.StatusCode != http.StatusCreated {
		t.Fatalf("add receipt: %d", response.StatusCode)
	}
	var document, receipt string
	if err := e.raw.QueryRow(t.Context(), `SELECT d.id,d.receipt_origin_id FROM documents d
		JOIN document_links l ON l.document_id=d.id WHERE l.target_id=$1`, draft.ID).Scan(&document, &receipt); err != nil {
		t.Fatal(err)
	}
	if _, err := e.raw.Exec(t.Context(), `UPDATE documents SET receipt_origin_id=NULL WHERE id=$1`, document); err != nil {
		t.Fatal(err)
	}
	res, raw := e.send(owner, "GET", "/api/v1/expenses/"+draft.ID+"/private-migration/documents", nil, "", http.Header{
		"X-Helvetly-Workspace": {owner.workspace}, "X-Helvetly-User": {owner.user},
	})
	var inventory struct {
		Data []struct {
			ID       string `json:"id"`
			Receipt  string `json:"receipt"`
			Migrated bool   `json:"migrated"`
		}
	}
	if res.StatusCode != http.StatusOK || json.Unmarshal(raw, &inventory) != nil || len(inventory.Data) != 1 ||
		inventory.Data[0].ID != document || inventory.Data[0].Receipt != receipt || inventory.Data[0].Migrated {
		t.Fatalf("legacy receipt inventory: %d %s", res.StatusCode, raw)
	}
}

func TestExpenseDraftVersionBindsReceiptDigest(t *testing.T) {
	e := newEnv(t)
	owner := e.workspace()
	draft := e.create(owner, map[string]any{})
	if response := e.upload(owner, draft.ID, "original.pdf", pdf); response.StatusCode != http.StatusCreated {
		t.Fatalf("add receipt: %d", response.StatusCode)
	}
	route := "/api/v1/expenses/" + draft.ID
	before, original := e.send(owner, "GET", route, nil, "")
	beforeTag := before.Header.Get("ETag")
	if before.StatusCode != http.StatusOK || beforeTag == "" {
		t.Fatalf("draft version missing: %d %s", before.StatusCode, original)
	}
	if _, err := e.raw.Exec(t.Context(), "UPDATE expense_receipts SET sha256=repeat('a',64) WHERE expense_id=$1", draft.ID); err != nil {
		t.Fatal(err)
	}
	after, edited := e.send(owner, "GET", route, nil, "")
	if after.StatusCode != http.StatusOK || !bytes.Equal(original, edited) {
		t.Fatalf("expense representation changed with receipt digest: %d %s", after.StatusCode, edited)
	}
	if got := after.Header.Get("ETag"); got == "" || got == beforeTag {
		t.Fatalf("draft version did not change with the receipt digest: %s", got)
	}
	if _, err := e.raw.Exec(t.Context(), `UPDATE documents SET object_key=object_key || '.replaced'
		WHERE receipt_origin_id IN (SELECT id FROM expense_receipts WHERE expense_id=$1)`, draft.ID); err != nil {
		t.Fatal(err)
	}
	changed, updated := e.send(owner, "GET", route, nil, "")
	if got := changed.Header.Get("ETag"); changed.StatusCode != http.StatusOK || !bytes.Equal(original, updated) || got == "" || got == after.Header.Get("ETag") {
		t.Fatalf("replacing the linked object did not only change the draft version: %d %s %s", changed.StatusCode, got, updated)
	}
}
