// Package dataexport serves workspace business ZIPs for owners and personal account data for signed-in users.
package dataexport

import (
	"archive/zip"
	"context"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"path"
	"strconv"
	"strings"
	"time"
	"unicode"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

type Auth interface {
	SignedIn(func(http.ResponseWriter, *http.Request, store.Session)) http.HandlerFunc
	WriteError(http.ResponseWriter, *http.Request, error)
}

// HR writes the workspace's employees and payroll into the owner's export (internal/employees): false when the
// workspace neither has the module nor keeps HR data, so the export has no employees folder.
type HR interface {
	Export(ctx context.Context, workspaceID string, w store.ExportWriter) (files []store.ExportFile, included bool, err error)
}

// Storage reads the files an export copies and keeps the archives of deleted workspaces.
type Storage interface {
	Open(ctx context.Context, key string) (io.ReadSeekCloser, error)
	Put(ctx context.Context, key string, body io.Reader, size int64, contentType, filename string) error
}

type Service struct {
	db    *store.Store
	auth  Auth
	files Storage
	log   *slog.Logger
	limit *auth.RateLimiter
	now   func() time.Time
	hr    HR
	// snapshots admits one whole-workspace export (billing's own_data_export allowance) and records what it sent
	snapshots func(ctx context.Context, workspaceID string) (settle func(sent int64), err error)
}

// SetSnapshots is startup wiring: the allowance whole-workspace exports count against (billing.ReserveSnapshot).
func (s *Service) SetSnapshots(reserve func(ctx context.Context, workspaceID string) (func(sent int64), error)) {
	s.snapshots = reserve
}

// SetHR is startup wiring: the employees module's part of the workspace export.
func (s *Service) SetHR(h HR) { s.hr = h }

func New(db *store.Store, a Auth, files Storage, log *slog.Logger) *Service {
	// an export reads every record and file: a few an hour is plenty for a person and keeps the database free
	return &Service{db: db, auth: a, files: files, log: log, limit: auth.NewRateLimiter(10, time.Hour), now: time.Now}
}

func (s *Service) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/workspace/export", s.auth.SignedIn(s.workspace))
	mux.HandleFunc("GET /api/v1/account/export", s.auth.SignedIn(s.account))
}

var errRate = auth.Error(http.StatusTooManyRequests, "rate_limited", "Wait before starting another export.", nil)

func (s *Service) workspace(w http.ResponseWriter, r *http.Request, sess store.Session) {
	if sess.Role != "owner" {
		s.auth.WriteError(w, r, auth.Error(http.StatusForbidden, "forbidden", "Only an owner can export the whole workspace.", nil))
		return
	}
	if !s.limit.Allow(r) {
		s.auth.WriteError(w, r, errRate)
		return
	}
	settle := func(int64) {}
	if s.snapshots != nil {
		var err error
		if settle, err = s.snapshots(r.Context(), sess.Workspace.ID); err != nil {
			s.auth.WriteError(w, r, err)
			return
		}
	}
	out := &sent{ResponseWriter: w, contentType: "application/zip", filename: func() string {
		return "helvetly-workspace-" + s.now().Format(time.DateOnly) + ".zip"
	}}
	defer func() { settle(out.n) }()
	z := zip.NewWriter(out)
	err := s.writeWorkspace(r.Context(), z, sess.Workspace, nil)
	if err == nil {
		err = z.Close()
	}
	s.finish(w, r, out, err)
}

// writeWorkspace writes the workspace's records, files, HR part and README into z; extra files (name → content) are
// added at the root, for an archive.
func (s *Service) writeWorkspace(ctx context.Context, z *zip.Writer, ws store.Workspace, extra map[string][]byte) error {
	tables := &zipTables{z: z}
	files, err := s.db.Export(ctx, ws.ID, store.WorkspaceExportTables, tables, true)
	if err == nil {
		err = tables.close()
	}
	var missing []string
	if err == nil {
		missing, err = s.addFiles(ctx, z, "files/", files)
	}
	hr := false
	if err == nil && s.hr != nil {
		var hrFiles []store.ExportFile
		hrTables := &zipTables{z: z, prefix: "employees/data/"}
		if hrFiles, hr, err = s.hr.Export(ctx, ws.ID, hrTables); err == nil {
			err = hrTables.close()
		}
		var gone []string
		if err == nil && hr {
			gone, err = s.addFiles(ctx, z, "employees/files/", hrFiles)
			files = append(files, hrFiles...)
			missing = append(missing, gone...)
		}
	}
	for name, content := range extra {
		if err != nil {
			break
		}
		var f io.Writer
		if f, err = z.Create(name); err == nil {
			_, err = f.Write(content)
		}
	}
	if err == nil {
		fileCount := 0
		for _, f := range files {
			if f.Key != "" {
				fileCount++
			}
		}
		err = readme(z, ws, s.now(), fileCount, missing, hr)
	}
	return err
}

// addFiles copies each stored object into the ZIP; an object that is gone is listed instead of failing the export.
func (s *Service) addFiles(ctx context.Context, z *zip.Writer, folder string, files []store.ExportFile) (missing []string, err error) {
	folders := map[string]string{}
	taken := map[string]bool{}
	for _, f := range files {
		base, name, _ := strings.Cut(f.Path, "/")
		dir := folder + safeSegment(base)
		for i, id := range f.FolderIDs {
			if folders[id] == "" {
				folders[id] = uniquePath(dir+"/"+safeSegment(f.FolderNames[i]), taken)
			}
			dir = folders[id]
		}
		if f.Key == "" {
			if _, err := z.Create(dir + "/"); err != nil {
				return nil, err
			}
			continue
		}
		entryPath := uniquePath(dir+"/"+safeSegment(name), taken)
		body, err := s.files.Open(ctx, f.Key)
		if err != nil {
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			s.log.WarnContext(ctx, "export: stored file not readable", "path", entryPath, "error", err)
			missing = append(missing, entryPath)
			continue
		}
		entry, err := z.Create(entryPath)
		if err == nil {
			_, err = io.Copy(entry, body)
		}
		if cerr := body.Close(); err == nil {
			err = cerr
		}
		if err != nil {
			return nil, fmt.Errorf("export file %s: %w", entryPath, err)
		}
	}
	return missing, nil
}

func safeSegment(name string) string {
	name = strings.Map(func(r rune) rune {
		if strings.ContainsRune(`/\:<>|"?*`, r) || unicode.IsControl(r) {
			return '_'
		}
		return r
	}, name)
	name = strings.Trim(name, ". ")
	if name == "" {
		return "file"
	}
	return name
}

func uniquePath(p string, taken map[string]bool) string {
	ext := path.Ext(p)
	base := strings.TrimSuffix(p, ext)
	for n, candidate := 2, p; ; n++ {
		key := strings.ToLower(candidate)
		if !taken[key] {
			taken[key] = true
			return candidate
		}
		candidate = base + " (" + strconv.Itoa(n) + ")" + ext
	}
}

func readme(z *zip.Writer, ws store.Workspace, now time.Time, files int, missing []string, hr bool) error {
	w, err := z.Create("README.txt")
	if err != nil {
		return err
	}
	text := fmt.Sprintf("Helvetly export of the workspace %q (%s), made %s UTC.\n\n"+
		"data/  business records and settings as JSON, including clients and contacts, products and services, invoices, quotes, payments, expenses, engagements, time entries and scheduling. Amounts are in minor units.\n"+
		"csv/   invoice, credit note and quote summaries. Amounts are in the currency shown on each row.\n"+
		"files/ documents in their folder tree, receipts, stored invoice and quote PDFs, e-invoice XML, originals sent for signature and logos.\n\n"+
		"Sign-in and processing data, software subscription records and each person's Heidi conversations are excluded.\n"+
		"%d stored files listed.\n", ws.Name, ws.ID, now.UTC().Format(time.DateTime), files)
	text += "\nFor workspaces using private records, data/private_record_revisions.json contains encrypted revisions " +
		"and data/private_revision_grants.json contains encrypted keys for their recipients. " +
		"data/private_invoice_review_decisions.json contains signed commitments and encrypted review replies. Private document files " +
		"under files/ keep their encrypted contents. Other records and files can contain readable business data.\n" +
		"Before clearing browser storage or moving to a new browser profile, each person should download their " +
		"encrypted key backup for this workspace and keep their original unlock file separately. " +
		"Both are needed to recover their keys in the new profile. The workspace ZIP contains neither.\n"
	if hr {
		text += "\nemployees/ the Employees module, exported because you are the owner:\n" +
			"  data/   employment settings, employees, pay terms, employee documents (their records), payroll entries and their\n" +
			"          components and payroll bookings. The bank account, tax id and social-security number are\n" +
			"          included in plain text: keep this file as safe as your personnel files.\n" +
			"  files/  the employees' documents, in a folder per employee id.\n" +
			"Helvetly calculates no pay: the payroll figures are the ones recorded or imported.\n"
	}
	if len(missing) > 0 {
		text += "\nThese files could not be read from storage and are missing from this export:\n" + strings.Join(missing, "\n") + "\n"
	}
	_, err = io.WriteString(w, text)
	return err
}

func (s *Service) account(w http.ResponseWriter, r *http.Request, sess store.Session) {
	if !s.limit.Allow(r) {
		s.auth.WriteError(w, r, errRate)
		return
	}
	out := &sent{ResponseWriter: w, contentType: "application/json", filename: func() string {
		return "helvetly-account-" + s.now().Format(time.DateOnly) + ".json"
	}}
	doc := &jsonTables{w: out}
	_, err := s.db.Export(r.Context(), sess.User.ID, store.UserExportTables, doc, false)
	if err == nil {
		err = doc.close(s.now())
	}
	s.finish(w, r, out, err)
}

// finish reports an error as JSON while nothing was sent; afterwards it cuts the connection, so a partial file
// never looks complete.
func (s *Service) finish(w http.ResponseWriter, r *http.Request, out *sent, err error) {
	if err == nil {
		return
	}
	if !out.started {
		s.auth.WriteError(w, r, err)
		return
	}
	if !errors.Is(err, context.Canceled) {
		s.log.ErrorContext(r.Context(), "export failed while streaming", "route", r.Pattern, "error", err)
	}
	panic(http.ErrAbortHandler)
}

// sent sets the download's headers on the first byte, so an error before it can still be a JSON error.
type sent struct {
	http.ResponseWriter
	contentType string
	filename    func() string
	started     bool
	n           int64 // body bytes written
}

func (s *sent) Write(p []byte) (int, error) {
	if !s.started {
		s.started = true
		h := s.ResponseWriter.Header()
		h.Set("Content-Type", s.contentType)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Content-Disposition", `attachment; filename="`+s.filename()+`"`)
		h.Set("Cache-Control", "private, no-store")
	}
	n, err := s.ResponseWriter.Write(p)
	s.n += int64(n)
	return n, err
}

// zipTables writes each table as data/<name>.json, a JSON array.
type zipTables struct {
	z      *zip.Writer
	prefix string // "data/" when empty
	cur    io.Writer
	first  bool
	csv    *csv.Writer
}

var invoiceCSVHeader = []string{"id", "number", "kind", "status", "client_id", "client_name", "issue_date", "due_date",
	"currency", "net_total", "vat_total", "total", "rounding_amount", "amount_paid", "reference", "credited_invoice_id"}

var quoteCSVHeader = []string{"id", "number", "status", "client_id", "client_name", "issue_date", "valid_until", "currency",
	"net_total", "vat_total", "total", "rounding_amount", "reference", "revision", "invoice_id"}

func (t *zipTables) Table(name string) error {
	if err := t.close(); err != nil {
		return err
	}
	if strings.HasSuffix(name, ".csv") {
		w, err := t.z.Create("csv/" + name)
		if err != nil {
			return err
		}
		t.csv = csv.NewWriter(w)
		header := invoiceCSVHeader
		if name == "quotes.csv" {
			header = quoteCSVHeader
		}
		return t.csv.Write(header)
	}
	prefix := t.prefix
	if prefix == "" {
		prefix = "data/"
	}
	w, err := t.z.Create(prefix + name + ".json")
	if err != nil {
		return err
	}
	t.cur, t.first = w, true
	_, err = io.WriteString(w, "[")
	return err
}

func (t *zipTables) Row(v json.RawMessage) error {
	if t.csv != nil {
		var columns []string
		if err := json.Unmarshal(v, &columns); err != nil {
			return err
		}
		for i, column := range columns {
			if column != "" && strings.ContainsRune("=+-@\t\r", rune(column[0])) {
				if _, err := strconv.ParseFloat(column, 64); err != nil {
					columns[i] = "'" + column
				}
			}
		}
		return t.csv.Write(columns)
	}
	sep := ",\n"
	if t.first {
		sep, t.first = "\n", false
	}
	_, err := io.WriteString(t.cur, sep+string(v))
	return err
}

func (t *zipTables) close() error {
	if t.csv != nil {
		t.csv.Flush()
		err := t.csv.Error()
		t.csv = nil
		return err
	}
	if t.cur == nil {
		return nil
	}
	_, err := io.WriteString(t.cur, "\n]\n")
	t.cur = nil
	return err
}

// jsonTables writes one JSON object: {"<table>": [rows…], …, "exported_at": "…"}.
type jsonTables struct {
	w      io.Writer
	tables int
	first  bool
}

func (t *jsonTables) Table(name string) error {
	open := "{"
	if t.tables > 0 {
		open = "],"
	}
	t.tables++
	t.first = true
	key, _ := json.Marshal(name)
	_, err := io.WriteString(t.w, open+"\n"+string(key)+": [")
	return err
}

func (t *jsonTables) Row(v json.RawMessage) error {
	sep := ","
	if t.first {
		sep, t.first = "", false
	}
	_, err := io.WriteString(t.w, sep+"\n  "+string(v))
	return err
}

func (t *jsonTables) close(now time.Time) error {
	at, _ := json.Marshal(now.UTC())
	_, err := io.WriteString(t.w, "],\n\"exported_at\": "+string(at)+"\n}\n")
	return err
}
