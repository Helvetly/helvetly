package portal

import (
	"bytes"
	"encoding/base64"
	"io"
	"mime/multipart"
	"net/http"
	"testing"
	"time"

	"helvetly.com/api/internal/uploads"
)

func TestPrivateDocumentUpload(t *testing.T) {
	e := newEnv(t)
	e.svc.cfg.PrivateUploads = true
	cookie, csrf := e.signIn("bob@beta.ch")
	e.exec(`INSERT INTO users (id, email, created_at, updated_at) VALUES ('usr_owner', 'owner@studio.ch', now(), now()), ('usr_reader', 'reader@studio.ch', now(), now())`)
	e.exec(`INSERT INTO workspace_members (workspace_id, user_id, role, scopes, created_at) VALUES ('wsp_a', 'usr_owner', 'owner', '{}', now()), ('wsp_a', 'usr_reader', 'member', ARRAY['read:documents'], now())`)

	const name = "dce118a4-a586-4e38-b032-35e049f0bfb8.42ba630b-e6c8-4b16-ab1f-b6a0d975fabc.json"
	envelope := make([]byte, 4426)
	envelope[0] = 2
	ciphertext := uploads.PrivateFilePrefix(name) + base64.StdEncoding.EncodeToString(envelope) + `"}`
	grant := make([]byte, 6432)
	grant[0] = 2
	send := func(client, recipient, filename, token string) int {
		t.Helper()
		var body bytes.Buffer
		form := multipart.NewWriter(&body)
		for k, v := range map[string]string{"client": client, "participant": "", "recipient": recipient, "grant": base64.StdEncoding.EncodeToString(grant)} {
			if err := form.WriteField(k, v); err != nil {
				t.Fatal(err)
			}
		}
		part, err := form.CreateFormFile("file", filename)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := io.WriteString(part, ciphertext); err != nil {
			t.Fatal(err)
		}
		if err := form.Close(); err != nil {
			t.Fatal(err)
		}
		req, err := http.NewRequestWithContext(t.Context(), "POST", e.srv.URL+"/w/studio"+privateUploadPath, &body)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", form.FormDataContentType())
		req.Header.Set("X-CSRF-Token", token)
		req.AddCookie(cookie)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		return res.StatusCode
	}
	if got := send("cli_3", "usr_owner", name, csrf); got != 404 {
		t.Fatalf("standard workspace status = %d", got)
	}
	e.exec(`UPDATE workspaces SET require_private_document_uploads=true WHERE id='wsp_a'`)
	for _, tc := range []struct {
		client, recipient, filename, token string
		status                             int
	}{
		{"cli_3", "usr_owner", name, "", 403},
		{"cli_2", "usr_owner", name, csrf, 404},
		{"cli_3", "usr_outsider", name, csrf, 404},
		{"cli_3", "usr_reader", name, csrf, 404},
		{"cli_3", "usr_owner", "tax-return.pdf", csrf, 400},
		{"cli_3", "usr_owner", name, csrf, 201},
		{"cli_3", "usr_owner", name, csrf, 409},
	} {
		if got := send(tc.client, tc.recipient, tc.filename, tc.token); got != tc.status {
			t.Fatalf("upload %s %s %s: got %d, want %d", tc.client, tc.recipient, tc.filename, got, tc.status)
		}
	}

	var object, document, folder string
	err := e.raw.QueryRow(t.Context(), `SELECT d.id, d.object_key, d.folder_id FROM documents d
		JOIN document_links l ON l.document_id=d.id
		WHERE d.workspace_id='wsp_a' AND d.uploaded_by IS NULL AND d.name=$1
		AND l.target_type='client' AND l.target_id='cli_3'`, name).Scan(&document, &object, &folder)
	if err != nil {
		t.Fatal(err)
	}
	if got, err := e.files.Get(t.Context(), object); err != nil || string(got) != ciphertext {
		t.Fatalf("stored ciphertext length = %d, err = %v", len(got), err)
	}
	if got, err := e.store.PrivateDocumentMemberGrant(t.Context(), document, "usr_owner"); err != nil || !bytes.Equal(got, grant) {
		t.Fatalf("stored grant length = %d, err = %v", len(got), err)
	}

	if changed, err := e.store.ShareFolder(t.Context(), "wsp_a", folder, "cli_3", "", "usr_owner", 0, time.Now(), nil); err != nil || !changed {
		t.Fatalf("share folder: %v, changed = %v", err, changed)
	}
	if res, out := e.do("GET", "/documents", nil, cookie, ""); res.StatusCode != 200 || len(out["data"].([]any)) != 0 {
		t.Fatalf("folder share exposed the upload: %d %v", res.StatusCode, out)
	}
	if res, _ := e.do("GET", "/documents/"+document+"/download", nil, cookie, ""); res.StatusCode != 404 {
		t.Fatalf("folder share let the portal download the upload: %d", res.StatusCode)
	}
}
