package documents

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

// folderByKind: the folder of that system kind (and name, when given) among folders.
func folderByKind(t *testing.T, folders []store.Folder, kind, name string) store.Folder {
	t.Helper()
	i := slices.IndexFunc(folders, func(f store.Folder) bool {
		return f.SystemKind != nil && *f.SystemKind == kind && (name == "" || f.Name == name)
	})
	if i < 0 {
		t.Fatalf("no %s folder %q among %+v", kind, name, folders)
	}
	return folders[i]
}

func (e *env) allFolders(b *browser, header ...string) []store.Folder {
	e.t.Helper()
	var all one[[]store.Folder]
	e.do2(b, "/api/v1/documents/folders", &all, header...)
	return all.Data
}

// do2: a GET with extra headers.
func (e *env) do2(b *browser, path string, out any, header ...string) {
	e.t.Helper()
	resp, raw := e.send(b, "GET", path, nil, "", header...)
	if resp.StatusCode != 200 {
		e.t.Fatalf("GET %s = %d %s", path, resp.StatusCode, raw)
	}
	if err := json.Unmarshal(raw, out); err != nil {
		e.t.Fatal(err)
	}
}

// recordFolder files the client's record folder through the store, as issuing does.
func (e *env) recordFolder(b *browser, client, kind string, year int) string {
	e.t.Helper()
	var id string
	err := e.st.Tx(context.Background(), func(q store.Q) error {
		var err error
		id, err = q.ClientRecordFolder(context.Background(), b.workspace, client, kind, year, b.user, time.Now())
		return err
	})
	if err != nil {
		e.t.Fatal(err)
	}
	return id
}

func TestSystemFoldersCannotBeRenamedMovedOrDeleted(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	acme := e.client(b, "Acme AG")
	year := e.recordFolder(b, acme, "invoices", 2026)
	folders := e.allFolders(b)
	clients, expenses := folderByKind(t, folders, "clients", "Clients"), folderByKind(t, folders, "expenses", "Expenses")
	client, invoices := folderByKind(t, folders, "client", "Acme AG"), folderByKind(t, folders, "invoices", "Invoices")
	if client.ParentID == nil || *client.ParentID != clients.ID || invoices.ParentID == nil || *invoices.ParentID != client.ID {
		t.Fatalf("structure: %+v", folders)
	}
	mine := e.folder(b, "Mine", nil)
	for _, id := range []string{clients.ID, expenses.ID, client.ID, invoices.ID, year} {
		e.fails(b, "PATCH", "/api/v1/documents/folders/"+id, map[string]any{"name": "Renamed"}, 409, "system_folder")
		e.fails(b, "PATCH", "/api/v1/documents/folders/"+id, map[string]any{"parent_id": mine.ID}, 409, "system_folder")
		for _, action := range []string{"trash", "move"} {
			body := map[string]any{"action": action, "folder_ids": []string{id}}
			if action == "move" {
				body["folder_id"] = mine.ID
			}
			if out := e.bulk(b, body); out.Updated != 0 || len(out.Skipped) != 1 || !strings.Contains(out.Skipped[0].Reason, "can't be renamed") {
				t.Fatalf("%s %s: %+v", action, id, out)
			}
		}
	}
	// people still file into them and make their own folders inside
	inner := e.folder(b, "Notes", &clients.ID)
	e.uploaded(b, "a.pdf", pdf, "folder_id", year)
	e.do(b, "PATCH", "/api/v1/documents/folders/"+inner.ID, map[string]any{"name": "Notes 2"}, 200, nil)
	e.bulk(b, map[string]any{"action": "trash", "folder_ids": []string{inner.ID}})
	if got := e.allFolders(b); len(got) != len(folders)+1 { // Mine
		t.Fatalf("folders after trash: %+v", got)
	}
}

func TestSystemFolderNamesFollowTheLanguage(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	acme := e.client(b, "Acme AG")
	year := e.recordFolder(b, acme, "quotes", 2025)
	doc := e.uploaded(b, "q.pdf", pdf, "folder_id", year)
	names := func(header ...string) []string {
		var out []string
		for _, f := range e.allFolders(b, header...) {
			out = append(out, f.Name)
		}
		slices.Sort(out)
		return out
	}
	en := names()
	cases := map[string][]string{
		"de-CH,de;q=0.9": {"2025", "Acme AG", "Ausgaben", "Kunden", "Offerten", "Steuerunterlagen"},
		"fr":             {"2025", "Acme AG", "Clients", "Devis", "Documents fiscaux", "Dépenses"},
		"it-IT":          {"2025", "Acme AG", "Clienti", "Documenti fiscali", "Preventivi", "Spese"},
		"pl,en;q=0.5":    {"2025", "Acme AG", "Clients", "Expenses", "Quotes", "Tax Documents"},
	}
	for lang, want := range cases {
		if got := names("Accept-Language", lang); !slices.Equal(got, want) {
			t.Fatalf("%s: %v, want %v", lang, got, want)
		}
	}
	if got := names(); !slices.Equal(got, en) { // asking in other languages made nothing new
		t.Fatalf("after other languages: %v, was %v", got, en)
	}
	var d one[store.Document]
	e.do2(b, "/api/v1/documents/"+doc.ID+"?lang=de", &d)
	if d.Data.Folder == nil || d.Data.Folder.Name != "2025" {
		t.Fatalf("document folder: %+v", d.Data.Folder)
	}
	var trash one[[]store.TrashItem]
	e.bulk(b, map[string]any{"action": "trash", "document_ids": []string{doc.ID}})
	e.do2(b, "/api/v1/documents/trash", &trash, "Accept-Language", "de")
	if len(trash.Data) != 1 || trash.Data[0].Location == nil || trash.Data[0].Location.Name != "2025" {
		t.Fatalf("trash: %+v", trash.Data)
	}
}

func TestClientRecordFoldersFollowTheClient(t *testing.T) {
	e := newEnv(t)
	b, other := e.workspace(), e.workspace()
	first, second := e.client(b, "Acme AG"), e.client(b, "Acme AG")
	a := e.recordFolder(b, first, "invoices", 2026)
	if again := e.recordFolder(b, first, "invoices", 2026); again != a {
		t.Fatalf("made twice: %s, %s", a, again)
	}
	e.recordFolder(b, second, "invoices", 2026)
	e.recordFolder(b, first, "documents", 2025)
	folders := e.allFolders(b)
	folderByKind(t, folders, "client", "Acme AG")
	folderByKind(t, folders, "client", "Acme AG (2)")
	if n := len(slices.DeleteFunc(slices.Clone(folders), func(f store.Folder) bool { return f.SystemKind == nil || *f.SystemKind != "clients" })); n != 1 {
		t.Fatalf("%d Clients folders", n)
	}

	// renaming the client renames its folder, among its siblings
	err := e.st.Tx(context.Background(), func(q store.Q) error {
		_, err := q.UpdateClient(context.Background(), b.workspace, second, map[string]any{"name": "Beta / GmbH"}, time.Now())
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	folderByKind(t, e.allFolders(b), "client", "Beta - GmbH")

	// another workspace has its own system folders and cannot reach these
	theirs := e.allFolders(other)
	if len(theirs) != len(store.SystemRootKinds) {
		t.Fatalf("other workspace: %+v", theirs)
	}
	e.fails(other, "PATCH", "/api/v1/documents/folders/"+a, map[string]any{"name": "x"}, 404, "not_found")
	if out := e.bulk(other, map[string]any{"action": "trash", "folder_ids": []string{a}}); out.Updated != 0 {
		t.Fatalf("other trashed: %+v", out)
	}
}

func TestClientUploadsFileIntoTheClientsDocuments(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	acme := e.client(b, "Acme AG")
	var id string
	err := e.st.Tx(context.Background(), func(q store.Q) error {
		f := store.ClientFile{ID: auth.NewID("doc"), Name: "brief.pdf", Size: 3, ContentType: "application/pdf",
			ObjectKey: "k/brief.pdf", CreatedAt: time.Date(2024, 5, 1, 9, 0, 0, 0, time.UTC)}
		id = f.ID
		return q.CreateClientFile(context.Background(), b.workspace, acme, b.user, &f)
	})
	if err != nil {
		t.Fatal(err)
	}
	d := e.get(b, id)
	folders := e.allFolders(b)
	year := folderByKind(t, folders, "year", "2024")
	docs := folderByKind(t, folders, "documents", "Documents")
	if d.FolderID == nil || *d.FolderID != year.ID || *year.ParentID != docs.ID {
		t.Fatalf("filed in %+v; folders %+v", d.Folder, folders)
	}
}

func TestBackfillSystemFolders(t *testing.T) {
	e := newEnv(t)
	b, other := e.workspace(), e.workspace()
	ctx := context.Background()
	acme := e.client(b, "Acme AG")
	theirs := e.client(other, "Zeta AG")
	// before the system folders: an issued invoice's PDF, a draft without one, and a client file loose in Clients
	issue := func(ws, client, number, key string) string {
		id := auth.NewID("inv")
		if _, err := e.raw.Exec(ctx, `INSERT INTO invoices (id, workspace_id, kind, status, number, client_id, issue_date, due_date,
				currency, language, vat_mode, discount_percent, subtotal, discount_amount, net_total, vat_total, total, rounding_amount,
				vat_breakdown, pdf_key, created_at, updated_at)
			VALUES ($1, $2, 'invoice', 'open', $3, $4, '2025-03-01', '2025-03-31', 'CHF', 'de', 'none', 0, 0, 0, 0, 0, 0, 0,
				'[]', $5, now(), now())`, id, ws, number, client, key); err != nil {
			t.Fatal(err)
		}
		return id
	}
	inv := issue(b.workspace, acme, "RE-1", "workspaces/a/invoices/RE-1.pdf")
	issue(other.workspace, theirs, "RE-1", "workspaces/b/invoices/RE-1.pdf")
	loose := e.uploaded(b, "brief.pdf", pdf)
	clients := folderByKind(t, e.allFolders(b), "clients", "")
	e.bulk(b, map[string]any{"action": "move", "document_ids": []string{loose.ID}, "folder_id": clients.ID})
	e.do(b, "POST", "/api/v1/documents/"+loose.ID+"/links", map[string]any{"type": "client", "id": acme}, 201, nil)
	if _, err := e.raw.Exec(ctx, `DELETE FROM document_folders WHERE workspace_id = $1 AND system_kind = 'expenses'`, b.workspace); err != nil {
		t.Fatal(err)
	}

	for range 2 { // twice: nothing more the second time
		if err := e.svc.BackfillSystemFolders(ctx); err != nil {
			t.Fatal(err)
		}
	}
	folders := e.allFolders(b)
	folderByKind(t, folders, "expenses", "Expenses")
	invYear := folderByKind(t, folders, "year", "2025")
	inFolder := e.list(b, "folder_id="+invYear.ID).Data
	if len(inFolder) != 1 || inFolder[0].Name != "Invoice-RE-1.pdf" || len(inFolder[0].Links) != 2 ||
		inFolder[0].Links[0].Type != "client" || inFolder[0].Links[1].ID != inv || !inFolder[0].Links[1].Retains {
		t.Fatalf("invoice PDF: %+v", inFolder)
	}
	// the invoice names it as where its PDF sits in Documents
	err := e.st.Tx(ctx, func(q store.Q) error {
		got, err := q.Invoice(ctx, b.workspace, inv, "2025-04-01", false)
		if err == nil && (got.PDFDocument == nil || got.PDFDocument.ID != inFolder[0].ID) {
			t.Fatalf("pdf_document = %+v, want %s", got.PDFDocument, inFolder[0].ID)
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	// it shares the invoice's object, so it is kept as long as the invoice
	if out := e.bulk(b, map[string]any{"action": "trash", "document_ids": []string{inFolder[0].ID}}); out.Updated != 0 {
		t.Fatalf("trashed the invoice's PDF: %+v", out)
	}
	moved := e.get(b, loose.ID)
	if moved.Folder == nil || moved.Folder.SystemKind == nil || *moved.Folder.SystemKind != "year" {
		t.Fatalf("loose client file: %+v", moved.Folder)
	}
	var n int
	if err := e.raw.QueryRow(ctx, `SELECT count(*) FROM documents WHERE object_key LIKE 'workspaces/%/invoices/%'`).Scan(&n); err != nil || n != 2 {
		t.Fatalf("invoice documents = %d, %v", n, err)
	}
	var ws string
	if err := e.raw.QueryRow(ctx, `SELECT workspace_id FROM documents WHERE object_key = 'workspaces/b/invoices/RE-1.pdf'`).Scan(&ws); err != nil || ws != other.workspace {
		t.Fatalf("other workspace's invoice filed in %s, %v", ws, err)
	}
}

func TestAIFilingUsesTheSystemFolders(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	e.approveAI(b)
	e.filer(nil)
	e.client(b, "Acme AG")
	invoice := e.uploaded(b, "acme ag invoice 2024.pdf", pdf)
	receipt := e.uploaded(b, "taxi receipt 2023.pdf", pdf+"r")
	unknown := e.uploaded(b, "zeta corp invoice 2024.pdf", pdf+"z")
	e.fileDue()
	folders := e.allFolders(b)
	path := func(id *string) string {
		if id == nil {
			return ""
		}
		i := slices.IndexFunc(folders, func(f store.Folder) bool { return f.ID == *id })
		return folderPath(folders, folders[i])
	}
	if got := path(e.get(b, invoice.ID).FolderID); got != "Clients/Acme AG/Invoices/2024" {
		t.Fatalf("invoice filed in %q", got)
	}
	if got := path(e.get(b, receipt.ID).FolderID); got != "Expenses/2023/Uncategorised" {
		t.Fatalf("receipt filed in %q", got)
	}
	if got := e.get(b, unknown.ID); got.FolderID != nil && strings.HasPrefix(path(got.FolderID), "Clients") {
		t.Fatalf("an unknown client's invoice went to %q", path(got.FolderID))
	}
	for _, f := range folders {
		if strings.HasPrefix(folderPath(folders, f), "Clients/") && f.SystemKind == nil {
			t.Fatalf("filing made a plain folder in Clients: %+v", f)
		}
	}
	// undo puts it back and keeps the system folders
	e.do(b, "DELETE", "/api/v1/documents/"+invoice.ID+"/filing", nil, 200, nil)
	if d := e.get(b, invoice.ID); d.FolderID != nil {
		t.Fatalf("after undo: %+v", d.Folder)
	}
	if after := e.allFolders(b); len(after) != len(folders) {
		t.Fatalf("undo removed system folders: %d of %d", len(after), len(folders))
	}
}

func TestContractsFolder(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	acme := e.client(b, "Acme AG")
	contracts := func(year int) string {
		t.Helper()
		var id string
		err := e.st.Tx(context.Background(), func(q store.Q) error {
			var err error
			id, err = q.ContractsFolder(context.Background(), b.workspace, acme, year, b.user, time.Now())
			return err
		})
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	// made on demand in Clients/<client>/Documents/<year>, once
	id := contracts(2026)
	if again := contracts(2026); again != id {
		t.Fatalf("made twice: %s, %s", id, again)
	}
	folders := e.allFolders(b)
	i := slices.IndexFunc(folders, func(f store.Folder) bool { return f.ID == id })
	if i < 0 || folders[i].SystemKind == nil || *folders[i].SystemKind != "contracts" || folders[i].Name != "Contracts" ||
		folderPath(folders, folders[i]) != "Clients/Acme AG/Documents/2026/Contracts" {
		t.Fatalf("contracts folder: %+v", folders)
	}

	// a plain folder of that name is adopted
	year := e.recordFolder(b, acme, "documents", 2025)
	plain := e.folder(b, "contracts", &year)
	if got := contracts(2025); got != plain.ID {
		t.Fatalf("adopted %s, made %s", plain.ID, got)
	}

	// nobody renames, moves or trashes it
	mine := e.folder(b, "Mine", nil)
	e.fails(b, "PATCH", "/api/v1/documents/folders/"+id, map[string]any{"name": "Renamed"}, 409, "system_folder")
	e.fails(b, "PATCH", "/api/v1/documents/folders/"+id, map[string]any{"parent_id": mine.ID}, 409, "system_folder")
	if out := e.bulk(b, map[string]any{"action": "trash", "folder_ids": []string{id}}); out.Updated != 0 {
		t.Fatalf("trashed: %+v", out)
	}

	// answered in the asker's language
	for lang, want := range map[string]string{"de": "Verträge", "fr": "Contrats", "it": "Contratti", "en": "Contracts"} {
		all := e.allFolders(b, "Accept-Language", lang)
		if f := all[slices.IndexFunc(all, func(f store.Folder) bool { return f.ID == id })]; f.Name != want {
			t.Fatalf("%s: %q, want %q", lang, f.Name, want)
		}
	}
}

func TestRecordPath(t *testing.T) {
	travel := "exc_travel"
	names := recordNames{clients: []store.ClientName{{ID: "c1", Name: "Acme  AG"}, {ID: "c2", Name: "Twin"}, {ID: "c3", Name: "twin"}},
		categories: []store.CategoryName{{ID: travel, Name: "Travel"}}}
	cases := []struct {
		path   string
		system bool
		want   *recordPlace
	}{
		{"Contracts/2025", false, nil},
		{"Clients/Acme AG/Invoices/2025", true, &recordPlace{clientID: "c1", kind: "invoices", year: 2025}},
		{"clients/acme ag/quotes/2024", true, &recordPlace{clientID: "c1", kind: "quotes", year: 2024}},
		{"Clients/Acme AG/Contracts/2025", true, nil},
		{"Clients/Acme AG/Documents/2025/Contracts", true, &recordPlace{clientID: "c1", kind: "documents", year: 2025, contracts: true}},
		{"clients/acme ag/documents/2025/contracts", true, &recordPlace{clientID: "c1", kind: "documents", year: 2025, contracts: true}},
		{"Clients/Acme AG/Invoices/2025/Contracts", true, nil},
		{"Clients/Acme AG/Documents/2025/Other", true, nil},
		{"Clients/Acme AG/Invoices", true, nil},
		{"Clients/Acme AG/Invoices/25", true, nil},
		{"Clients/Nobody/Invoices/2025", true, nil},
		{"Clients/Twin/Invoices/2025", true, nil}, // two clients by that name
		{"Expenses/2024/travel", true, &recordPlace{kind: "expenses", year: 2024, categoryID: &travel}},
		{"Expenses/2024/Uncategorised", true, &recordPlace{kind: "expenses", year: 2024}},
		{"Expenses/Travel/2024", true, nil}, // the earlier layout
		{"Expenses/2024/Made Up", true, nil},
		{"Expenses/2024", true, nil},
		{"Expenses/Travel", true, nil},
		{"Expenses", true, nil},
	}
	for _, tc := range cases {
		path, _ := splitPath(tc.path, organizeApplyDepth)
		got, system := recordPath(path, names)
		if system != tc.system || (got == nil) != (tc.want == nil) ||
			got != nil && (got.clientID != tc.want.clientID || got.kind != tc.want.kind || got.year != tc.want.year || got.contracts != tc.want.contracts ||
				(got.categoryID == nil) != (tc.want.categoryID == nil) || got.categoryID != nil && *got.categoryID != *tc.want.categoryID) {
			t.Errorf("%s: %+v %v, want %+v %v", tc.path, got, system, tc.want, tc.system)
		}
	}
}

func TestLanguage(t *testing.T) {
	for header, want := range map[string]string{"": "en", "de-CH": "de", "pl, it;q=0.8": "it", "FR-ch": "fr", "es": "en"} {
		r := httptest.NewRequest("GET", "/", nil)
		r.Header.Set("Accept-Language", header)
		if got := language(r); got != want {
			t.Errorf("%q: %s, want %s", header, got, want)
		}
	}
	kind := "invoices"
	if got := folderName("de", &kind, "Invoices"); got != "Rechnungen" {
		t.Errorf("de invoices = %s", got)
	}
	year := "year"
	if got := folderName("de", &year, "2025"); got != "2025" {
		t.Errorf("year translated: %s", got)
	}
}

func TestOrganizeApplyFilesIntoTheSystemFolders(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	e.client(b, "Acme AG")
	e.category(b, "Travel")
	a := e.uploaded(b, "a.txt", "a")
	r := e.uploaded(b, "r.txt", "r")
	x := e.uploaded(b, "x.txt", "x")
	c := e.uploaded(b, "contract.pdf", pdf)
	shortened := e.uploaded(b, "shortened.txt", "shortened")
	var out applyAnswer
	e.do(b, "POST", "/api/v1/documents/organize/apply", map[string]any{"items": []map[string]any{
		{"document_id": a.ID, "folder": "Clients/acme ag/invoices/2024", "tags": []string{}},
		{"document_id": r.ID, "folder": "Expenses/2023/travel", "tags": []string{}},
		{"document_id": c.ID, "folder": "Clients/Acme AG/Documents/2026/Contracts", "tags": []string{"contract"}},
		{"document_id": shortened.ID, "folder": "Clients/Acme AG/Documents", "tags": []string{}},
		{"document_id": x.ID, "folder": "Clients/Made Up", "tags": []string{}}, // not their structure: stays
	}}, 200, &out)
	folders := e.allFolders(b)
	path := func(d store.Document) string {
		if d.FolderID == nil {
			return ""
		}
		i := slices.IndexFunc(folders, func(f store.Folder) bool { return f.ID == *d.FolderID })
		return folderPath(folders, folders[i])
	}
	if got := path(e.get(b, a.ID)); got != "Clients/Acme AG/Invoices/2024" {
		t.Fatalf("a in %q", got)
	}
	if got := path(e.get(b, r.ID)); got != "Expenses/2023/Travel" {
		t.Fatalf("r in %q", got)
	}
	if got := path(e.get(b, c.ID)); got != "Clients/Acme AG/Documents/2026/Contracts" {
		t.Fatalf("contract in %q", got)
	}
	if got := path(e.get(b, shortened.ID)); got != "Clients/Acme AG/Documents" {
		t.Fatalf("shortened path in %q", got)
	}
	if got := e.get(b, x.ID); got.FolderID != nil {
		t.Fatalf("x moved to %q", path(got))
	}
	folderByKind(t, folders, "expense_category", "Travel")
	folderByKind(t, folders, "year", "2023")
	// undo deletes only the plain folders the run made
	e.do(b, "POST", "/api/v1/documents/organize/undo", out.Data.Undo, 200, nil)
	for _, f := range e.allFolders(b) {
		if f.SystemKind == nil {
			t.Fatalf("left a plain folder: %+v", f)
		}
	}
}

// Only a completed contract of a known client is filed in its Contracts folder; a template-like file goes to the
// client's Documents/<year>, an unknown client's to no client folder; the reason is recorded.
func TestAIFilingContracts(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	e.approveAI(b)
	e.filer(nil)
	e.client(b, "Acme AG")
	const filled = "Service contract between Acme AG, Zurich, and Example GmbH, Bern. Start: 01.03.2025. Fee: CHF 4'000 a month. Signed 20.02.2025."
	for _, tc := range []struct{ name, body, want string }{
		{"acme ag contract 2025.txt", filled, "Clients/Acme AG/Documents/2025/Contracts"},
		{"acme ag vertrag vorlage 2025.txt", filled, "Clients/Acme AG/Documents/2025"},
		{"acme ag contract 2024.txt", "Contract between [Client name] and ______, start [date].", "Clients/Acme AG/Documents/2024"},
		{"acme ag unsigned contract 2023.txt", filled, "Clients/Acme AG/Documents/2023"},
		{"zeta corp contract 2025.txt", filled, ""},
	} {
		up := e.uploaded(b, tc.name, tc.body+" "+tc.name) // each its own content
		e.fileDue()
		folders := e.allFolders(b)
		got := ""
		if d := e.get(b, up.ID); d.FolderID != nil {
			i := slices.IndexFunc(folders, func(f store.Folder) bool { return f.ID == *d.FolderID })
			got = folderPath(folders, folders[i])
		}
		if tc.want == "" && strings.HasPrefix(got, "Clients/") || tc.want != "" && got != tc.want {
			t.Errorf("%s filed in %q, want %q", tc.name, got, tc.want)
		}
		var reason *string
		if err := e.raw.QueryRow(context.Background(), `SELECT contract_reason FROM document_filings WHERE document_id = $1`,
			up.ID).Scan(&reason); err != nil {
			t.Fatal(err)
		}
		if strings.HasPrefix(tc.want, "Clients/") && (reason == nil || *reason == "") {
			t.Errorf("%s: no reason recorded", tc.name)
		}
	}
}

func TestCompletedContract(t *testing.T) {
	for _, tc := range []struct {
		name, text string
		model      bool
		want       bool
	}{
		{"Vertrag Acme.pdf", "Vertrag zwischen Acme AG und Beta GmbH, gültig ab 01.01.2025.", true, true},
		{"Vertrag Vorlage Acme.pdf", "", true, false},
		{"Mustervertrag.pdf", "", true, false},
		{"contract-draft.pdf", "", true, false},
		{"Contrat modèle.docx", "", true, false},
		{"contract.pdf", "Between {{client}} and us", true, false},
		{"contract.pdf", "Name: ..........", true, false},
		{"contract.pdf", "Signed by <<Name>>", true, false},
		{"contract.pdf", "This is a sample agreement.", true, false},
		{"contract.pdf", "Fully filled.", false, false},
		{"drafted-by-acme-contract.pdf", "", true, true}, // "drafted" is no template word
	} {
		if got, why := completedContract(tc.name, tc.text, tc.model, ""); got != tc.want || !got && why == "" {
			t.Errorf("%s %q: %v %q, want %v", tc.name, tc.text, got, why, tc.want)
		}
	}
}

func TestBackfillImportedOriginalKeepsObjectAndOnlyMovesItsOwner(t *testing.T) {
	a := newAutoEnv(t)
	e, b, ctx := a.e, a.b, t.Context()
	root := e.folder(b, "Invoices", nil)
	legacy := e.folder(b, "2025", &root.ID)
	dest := e.recordFolder(b, a.acme, "invoices", 2025)
	e.uploaded(b, "statement.pdf", pdf+"collision", "folder_id", dest)
	const original = pdf + "original"
	d := e.uploaded(b, "statement.pdf", original, "folder_id", legacy.ID)
	e.invoice(b, a.acme, "invoice", "A-1", 2025, d.ID)
	var inv string
	if err := e.raw.QueryRow(ctx, `SELECT id FROM invoices WHERE workspace_id=$1 AND number='A-1'`, b.workspace).Scan(&inv); err != nil {
		t.Fatal(err)
	}
	if err := e.st.AddDocumentLink(ctx, b.workspace, d.ID, "invoice", inv, b.user, time.Now()); err != nil {
		t.Fatal(err)
	}
	separate := a.file(legacy.ID)
	a.exec(`UPDATE invoices SET pdf_key=$1 WHERE id=$2`, a.key(separate.ID), inv)
	alsoLinked := a.file(legacy.ID)
	if err := e.st.AddDocumentLink(ctx, b.workspace, alsoLinked.ID, "invoice", inv, b.user, time.Now()); err != nil {
		t.Fatal(err)
	}
	shared := a.file(legacy.ID)
	e.invoice(b, a.acme, "invoice", "A-2", 2025, shared.ID)
	e.invoice(b, a.beta, "invoice", "B-2", 2025, shared.ID)
	revision := a.file(legacy.ID)
	e.invoice(b, a.acme, "invoice", "A-3", 2025, revision.ID)
	qid := a.quote(a.beta, "Q-1", "")
	a.exec(`INSERT INTO quote_revisions(workspace_id,quote_id,revision,pdf_key,created_at) VALUES($1,$2,1,$3,now())`, b.workspace, qid, a.key(revision.ID))
	hr, deleted, foreign := a.file(legacy.ID), a.file(legacy.ID), a.file(legacy.ID)
	e.invoice(b, a.acme, "invoice", "HR", 2025, hr.ID)
	e.invoice(b, a.acme, "invoice", "DEL", 2025, deleted.ID)
	a.exec(`UPDATE documents SET hr_private=true WHERE id=$1`, hr.ID)
	a.exec(`UPDATE documents SET deleted_at=now() WHERE id=$1`, deleted.ID)
	other := e.workspace()
	e.invoice(other, e.client(other, "Other"), "invoice", "FOREIGN", 2025, foreign.ID)
	storageUsage := func() (count int, size int64) {
		t.Helper()
		if err := e.raw.QueryRow(ctx, `SELECT count(*),coalesce(sum(size),0) FROM stored_objects WHERE workspace_id=$1`, b.workspace).Scan(&count, &size); err != nil {
			t.Fatal(err)
		}
		return
	}
	stored, bytes := storageUsage()
	key, count := a.key(d.ID), e.files.count()
	var before time.Time
	for run := range 2 {
		if err := e.svc.BackfillSystemFolders(ctx); err != nil {
			t.Fatal(err)
		}
		got := e.get(b, d.ID)
		if got.FolderID == nil || *got.FolderID != dest || got.Name != "statement (2).pdf" || a.key(d.ID) != key || *got.SHA256 != *d.SHA256 ||
			!got.RecordFile || len(got.Links) != 2 || got.Links[0].Type != "client" || got.Links[1].ID != inv || !slices.Contains(got.AutoTags, "year-2025-01") || e.files.count() != count {
			t.Fatalf("repaired original: %+v", got)
		}
		if run == 1 && !got.UpdatedAt.Equal(before) {
			t.Fatal("second repair rewrote original")
		}
		before = got.UpdatedAt
	}
	for _, skip := range []store.Document{separate, alsoLinked, shared, revision, hr, deleted, foreign} {
		var folder string
		if err := e.raw.QueryRow(ctx, `SELECT folder_id FROM documents WHERE id=$1`, skip.ID).Scan(&folder); err != nil || folder != legacy.ID {
			t.Fatalf("unexpected move %s: %s %v", skip.ID, folder, err)
		}
	}
	if after, size := storageUsage(); after != stored || size != bytes {
		t.Fatalf("storage accounting changed: %d/%d to %d/%d", stored, bytes, after, size)
	}
	e.files.proxy = true
	res, body := e.send(b, "GET", "/api/v1/documents/"+d.ID+"/download", nil, "")
	if res.StatusCode != 200 || string(body) != original {
		t.Fatalf("download %d: %q", res.StatusCode, body)
	}
}
