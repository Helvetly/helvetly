package dataexport

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"helvetly.com/api/internal/auth"

	"helvetly.com/api/internal/config"
	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/store/storetest"
)

// fakeAuth signs every request in as sess and writes errors like the real API.
type fakeAuth struct {
	*auth.Service
	sess *store.Session
}

func (a fakeAuth) SignedIn(fn func(http.ResponseWriter, *http.Request, store.Session)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) { fn(w, r, *a.sess) }
}

type fakeFiles map[string]string

func (f fakeFiles) Open(_ context.Context, key string) (io.ReadSeekCloser, error) {
	body, ok := f[key]
	if !ok {
		return nil, errors.New("no such object")
	}
	return struct {
		io.ReadSeeker
		io.Closer
	}{strings.NewReader(body), io.NopCloser(nil)}, nil
}

// Put stores the object; a "fail-put" entry makes every write fail.
func (f fakeFiles) Put(_ context.Context, key string, body io.Reader, _ int64, _, _ string) error {
	if _, fail := f["fail-put"]; fail {
		return errors.New("storage down")
	}
	b, err := io.ReadAll(body)
	f[key] = string(b)
	return err
}

type env struct {
	t    *testing.T
	st   *store.Store
	raw  *pgxpool.Pool
	sess *store.Session
	mux  *http.ServeMux
	svc  *Service
}

func newEnv(t *testing.T, files fakeFiles) *env {
	t.Helper()
	t.Parallel()
	st, raw := storetest.New(t)
	ctx, now := context.Background(), time.Now()
	sess := &store.Session{User: store.User{ID: "usr_a", Email: "anna@example.test", Name: "Anna"},
		Workspace: store.Workspace{ID: "ws_a", Name: "Muster AG", Timezone: "Europe/Zurich"}, Role: "owner"}
	other := store.Workspace{ID: "ws_b", Name: "Other GmbH", Timezone: "Europe/Zurich"}
	for _, err := range []error{
		st.CreateUser(ctx, sess.User, now), st.CreateWorkspace(ctx, sess.Workspace, sess.Workspace.Timezone, now),
		st.AddMember(ctx, sess.Workspace.ID, sess.User.ID, "owner", now),
		st.CreateWorkspace(ctx, other, other.Timezone, now), st.AddMember(ctx, other.ID, sess.User.ID, "owner", now),
		st.CreateClient(ctx, sess.Workspace.ID, "cli_a", map[string]any{"name": "Kunde A"}, now),
		st.CreateClient(ctx, other.ID, "cli_b", map[string]any{"name": "Secret Kunde B"}, now),
		st.CreateDocument(ctx, sess.Workspace.ID, sess.User.ID, store.Document{ID: "doc_a", Name: "../../contract.pdf", ObjectKey: "k/doc_a",
			Size: 4, ContentType: "application/pdf", CreatedAt: now}),
		st.CreateDocument(ctx, sess.Workspace.ID, sess.User.ID, store.Document{ID: "doc_gone", Name: "gone.pdf", ObjectKey: "k/gone",
			Size: 4, ContentType: "application/pdf", CreatedAt: now}),
		st.CreateDocument(ctx, other.ID, sess.User.ID, store.Document{ID: "doc_b", Name: "other.pdf", ObjectKey: "k/doc_b",
			Size: 4, ContentType: "application/pdf", CreatedAt: now}),
	} {
		if err != nil {
			t.Fatal(err)
		}
	}
	if _, err := raw.Exec(ctx, `INSERT INTO workspace_invitations (id, workspace_id, email, role, token_hash, created_at, expires_at)
		VALUES ('inv_a', 'ws_a', 'ben@example.test', 'member', 'secret-token-hash', now(), now() + interval '1 day')`); err != nil {
		t.Fatal(err)
	}
	if _, err := raw.Exec(ctx, `INSERT INTO sessions (id, token_hash, csrf_token, user_id, workspace_id, created_at, expires_at, last_active_at)
		VALUES ('ses_a', 'secret-session-hash', 'secret-csrf', 'usr_a', 'ws_a', now(), now() + interval '1 day', now())`); err != nil {
		t.Fatal(err)
	}
	if _, err := raw.Exec(ctx, `INSERT INTO quotes (id, workspace_id, client_id, status, number, issue_date, valid_until, currency,
			language, vat_mode, discount_percent, lines, subtotal, discount_amount, net_total, vat_total, total, rounding_amount,
			vat_breakdown, pdf_key, created_at, updated_at)
		VALUES ('quo_a', 'ws_a', 'cli_a', 'sent', 'Q-2026-1', '2026-03-01', '2026-03-31', 'CHF', 'de', 'none', 0, '[]', 0, 0, 0,
			0, 0, 0, '[]', 'k/quo_a', now(), now())`); err != nil {
		t.Fatal(err)
	}
	if _, err := raw.Exec(ctx, `INSERT INTO quote_revisions (workspace_id, quote_id, revision, pdf_key, created_at)
		VALUES ('ws_a', 'quo_a', 1, 'k/quo_a_r1', now())`); err != nil {
		t.Fatal(err)
	}
	api, err := auth.New(config.Config{PublicURL: "http://localhost:8000", DevSignIn: true}, st, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	svc := New(st, fakeAuth{api, sess}, files, slog.New(slog.NewTextHandler(io.Discard, nil)))
	svc.Register(mux)
	return &env{t: t, st: st, raw: raw, sess: sess, mux: mux, svc: svc}
}

func (e *env) get(path string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	e.mux.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
	return w
}

func TestWorkspaceExport(t *testing.T) {
	e := newEnv(t, fakeFiles{"k/doc_a": "%PDF", "k/doc_b": "%PDF other", "k/quo_a": "%PDF quote", "k/quo_a_r1": "%PDF revision 1"})
	w := e.get("/api/v1/workspace/export")
	if w.Code != http.StatusOK || w.Header().Get("Content-Type") != "application/zip" ||
		w.Header().Get("X-Content-Type-Options") != "nosniff" ||
		!strings.HasPrefix(w.Header().Get("Content-Disposition"), "attachment;") {
		t.Fatalf("export: %d %s", w.Code, w.Header())
	}
	z, err := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
	if err != nil {
		t.Fatal(err)
	}
	entries := map[string]string{}
	var all strings.Builder
	for _, f := range z.File {
		r, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(r)
		_ = r.Close()
		entries[f.Name] = string(b)
		all.Write(b)
	}
	for _, name := range []string{"data/workspace.json", "data/clients.json", "data/documents.json", "data/invoices.json", "README.txt"} {
		if _, ok := entries[name]; !ok {
			t.Fatalf("missing %s in %v", name, keys(entries))
		}
	}
	for name, body := range entries {
		if strings.HasPrefix(name, "data/") && !json.Valid([]byte(body)) {
			t.Fatalf("%s is not valid JSON: %s", name, body)
		}
	}
	var clients []map[string]any
	_ = json.Unmarshal([]byte(entries["data/clients.json"]), &clients)
	if len(clients) != 1 || clients[0]["name"] != "Kunde A" {
		t.Fatalf("clients: %v", clients)
	}
	if entries["files/documents/doc_a-.._.._contract.pdf"] != "%PDF" {
		t.Fatalf("stored file, kept inside its folder: %v", keys(entries))
	}
	if entries["files/quotes/Q-2026-1.pdf"] != "%PDF quote" {
		t.Fatalf("a sent quote's PDF: %v", keys(entries))
	}
	if entries["files/quotes/Q-2026-1-r1.pdf"] != "%PDF revision 1" || !strings.Contains(entries["data/quote_revisions.json"], `"quo_a"`) {
		t.Fatalf("a quote's sent revisions: %v", keys(entries))
	}
	if !strings.Contains(entries["README.txt"], "documents/doc_gone-gone.pdf") {
		t.Fatalf("a missing object is listed: %s", entries["README.txt"])
	}
	for _, leak := range []string{"Secret Kunde B", "%PDF other", "secret-token-hash", "secret-session-hash", "secret-csrf"} {
		if strings.Contains(all.String(), leak) {
			t.Fatalf("export leaks %q", leak)
		}
	}

	e.sess.Role = "admin"
	if w := e.get("/api/v1/workspace/export"); w.Code != http.StatusForbidden {
		t.Fatalf("admin export: %d", w.Code)
	}
}

func TestWorkspaceExportPreservesPrivateRecords(t *testing.T) {
	files := fakeFiles{"k/doc_a": "%PDF", "k/quo_a": "%PDF quote", "k/quo_a_r1": "%PDF revision"}
	e := newEnv(t, files)
	const originalName = "legacy-cleanup-receipt.pdf"
	const originalContent = "synthetic private receipt bytes awaiting erasure"
	const originalKey = "workspaces/ws_a/expenses/exp_old/rcp_old/" + originalName
	files[originalKey] = originalContent
	if _, err := e.raw.Exec(t.Context(), `INSERT INTO private_receipt_purges
		(object_key,workspace_id,migration_receipt,next_attempt_at)
		VALUES ($1,'ws_a',decode(repeat('01',32),'hex'),now())`, originalKey); err != nil {
		t.Fatal(err)
	}
	const record = "c05c93f1-f4d1-47db-b4db-b256a563df18"
	const revision = "9ad82ea0-0cb2-48ca-8de5-4a96912bf1b8"
	envelopes := map[string][]byte{}
	for i, ws := range []string{"ws_a", "ws_b"} {
		for _, table := range []string{"private_record_revisions", "private_revision_grants", "private_invoice_review_decisions"} {
			var query string
			var payload []byte
			switch table {
			case "private_record_revisions":
				payload = bytes.Repeat([]byte{byte(i + 1)}, 1117)
				query = `INSERT INTO private_record_revisions(workspace_id,record_id,revision_id,created_by,envelope,read_resource,review_request_id)
					VALUES ($1,$2,$3,'usr_a',$4,'invoices','bbc8cd71-ef09-440d-85a5-b464c07c5622')`
			case "private_revision_grants":
				payload = bytes.Repeat([]byte{byte(i + 1)}, 6432)
				payload[0] = 2
				query = `INSERT INTO private_revision_grants(workspace_id,record_id,revision_id,recipient_id,envelope) VALUES ($1,$2,$3,'usr_a',$4)`
			case "private_invoice_review_decisions":
				payload = bytes.Repeat([]byte{byte(i + 1)}, 1150)
				payload[0] = 1
				query = `INSERT INTO private_invoice_review_decisions
				(workspace_id,record_id,revision_id,request_id,reviewer_id,commitment,public_key,signature,opening_envelope)
				SELECT $1,$2,$3,review_request_id,'usr_b',decode(repeat('00',32),'hex'),'key','signature',$4
				FROM private_record_revisions WHERE workspace_id=$1 AND record_id=$2 AND revision_id=$3`
			}
			if _, err := e.raw.Exec(t.Context(), query, ws, record, revision, payload); err != nil {
				t.Fatal(err)
			}
			if ws == "ws_a" {
				envelopes[table] = payload
			}
		}
	}
	w := e.get("/api/v1/workspace/export")
	if w.Code != http.StatusOK {
		t.Fatal(w.Code)
	}
	entries := zipEntries(t, w.Body.String())
	for _, detail := range []string{"data/private_record_revisions.json", "data/private_revision_grants.json", "data/private_invoice_review_decisions.json", "encrypted key backup", "original unlock file"} {
		if !strings.Contains(entries["README.txt"], detail) {
			t.Fatalf("missing private recovery guidance for %q", detail)
		}
	}
	for table, payload := range envelopes {
		var rows []map[string]any
		if err := json.Unmarshal([]byte(entries["data/"+table+".json"]), &rows); err != nil {
			t.Fatal(err)
		}
		if len(rows) != 1 {
			t.Fatalf("%s: %d rows", table, len(rows))
		}
		r := rows[0]
		field := "envelope"
		if table == "private_invoice_review_decisions" {
			field = "opening_envelope"
		}
		if r["workspace_id"] != "ws_a" || r["record_id"] != record || r["revision_id"] != revision || r[field] != `\x`+hex.EncodeToString(payload) {
			t.Fatalf("%s: wrong workspace, address or envelope", table)
		}
		if table == "private_revision_grants" && r["recipient_id"] != "usr_a" || table == "private_record_revisions" && (r["created_by"] != "usr_a" || r["read_resource"] != "invoices") {
			t.Fatalf("%s: lost access metadata", table)
		}
	}
	ctx, now := t.Context(), time.Now()
	closed := store.User{ID: "usr_closed", Email: "closing@example.test"}
	if err := e.st.CreateUser(ctx, closed, now); err != nil {
		t.Fatal(err)
	}
	if err := e.st.AddMember(ctx, "ws_a", closed.ID, "member", now); err != nil {
		t.Fatal(err)
	}
	grant := bytes.Repeat([]byte{2}, 6432)
	if added, err := e.st.GrantPrivateRevision(ctx, "ws_a", "usr_a", record, revision, closed.ID, "invoices", grant); err != nil || !added {
		t.Fatalf("granting revision: %t %v", added, err)
	}
	if _, err := e.raw.Exec(ctx, "UPDATE documents SET sha256=repeat('ab',32) WHERE id='doc_a'"); err != nil {
		t.Fatal(err)
	}
	if err := e.st.SetDocumentMemberGrant(ctx, "doc_a", closed.ID, grant); err != nil {
		t.Fatal(err)
	}
	if err := e.st.DeleteWorkspace(t.Context(), "ws_a", "wdl_private", "usr_a", now); err != nil {
		t.Fatal(err)
	}
	if err := e.st.Tx(ctx, func(q store.Q) error {
		if err := q.LockAccount(ctx, closed.ID); err != nil {
			return err
		}
		_, err := q.CloseAccount(ctx, closed.ID, now)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	e.svc.BackupDeleted(t.Context())
	archive := zipEntries(t, files[BackupKey(store.PendingBackup{ID: "wdl_private", WorkspaceID: "ws_a"})])
	if archive["data/private_document_member_grants.json"] != entries["data/private_document_member_grants.json"] {
		t.Fatal("deletion backup retained the closed account's document grant")
	}
	for _, bundle := range []map[string]string{entries, archive} {
		for path, content := range bundle {
			if strings.Contains(path, originalName) || strings.Contains(content, originalName) || strings.Contains(content, originalContent) {
				t.Fatalf("pending receipt original leaked into %s", path)
			}
		}
	}
	for table := range envelopes {
		path := "data/" + table + ".json"
		if archive[path] != entries[path] {
			t.Fatalf("deletion backup changed %s", path)
		}
	}
	if err := e.st.Tx(t.Context(), func(q store.Q) error {
		_, err := q.RestoreWorkspace(t.Context(), "wdl_private", "usr_a", func() time.Time { return now })
		return err
	}); err != nil {
		t.Fatal(err)
	}
	var pending bool
	if err := e.raw.QueryRow(t.Context(), "SELECT EXISTS (SELECT FROM private_receipt_purges WHERE object_key=$1)", originalKey).Scan(&pending); err != nil || !pending {
		t.Fatalf("restore lost pending receipt cleanup: %v", err)
	}
	got, err := e.st.GrantedPrivateRevision(t.Context(), "ws_a", "usr_a", record, revision, "invoices")
	want := bytes.Join([][]byte{envelopes["private_revision_grants"], envelopes["private_record_revisions"]}, nil)
	if err != nil || !bytes.Equal(got, want) {
		t.Fatalf("restored private grant and revision: %v", err)
	}
	decision, err := e.st.PrivateReviewDecision(t.Context(), "ws_a", "usr_a", record, revision, "usr_b")
	if err != nil || !bytes.Equal(decision.OpeningEnvelope, envelopes["private_invoice_review_decisions"]) {
		t.Fatalf("restored private review decision: %v", err)
	}

}

func TestRestoreDropsGrantsForDisabledRecipient(t *testing.T) {
	e := newEnv(t, fakeFiles{})
	ctx, now := t.Context(), time.Now()
	const workspace = "ws_a"
	const record = "c05c93f1-f4d1-47db-b4db-b256a563df18"
	const revision = "9ad82ea0-0cb2-48ca-8de5-4a96912bf1b8"
	recipient := store.User{ID: "usr_disabled", Email: "reader@example.test", Name: "Reader"}
	if err := e.st.CreateUser(ctx, recipient, now); err != nil {
		t.Fatal(err)
	}
	if err := e.st.AddMember(ctx, workspace, recipient.ID, "member", now); err != nil {
		t.Fatal(err)
	}
	if added, err := e.st.AddPrivateRevision(ctx, workspace, "usr_a", record, revision, bytes.Repeat([]byte{2}, 4427), "expenses"); err != nil || !added {
		t.Fatalf("creating revision: %v, %v", added, err)
	}
	if added, err := e.st.GrantPrivateRevision(ctx, workspace, "usr_a", record, revision, recipient.ID, "expenses", bytes.Repeat([]byte{2}, 6432)); err != nil || !added {
		t.Fatalf("granting revision: %v, %v", added, err)
	}
	if err := e.st.DeleteWorkspace(ctx, workspace, "wdl_private", "usr_a", now); err != nil {
		t.Fatal(err)
	}
	if _, err := e.raw.Exec(ctx, "UPDATE users SET deleted_at=now() WHERE id=$1", recipient.ID); err != nil {
		t.Fatal(err)
	}
	if err := e.st.Tx(ctx, func(q store.Q) error {
		_, err := q.RestoreWorkspace(ctx, "wdl_private", "usr_a", func() time.Time { return now })
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := e.raw.Exec(ctx, "UPDATE users SET deleted_at=NULL WHERE id=$1", recipient.ID); err != nil {
		t.Fatal(err)
	}
	if err := e.st.AddMember(ctx, workspace, recipient.ID, "member", now); err != nil {
		t.Fatal(err)
	}
	if _, err := e.st.GrantedPrivateRevision(ctx, workspace, recipient.ID, record, revision, "expenses"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("rejoined member retained pre-deletion grant: %v", err)
	}
}

func TestAccountExport(t *testing.T) {
	e := newEnv(t, fakeFiles{})
	e.sess.Role = "member" // anyone may export their own data
	if err := e.st.CountHeidiTopic(t.Context(), e.sess.Workspace.ID, e.sess.User.ID, "list_clients"); err != nil {
		t.Fatal(err)
	}
	w := e.get("/api/v1/account/export")
	var doc map[string]json.RawMessage
	if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &doc) != nil ||
		w.Header().Get("Content-Type") != "application/json" ||
		w.Header().Get("X-Content-Type-Options") != "nosniff" ||
		!strings.HasPrefix(w.Header().Get("Content-Disposition"), "attachment;") {
		t.Fatalf("account export: %d %s", w.Code, w.Body)
	}
	for _, key := range []string{"user", "sign_in_identities", "passkeys", "two_factor", "sessions", "api_tokens", "memberships", "heidi_messages", "heidi_memory", "exported_at"} {
		if _, ok := doc[key]; !ok {
			t.Fatalf("missing %s: %s", key, w.Body)
		}
	}
	if memory := string(doc["heidi_memory"]); !strings.Contains(memory, "list_clients") || strings.Contains(memory, "reply_style") {
		t.Fatalf("Heidi memory export: %s", memory)
	}
	var memberships []map[string]any
	_ = json.Unmarshal(doc["memberships"], &memberships)
	var sessions []map[string]any
	_ = json.Unmarshal(doc["sessions"], &sessions)
	if len(memberships) != 2 || len(sessions) != 1 || !strings.Contains(string(doc["user"]), "anna@example.test") {
		t.Fatalf("contents: %s", w.Body)
	}
	if body := w.Body.String(); strings.Contains(body, "secret-session-hash") || strings.Contains(body, "secret-csrf") {
		t.Fatalf("account export leaks session secrets: %s", body)
	}
}

func keys(m map[string]string) []string {
	out := []string{}
	for k := range m {
		out = append(out, k)
	}
	return out
}

// TestExportCoversEveryTable fails when a migration adds a table that neither export reads nor
// store.ExportExcluded names with its reason, so new workspace or personal data cannot silently miss the exports.
func TestExportCoversEveryTable(t *testing.T) {
	t.Parallel()
	_, raw := storetest.New(t)
	rows, err := raw.Query(context.Background(), `SELECT table_name FROM information_schema.tables
		WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> 'goose_db_version' ORDER BY 1`)
	if err != nil {
		t.Fatal(err)
	}
	tables, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatal(err)
	}
	var queries strings.Builder
	for _, q := range slices.Concat(store.WorkspaceExportTables, store.UserExportTables, store.HRExportTables) {
		queries.WriteString(q.Query + "\n")
	}
	exported := regexp.MustCompile(`(?:FROM|JOIN)\s+(\w+)`).FindAllStringSubmatch(queries.String(), -1)
	read := map[string]bool{}
	for _, m := range exported {
		read[m[1]] = true
	}
	var missing []string
	for _, table := range tables {
		_, excluded := store.ExportExcluded[table]
		if read[table] && excluded {
			t.Errorf("%s is both exported and excluded", table)
		}
		if !read[table] && !excluded {
			missing = append(missing, table)
		}
	}
	if len(missing) > 0 {
		t.Fatalf("tables neither exported nor in store.ExportExcluded: %v", missing)
	}
	for table := range store.ExportExcluded {
		if !slices.Contains(tables, table) {
			t.Errorf("store.ExportExcluded names %s, which is not a table", table)
		}
	}
}

// TestWorkspaceExportCountsAgainstItsSnapshotAllowance: an export is admitted before any byte and settles what it
// sent; a refusal answers with the allowance's error and no ZIP.
func TestWorkspaceExportCountsAgainstItsSnapshotAllowance(t *testing.T) {
	e := newEnv(t, fakeFiles{"k/doc_a": "%PDF", "k/quo_a": "%PDF quote"})
	var sent int64 = -1
	e.svc.SetSnapshots(func(_ context.Context, ws string) (func(int64), error) {
		if ws != "ws_a" {
			t.Errorf("reserved for %s", ws)
		}
		return func(n int64) { sent = n }, nil
	})
	w := e.get("/api/v1/workspace/export")
	if w.Code != http.StatusOK || sent != int64(w.Body.Len()) {
		t.Fatalf("export: %d, settled %d of %d bytes", w.Code, sent, w.Body.Len())
	}
	e.svc.SetSnapshots(func(context.Context, string) (func(int64), error) {
		return nil, auth.Error(http.StatusTooManyRequests, "export_weekly", "Once a week.", nil)
	})
	w = e.get("/api/v1/workspace/export")
	if w.Code != http.StatusTooManyRequests || !strings.Contains(w.Body.String(), "export_weekly") || w.Header().Get("Content-Type") == "application/zip" {
		t.Fatalf("refused export: %d %s", w.Code, w.Body.String())
	}
}
