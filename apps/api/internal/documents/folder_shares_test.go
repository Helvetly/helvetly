package documents

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

func (e *env) portalNames(ws, client, participant string) []string {
	e.t.Helper()
	var docs []store.SharedDocument
	var err error
	if participant != "" {
		docs, err = e.st.ParticipantSharedDocuments(context.Background(), ws, client, participant)
	} else {
		docs, err = e.st.SharedDocuments(context.Background(), ws, client)
	}
	if err != nil {
		e.t.Fatal(err)
	}
	out := []string{}
	for _, d := range docs {
		out = append(out, d.Name)
	}
	slices.Sort(out)
	return out
}

func (e *env) hrFile(b *browser, folder string) {
	e.t.Helper()
	id := auth.NewID("doc")
	if err := e.st.CreateDocument(context.Background(), b.workspace, b.user, store.Document{ID: id, Name: "Payslip.pdf",
		ContentType: "application/pdf", HRPrivate: true, FolderID: &folder, ObjectKey: "hr/" + id, Size: 1, CreatedAt: time.Now()}); err != nil {
		e.t.Fatal(err)
	}
}

func TestFolderShareShowsTheLiveTree(t *testing.T) {
	e := newEnv(t)
	b, other := e.workspace(), e.workspace()
	root := e.folder(b, "Contracts", nil)
	sub := e.folder(b, "2026", &root.ID)
	a := e.uploaded(b, "a.pdf", pdf+"a", "folder_id", root.ID)
	moved := e.uploaded(b, "b.pdf", pdf+"b", "folder_id", sub.ID)
	e.uploaded(b, "outside.pdf", pdf+"o")
	e.hrFile(b, sub.ID)
	cli, foreign := e.client(b, "Acme"), e.client(other, "Foreign")
	path := "/api/v1/documents/folders/" + root.ID + "/shares"

	e.fails(b, "POST", path, map[string]any{}, 422, "validation_failed")
	e.fails(b, "POST", path, map[string]any{"client_id": foreign}, 404, "not_found")
	e.fails(other, "POST", path, map[string]any{"client_id": foreign}, 404, "not_found")
	e.fails(other, "GET", path, nil, 404, "not_found")
	e.do(b, "POST", path, map[string]any{"client_id": cli}, 200, nil)
	e.do(b, "POST", path, map[string]any{"client_id": cli}, 200, nil) // twice: kept as it is

	steps := []struct {
		name string
		do   func()
		want []string
	}{
		{"subfolders included, HR and outside files not", func() {}, []string{"a.pdf", "b.pdf"}},
		{"a file added later appears", func() { e.uploaded(b, "c.pdf", pdf+"c", "folder_id", sub.ID) }, []string{"a.pdf", "b.pdf", "c.pdf"}},
		{"a file moved out is gone", func() {
			e.do(b, "PATCH", "/api/v1/documents/"+moved.ID, map[string]any{"folder_id": nil}, 200, nil)
		}, []string{"a.pdf", "c.pdf"}},
		{"a trashed file is gone", func() {
			e.bulk(b, map[string]any{"action": "trash", "document_ids": []string{a.ID}})
		}, []string{"c.pdf"}},
		{"a trashed subfolder is gone", func() {
			e.bulk(b, map[string]any{"action": "trash", "folder_ids": []string{sub.ID}})
		}, []string{}},
	}
	for _, step := range steps {
		step.do()
		if got := e.portalNames(b.workspace, cli, ""); !slices.Equal(got, step.want) {
			t.Fatalf("%s: portal sees %v, want %v", step.name, got, step.want)
		}
	}
	if got := e.portalNames(other.workspace, cli, ""); len(got) != 0 {
		t.Fatalf("another workspace sees %v", got)
	}

	var listed struct {
		Data []struct {
			ClientID string `json:"client_id"`
		}
	}
	e.do(b, "GET", path, nil, 200, &listed)
	if len(listed.Data) != 1 || listed.Data[0].ClientID != cli {
		t.Fatalf("shares = %+v", listed)
	}
	e.fails(b, "DELETE", path, nil, 400, "invalid_request")
	e.do(b, "DELETE", path+"?client_id="+cli, nil, 204, nil)
	e.do(b, "DELETE", path+"?client_id="+cli, nil, 204, nil)
	var kinds []string
	if err := e.raw.QueryRow(context.Background(), `SELECT array_agg(kind ORDER BY seq) FROM financial_events WHERE workspace_id = $1
		AND kind LIKE 'documents.folder_%'`, b.workspace).Scan(&kinds); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(kinds, []string{"documents.folder_shared", "documents.folder_unshared"}) {
		t.Fatalf("audited %v", kinds)
	}
}

func TestFolderShareExpiry(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	root := e.folder(b, "Reports", nil)
	doc := e.uploaded(b, "r.pdf", pdf, "folder_id", root.ID)
	cli := e.client(b, "Acme")
	path := "/api/v1/documents/folders/" + root.ID + "/shares"
	ctx := context.Background()
	e.fails(b, "PUT", path+"?client_id="+cli, map[string]any{"expires_in_seconds": 60}, 404, "not_found")
	e.do(b, "POST", path, map[string]any{"client_id": cli, "expires_in_seconds": 3600}, 200, nil)
	d, err := e.st.SharedDocument(ctx, b.workspace, cli, doc.ID)
	if err != nil || d.ExpiresAt == nil {
		t.Fatalf("time-limited folder share: %+v, %v", d, err)
	}
	// A direct share without an end outlasts the folder's.
	if err := e.st.ShareDocument(ctx, b.workspace, doc.ID, cli, "", time.Now()); err != nil {
		t.Fatal(err)
	}
	if d, err := e.st.SharedDocument(ctx, b.workspace, cli, doc.ID); err != nil || d.ExpiresAt != nil {
		t.Fatalf("with a lasting file share: %+v, %v", d, err)
	}
	if err := e.st.UnshareDocument(ctx, b.workspace, doc.ID, cli); err != nil {
		t.Fatal(err)
	}
	e.do(b, "PUT", path+"?client_id="+cli, map[string]any{"expires_in_seconds": nil}, 204, nil)
	if d, err := e.st.SharedDocument(ctx, b.workspace, cli, doc.ID); err != nil || d.ExpiresAt != nil {
		t.Fatalf("expiry removed: %+v, %v", d, err)
	}
	if _, err := e.raw.Exec(ctx, `UPDATE folder_shares SET expires_at = now() - interval '1 minute'`); err != nil {
		t.Fatal(err)
	}
	if got := e.portalNames(b.workspace, cli, ""); len(got) != 0 {
		t.Fatalf("expired share still shows %v", got)
	}
	if _, err := e.st.SharedDocument(ctx, b.workspace, cli, doc.ID); err == nil {
		t.Fatal("expired share still downloads")
	}
	// An expired share can be given again.
	e.do(b, "POST", path, map[string]any{"client_id": cli}, 200, nil)
	if got := e.portalNames(b.workspace, cli, ""); !slices.Equal(got, []string{"r.pdf"}) {
		t.Fatalf("renewed share shows %v", got)
	}
}

func TestFolderShareKeepsTheSharersRecordAccess(t *testing.T) {
	e := newEnv(t)
	owner := e.workspace()
	member := e.join(owner.workspace, "member")
	if err := e.st.SetMemberRole(context.Background(), owner.workspace, member.user, "member",
		[]string{"read:documents", "write:documents"}); err != nil {
		t.Fatal(err)
	}
	root := e.folder(owner, "Mixed", nil)
	e.uploaded(owner, "plain.pdf", pdf+"p", "folder_id", root.ID)
	linked := e.uploaded(owner, "client.pdf", pdf+"c", "folder_id", root.ID)
	cli, other := e.client(owner, "Acme"), e.client(owner, "Beta")
	if err := e.st.AddDocumentLink(context.Background(), owner.workspace, linked.ID, "client", cli, owner.user, time.Now()); err != nil {
		t.Fatal(err)
	}
	path := "/api/v1/documents/folders/" + root.ID + "/shares"
	e.do(member, "POST", path, map[string]any{"client_id": cli}, 200, nil)
	e.do(owner, "POST", path, map[string]any{"client_id": other}, 200, nil)
	if got := e.portalNames(owner.workspace, cli, ""); !slices.Equal(got, []string{"plain.pdf"}) {
		t.Fatalf("member's share (no client access) shows %v", got)
	}
	if got := e.portalNames(owner.workspace, other, ""); !slices.Equal(got, []string{"client.pdf", "plain.pdf"}) {
		t.Fatalf("owner's share shows %v", got)
	}
	if _, err := e.st.SharedDocument(context.Background(), owner.workspace, cli, linked.ID); err == nil {
		t.Fatal("member's share downloads a file the member could not share")
	}
}

func TestFolderShareWithParticipant(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	root := e.folder(b, "Course", nil)
	e.uploaded(b, "notes.pdf", pdf, "folder_id", root.ID)
	cli := e.client(b, "Acme AG")
	if _, err := e.raw.Exec(context.Background(), `UPDATE clients SET is_company = true WHERE id = $1;`, cli); err != nil {
		t.Fatal(err)
	}
	if _, err := e.raw.Exec(context.Background(), `INSERT INTO client_contacts (id, client_id, workspace_id, name, email, roles,
		created_at, updated_at) VALUES ('con_p', $1, $2, 'Pia', 'pia@acme.ch', '{participant}', now(), now())`, cli, b.workspace); err != nil {
		t.Fatal(err)
	}
	path := "/api/v1/documents/folders/" + root.ID + "/shares"
	e.fails(b, "POST", path, map[string]any{"client_id": cli, "participant_id": "con_missing"}, 422, "validation_failed")
	var out struct {
		Data         []any
		Participants []struct {
			ParticipantID string `json:"participant_id"`
		}
	}
	e.do(b, "POST", path, map[string]any{"client_id": cli, "participant_id": "con_p", "expires_in_seconds": 60}, 200, &out)
	if len(out.Data) != 0 || len(out.Participants) != 1 || out.Participants[0].ParticipantID != "con_p" {
		t.Fatalf("shares = %+v", out)
	}
	if got := e.portalNames(b.workspace, cli, "con_p"); !slices.Equal(got, []string{"notes.pdf"}) {
		t.Fatalf("participant sees %v", got)
	}
	if got := e.portalNames(b.workspace, cli, ""); len(got) != 0 {
		t.Fatalf("the whole client sees %v", got)
	}
	e.do(b, "DELETE", path+"?participant_id=con_p", nil, 204, nil)
	if got := e.portalNames(b.workspace, cli, "con_p"); len(got) != 0 {
		t.Fatalf("after unsharing the participant sees %v", got)
	}
}

func TestShareOwners(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	cli := e.client(b, "Acme")
	clients := e.folder(b, "Clients", nil)
	var acme string
	if err := e.raw.QueryRow(context.Background(), `INSERT INTO document_folders (id, workspace_id, parent_id, name, system_kind,
		system_ref, created_at, updated_at) VALUES ('fld_acme', $1, $2, 'Acme', 'client', $3, now(), now()) RETURNING id`,
		b.workspace, clients.ID, cli).Scan(&acme); err != nil {
		t.Fatal(err)
	}
	inside := e.folder(b, "Letters", &acme)
	plain := e.folder(b, "Plain", nil)
	type owners struct {
		Owners []store.ClientRef
	}
	for _, tc := range []struct {
		path string
		want []string
	}{
		{"/api/v1/documents/folders/" + inside.ID + "/shares", []string{cli}},
		{"/api/v1/documents/folders/" + plain.ID + "/shares", []string{}},
		{"/api/v1/documents/" + e.uploaded(b, "in.pdf", pdf+"1", "folder_id", inside.ID).ID + "/shares", []string{cli}},
		{"/api/v1/documents/" + e.uploaded(b, "out.pdf", pdf+"2", "folder_id", plain.ID).ID + "/shares", []string{}},
	} {
		var out owners
		e.do(b, "GET", tc.path, nil, 200, &out)
		got := []string{}
		for _, o := range out.Owners {
			got = append(got, o.ClientID)
		}
		if !slices.Equal(got, tc.want) {
			t.Errorf("%s: owners %v, want %v", tc.path, got, tc.want)
		}
	}
}

func TestFolderShareLink(t *testing.T) {
	e := newEnv(t)
	b, other := e.workspace(), e.workspace()
	root := e.folder(b, "Handover", nil)
	sub := e.folder(b, "Plans", &root.ID)
	e.uploaded(b, "brief.pdf", pdf+"brief", "folder_id", root.ID)
	plan := e.uploaded(b, "plan.pdf", pdf+"plan", "folder_id", sub.ID)
	outside := e.uploaded(b, "outside.pdf", pdf+"out")
	e.hrFile(b, sub.ID)
	path := "/api/v1/documents/folders/" + root.ID + "/share-links"
	e.fails(other, "POST", path, map[string]any{}, 404, "not_found")
	e.do(nil, "POST", path, map[string]any{}, 401, nil)
	e.fails(b, "POST", path, map[string]any{"expires_in_seconds": 0}, 422, "validation_failed")

	started := time.Now()
	e.svc.now = func() time.Time { return started }
	var created struct {
		Data struct {
			ID    string `json:"id"`
			Token string `json:"token"`
		}
	}
	e.do(b, "POST", path, map[string]any{"expires_in_seconds": 3600}, 201, &created)
	if _, raw := e.send(b, "GET", path, nil, ""); !strings.Contains(string(raw), created.Data.ID) || strings.Contains(string(raw), created.Data.Token) {
		t.Fatalf("link list: %s", raw)
	}
	var stored []byte
	if err := e.raw.QueryRow(context.Background(), `SELECT token_hash FROM folder_share_links WHERE id = $1`, created.Data.ID).Scan(&stored); err != nil ||
		strings.Contains(string(stored), created.Data.Token) {
		t.Fatalf("stored token: %v", err)
	}

	post := func(target string, form url.Values) (*http.Response, []byte) {
		t.Helper()
		return e.send(nil, "POST", target, bytes.NewBufferString(form.Encode()), "application/x-www-form-urlencoded")
	}
	open := func(want int) (tree struct {
		Folders []store.SharedFolder
		Files   []store.SharedFolderFile
	}) {
		t.Helper()
		resp, raw := post("/api/v1/public/folder-share", url.Values{"token": {created.Data.Token}})
		if resp.StatusCode != want {
			t.Fatalf("open: %d %s", resp.StatusCode, raw)
		}
		if want == 200 {
			if err := json.Unmarshal(raw, &tree); err != nil {
				t.Fatal(err)
			}
		}
		return tree
	}
	tree := open(200)
	if len(tree.Folders) != 2 || len(tree.Files) != 2 || tree.Files[0].Name != "brief.pdf" || tree.Files[1].FolderID != sub.ID {
		t.Fatalf("tree = %+v", tree)
	}
	for _, f := range tree.Folders {
		if (f.ID == root.ID) != (f.ParentID == nil) {
			t.Fatalf("folder %s parent %v", f.Name, f.ParentID)
		}
	}
	download := func(id string) int {
		t.Helper()
		resp, raw := post("/api/v1/public/folder-share/download", url.Values{"token": {created.Data.Token}, "document_id": {id}})
		if resp.StatusCode == 200 && (string(raw) != pdf+"plan" || resp.Header.Get("Content-Disposition") != "attachment; filename=plan.pdf") {
			t.Fatalf("download: %q %v", raw, resp.Header)
		}
		return resp.StatusCode
	}
	if code := download(plan.ID); code != 200 {
		t.Fatalf("download in a subfolder: %d", code)
	}
	if code := download(plan.ID); code != 200 {
		t.Fatalf("a folder link is never one-time: %d", code)
	}
	if code := download(outside.ID); code != 404 {
		t.Fatalf("download outside the folder: %d", code)
	}
	if resp, _ := post("/api/v1/public/folder-share", url.Values{"token": {"not-a-token"}}); resp.StatusCode != 404 {
		t.Fatalf("bad token: %d", resp.StatusCode)
	}

	e.svc.now = func() time.Time { return started.Add(2 * time.Hour) }
	open(404)
	if code := download(plan.ID); code != 404 {
		t.Fatalf("expired download: %d", code)
	}
	e.svc.now = func() time.Time { return started }
	open(200)
	e.fails(other, "DELETE", path+"?id="+created.Data.ID, nil, 404, "not_found")
	e.do(b, "DELETE", path+"?id="+created.Data.ID, nil, 204, nil)
	open(404)
	if code := download(plan.ID); code != 404 {
		t.Fatalf("revoked download: %d", code)
	}
}

func TestEncryptedFolderShareLink(t *testing.T) {
	e := newEnv(t)
	owner := e.workspace()
	root := e.folder(owner, "Shared", nil)
	child := e.folder(owner, "Child", &root.ID)
	const name = "c05c93f1-f4d1-47db-b4db-b256a563df18.9ad82ea0-0cb2-48ca-8de5-4a96912bf1b8.json"
	const encrypted = `{"record":"c05c93f1-f4d1-47db-b4db-b256a563df18","revision":"9ad82ea0-0cb2-48ca-8de5-4a96912bf1b8","envelope":"ciphertext"}`
	doc := e.uploaded(owner, name, encrypted, "folder_id", child.ID)
	outside := e.uploaded(owner, name, encrypted+" ", "folder_id", e.folder(owner, "Outside", nil).ID)
	plain := e.uploaded(owner, "plain.pdf", pdf, "folder_id", child.ID)
	grant := bytes.Repeat([]byte{1}, 60)
	path := "/api/v1/documents/folders/" + root.ID + "/share-links"
	scope := []string{"X-Helvetly-Workspace", owner.workspace, "X-Helvetly-User", owner.user}
	body := func(id, digest string) map[string]any {
		return map[string]any{"private_files": map[string]any{
			id: map[string]any{"object_digest": digest, "private_grant": grant},
		}}
	}
	create := func(input map[string]any, want int) []byte {
		t.Helper()
		response, raw := e.send(owner, "POST", path, input, "", scope...)
		if response.StatusCode != want {
			t.Fatalf("create: got %d, want %d: %s", response.StatusCode, want, raw)
		}
		return raw
	}
	e.do(owner, "POST", path, body(doc.ID, *doc.SHA256), http.StatusForbidden, nil)
	create(body(doc.ID, *plain.SHA256), http.StatusConflict)
	create(body(plain.ID, *plain.SHA256), http.StatusConflict)
	create(body(outside.ID, *outside.SHA256), http.StatusNotFound)
	var listed struct {
		Data []store.DocumentShareLink
	}
	e.do(owner, "GET", path, nil, http.StatusOK, &listed)
	if len(listed.Data) != 0 {
		t.Fatal("a rejected grant left a link")
	}
	var created struct {
		Data struct {
			ID, Token string
		}
	}
	if err := json.Unmarshal(create(body(doc.ID, *doc.SHA256), http.StatusCreated), &created); err != nil {
		t.Fatal(err)
	}
	public := func(suffix string, form url.Values, want int) (*http.Response, []byte) {
		t.Helper()
		form.Set("token", created.Data.Token)
		response, data := e.send(nil, "POST", "/api/v1/public/folder-share"+suffix,
			bytes.NewBufferString(form.Encode()), "application/x-www-form-urlencoded")
		if response.StatusCode != want {
			t.Fatalf("%s: got %d, want %d: %s", suffix, response.StatusCode, want, data)
		}
		return response, data
	}
	_, raw := public("", url.Values{}, http.StatusOK)
	var tree struct{ Files []store.SharedFolderFile }
	if err := json.Unmarshal(raw, &tree); err != nil || len(tree.Files) != 1 || tree.Files[0].ID != doc.ID {
		t.Fatalf("unexpected folder listing: %s (%v)", raw, err)
	}
	public("/download", url.Values{"document_id": {doc.ID}}, http.StatusNotFound)
	public("/download", url.Values{"document_id": {plain.ID}, "private": {"1"}}, http.StatusNotFound)
	open := func(want int) (*http.Response, []byte) {
		return public("/download", url.Values{"document_id": {doc.ID}, "private": {"1"}}, want)
	}
	response, downloaded := open(http.StatusOK)
	if string(downloaded) != encrypted ||
		response.Header.Get("X-Helvetly-Private-Grant") != base64.RawURLEncoding.EncodeToString(grant) ||
		response.Header.Get("X-Helvetly-Workspace") != owner.workspace ||
		response.Header.Get("X-Helvetly-Document") != doc.ID {
		t.Fatalf("encrypted folder download: %s, %v", downloaded, response.Header)
	}
	if _, err := e.raw.Exec(t.Context(), `UPDATE documents SET object_key = object_key || '.replaced' WHERE id = $1`, doc.ID); err != nil {
		t.Fatal(err)
	}
	open(http.StatusNotFound)
	e.do(owner, "DELETE", path+"?id="+created.Data.ID, nil, http.StatusNoContent, nil)
	public("", url.Values{}, http.StatusNotFound)
}
