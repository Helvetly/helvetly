package documents

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestEncryptedDocumentShareLink(t *testing.T) {
	e := newEnv(t)
	owner := e.workspace()
	const name = "c05c93f1-f4d1-47db-b4db-b256a563df18.9ad82ea0-0cb2-48ca-8de5-4a96912bf1b8.json"
	const encrypted = `{"record":"c05c93f1-f4d1-47db-b4db-b256a563df18","revision":"9ad82ea0-0cb2-48ca-8de5-4a96912bf1b8","envelope":"ciphertext"}`
	doc := e.uploaded(owner, name, encrypted)
	plain := e.uploaded(owner, "plain.pdf", pdf)
	path := "/api/v1/documents/" + doc.ID + "/share-links"
	e.do(owner, "POST", path, map[string]any{}, http.StatusConflict, nil)
	grant := bytes.Repeat([]byte{1}, 60)
	body := map[string]any{"single_use": true, "object_digest": *doc.SHA256, "private_grant": grant}
	e.do(owner, "POST", "/api/v1/documents/"+plain.ID+"/share-links", body, http.StatusConflict, nil)
	e.do(owner, "POST", path, body, http.StatusForbidden, nil)
	scope := []string{"X-Helvetly-Workspace", owner.workspace, "X-Helvetly-User", owner.user}
	open := func(token, mode string, want int) {
		t.Helper()
		values := url.Values{"token": {token}, "private": {mode}}
		response, file := e.send(nil, "POST", "/api/v1/public/document-share/download",
			bytes.NewBufferString(values.Encode()), "application/x-www-form-urlencoded")
		if response.StatusCode != want {
			t.Fatalf("open encrypted link: %d, want %d", response.StatusCode, want)
		}
		if want == http.StatusOK && (string(file) != encrypted ||
			response.Header.Get("X-Helvetly-Private-Grant") != base64.RawURLEncoding.EncodeToString(grant) ||
			response.Header.Get("X-Helvetly-Document") != doc.ID ||
			response.Header.Get("X-Helvetly-Workspace") != owner.workspace ||
			response.Header.Get("Cache-Control") != "private, no-store") {
			t.Fatal("private download returned an invalid envelope or scope")
		}
	}
	create := func() string {
		t.Helper()
		response, raw := e.send(owner, "POST", path, body, "", scope...)
		var result one[struct{ Token string }]
		if response.StatusCode != http.StatusCreated || json.Unmarshal(raw, &result) != nil || result.Data.Token == "" {
			t.Fatalf("creation failed: %d %s", response.StatusCode, raw)
		}
		return result.Data.Token
	}
	token := create()
	open(token, "", http.StatusNotFound)
	open(token, "1", http.StatusOK)
	open(token, "1", http.StatusNotFound)
	token = create()
	if _, err := e.raw.Exec(t.Context(), `UPDATE documents SET object_key=object_key || '.new' WHERE id=$1`, doc.ID); err != nil {
		t.Fatal(err)
	}
	open(token, "1", http.StatusNotFound)
}

func TestDocumentShareLinkSingleUse(t *testing.T) {
	e := newEnv(t)
	b, other := e.workspace(), e.workspace()
	doc := e.uploaded(b, "contract.pdf", pdf)
	path := "/api/v1/documents/" + doc.ID + "/share-links"
	e.fails(other, "POST", path, map[string]any{"single_use": true}, 404, "not_found")
	e.do(nil, "POST", path, map[string]any{"single_use": true}, 401, nil)

	var created struct {
		Data struct {
			ID    string `json:"id"`
			Token string `json:"token"`
		}
	}
	e.do(b, "POST", path, map[string]any{"single_use": true}, 201, &created)
	if created.Data.Token == "" {
		t.Fatal("creation did not return a token")
	}
	response, raw := e.send(b, "GET", path, nil, "")
	if response.StatusCode != 200 || !strings.Contains(string(raw), created.Data.ID) ||
		strings.Contains(string(raw), created.Data.Token) {
		t.Fatalf("unexpected link list: %d", response.StatusCode)
	}
	const download = "/api/v1/public/document-share/download"
	resp, _ := e.send(nil, "GET", download, nil, "")
	if resp.StatusCode == 200 {
		t.Fatal("a GET preview opened the file")
	}

	form := url.Values{"token": {created.Data.Token}}.Encode()
	codes := make(chan int, 2)
	var wg sync.WaitGroup
	for range 2 {
		wg.Go(func() {
			r, err := http.Post(e.srv.URL+download, "application/x-www-form-urlencoded", strings.NewReader(form))
			if err != nil {
				t.Error(err)
				return
			}
			defer r.Body.Close()
			if r.StatusCode == 200 && (r.Header.Get("Cache-Control") != "private, no-store" ||
				r.Header.Get("Content-Disposition") != "attachment; filename=contract.pdf") {
				t.Errorf("download headers: %v", r.Header)
			}
			codes <- r.StatusCode
		})
	}
	wg.Wait()
	close(codes)
	count := map[int]int{}
	for code := range codes {
		count[code]++
	}
	if count[200] != 1 || count[404] != 1 {
		t.Fatalf("concurrent redemptions = %v", count)
	}
}

func TestDocumentShareLinkLifecycle(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	doc := e.uploaded(b, "shared.pdf", pdf)
	path := "/api/v1/documents/" + doc.ID + "/share-links"
	e.fails(b, "POST", path, map[string]any{"expires_in_seconds": 0}, 422, "validation_failed")
	started := time.Now()
	var elapsed atomic.Int64
	e.svc.now = func() time.Time { return started.Add(time.Duration(elapsed.Load())) }
	var created struct {
		Data struct {
			ID    string `json:"id"`
			Token string `json:"token"`
		}
	}
	e.do(b, "POST", path, map[string]any{"expires_in_seconds": 60}, 201, &created)
	open := func(want int) {
		t.Helper()
		form := url.Values{"token": {created.Data.Token}}.Encode()
		r, err := http.Post(e.srv.URL+"/api/v1/public/document-share/download", "application/x-www-form-urlencoded", strings.NewReader(form))
		if err != nil {
			t.Fatal(err)
		}
		defer r.Body.Close()
		if r.StatusCode != want {
			t.Fatalf("download = %d, want %d", r.StatusCode, want)
		}
	}
	open(200)
	open(200)
	elapsed.Store(int64(time.Minute))
	open(404)
	e.do(b, "POST", path, map[string]any{}, 201, &created)
	open(200)
	e.do(b, "DELETE", path+"?id="+created.Data.ID, nil, 204, nil)
	open(404)

	e.do(b, "POST", path, map[string]any{}, 201, &created)
	if _, err := e.raw.Exec(context.Background(), "UPDATE documents SET hr_private = true WHERE id = $1", doc.ID); err != nil {
		t.Fatal(fmt.Errorf("setting private document: %w", err))
	}
	open(404)
	e.fails(b, "POST", path, map[string]any{}, 404, "not_found")
}
