package statistics

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/invoicecalc"
	"helvetly.com/api/internal/ledgercalc"
	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/store/storetest"
	"helvetly.com/api/internal/vatreturn"
)

func groups(net, vat Money) []invoicecalc.Group {
	return []invoicecalc.Group{{Category: "S", Rate: 810, TaxableAmount: net, VATAmount: vat}}
}

func expense(id, date, party, account string, net, deductible Money) ledgercalc.Expense {
	return ledgercalc.Expense{ID: id, Date: date, Party: party, Currency: "CHF", Account: account, Total: net + deductible,
		Deductible: deductible, Splits: []ledgercalc.Split{{Account: account, Net: net, Deductible: deductible}}}
}

func si(id, name, source string) store.StatisticsInvoice {
	return store.StatisticsInvoice{ClientID: id, Client: name, Source: source}
}

func TestWindows(t *testing.T) {
	for _, c := range []struct {
		year                     int
		today, curTo, prevTo, th string
	}{
		{2026, "2026-12-03", "2026-12-03", "2025-12-03", "2026-12-03"},
		{2025, "2026-12-03", "2025-12-31", "2024-12-31", ""},
		{2028, "2028-02-29", "2028-02-29", "2027-02-28", "2028-02-29"},
	} {
		cur, prev, prevYear, through := windows(c.year, c.today)
		if cur.to != c.curTo || prev.to != c.prevTo || through != c.th || prevYear.to[5:] != "12-31" {
			t.Errorf("windows(%d, %s) = %+v %+v %q", c.year, c.today, cur, prev, through)
		}
	}
}

func TestSummarise(t *testing.T) {
	src := ledgercalc.Sources{
		Invoices: []ledgercalc.Invoice{
			{ID: "a1", Date: "2026-02-10", Currency: "CHF", Sign: 1, Groups: groups(100000, 8100)},
			{ID: "a2", Date: "2026-11-01", Currency: "CHF", Sign: 1, Groups: groups(50000, 4050)},
			{ID: "cn", Date: "2026-11-05", Currency: "CHF", Sign: -1, Groups: groups(10000, 810)}, // credit note on a2
			{ID: "b1", Date: "2026-03-01", Currency: "CHF", Sign: 1, Groups: groups(20000, 1620)},
			{ID: "c1", Date: "2026-04-01", Currency: "CHF", Sign: 1, Groups: groups(1000, 0)},
			{ID: "d1", Date: "2026-04-02", Currency: "CHF", Sign: 1, Groups: groups(1000, 0)},
			{ID: "e1", Date: "2026-04-03", Currency: "CHF", Sign: 1, Groups: groups(1000, 0)},
			{ID: "f1", Date: "2026-04-04", Currency: "CHF", Sign: 1, Groups: groups(500, 0)},
			{ID: "g1", Date: "2026-04-05", Currency: "CHF", Sign: 1, Groups: groups(400, 0)},
			{ID: "eur", Date: "2026-05-01", Currency: "EUR", Sign: 1, Groups: groups(99900, 0)},
			{ID: "old", Date: "2025-02-01", Currency: "CHF", Sign: 1, Groups: groups(40000, 3240)},
			{ID: "late", Date: "2025-12-20", Currency: "CHF", Sign: 1, Groups: groups(30000, 0)}, // after the same day last year
		},
		Expenses: []ledgercalc.Expense{
			expense("x1", "2026-02-01", "Swisscom", "6510", 20000, 1620),
			expense("x2", "2026-03-01", "SBB", "6200", 5000, 0),
			expense("x3", "2025-03-01", "SBB", "6200", 2500, 0),
		},
	}
	info := map[string]store.StatisticsInvoice{
		"a1": si("cli_a", "Alpha", "one_off"), "a2": si("cli_a", "Alpha", "engagements"), "cn": si("cli_a", "Alpha", "engagements"),
		"b1": si("cli_b", "Beta", "sessions"), "c1": si("cli_c", "Gamma", "one_off"), "d1": si("cli_d", "Delta", "one_off"),
		"e1": si("cli_e", "Epsilon", "one_off"), "f1": si("cli_f", "Zeta", "one_off"), "g1": si("cli_g", "Eta", "one_off"),
		"old": si("cli_a", "Alpha", "one_off"), "late": si("cli_b", "Beta", "one_off"),
	}
	names := func(code string) string { return map[string]string{"6510": "Telephone", "6200": "Travel"}[code] }
	all := summarise(input{year: 2026, today: "2026-12-03", currency: "CHF", sources: src, invoices: info,
		canInvoices: true, canExpenses: true, accountName: names})

	// revenue net of VAT and of the credit note; the euro invoice is left out and named
	if all.Revenue.Amount != 100000+50000-10000+20000+1000+1000+1000+500+400 || all.Revenue.Count != 8 {
		t.Errorf("revenue = %+v", all.Revenue)
	}
	if all.Revenue.Previous != 40000 { // up to 2025-12-03 only
		t.Errorf("previous revenue = %s", all.Revenue.Previous)
	}
	if all.Months[10].Revenue != 40000 || all.Months[11].PreviousRevenue != 30000 { // the chart's year before is whole
		t.Errorf("months = %+v", all.Months)
	}
	if !slices.Equal(all.OtherCurrencies, []currency{{"EUR", 1}}) {
		t.Errorf("other currencies = %+v", all.OtherCurrencies)
	}
	// expenses net of the deductible VAT
	if all.Expenses.Amount != 25000 || all.Expenses.Previous != 2500 || all.Expenses.Count != 2 {
		t.Errorf("expenses = %+v", all.Expenses)
	}
	if all.Result.Amount != all.Revenue.Amount-25000 || all.Result.Previous != 40000-2500 {
		t.Errorf("result = %+v", all.Result)
	}
	// the five largest clients, then the rest
	top := all.Clients.Top
	if len(top) != 5 || top[0].ID != "cli_a" || top[0].Amount != 140000 || top[0].Previous != 40000 || top[1].Name != "Beta" {
		t.Errorf("clients = %+v", top)
	}
	if all.Clients.Others.Count != 2 || all.Clients.Others.Amount != 900 {
		t.Errorf("others = %+v", all.Clients.Others)
	}
	if all.Sources[0].ID != "one_off" || all.Sources[1].ID != "engagements" || all.Sources[1].Amount != 40000 {
		t.Errorf("sources = %+v", all.Sources)
	}
	if c := all.Categories.Top; len(c) != 2 || c[0].Name != "Telephone" || c[1].Previous != 2500 {
		t.Errorf("categories = %+v", c)
	}
	if s := all.Suppliers.Top; s[0].Name != "Swisscom" || s[1].Name != "SBB" {
		t.Errorf("suppliers = %+v", s)
	}
	if !slices.Equal(all.Years, []int{2026, 2025}) {
		t.Errorf("years = %v", all.Years)
	}

	invoicesOnly := summarise(input{year: 2026, today: "2026-12-03", currency: "CHF", sources: src, invoices: info,
		canInvoices: true, accountName: names})
	if invoicesOnly.Expenses != nil || invoicesOnly.Result != nil || invoicesOnly.Categories != nil ||
		!slices.Equal(invoicesOnly.Hidden, []string{"expenses"}) || invoicesOnly.Months[1].Expenses != 0 {
		t.Errorf("invoices only = %+v", invoicesOnly)
	}
	expensesOnly := summarise(input{year: 2026, today: "2026-12-03", currency: "CHF", sources: src, canExpenses: true,
		accountName: names})
	if expensesOnly.Revenue != nil || expensesOnly.Clients != nil || !slices.Equal(expensesOnly.Hidden, []string{"invoices"}) {
		t.Errorf("expenses only = %+v", expensesOnly)
	}
}

func TestVATByMonth(t *testing.T) {
	src := ledgercalc.Sources{
		Invoices: []ledgercalc.Invoice{
			{Date: "2026-01-10", Currency: "EUR", Sign: 1, Groups: groups(1000, 190)},
			{Date: "2026-02-10", Currency: "EUR", Sign: -1, Groups: groups(100, 19)},
			{Date: "2026-02-11", Currency: "USD", Sign: 1, Groups: groups(1000, 190)},
		},
		Expenses: []ledgercalc.Expense{{Date: "2026-03-01", Currency: "EUR", Deductible: 50, AcquisitionTax: 30, AcquisitionDeductible: 30}},
	}
	m := vatByMonth(src, 2026, "EUR")
	if m[0].Output != 190 || m[1].Output != -19 || m[2].Output != 30 || m[2].Input != 80 {
		t.Errorf("vat by month = %+v", m[:3])
	}
	src.Invoices[0].SalesTax, src.Invoices[1].SalesTax = 80, 8
	s := salesTaxByMonth(src, 2026, "EUR")
	if s[0].Output != 80 || s[1].Output != -8 {
		t.Errorf("sales tax by month = %+v", s[:2])
	}
}

type testAuth struct {
	*auth.Service
	session store.Session
}

func (a testAuth) SignedIn(next func(http.ResponseWriter, *http.Request, store.Session)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) { next(w, r, a.session) }
}

func exec(t *testing.T, pool *pgxpool.Pool, sql string, args ...any) {
	t.Helper()
	if _, err := pool.Exec(context.Background(), sql, args...); err != nil {
		t.Fatal(err)
	}
}

func invoice(t *testing.T, pool *pgxpool.Pool, ws, id, kind, currency, issued, due, breakdown string, total int64, credited *string) {
	t.Helper()
	exec(t, pool, `INSERT INTO invoices (id,workspace_id,kind,status,number,client_id,credited_invoice_id,issue_date,due_date,currency,
		language,vat_mode,discount_percent,subtotal,discount_amount,net_total,vat_total,total,rounding_amount,vat_breakdown,
		amount_paid,amount_credited,created_at,updated_at)
		VALUES ($1,$2,$3,'open',$1,$2||'-client',$4,$5,$9,$6,'de','none',0,$7,0,$7,0,$7,0,$8,0,0,now(),now())`,
		id, ws, kind, credited, issued, currency, total, breakdown, due)
}

func bookedExpense(t *testing.T, pool *pgxpool.Pool, ws string, number int, date string, net, deductible int64) {
	t.Helper()
	exec(t, pool, `INSERT INTO expenses (id,workspace_id,number,status,currency,amount_mode,input_tax,deductible_percent,net_total,
		vat_total,total,deductible_vat,vat_breakdown,exchange_rate,base_currency,base_net_total,base_vat_total,base_total,
		base_deductible_vat,payment_status,document_date,booked_at,created_at,updated_at,category_id,supplier_name)
		VALUES ($1||'-exp-'||$2::bigint,$1,$2::bigint,'booked','CHF','net','full',10000,$4,$5,$4::bigint+$5::bigint,$5,'[]',1000000,'CHF',$4,$5,
		$4::bigint+$5::bigint,$5,'unpaid',$3,now(),now(),now(),$1||'-cat','Swisscom')`, ws, number, date, net, deductible)
}

func TestEndpoint(t *testing.T) {
	db, pool := storetest.New(t)
	ctx := context.Background()
	ws := "stats"
	if err := db.CreateWorkspace(ctx, store.Workspace{ID: ws, Name: ws}, "Europe/Zurich", time.Now()); err != nil {
		t.Fatal(err)
	}
	if err := db.CreateClient(ctx, ws, ws+"-client", map[string]any{"name": "Buyer"}, time.Now()); err != nil {
		t.Fatal(err)
	}
	exec(t, pool, `INSERT INTO expense_categories (id,workspace_id,name,account_code,created_at,updated_at)
		VALUES ($1||'-cat',$1,'Telephone','6510',now(),now())`, ws)
	invoice(t, pool, ws, "inv1", "invoice", "CHF", "2026-02-10", "2026-03-12",
		`[{"category":"S","rate":"8.1","taxable_amount":"1000.00","vat_amount":"81.00"}]`, 108100, nil)
	inv1 := "inv1"
	invoice(t, pool, ws, "cn1", "credit_note", "CHF", "2026-05-02", "2026-05-02",
		`[{"category":"S","rate":"8.1","taxable_amount":"100.00","vat_amount":"8.10"}]`, 10810, &inv1)
	invoice(t, pool, ws, "inv0", "invoice", "CHF", "2025-02-10", "2025-03-12",
		`[{"category":"S","rate":"8.1","taxable_amount":"500.00","vat_amount":"40.50"}]`, 54050, nil)
	bookedExpense(t, pool, ws, 1, "2026-02-01", 20000, 1620)
	bookedExpense(t, pool, ws, 2, "2026-08-01", 10000, 810)
	// a draft to check, and a private deduction that never counts anywhere
	exec(t, pool, `INSERT INTO expenses (id,workspace_id,number,status,currency,amount_mode,input_tax,deductible_percent,net_total,
		vat_total,total,deductible_vat,vat_breakdown,exchange_rate,base_currency,base_net_total,base_vat_total,base_total,
		base_deductible_vat,payment_status,document_date,created_at,updated_at,kind,deduction_category)
		VALUES ($1||'-d1',$1,3,'draft','CHF','net','none',0,5000,0,5000,0,'[]',1000000,'CHF',5000,0,5000,0,'unpaid','2026-03-01',
			now(),now(),'business',NULL),
		($1||'-p1',$1,4,'draft','CHF','net','none',0,700000,0,700000,0,'[]',1000000,'CHF',700000,0,700000,0,'paid','2026-03-01',
			now(),now(),'private','pension')`, ws)

	vatSvc := vatreturn.New(db, nil)
	get := func(role string, scopes []string, query string) (int, response) {
		t.Helper()
		a := testAuth{Service: &auth.Service{}, session: store.Session{Role: role, Scopes: scopes,
			Workspace: store.Workspace{ID: ws, Timezone: "Europe/Zurich"}}}
		s := New(db, a, vatSvc)
		s.now = func() time.Time { return time.Date(2026, 5, 31, 23, 30, 0, 0, time.UTC) } // 1 June in Zurich
		mux := http.NewServeMux()
		s.Register(mux)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/v1/reports/statistics"+query, nil))
		var out struct{ Data response }
		if w.Code == http.StatusOK {
			if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
				t.Fatal(err)
			}
		}
		return w.Code, out.Data
	}

	code, all := get("owner", nil, "")
	if code != http.StatusOK || all.Year != 2026 || all.Through != "2026-06-01" || all.Currency != "CHF" {
		t.Fatalf("owner: %d %+v", code, all)
	}
	if all.Revenue.Amount != 90000 || all.Revenue.Previous != 50000 {
		t.Errorf("revenue = %+v", all.Revenue)
	}
	// the August expense lies after today; the private deduction never counts
	if all.Expenses.Amount != 20000 || all.ExpensesToCheck != 1 {
		t.Errorf("expenses = %+v, to check %d", all.Expenses, all.ExpensesToCheck)
	}
	if all.VAT == nil || all.VAT.Kind != "vat" || all.VAT.Default != "quarters" || len(all.VAT.Quarters) != 4 || len(all.VAT.Halves) != 2 {
		t.Fatalf("vat = %+v", all.VAT)
	}
	// each period is the VAT return's own
	for _, p := range append(all.VAT.Quarters, all.VAT.Halves...) {
		due, input, payable, err := vatSvc.Totals(ctx, ws, p.Period)
		if err != nil || p.Output != due || p.Input != input || p.Payable != payable {
			t.Errorf("%s = %+v, return %s %s %s %v", p.Period, p, due, input, payable, err)
		}
	}
	q2 := all.VAT.Quarters[1]
	if !q2.Current || q2.Due != "2026-08-29" || all.VAT.Quarters[0].Output != 8100 || q2.Output != -810 {
		t.Errorf("quarters = %+v", all.VAT.Quarters)
	}
	if all.VAT.Halves[0].Output != 8100-810 {
		t.Errorf("halves = %+v", all.VAT.Halves)
	}
	if len(all.Ageing) != 5 || all.Ageing[3].Key != "61_90" || all.Ageing[3].Count != 1 || all.Ageing[3].Amount != 108100 {
		t.Errorf("ageing = %+v", all.Ageing)
	}

	exec(t, pool, `INSERT INTO vat_return_settings (workspace_id,method,period,basis,net_rates,updated_at)
		VALUES ($1,'effective','half_yearly','agreed','[]',now())`, ws)
	if _, half := get("owner", nil, "?year=2025"); half.VAT.Default != "halves" || half.Through != "" ||
		half.Revenue.Amount != 50000 || slices.ContainsFunc(half.VAT.Quarters, func(p vatPeriod) bool { return p.Current }) {
		t.Errorf("2025 = %+v", half)
	}

	if _, member := get("member", []string{"read:invoices"}, ""); member.Expenses != nil || member.VAT != nil ||
		member.Revenue == nil || !slices.Equal(member.Hidden, []string{"expenses", "vat"}) || member.ExpensesToCheck != 0 {
		t.Errorf("invoice reader = %+v", member)
	}
	if _, member := get("member", []string{"read:expenses"}, ""); member.Revenue != nil || member.Clients != nil ||
		len(member.Ageing) != 0 || !slices.Equal(member.Hidden, []string{"invoices", "vat"}) {
		t.Errorf("expense reader = %+v", member)
	}
	if code, _ := get("owner", nil, "?year=1999"); code != http.StatusBadRequest {
		t.Errorf("year 1999: %d", code)
	}

	// a US seller's sales tax, as stored on its invoices
	exec(t, pool, `INSERT INTO invoice_settings (workspace_id,settings,updated_at) VALUES ($1,'{"seller":{"country":"US"},"currency":"CHF"}',now())
		ON CONFLICT (workspace_id) DO UPDATE SET settings = EXCLUDED.settings`, ws)
	exec(t, pool, `UPDATE invoices SET sales_tax = '{"amount": 725}' WHERE id = 'inv1'`)
	if _, us := get("owner", nil, ""); us.VAT == nil || us.VAT.Kind != "sales_tax" || us.VAT.Quarters[0].Output != 725 ||
		us.VAT.Total.Payable != 725 || us.VAT.Quarters[0].Due != "" {
		t.Errorf("us = %+v", us.VAT)
	}
	exec(t, pool, `UPDATE invoices SET sales_tax = NULL`)
	if _, us := get("owner", nil, ""); us.VAT != nil {
		t.Errorf("us without sales tax = %+v", us.VAT)
	}
}
