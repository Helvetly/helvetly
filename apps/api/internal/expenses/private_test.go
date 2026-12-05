package expenses

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/csv"
	"io"
	"maps"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"

	"helvetly.com/api/internal/permissions"
	"helvetly.com/api/internal/store"
)

type privateExpense struct {
	expense
	Kind              string  `json:"kind"`
	DeductionCategory *string `json:"deduction_category"`
	ApprovalState     *string `json:"approval_state"`
	DocumentDate      *string `json:"document_date"`
}

func (e *env) createPrivate(b *browser, body map[string]any) privateExpense {
	e.t.Helper()
	var out struct{ Data privateExpense }
	e.do(b, "POST", "/api/v1/expenses", body, 201, &out)
	return out.Data
}

func private(category, date, currency, amount string) map[string]any {
	return map[string]any{"kind": "private", "deduction_category": category, "document_date": date, "currency": currency,
		"supplier_name": "Krankenkasse", "lines": []map[string]any{{"amount": amount}}}
}

func TestPrivateDeductionInput(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	cat := e.categories(b)["6500"].ID
	tests := []struct {
		name   string
		body   map[string]any
		fields []string
	}{
		{"private without a deduction category", map[string]any{"kind": "private"}, []string{"deduction_category"}},
		{"private with an unknown deduction category", map[string]any{"kind": "private", "deduction_category": "yacht"},
			[]string{"deduction_category"}},
		{"private with an expense category", map[string]any{"kind": "private", "deduction_category": "commute", "category_id": cat},
			[]string{"category_id"}},
		{"business with a deduction category", map[string]any{"deduction_category": "commute"}, []string{"deduction_category"}},
		{"unknown kind", map[string]any{"kind": "personal"}, []string{"kind"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			e.fails(b, "POST", "/api/v1/expenses", tt.body, 422, "validation_failed", tt.fields...)
		})
	}

	// Whatever business fields come along, a private deduction keeps no VAT, due date or member to reimburse; it keeps
	// its payment and, in another currency, its exchange rate and amount in the workspace's currency.
	body := private("pension", "2026-11-03", "EUR", "7056.00")
	body["lines"] = []map[string]any{{"amount": "7056.00", "vat_rate": "8.1"}}
	body["payment_status"], body["paid_on"], body["input_tax"], body["due_date"] = "paid", "2026-11-03", "full", "2026-12-01"
	body["paid_by_member_id"], body["payment_method"] = b.user, "bank_transfer"
	body["exchange_rate"], body["exchange_rate_date"], body["exchange_rate_source"] = "0.95", "2026-11-03", "estv_monthly"
	body["receipt_missing_reason"] = "Paid online, no receipt issued"
	p := e.createPrivate(b, body)
	if p.Kind != "private" || p.DeductionCategory == nil || *p.DeductionCategory != "pension" || p.VATTotal != "0.00" ||
		p.Total != "7056.00" || p.InputTax != "none" || p.PaymentStatus != "paid" || p.PaidOn == nil || *p.PaidOn != "2026-11-03" ||
		p.PaidByMember != nil || p.Category != nil || p.ExchangeRate != "0.95" || p.Base.Currency != "CHF" || p.Base.Total != "6703.20" ||
		p.Lines[0].VATRate != "0" || !p.IsComplete || p.IsOverdue {
		t.Fatalf("private deduction: %+v", p)
	}
	// Paid in francs: the rate comes from the amount paid, as for a business expense.
	paid := private("pension", "2026-11-03", "EUR", "100.00")
	paid["paid_base_total"] = "94.00"
	if p := e.createPrivate(b, paid); p.ExchangeRate != "0.94" || p.Base.Total != "94.00" || p.RateSource == nil ||
		*p.RateSource != "paid_amount" || !p.IsComplete {
		t.Fatalf("paid in CHF: %+v", p)
	}
	// Another currency without its rate is incomplete, never counted 1:1 unnoticed.
	if p := e.createPrivate(b, private("pension", "2026-11-03", "EUR", "100.00")); p.IsComplete ||
		!slices.Equal(p.MissingFields, []string{"exchange_rate"}) {
		t.Fatalf("without a rate: %+v", p)
	}
	if b := e.create(b, map[string]any{}); b.IsComplete || !slices.Contains(b.MissingFields, "category") {
		t.Fatalf("business draft completeness: %+v", b)
	}
}

func TestPrivateDeductionNeverBooked(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	cat := e.categories(b)["6500"].ID
	p := e.createPrivate(b, private("insurance", "2026-11-03", "CHF", "350.00"))

	e.fails(b, "POST", "/api/v1/expenses/"+p.ID+"/book", nil, 409, "invalid_state")
	for _, action := range []string{"book", "mark_paid", "mark_unpaid", "mark_reimbursed"} {
		var out struct {
			Data struct {
				Updated int
				Skipped []skipped
			}
		}
		e.do(b, "POST", "/api/v1/expenses/bulk", map[string]any{"ids": []string{p.ID}, "action": action}, 200, &out)
		if out.Data.Updated != 0 || len(out.Data.Skipped) != 1 || out.Data.Skipped[0].Reason != errPrivateNotBooked {
			t.Fatalf("bulk %s: %+v", action, out.Data)
		}
	}
	e.fails(b, "GET", "/api/v1/expenses/"+p.ID+"/approval", nil, 404, "not_found")
	e.fails(b, "POST", "/api/v1/expenses/"+p.ID+"/approval", map[string]any{}, 404, "not_found")
	if _, err := e.raw.Exec(context.Background(), `UPDATE expenses SET status = 'booked', booked_at = now() WHERE id = $1`, p.ID); err == nil ||
		!strings.Contains(err.Error(), "expenses_private_never_booked") {
		t.Fatalf("the database must refuse booking a private deduction: %v", err)
	}

	// A draft changes kind both ways; the deduction category goes with private.
	var out struct{ Data privateExpense }
	e.do(b, "PATCH", "/api/v1/expenses/"+p.ID, map[string]any{"kind": "business", "category_id": cat}, 200, &out)
	if out.Data.Kind != "business" || out.Data.DeductionCategory != nil || out.Data.Category == nil {
		t.Fatalf("to business: %+v", out.Data)
	}
	e.do(b, "PATCH", "/api/v1/expenses/"+p.ID, map[string]any{"kind": "private", "deduction_category": "training", "category_id": nil}, 200, &out)
	if out.Data.Kind != "private" || out.Data.Category != nil || *out.Data.DeductionCategory != "training" {
		t.Fatalf("back to private: %+v", out.Data)
	}

	// A booked business expense keeps its kind, as it keeps its money.
	booked := e.create(b, complete(cat))
	e.upload(b, booked.ID, "r.pdf", pdf)
	e.do(b, "POST", "/api/v1/expenses/"+booked.ID+"/book", nil, 200, nil)
	e.fails(b, "PATCH", "/api/v1/expenses/"+booked.ID, map[string]any{"kind": "private", "deduction_category": "other"}, 409, "expense_locked")

	e.do(b, "DELETE", "/api/v1/expenses/"+p.ID, nil, 204, nil)
}

// The hard rule: every business total, report, export and check sees the business expense and never the private one.
func TestPrivateDeductionsStayOutOfTheBusiness(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	ctx, ws := context.Background(), b.workspace
	cat := e.categories(b)["6500"].ID
	business := e.create(b, complete(cat))
	e.upload(b, business.ID, "r.pdf", pdf)
	e.do(b, "POST", "/api/v1/expenses/"+business.ID+"/book", nil, 200, nil)
	e.do(b, "PATCH", "/api/v1/expenses/"+business.ID, map[string]any{"payment_status": "paid", "paid_on": "2026-11-03"}, 200, nil)
	privCHF := e.createPrivate(b, private("commute", "2026-11-03", "CHF", "500.00"))
	privEUR := e.createPrivate(b, private("donations", "2026-11-04", "EUR", "40.00"))
	e.upload(b, privCHF.ID, "abo.pdf", []byte("%PDF-1.7\nabo\n%%EOF\n"))
	private := []string{privCHF.ID, privEUR.ID}

	var list struct{ Data []privateExpense }
	e.do(b, "GET", "/api/v1/expenses", nil, 200, &list)
	if len(list.Data) != 1 || list.Data[0].ID != business.ID {
		t.Fatalf("business list: %+v", list.Data)
	}
	e.do(b, "GET", "/api/v1/expenses?status=draft", nil, 200, &list)
	if len(list.Data) != 0 {
		t.Fatalf("drafts list: %+v", list.Data)
	}
	e.do(b, "GET", "/api/v1/expenses?kind=private", nil, 200, &list)
	if len(list.Data) != 2 {
		t.Fatalf("private list: %+v", list.Data)
	}
	resp, raw := e.send(b, "GET", "/api/v1/expenses/export", nil, "")
	if resp.StatusCode != 200 || strings.Count(string(raw), "\n") != 2 || strings.Contains(string(raw), "Krankenkasse") {
		t.Fatalf("business CSV export: %s", raw)
	}

	var sum struct{ Data store.ExpenseSummary }
	e.do(b, "GET", "/api/v1/expenses/summary", nil, 200, &sum)
	if s := sum.Data; s.ThisMonth.Amount.String() != "108.10" || s.ThisMonth.Count != 1 || s.Views.Review != 0 ||
		s.Unpaid.Count != 0 || s.Incomplete.Count != 0 || len(s.ByCategory) != 1 {
		t.Fatalf("summary: %+v", s)
	}

	dash, err := e.st.DashboardExpenseSummary(ctx, ws, "CHF", "2026-11-05")
	if err != nil || dash.Count != 1 || dash.Pending != 0 || dash.Spent.String() != "108.10" {
		t.Fatalf("dashboard KPIs: %+v %v", dash, err)
	}
	if currencies, err := e.st.DashboardCurrencies(ctx, ws, true, true); err != nil || !slices.Equal(currencies, []string{"CHF"}) {
		t.Fatalf("dashboard currencies: %v %v", currencies, err)
	}
	if moves, err := e.st.DashboardMovements(ctx, ws, "CHF", "2026-11-01", "2026-11-05", true, true); err != nil || len(moves) != 1 {
		t.Fatalf("cash flow: %+v %v", moves, err)
	}
	activity, err := e.st.PeriodActivity(ctx, ws, "2026-11", "2026-11", true, true)
	if err != nil || len(activity) != 1 || activity[0].Recorded != 1 || activity[0].Drafts != 0 {
		t.Fatalf("period activity: %+v %v", activity, err)
	}
	sources, _, err := e.st.LedgerSources(ctx, ws, "2026-12-31")
	if err != nil || len(sources.Expenses) != 1 {
		t.Fatalf("ledger: %+v %v", sources.Expenses, err)
	}
	if vat, err := e.st.VATPurchases(ctx, ws, "2026-01-01", "2027-01-01", false); err != nil || len(vat) != 1 {
		t.Fatalf("VAT return: %+v %v", vat, err)
	}
	if bills, err := e.st.QBOBills(ctx, ws, "2026-01-01", "2026-12-31"); err != nil || len(bills) != 1 {
		t.Fatalf("QuickBooks bills: %+v %v", bills, err)
	}
	if payees, err := e.st.Payees(ctx, ws, 2026); err != nil || len(payees) != 1 {
		t.Fatalf("1099 payees: %+v %v", payees, err)
	}
	if audit, err := e.st.AuditExpenses(ctx, ws); err != nil || len(audit) != 1 || audit[0].ID != business.ID {
		t.Fatalf("workspace audit: %+v %v", audit, err)
	}
	if dup, err := e.st.SimilarExpense(ctx, ws, "Krankenkasse", "", "2026-11-03", "CHF", money("500.00")); err != nil || dup != nil {
		t.Fatalf("import duplicate check: %+v %v", dup, err)
	}
	if drafts, err := e.st.ApprovalDraftsByID(ctx, ws, private); err != nil || len(drafts) != 0 {
		t.Fatalf("approval inbox: %+v %v", drafts, err)
	}
	if locked, err := e.st.CurrencyLocked(ctx, ws); err != nil || !locked {
		t.Fatalf("currency lock follows the booked business expense: %v %v", locked, err)
	}
}

func TestPrivateDeductionReceiptsAreTaxDocuments(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	ctx, ws := context.Background(), b.workspace
	p := e.createPrivate(b, private("health-costs", "2026-03-10", "CHF", "120.00"))
	if resp := e.upload(b, p.ID, "dentist.pdf", pdf); resp.StatusCode != 201 {
		t.Fatalf("upload: %d", resp.StatusCode)
	}
	docs, err := e.st.ExpenseDocuments(ctx, ws, p.ID)
	if err != nil || len(docs) != 1 {
		t.Fatalf("documents: %+v %v", docs, err)
	}
	doc := docs[0].ID
	if path := e.folderPath(doc); path != "Tax Documents/2026/Private Deductions" {
		t.Fatalf("filed in %q", path)
	}
	d, err := e.st.Document(ctx, ws, doc)
	if err != nil || !slices.Contains(d.Tags, "tax-document") || slices.Contains(d.Tags, "receipt") ||
		slices.ContainsFunc(d.Tags, func(t string) bool { return strings.HasPrefix(t, "expense-") }) || !d.RecordFile {
		t.Fatalf("tags %v, record file %v (%v)", d.Tags, d.RecordFile, err)
	}

	e.do(b, "PATCH", "/api/v1/expenses/"+p.ID, map[string]any{"document_date": "2025-12-30"}, 200, nil)
	if path := e.folderPath(doc); path != "Tax Documents/2025/Private Deductions" {
		t.Fatalf("after the date changed: %q", path)
	}
	e.do(b, "PATCH", "/api/v1/expenses/"+p.ID, map[string]any{"kind": "business"}, 200, nil)
	if path := e.folderPath(doc); path != "Expenses/2025/"+store.UncategorisedFolder {
		t.Fatalf("as a business expense: %q", path)
	}
	if d, _ := e.st.Document(ctx, ws, doc); slices.Contains(d.Tags, "tax-document") || !slices.Contains(d.Tags, "receipt") || d.RecordFile {
		t.Fatalf("business receipt tags %v, record file %v", d.Tags, d.RecordFile)
	}
	e.do(b, "PATCH", "/api/v1/expenses/"+p.ID, map[string]any{"kind": "private", "deduction_category": "commute"}, 200, nil)
	if path := e.folderPath(doc); path != "Tax Documents/2025/Private Deductions" {
		t.Fatalf("back as a private deduction: %q", path)
	}
	if n := e.kindChanges(p.ID); n != 2 { // the date change logged none
		t.Fatalf("expense.kind_changed logged %d times", n)
	}
}

// kindChanges counts the expense's expense.kind_changed events.
func (e *env) kindChanges(id string) int {
	e.t.Helper()
	var n int
	if err := e.raw.QueryRow(context.Background(), `SELECT count(*) FROM financial_events WHERE kind = 'expense.kind_changed' AND subject_id = $1`, id).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

// folderPath: the names of the document's folders from the top, stored (English) names.
func (e *env) folderPath(docID string) string {
	e.t.Helper()
	var path string
	err := e.raw.QueryRow(context.Background(), `WITH RECURSIVE up AS (
			SELECT f.id, f.parent_id, f.name, 0 AS depth FROM documents d JOIN document_folders f ON f.id = d.folder_id WHERE d.id = $1
			UNION ALL SELECT p.id, p.parent_id, p.name, u.depth + 1 FROM up u JOIN document_folders p ON p.id = u.parent_id)
		SELECT string_agg(name, '/' ORDER BY depth DESC) FROM up`, docID).Scan(&path)
	if err != nil {
		e.t.Fatal(err)
	}
	return path
}

func TestPrivateDeductionReport(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	cat := e.categories(b)["6500"].ID
	e.create(b, complete(cat)) // business: never in the report
	a := e.createPrivate(b, private("commute", "2026-01-15", "CHF", "100.00"))
	e.createPrivate(b, private("commute", "2026-11-03", "CHF", "50.50"))
	e.createPrivate(b, private("commute", "2026-06-01", "EUR", "20.00")) // no rate yet: counted in EUR
	converted := private("commute", "2026-07-01", "EUR", "10.00")
	converted["exchange_rate"], converted["exchange_rate_date"], converted["exchange_rate_source"] = "0.95", "2026-07-01", "estv_monthly"
	converted["payment_status"], converted["paid_on"] = "paid", "2026-07-02"
	e.createPrivate(b, converted) // 9.50 CHF
	e.createPrivate(b, private("radio-tv-licence", "2026-02-01", "CHF", "335.00"))
	e.createPrivate(b, private("commute", "2025-12-31", "CHF", "999.00")) // the year before
	e.upload(b, a.ID, "GA/abo.pdf", pdf)

	var out struct {
		Data struct {
			Totals []deductionTotal
			Rows   []privateExpense
		}
	}
	e.do(b, "GET", "/api/v1/expenses/private-deductions?year=2026", nil, 200, &out)
	got := []string{}
	for _, t := range out.Data.Totals {
		got = append(got, t.DeductionCategory+" "+t.Currency+" "+t.Amount.String()+" "+strconv.Itoa(t.Count))
	}
	want := []string{"commute CHF 160.00 3", "commute EUR 20.00 1", "radio-tv-licence CHF 335.00 1"}
	if !slices.Equal(got, want) || len(out.Data.Rows) != 5 || *out.Data.Rows[0].DocumentDate != "2026-01-15" {
		t.Fatalf("report totals %v, rows %d", got, len(out.Data.Rows))
	}
	for _, q := range []string{"", "?year=1999", "?year=abc"} {
		e.fails(b, "GET", "/api/v1/expenses/private-deductions"+q, nil, 400, "invalid_request")
	}

	resp, raw := e.send(b, "GET", "/api/v1/expenses/private-deductions/export?year=2026", nil, "")
	if resp.StatusCode != 200 || resp.Header.Get("Content-Type") != "application/zip" ||
		!strings.Contains(resp.Header.Get("Content-Disposition"), "private-deductions-2026.zip") {
		t.Fatalf("export: %d %v %s", resp.StatusCode, resp.Header, raw)
	}
	z, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		t.Fatal(err)
	}
	names := map[string][]byte{}
	for _, f := range z.File {
		r, _ := f.Open()
		names[f.Name], _ = io.ReadAll(r)
		r.Close()
	}
	receipt := "receipts/" + strconv.FormatInt(a.Number, 10) + "-1-abo.pdf"
	if len(names) != 2 || !bytes.Equal(names[receipt], pdf) {
		t.Fatalf("zip files: %v", slices.Collect(maps.Keys(names)))
	}
	rows, err := csv.NewReader(bytes.NewReader(bytes.TrimPrefix(names["private-deductions-2026.csv"], []byte("\uFEFF")))).ReadAll()
	paidRow := slices.IndexFunc(rows, func(r []string) bool { return r[1] == "2026-07-01" })
	if err != nil || len(rows) != 6 || !slices.Equal(rows[0], deductionCSVHeader) || rows[1][2] != "Commute" || rows[1][13] != receipt ||
		paidRow < 0 || !slices.Equal(rows[paidRow][5:11], []string{"EUR", "10.00", "CHF", "9.50", "paid", "2026-07-02"}) {
		t.Fatalf("csv: %v %v", rows, err)
	}
	var logged int
	if err := e.raw.QueryRow(context.Background(), `SELECT count(*) FROM financial_events WHERE workspace_id = $1
		AND kind = 'expense.private_deductions_exported' AND payload->>'year' = '2026'`, b.workspace).Scan(&logged); err != nil || logged != 1 {
		t.Fatalf("audited %d times: %v", logged, err)
	}
}

func TestZipSafe(t *testing.T) {
	for in, want := range map[string]string{"abo.pdf": "abo.pdf", "a/b\\c.pdf": "a-b-c.pdf", "..": "receipt", "x\ny.pdf": "x-y.pdf"} {
		if got := zipSafe(in); got != want {
			t.Errorf("zipSafe(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestPrivateDeductionEndpointsNeedReadExpenses(t *testing.T) {
	for _, path := range []string{"/api/v1/expenses/private-deductions", "/api/v1/expenses/private-deductions/export"} {
		need := permissions.Required("GET", path)
		if !slices.Equal(need, []string{"read:expenses"}) {
			t.Fatalf("%s needs %v", path, need)
		}
		if permissions.Allows("member", []string{"read:invoices"}, need[0]) || !permissions.Allows("member", []string{"read:expenses"}, need[0]) {
			t.Fatalf("%s: a member without read:expenses is let in, or one with it kept out", path)
		}
	}
}

// The platform translates the catalogue by id: its list (lib/deduction-categories.ts) is the API's, in order, with the
// same countries.
func TestPlatformDeductionCategories(t *testing.T) {
	src, err := os.ReadFile("../../../platform/src/lib/deduction-categories.ts")
	if err != nil {
		t.Fatal(err)
	}
	body := string(src)
	start := strings.Index(body, "const CATALOGUE = [")
	end := strings.Index(body[max(start, 0):], "] as const")
	if start < 0 || end < 0 {
		t.Fatal("the platform's deduction categories are gone")
	}
	entry := regexp.MustCompile(`\{ id: '([a-z-]+)'(?:, countries: \[([^\]]*)\])? \}`)
	var platform, api []string
	for _, m := range entry.FindAllStringSubmatch(body[start:start+end], -1) {
		platform = append(platform, m[1]+" "+strings.NewReplacer("'", "", " ", "").Replace(m[2]))
	}
	for _, c := range deductionCategories {
		api = append(api, c.ID+" "+strings.Join(c.Countries, ","))
	}
	if !slices.Equal(platform, api) {
		t.Fatalf("platform %v, API %v", platform, api)
	}
	for _, c := range deductionCategories {
		for _, country := range c.Countries {
			if !regexp.MustCompile(`^[A-Z]{2}$`).MatchString(country) {
				t.Fatalf("%s: country %q is not an ISO code", c.ID, country)
			}
		}
	}
}
