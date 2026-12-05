package invoices

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"time"

	"helvetly.com/api/internal/store"
	"net/http"
	"testing"
)

func TestPrivateDraftMigration(t *testing.T) {
	e := newEnv(t)
	owner, client := e.ready()
	draft := e.draft(owner, client, nil)
	route := path(draft.ID)
	const record = "00000000-0000-4000-8000-000000000011"
	const revision = "00000000-0000-4000-8000-000000000012"
	ciphertext := make([]byte, 4427)
	ciphertext[0] = 2
	digest := sha256.Sum256(ciphertext)
	proof := hex.EncodeToString(digest[:])
	version := func() string {
		t.Helper()
		res, raw := e.send(owner, http.MethodGet, route, nil)
		if tag := res.Header.Get("ETag"); res.StatusCode == http.StatusOK && tag != "" {
			return tag
		}
		t.Fatalf("draft version missing (%d): %s", res.StatusCode, raw)
		return ""
	}
	finalize := func(actor *browser, tag, recordedHash string, want int) {
		t.Helper()
		raw, err := json.Marshal(map[string]string{"record": record, "revision": revision, "digest": recordedHash})
		if err != nil {
			t.Fatal(err)
		}
		req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, e.srv.URL+route+"/private-migration", bytes.NewReader(raw))
		if err != nil {
			t.Fatal(err)
		}
		req.AddCookie(&http.Cookie{Name: "helvetly_session", Value: actor.token})
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-CSRF-Token", actor.csrf)
		req.Header.Set("X-Helvetly-Workspace", actor.workspace)
		req.Header.Set("X-Helvetly-User", actor.user)
		req.Header.Set("If-Match", tag)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		if res.StatusCode != want {
			t.Fatalf("finalize: got %d, want %d", res.StatusCode, want)
		}
	}
	before := version()
	finalize(owner, before, proof, http.StatusConflict)
	if ok, err := e.st.AddPrivateRevision(t.Context(), owner.workspace, owner.user, record, revision, ciphertext, "invoices"); err != nil || !ok {
		t.Fatalf("insert snapshot: %v %v", ok, err)
	}
	finalize(owner, before, hex.EncodeToString(make([]byte, sha256.Size)), http.StatusConflict)
	e.invoice(owner, http.MethodPatch, route, map[string]any{"footer": "Source changed"}, http.StatusOK)
	finalize(owner, before, proof, http.StatusPreconditionFailed)
	other := e.join(owner.workspace, "admin")
	finalize(other, version(), proof, http.StatusForbidden)
	if err := e.st.AddApprovalAuthor(t.Context(), owner.workspace, draft.ID, other.user); err != nil {
		t.Fatal(err)
	}
	finalize(owner, version(), proof, http.StatusConflict)
	if _, err := e.raw.Exec(t.Context(), "DELETE FROM approval_authors WHERE doc_id=$1 AND user_id=$2", draft.ID, other.user); err != nil {
		t.Fatal(err)
	}
	doc := e.document(owner.workspace, owner.user, "attachment.pdf")
	if err := e.st.AddDocumentLink(t.Context(), owner.workspace, doc, "invoice", draft.ID, owner.user, time.Now()); err != nil {
		t.Fatal(err)
	}
	finalize(owner, version(), proof, http.StatusConflict)
	if err := e.st.RemoveDocumentLink(t.Context(), owner.workspace, doc, "invoice", draft.ID, time.Now()); err != nil {
		t.Fatal(err)
	}
	completed := version()
	finalize(owner, completed, proof, http.StatusNoContent)
	finalize(owner, completed, proof, http.StatusNoContent)
	finalize(owner, before, proof, http.StatusNotFound)
	e.do(owner, http.MethodGet, route, nil, http.StatusNotFound, nil)
	if err := e.st.AddDocumentLink(t.Context(), owner.workspace, doc, "invoice", draft.ID, owner.user, time.Now()); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("link to migrated source: %v", err)
	}
	retained, err := e.st.PrivateRevision(t.Context(), owner.workspace, owner.user, record, revision, []string{"invoices"})
	if err != nil || !bytes.Equal(retained, ciphertext) {
		t.Fatalf("migration lost encrypted copy: %v", err)
	}
	another := e.draft(owner, client, nil)
	route = path(another.ID)
	finalize(owner, version(), proof, http.StatusConflict)
	e.do(owner, http.MethodGet, route, nil, http.StatusOK, nil)
}
