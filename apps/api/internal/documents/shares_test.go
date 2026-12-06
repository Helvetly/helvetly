package documents

import (
	"bytes"
	"context"
	"errors"
	"helvetly.com/api/internal/store"
	"io"
	"sync"
	"testing"
	"time"
)

type replaceOnRead struct {
	Storage
	once    sync.Once
	replace func(context.Context) error
	err     error
}

func (f *replaceOnRead) Open(ctx context.Context, key string) (io.ReadSeekCloser, error) {
	f.once.Do(func() { f.err = f.replace(ctx) })
	if f.err != nil {
		return nil, f.err
	}
	return f.Storage.Open(ctx, key)
}

func TestShareRejectsChangedDocumentObject(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	const filename = "c05c93f1-f4d1-47db-b4db-b256a563df18.9ad82ea0-0cb2-48ca-8de5-4a96912bf1b8.json"
	doc := e.uploaded(b, filename, `{"legacy":true}`)
	client := e.client(b, "Acme")
	e.svc.files = &replaceOnRead{Storage: e.files, replace: func(ctx context.Context) error {
		_, err := e.raw.Exec(ctx, `UPDATE documents SET object_key=$1 WHERE id=$2`, b.workspace+"/replacement/"+filename, doc.ID)
		return err
	}}
	e.fails(b, "POST", "/api/v1/documents/"+doc.ID+"/shares", map[string]any{"client_id": client}, 409, "document_changed")
	shares, err := e.st.DocumentShares(t.Context(), b.workspace, doc.ID)
	if err != nil || len(shares) != 0 {
		t.Fatalf("stale share persisted: %v, %v", shares, err)
	}
}

type sharesOut struct {
	Data []struct {
		ClientID   string `json:"client_id"`
		ClientName string `json:"client_name"`
	}
}

func TestShareAndList(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	d := e.uploaded(b, "a.pdf", pdf)
	cli := e.client(b, "Acme")
	path := "/api/v1/documents/" + d.ID + "/shares"
	e.do(b, "POST", path, map[string]any{"client_id": cli}, 204, nil)
	e.do(b, "POST", path, map[string]any{"client_id": cli}, 204, nil) // twice: no-op
	var out sharesOut
	e.do(b, "GET", path, nil, 200, &out)
	if len(out.Data) != 1 || out.Data[0].ClientID != cli || out.Data[0].ClientName != "Acme" {
		t.Fatalf("shares = %+v", out)
	}
	e.fails(b, "DELETE", path, nil, 400, "invalid_request")
	e.do(b, "DELETE", path+"?client_id="+cli, nil, 204, nil)
	e.do(b, "DELETE", path+"?client_id="+cli, nil, 204, nil) // not shared: still 204
	e.do(b, "GET", path, nil, 200, &out)
	if len(out.Data) != 0 {
		t.Fatalf("after unshare = %+v", out)
	}
}

func TestShareNotFound(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	d := e.uploaded(b, "a.pdf", pdf)
	cli := e.client(b, "Acme")
	other := e.workspace()
	foreign := e.client(other, "Foreign")
	e.fails(b, "POST", "/api/v1/documents/"+d.ID+"/shares", map[string]any{"client_id": "cli_missing"}, 404, "not_found")
	e.fails(b, "POST", "/api/v1/documents/"+d.ID+"/shares", map[string]any{"client_id": foreign}, 404, "not_found")
	e.fails(b, "POST", "/api/v1/documents/doc_missing/shares", map[string]any{"client_id": cli}, 404, "not_found")
	e.fails(other, "POST", "/api/v1/documents/"+d.ID+"/shares", map[string]any{"client_id": foreign}, 404, "not_found")
	e.fails(b, "POST", "/api/v1/documents/"+d.ID+"/shares", map[string]any{}, 422, "validation_failed")
	e.do(b, "POST", "/api/v1/documents/"+d.ID+"/trash-me", nil, 404, nil)
}

func TestChangeShareExpiry(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	d := e.uploaded(b, "a.pdf", pdf)
	cli := e.client(b, "Acme")
	other := e.workspace()
	path := "/api/v1/documents/" + d.ID + "/shares"
	type expiring struct {
		Data []struct {
			ExpiresAt *string `json:"expires_at"`
		}
	}
	read := func() *string {
		var out expiring
		e.do(b, "GET", path, nil, 200, &out)
		if len(out.Data) != 1 {
			t.Fatalf("shares = %+v", out)
		}
		return out.Data[0].ExpiresAt
	}
	// Nothing shared yet: nothing to change.
	e.fails(b, "PUT", path+"?client_id="+cli, map[string]any{"expires_in_seconds": 3600}, 404, "not_found")
	e.do(b, "POST", path, map[string]any{"client_id": cli}, 204, nil)
	e.do(b, "PUT", path+"?client_id="+cli, map[string]any{"expires_in_seconds": 86400}, 204, nil)
	if read() == nil {
		t.Fatal("expiry not set")
	}
	e.do(b, "PUT", path+"?client_id="+cli, map[string]any{"expires_in_seconds": nil}, 204, nil)
	if got := read(); got != nil {
		t.Fatalf("expiry = %s, want none", *got)
	}
	e.fails(b, "PUT", path, map[string]any{}, 400, "invalid_request")
	e.fails(b, "PUT", path+"?client_id="+cli, map[string]any{"expires_in_seconds": 0}, 422, "validation_failed")
	e.fails(other, "PUT", path+"?client_id="+cli, map[string]any{}, 404, "not_found")
}

func TestEncryptedDocumentGrant(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	plain := e.uploaded(b, "a.pdf", pdf)
	const record = "c05c93f1-f4d1-47db-b4db-b256a563df18"
	const revision = "9ad82ea0-0cb2-48ca-8de5-4a96912bf1b8"
	d := e.uploaded(b, record+"."+revision+".json", `{"record":"`+record+`","revision":"`+revision+`","envelope":"ciphertext"}`)
	cli := e.client(b, "Acme")
	path := "/api/v1/documents/" + d.ID + "/shares"
	grant := make([]byte, 6432)
	grant[0] = 2
	e.fails(b, "POST", "/api/v1/documents/"+plain.ID+"/shares", map[string]any{"client_id": cli, "private_grant": grant}, 400, "invalid_request")
	e.fails(b, "POST", path, map[string]any{"client_id": cli, "private_grant": grant[:15]}, 400, "invalid_request")
	for _, sender := range []string{"", "other-member"} {
		e.do(b, "POST", path, map[string]any{"client_id": cli, "private_grant": grant, "private_grant_sender": sender}, 403, nil)
	}
	e.fails(b, "POST", path, map[string]any{"client_id": cli, "private_grant": grant, "private_grant_sender": b.user}, 409, "document_changed")
	e.do(b, "POST", path, map[string]any{"client_id": cli, "private_grant": grant, "private_grant_sender": b.user, "private_object_digest": d.SHA256}, 204, nil)
	stored, err := e.st.Document(t.Context(), b.workspace, d.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.st.PortalPrivateGrant(t.Context(), b.workspace, d.ID, cli, "", "previous-key", time.Now()); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("private grant matched the previous version: %v", err)
	}
	read := func(client, participant string) ([]byte, error) {
		return e.st.PortalPrivateGrant(t.Context(), b.workspace, d.ID, client, participant, stored.ObjectKey, time.Now())
	}
	if got, err := read(cli, ""); err != nil || !bytes.Equal(got, grant) {
		t.Fatal("missing owner grant", err)
	}
	for _, recipient := range [][2]string{{"other", ""}, {cli, "participant"}} {
		if _, err := read(recipient[0], recipient[1]); !errors.Is(err, store.ErrNotFound) {
			t.Fatal("unexpected grant", err)
		}
	}
	e.do(b, "DELETE", path+"?client_id="+cli, nil, 204, nil)
	e.fails(b, "POST", path, map[string]any{"client_id": cli}, 400, "invalid_request")
	if _, err := read(cli, ""); !errors.Is(err, store.ErrNotFound) {
		t.Fatal("revoked grant restored", err)
	}
}
