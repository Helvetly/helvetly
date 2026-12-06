package portal

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"helvetly.com/api/internal/invoicecalc"
	"helvetly.com/api/internal/store"
)

type fakeFiles struct {
	mu      sync.Mutex
	objects map[string][]byte
	proxy   bool // S3_PROXY_DOWNLOADS
}

func (f *fakeFiles) Put(_ context.Context, key string, body io.Reader, _ int64, _, _ string) error {
	b, err := io.ReadAll(body)
	f.mu.Lock()
	defer f.mu.Unlock()
	f.objects[key] = b
	return err
}

func (f *fakeFiles) Delete(_ context.Context, key string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	delete(f.objects, key)
	return nil
}

type object struct{ *bytes.Reader }

func (object) Close() error { return nil }
func (f *fakeFiles) Open(ctx context.Context, key string) (io.ReadSeekCloser, error) {
	b, err := f.Get(ctx, key)
	if err != nil {
		return nil, err
	}
	return object{bytes.NewReader(b)}, nil
}

func (f *fakeFiles) ProxyDownloads() bool { return f.proxy }

func (f *fakeFiles) Get(_ context.Context, key string) ([]byte, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	b, ok := f.objects[key]
	if !ok {
		return nil, fmt.Errorf("no object %s", key)
	}
	return b, nil
}

func (f *fakeFiles) PresignDownload(_ context.Context, key string, _ time.Duration, filename string) (string, error) {
	return "https://s3.example/" + key + "?name=" + filename, nil
}

func (e *env) invoice(id, client, status string, number any, pdfKey any) {
	e.exec(`INSERT INTO invoices (id, workspace_id, kind, status, number, client_id, issue_date, due_date, currency, language, vat_mode,
		discount_percent, subtotal, discount_amount, net_total, vat_total, total, rounding_amount, vat_breakdown, pdf_key, created_at, updated_at)
		VALUES ($1,'wsp_a','invoice',$2,$3,$4,'2026-01-05','2026-02-05','CHF','en','exclusive',0,10000,0,10000,810,10810,0,'[]',$5,now(),now())`,
		id, status, number, client, pdfKey)
}

func (e *env) get(c *http.Cookie, path string) (*http.Response, string) {
	e.t.Helper()
	req, _ := http.NewRequest("GET", e.srv.URL+"/w/studio/api/v1/public/portal"+path, nil)
	req.AddCookie(c)
	res, err := (&http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}).Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res, string(b)
}

func TestInvoicesNoDrafts(t *testing.T) {
	e := newEnv(t)
	e.invoice("inv_ok", "cli_1", "open", "2026-0001", "pdf/ok")
	e.exec(`UPDATE invoices SET note='Private context for workspace staff' WHERE id='inv_ok'`)
	e.invoice("inv_draft", "cli_1", "draft", nil, nil)
	e.invoice("inv_other", "cli_2", "open", "2026-0002", "pdf/other")
	c, _ := e.signIn("ana@acme.ch")
	res, body := e.get(c, "/invoices")
	if res.StatusCode != 200 || !strings.Contains(body, "inv_ok") || strings.Contains(body, "inv_draft") || strings.Contains(body, "inv_other") ||
		strings.Contains(body, "Private context for workspace staff") || !strings.Contains(body, `"total":"108.10"`) {
		t.Fatalf("got %d %s", res.StatusCode, body)
	}
}

func TestInvoicePaymentInstructionsAndYearlyPayments(t *testing.T) {
	e := newEnv(t)
	wantIDs := []string{"no_qr", "old", "partial", "scheduled", "unpaid"}
	for _, id := range wantIDs {
		e.invoice(id, "cli_1", "open", id, "pdf/"+id)
	}
	e.invoice("other_client", "cli_3", "open", "other", "pdf/other")
	e.exec(`UPDATE invoices SET qr_bill = true WHERE id IN ('unpaid', 'partial', 'scheduled')`)
	e.exec(`UPDATE invoices SET amount_paid = 3000 WHERE id = 'partial'`)
	e.exec(`UPDATE invoices SET instalment_interval = 'monthly' WHERE id = 'scheduled'`)
	e.exec(`UPDATE invoices SET issue_date = date_trunc('year', current_date)::date - 1 WHERE id = 'old'`)
	e.exec(`INSERT INTO invoice_payments (id, invoice_id, amount, paid_on, method, created_at) VALUES
		('pay_partial', 'partial', 3000, current_date, 'bank_transfer', now()),
		('pay_old', 'old', 10000, current_date, 'bank_transfer', now()),
		('pay_last_year', 'old', 810, date_trunc('year', current_date)::date - 1, 'bank_transfer', now()),
		('pay_other', 'other_client', 10810, current_date, 'bank_transfer', now())`)

	cookie, _ := e.signIn("ana@acme.ch")
	res, body := e.get(cookie, "/invoices")
	var got struct {
		Data []struct {
			ID        string
			AmountDue store.Money `json:"amount_due"`
			CurrentQR bool        `json:"current_qr"`
		}
		PaidIn struct {
			Year   string
			Totals map[string]store.Money
		} `json:"paid_in"`
	}
	if res.StatusCode != http.StatusOK || json.Unmarshal([]byte(body), &got) != nil {
		t.Fatalf("invoices: %d %s", res.StatusCode, body)
	}
	var ids []string
	for _, inv := range got.Data {
		ids = append(ids, inv.ID)
		if inv.ID == "partial" && inv.AmountDue != 7810 {
			t.Errorf("partial balance = %s, want 78.10", inv.AmountDue)
		}
		if inv.CurrentQR != (inv.ID == "unpaid") {
			t.Errorf("current QR for %s: %v", inv.ID, inv.CurrentQR)
		}
	}
	slices.Sort(ids)
	if !slices.Equal(ids, wantIDs) {
		t.Errorf("portal invoices = %v, want %v", ids, wantIDs)
	}
	if len(got.PaidIn.Totals) != 1 || got.PaidIn.Totals["CHF"] != 13000 {
		t.Errorf("payments in %s: %v", got.PaidIn.Year, got.PaidIn.Totals)
	}
}

func TestInvoicePDFOtherClient404(t *testing.T) {
	e := newEnv(t)
	e.files.objects["pdf/ok"] = []byte("%PDF-ok")
	e.invoice("inv_ok", "cli_1", "open", "2026-0001", "pdf/ok")
	e.invoice("inv_draft", "cli_1", "draft", nil, nil)
	e.invoice("inv_other", "cli_2", "open", "2026-0002", "pdf/other")
	c, _ := e.signIn("ana@acme.ch")
	res, body := e.get(c, "/invoices/inv_ok/pdf")
	if res.StatusCode != 200 || body != "%PDF-ok" || res.Header.Get("Content-Type") != "application/pdf" ||
		!strings.Contains(res.Header.Get("Content-Disposition"), "2026-0001.pdf") || res.Header.Get("Cache-Control") != "private, no-store" {
		t.Fatalf("own: %d %q %v", res.StatusCode, body, res.Header)
	}
	for _, id := range []string{"inv_other", "inv_draft", "inv_missing"} {
		if res, _ := e.get(c, "/invoices/"+id+"/pdf"); res.StatusCode != 404 {
			t.Fatalf("%s: %d", id, res.StatusCode)
		}
	}
}

func (e *env) document(id string, trashed bool) {
	e.exec(`INSERT INTO documents (id, workspace_id, name, size, content_type, object_key, created_at, updated_at, deleted_at)
		VALUES ($1,'wsp_a',$1 || '.pdf',12,'application/pdf','obj/' || $1,now(),now(),CASE WHEN $2 THEN now() END)`, id, trashed)
}

func TestDocumentDownloadNotShared404(t *testing.T) {
	e := newEnv(t)
	for id, trashed := range map[string]bool{"doc_shared": false, "doc_private": false, "doc_trash": true} {
		e.document(id, trashed)
	}
	e.exec(`INSERT INTO document_shares (document_id, client_id, workspace_id, created_at) VALUES ('doc_shared','cli_1','wsp_a',now()), ('doc_trash','cli_1','wsp_a',now())`)
	c, _ := e.signIn("ana@acme.ch")
	if res, body := e.get(c, "/documents"); res.StatusCode != 200 || !strings.Contains(body, "doc_shared") || strings.Contains(body, "doc_private") || strings.Contains(body, "doc_trash") {
		t.Fatalf("list: %d %s", res.StatusCode, body)
	}
	res, _ := e.get(c, "/documents/doc_shared/download")
	if res.StatusCode != 302 || !strings.HasPrefix(res.Header.Get("Location"), "https://s3.example/obj/doc_shared") {
		t.Fatalf("download: %d %v", res.StatusCode, res.Header)
	}
	e.files.proxy = true // S3_PROXY_DOWNLOADS: the API streams the bytes itself
	e.files.objects["obj/doc_shared"] = []byte("%PDF-shared")
	if res, body := e.get(c, "/documents/doc_shared/download"); res.StatusCode != 200 || body != "%PDF-shared" ||
		res.Header.Get("Content-Disposition") != "attachment; filename=doc_shared.pdf" {
		t.Fatalf("proxied download: %d %v %q", res.StatusCode, res.Header, body)
	}
	for _, id := range []string{"doc_private", "doc_trash"} {
		if res, _ := e.get(c, "/documents/"+id+"/download"); res.StatusCode != 404 {
			t.Fatalf("proxied %s: %d", id, res.StatusCode)
		}
	}
	e.files.proxy = false
	for _, id := range []string{"doc_private", "doc_trash"} {
		if res, _ := e.get(c, "/documents/"+id+"/download"); res.StatusCode != 404 {
			t.Fatalf("%s: %d", id, res.StatusCode)
		}
	}
	// shared with the other client only
	e.exec(`INSERT INTO document_shares (document_id, client_id, workspace_id, created_at) VALUES ('doc_private','cli_2','wsp_a',now())`)
	if res, _ := e.get(c, "/documents/doc_private/download"); res.StatusCode != 404 {
		t.Fatalf("other client's share: %d", res.StatusCode)
	}
}

func TestPortalShareExpires(t *testing.T) {
	e := newEnv(t)
	e.document("doc_expiry", false)
	e.files.objects["obj/doc_expiry"] = []byte("%PDF-shared")
	e.exec(`INSERT INTO document_shares (document_id, client_id, workspace_id, created_at, expires_at)
		VALUES ('doc_expiry','cli_1','wsp_a',now(),now() + interval '1 minute')`)
	c, _ := e.signIn("ana@acme.ch")
	const download = "/documents/doc_expiry/download"
	res, body := e.get(c, download)
	if res.StatusCode != 200 || body != "%PDF-shared" || res.Header.Get("Location") != "" {
		t.Fatalf("time-limited share: %d %q", res.StatusCode, body)
	}

	e.exec(`UPDATE document_shares SET expires_at = now() WHERE document_id = 'doc_expiry'`)
	if res, _ := e.get(c, download); res.StatusCode != 404 {
		t.Fatalf("expired download: %d", res.StatusCode)
	}
	if res, body := e.get(c, "/documents"); res.StatusCode != 200 || strings.Contains(body, "doc_expiry") {
		t.Fatalf("expired document listed: %d %q", res.StatusCode, body)
	}
}

// quote adds a quote of wsp_a; number nil for a draft, pdfKey nil for none.
func (e *env) quote(id, client, status string, number, pdfKey any) {
	e.exec(`INSERT INTO quotes (id, workspace_id, client_id, number, status, issue_date, valid_until, currency, language, vat_mode,
		note, discount_percent, lines, subtotal, discount_amount, net_total, vat_total, total, rounding_amount, vat_breakdown,
		pdf_key, created_at, updated_at)
		VALUES ($1,'wsp_a',$2,$3,$4,'2026-01-05','2099-01-05','CHF','de','exclusive','internal only',0,'[]',10000,0,10000,810,10810,0,'[]',
		$5,now(),now())`, id, client, number, status, pdfKey)
}

// A sent quote is a document of the client it went to: each sent revision's filed PDF, never a draft's or another
// client's.
func TestDocumentsListSentQuotes(t *testing.T) {
	e := newEnv(t)
	e.quote("quo_sent", "cli_1", "sent", "Q-2026-001", "quotes/r2.pdf")
	e.quote("quo_draft", "cli_1", "draft", nil, nil)
	e.quote("quo_other", "cli_3", "sent", "Q-2026-002", "quotes/other.pdf")
	e.quote("quo_moved", "cli_3", "draft", "Q-2026-003", nil) // revision 1 went to cli_1, revision 2 is cli_3's draft
	e.exec(`INSERT INTO quote_revisions (workspace_id, quote_id, revision, sent_at, snapshot, pdf_key, created_at) VALUES
		('wsp_a','quo_sent',1,now() - interval '3 days',NULL,'quotes/r1.pdf',now()),
		('wsp_a','quo_sent',2,now() - interval '2 days',NULL,'quotes/r2.pdf',now()),
		('wsp_a','quo_other',1,now(),NULL,'quotes/other.pdf',now()),
		('wsp_a','quo_moved',1,now() - interval '1 day','{"client_id":"cli_1"}','quotes/moved.pdf',now())`)
	for id, key := range map[string]string{"doc_r1": "quotes/r1.pdf", "doc_r2": "quotes/r2.pdf", "doc_other": "quotes/other.pdf",
		"doc_moved": "quotes/moved.pdf", "doc_draft": "quotes/draft.pdf"} {
		e.exec(`INSERT INTO documents (id, workspace_id, name, size, content_type, object_key, created_at, updated_at)
			VALUES ($1,'wsp_a',$1 || '.pdf',12,'application/pdf',$2,now(),now())`, id, key)
	}
	// also shared by hand: listed once, as the quote sent two days ago
	e.exec(`INSERT INTO document_shares (document_id, client_id, workspace_id, created_at) VALUES ('doc_r2','cli_1','wsp_a',now())`)

	listed := func(c *http.Cookie) []string {
		res, out := e.do("GET", "/documents", nil, c, "")
		if res.StatusCode != 200 {
			t.Fatalf("list: %d %v", res.StatusCode, out)
		}
		var got []string
		for _, d := range out["data"].([]any) {
			doc := d.(map[string]any)
			got = append(got, fmt.Sprintf("%s %v", doc["id"], doc["quote"]))
		}
		return got
	}
	c, _ := e.signIn("ana@acme.ch")
	if got, want := listed(c), []string{"doc_moved map[number:Q-2026-003 revision:1]", "doc_r2 map[number:Q-2026-001 revision:2]",
		"doc_r1 map[number:Q-2026-001 revision:1]"}; !slices.Equal(got, want) {
		t.Fatalf("listed %v, want %v", got, want)
	}
	if res, _ := e.get(c, "/documents/doc_r1/download"); res.StatusCode != 302 {
		t.Fatalf("download: %d", res.StatusCode)
	}
	for _, id := range []string{"doc_other", "doc_draft"} {
		if res, _ := e.get(c, "/documents/"+id+"/download"); res.StatusCode != 404 {
			t.Fatalf("%s: %d", id, res.StatusCode)
		}
	}

	other, _ := e.signIn("bob@beta.ch")
	if got := listed(other); !slices.Equal(got, []string{"doc_other map[number:Q-2026-002 revision:1]"}) {
		t.Fatalf("other client: %v", got)
	}
}

func (e *env) engagement(id, client, cancelled string, number, used int) {
	e.exec(`INSERT INTO engagements (id, workspace_id, number, client_id, title, unit, quantity, billing, price_basis, unit_price, currency, vat_category, vat_rate,
		start_date, recurrence, interval, cancelled_on, created_at, updated_at)
		VALUES ($1,'wsp_a',$4,$2,$1,'hour',10000,'arrears','net',15000,'CHF','S',810,current_date - 5,'monthly',1,NULLIF($3,'')::date,now(),now())`, id, client, cancelled, number)
	e.exec(`INSERT INTO engagement_periods (id, engagement_id, idx, starts_on, ends_on, natural_ends_on, full_quantity, quantity, unit_price, overage_unit_price)
		VALUES ('per_' || $1,$1,1,current_date - 5,current_date + 20,current_date + 20,10000,10000,15000,15000)`, id)
	e.exec(`INSERT INTO engagement_entries (id, engagement_id, period_id, date, quantity, created_at)
		VALUES ('ent_' || $1,$1,'per_' || $1,current_date,$2,now())`, id, used)
}

func TestEngagementsActiveAndPast(t *testing.T) {
	e := newEnv(t)
	e.engagement("eng_live", "cli_1", "", 1, 12500)
	e.engagement("eng_cancel", "cli_1", "2020-01-01", 2, 1000)
	e.engagement("eng_other", "cli_2", "", 3, 1000)
	c, _ := e.signIn("ana@acme.ch")
	res, body := e.get(c, "/engagements")
	if res.StatusCode != 200 || strings.Contains(body, "eng_other") ||
		!strings.Contains(body, `"quantity":"10"`) || !strings.Contains(body, `"used":"12.5"`) || !strings.Contains(body, `"remaining":"0"`) || !strings.Contains(body, `"overage":"2.5"`) {
		t.Fatalf("got %d %s", res.StatusCode, body)
	}
	var out struct {
		Data []struct {
			ID     string `json:"id"`
			Status string `json:"status"`
		} `json:"data"`
	}
	if err := json.Unmarshal([]byte(body), &out); err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for _, d := range out.Data {
		got[d.ID] = d.Status
	}
	if len(got) != 2 || got["eng_live"] != "active" || got["eng_cancel"] != "cancelled" {
		t.Fatalf("statuses: %v", got)
	}
}

func TestPortalStatus(t *testing.T) {
	d := func(s string) *string { return &s }
	period := func(ends string, remaining invoicecalc.Quantity) *periodView {
		return &periodView{StartsOn: "2026-11-01", EndsOn: ends, Remaining: remaining}
	}
	for _, c := range []struct {
		name   string
		e      store.Engagement
		period *periodView
		want   string
	}{
		{"running monthly", store.Engagement{StartDate: "2026-01-01", Recurrence: "monthly"}, period("2026-11-30", 5000), "active"},
		{"monthly used up stays active", store.Engagement{StartDate: "2026-01-01", Recurrence: "monthly"}, period("2026-11-30", 0), "active"},
		{"monthly whose next period is not opened yet", store.Engagement{StartDate: "2026-01-01", Recurrence: "monthly"}, period("2026-10-31", 5000), "active"},
		{"ended", store.Engagement{StartDate: "2026-01-01", Recurrence: "monthly", EndDate: d("2026-10-31")}, period("2026-10-31", 5000), "ended"},
		{"cancelled", store.Engagement{StartDate: "2026-01-01", Recurrence: "monthly", CancelledOn: d("2026-11-01")}, period("2026-11-30", 5000), "cancelled"},
		{"one-off running", store.Engagement{StartDate: "2026-11-01", Recurrence: "none"}, period("2026-11-30", 5000), "active"},
		{"one-off used up", store.Engagement{StartDate: "2026-11-01", Recurrence: "none"}, period("2026-11-30", 0), "used_up"},
		{"one-off period over", store.Engagement{StartDate: "2026-10-01", Recurrence: "none"}, period("2026-10-31", 5000), "expired"},
		{"one-off without a period", store.Engagement{StartDate: "2026-11-01", Recurrence: "none"}, nil, "active"},
	} {
		if got := portalStatus(c.e, c.period, "2026-11-20"); got != c.want {
			t.Errorf("%s: got %s, want %s", c.name, got, c.want)
		}
	}
}

func TestEngagementEntries(t *testing.T) {
	e := scopedEnv(t)
	e.engagement("eng_live", "cli_1", "", 1, 1500)
	e.engagement("eng_other", "cli_2", "", 2, 1000)
	e.exec(`UPDATE engagement_entries SET note = 'Grammar', client_performance = 'Well prepared', created_by = NULL WHERE id = 'ent_eng_live'`)
	e.exec(`INSERT INTO engagement_entries (id, engagement_id, period_id, date, quantity, note, created_at)
		VALUES ('ent_old','eng_live','per_eng_live',current_date - 1,500,'Older',now())`)
	// The same login is a client of the other workspace too.
	e.exec(`INSERT INTO engagements (id, workspace_id, number, client_id, title, unit, quantity, billing, price_basis, unit_price, currency, vat_category, vat_rate,
		start_date, recurrence, interval, created_at, updated_at)
		VALUES ('eng_b','wsp_b',1,'cli_9','B','hour',10000,'arrears','net',15000,'CHF','S',810,current_date - 5,'monthly',1,now(),now())`)
	c, _ := e.signIn("ana@acme.ch")

	res, body := e.get(c, "/engagements/eng_live/entries")
	if res.StatusCode != 200 {
		t.Fatalf("own: %d %s", res.StatusCode, body)
	}
	var out struct {
		Data []struct {
			StartsOn string           `json:"starts_on"`
			Entries  []map[string]any `json:"entries"`
		} `json:"data"`
	}
	if err := json.Unmarshal([]byte(body), &out); err != nil || len(out.Data) != 1 || len(out.Data[0].Entries) != 2 {
		t.Fatalf("shape: %v %s", err, body)
	}
	first := out.Data[0].Entries[0] // newest first
	if first["id"] != "ent_eng_live" || first["quantity"] != "1.5" || first["note"] != "Grammar" || first["client_performance"] != "Well prepared" {
		t.Fatalf("first: %v", first)
	}
	if len(first) != 5 {
		t.Fatalf("exposes more than date, quantity, note and client performance: %v", first)
	}

	for _, tc := range []struct{ name, path string }{
		{"another client of the workspace", "/engagements/eng_other/entries"},
		{"the same login's client in another workspace", "/engagements/eng_b/entries"},
		{"missing", "/engagements/eng_missing/entries"},
	} {
		if res, body := e.get(c, tc.path); res.StatusCode != 404 {
			t.Errorf("%s: %d %s", tc.name, res.StatusCode, body)
		}
	}
	if res, _ := e.get(&http.Cookie{Name: sessionCookie + "_wsp_a", Value: "x"}, "/engagements/eng_live/entries"); res.StatusCode != 401 {
		t.Errorf("signed out: %d", res.StatusCode)
	}

	// A session scoped to the other workspace reaches only that workspace's engagement.
	sc, _ := e.signInAt("/w/other", "ana@acme.ch")
	if res, _ := e.doAt("/w/other", "GET", "/engagements/eng_b/entries", nil, sc, ""); res.StatusCode != 200 {
		t.Errorf("scoped own: %d", res.StatusCode)
	}
	if res, _ := e.doAt("/w/other", "GET", "/engagements/eng_live/entries", nil, sc, ""); res.StatusCode != 404 {
		t.Errorf("scoped other workspace: %d", res.StatusCode)
	}
}

func TestImportedInvoiceServesItsOriginal(t *testing.T) {
	e := newEnv(t)
	e.document("doc_orig", false)
	e.files.objects["obj/doc_orig"] = []byte("%PDF-original")
	e.invoice("inv_imp", "cli_1", "paid", "2026-0042", nil)
	e.exec(`UPDATE invoices SET origin = 'imported', source_document_id = 'doc_orig' WHERE id = 'inv_imp'`)
	c, _ := e.signIn("ana@acme.ch")
	res, body := e.get(c, "/invoices")
	if res.StatusCode != 200 || !strings.Contains(body, `"has_pdf":true`) {
		t.Fatalf("list: %d %s", res.StatusCode, body)
	}
	res, body = e.get(c, "/invoices/inv_imp/pdf")
	if res.StatusCode != 200 || body != "%PDF-original" || !strings.Contains(res.Header.Get("Content-Disposition"), "doc_orig.pdf") {
		t.Fatalf("original: %d %q %v", res.StatusCode, body, res.Header)
	}
}

func TestPortalPrivateFileGrantExpiresAndRevokes(t *testing.T) {
	e := newEnv(t)
	e.staff()
	e.document("doc_grant", false)
	e.files.objects["obj/doc_grant"] = []byte("sealed test bytes")
	grant := bytes.Repeat([]byte{2}, 6432)
	e.exec(`INSERT INTO document_shares (document_id,client_id,workspace_id,created_at,private_grant,private_object_key) VALUES ('doc_grant','cli_1','wsp_a',now(),$1,'obj/doc_grant')`, grant)
	c, _ := e.signIn("ana@acme.ch")
	content := "/documents/doc_grant/download?private_content=1"
	if res, body := e.get(c, content); res.StatusCode != 200 || body != "sealed test bytes" || !strings.Contains(res.Header.Get("Cache-Control"), "no-store") {
		t.Fatalf("private content: %d %q", res.StatusCode, body)
	}
	if res, _ := e.get(c, "/documents/doc_grant/download"); res.StatusCode != 404 {
		t.Fatalf("private document used regular download: %d", res.StatusCode)
	}
	var count int
	err := e.raw.QueryRow(t.Context(), `SELECT count(*) FROM notifications WHERE event='portal.document_viewed'
        AND data = '{"document_id":"doc_grant"}'::jsonb AND once_key='portal.document_viewed:doc_grant:cli_1:'`).Scan(&count)
	if err != nil || count != 2 {
		t.Fatalf("private notification payload and deduplication key: %d, %v", count, err)
	}
	path := "/documents/doc_grant/download?private_grant=1"
	res, body := e.get(c, path)
	var result struct{ Data []byte }
	if res.StatusCode != 200 || res.Header.Get("Cache-Control") != "no-store" || json.Unmarshal([]byte(body), &result) != nil || !bytes.Equal(result.Data, grant) {
		t.Fatalf("unexpected portal grant response: %d", res.StatusCode)
	}
	e.exec(`UPDATE documents SET object_key='obj/doc_grant_replacement' WHERE id='doc_grant'`)
	for _, url := range []string{path, content, "/documents/doc_grant/download"} {
		if res, _ := e.get(c, url); res.StatusCode != http.StatusNotFound {
			t.Fatalf("previous share on a different file version: %d", res.StatusCode)
		}
	}
	if res, body := e.get(c, "/documents"); res.StatusCode != http.StatusOK || strings.Contains(body, "doc_grant") {
		t.Fatalf("previous share in portal list: %d %s", res.StatusCode, body)
	}
	e.exec(`UPDATE documents SET object_key='obj/doc_grant' WHERE id='doc_grant'`)
	e.exec(`UPDATE document_shares SET expires_at=now()-interval '1 minute' WHERE document_id='doc_grant'`)
	if res, _ := e.get(c, path); res.StatusCode != 404 {
		t.Fatalf("expired grant: %d", res.StatusCode)
	}
	if res, _ := e.get(c, content); res.StatusCode != 404 {
		t.Fatalf("expired content: %d", res.StatusCode)
	}
	e.exec(`DELETE FROM document_shares WHERE document_id='doc_grant'`)
	if res, _ := e.get(c, path); res.StatusCode != 404 {
		t.Fatalf("revoked grant: %d", res.StatusCode)
	}
}

func TestPrivateGrantIsScopedToParticipant(t *testing.T) {
	e := newEnv(t)
	e.participants()
	grant := bytes.Repeat([]byte{2}, 6432)
	e.exec(`UPDATE document_participant_shares SET private_grant=$1,private_object_key='obj/doc_lorenzo' WHERE document_id='doc_lorenzo' AND contact_id='con_lorenzo'`, grant)
	e.files.objects["obj/doc_lorenzo"] = []byte("participant ciphertext")
	for _, email := range []string{"lorenzo@eurochem.ch", "liam@eurochem.ch", "ana@acme.ch"} {
		c, _ := e.signIn(email)
		for _, query := range []string{"private_grant=1", "private_content=1"} {
			res, body := e.get(c, "/documents/doc_lorenzo/download?"+query)
			if email != "lorenzo@eurochem.ch" {
				if res.StatusCode != 404 {
					t.Fatalf("%s %s: %d", email, query, res.StatusCode)
				}
				continue
			}
			if res.StatusCode != 200 {
				t.Fatalf("%s: %d", query, res.StatusCode)
			}
			if query == "private_content=1" {
				if body != "participant ciphertext" {
					t.Fatal("wrong content")
				}
			} else {
				var out struct{ Data []byte }
				if err := json.Unmarshal([]byte(body), &out); err != nil || !bytes.Equal(out.Data, grant) {
					t.Fatal("wrong recipient grant", err)
				}
			}
		}
	}
}
