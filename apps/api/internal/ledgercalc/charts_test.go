package ledgercalc

import (
	"reflect"
	"slices"
	"testing"
)

var kmu = ChartFor(LegacyChart)

// The countries whose sellers get a chart of their own; any other gets the generic chart.
var chartCountries = []string{"CH", "LI", "DE", "AT", "FR", "BE", "LU", "NL", "IT", "ES", "PT", "IE", "GB", "PL", "CZ",
	"SK", "SE", "DK", "NO", "FI", "EE", "LV", "LT", "HU", "RO", "BG", "HR", "SI", "GR", "CY", "MT", "US"}

func TestChartsCoverEveryRole(t *testing.T) {
	ids := map[string]bool{}
	for _, c := range Charts() {
		if ids[c.ID] || c.Name == "" || c.Language == "" || c.Income == "" {
			t.Errorf("%s: duplicate id or missing name, language or income classes", c.ID)
		}
		ids[c.ID] = true
		if len(c.Accounts) != len(Roles) {
			t.Errorf("%s: %d accounts for %d roles", c.ID, len(c.Accounts), len(Roles))
		}
		names := map[string]string{}
		for _, role := range Roles {
			a, ok := c.Accounts[role]
			if !ok || a.Name == "" || !c.Valid(a.Code) {
				t.Errorf("%s: %s = %+v is missing, unnamed or not of the format %s", c.ID, role, a, c.Pattern)
			}
			if n, seen := names[a.Code]; seen && n != a.Name {
				t.Errorf("%s: %s is named both %q and %q", c.ID, a.Code, n, a.Name)
			}
			names[a.Code] = a.Name
		}
		for _, v := range c.Verify {
			if v != "all" && v != "expenses" && !slices.Contains(Roles, v) {
				t.Errorf("%s: verify names unknown role %q", c.ID, v)
			}
		}
	}
	if c, ok := FindChart(GenericChart); !ok || len(c.Countries) != 0 {
		t.Errorf("generic chart %+v", c)
	}
}

// TestExpenseAccounts: each expense role is listed under a heading of the categories list, a catalogue entry has one
// role, and a chart's expense accounts are income-statement accounts of its format with one for "other".
func TestExpenseAccounts(t *testing.T) {
	groups := []string{"goods", "staff", "premises", "vehicles", "insurance", "administration", "marketing", "finance", "other"}
	seen := map[string]string{}
	for role, r := range ExpenseRoles {
		if !slices.Contains(groups, r.Group) || len(r.Presets) == 0 {
			t.Errorf("role %s: group %q, %d presets", role, r.Group, len(r.Presets))
		}
		for _, p := range r.Presets {
			if other, dup := seen[p]; dup {
				t.Errorf("preset %s is in %s and %s", p, other, role)
			}
			seen[p] = role
		}
	}
	for _, c := range Charts() {
		if len(c.Expenses) == 0 {
			continue
		}
		if _, ok := c.Expenses["other"]; !ok {
			t.Errorf("%s: no expense account other", c.ID)
		}
		for role, code := range c.Expenses {
			if _, ok := ExpenseRoles[role]; !ok {
				t.Errorf("%s: unknown expense role %q", c.ID, role)
			}
			if !c.Valid(code) || !c.isIncomeStatement(code) {
				t.Errorf("%s: %s = %q is not an income-statement account of the format %s", c.ID, role, code, c.Pattern)
			}
		}
	}
}

func TestExpenseAccount(t *testing.T) {
	for _, tc := range []struct{ chart, preset, code string }{
		{"ch-kmu", "rent", ""}, {GenericChart, "rent", ""},
		{"fr-pcg", "rent", "613200"}, {"fr-pcg", "telecom", "626000"},
		{"fr-pcg", "wages", "641000"}, {"fr-pcg", "pension_bvg", "645000"}, // the chart's payroll accounts
		{"us-quickbooks", "freight", "69000"}, // no freight account: the chart's other expenses
		{"pl-zpk", "travel", "409"}, {"it-common", "rent", "33.01"},
	} {
		if got := ChartFor(tc.chart).ExpenseAccount(tc.preset); got != tc.code {
			t.Errorf("%s %s: %q, want %q", tc.chart, tc.preset, got, tc.code)
		}
	}
	for preset, group := range map[string]string{"telecom": "administration", "direct_taxes": "finance", "temp_staff": "staff", "nope": ""} {
		if got := ExpenseGroup(preset); got != group {
			t.Errorf("%s: group %q, want %q", preset, got, group)
		}
	}
}

func TestEveryCountryHasOneDefault(t *testing.T) {
	for _, country := range chartCountries {
		n := 0
		for _, c := range Charts() {
			if c.Default && slices.Contains(c.Countries, country) {
				n++
			}
		}
		if n != 1 {
			t.Errorf("%s: %d default charts", country, n)
		}
	}
}

func TestCountryChart(t *testing.T) {
	for _, tc := range []struct{ country, chart string }{
		{"CH", "ch-kmu"}, {"LI", "ch-kmu"}, {"DE", "de-skr03"}, {"AT", "at-ekr"}, {"FR", "fr-pcg"}, {"SE", "se-bas"},
		{"GB", "gb-common"}, {"US", "us-common"}, {"JP", GenericChart}, {"", GenericChart},
	} {
		if got := CountryChart(tc.country).ID; got != tc.chart {
			t.Errorf("%q: %s, want %s", tc.country, got, tc.chart)
		}
	}
}

func TestChartFor(t *testing.T) {
	for _, tc := range []struct{ id, chart string }{
		{"", LegacyChart}, {"de-skr04", "de-skr04"}, {"gone", GenericChart},
	} {
		if got := ChartFor(tc.id).ID; got != tc.chart {
			t.Errorf("%q: %s, want %s", tc.id, got, tc.chart)
		}
	}
}

func TestChartValid(t *testing.T) {
	for _, tc := range []struct {
		chart, code string
		ok          bool
	}{
		{"ch-kmu", "1100", true}, {"ch-kmu", "11", false}, {"ch-kmu", "11a0", false},
		{"fr-pcg", "411000", true}, {"fr-pcg", "4110", false},
		{"us-common", "1100", true}, {"us-common", "11000", true}, {"us-common", "110000", false}, {"us-common", "110", false},
		{"it-common", "05.01", true}, {"it-common", "05.01.001", true}, {"it-common", "0501", false},
		{"gr-egls", "30.00", true}, {"gr-egls", "30", false},
		{"nl-common", "BLimKasKas", true}, {"nl-common", "13-00", false},
		{"pt-snc", "12", true}, {"de-skr03", "0860", true}, {"de-skr03", "123", false},
	} {
		if got := ChartFor(tc.chart).Valid(tc.code); got != tc.ok {
			t.Errorf("%s %q: %v, want %v", tc.chart, tc.code, got, tc.ok)
		}
	}
}

func TestChartAccountName(t *testing.T) {
	for _, tc := range []struct{ chart, code, name string }{
		{"de-skr03", "1400", "Forderungen aus Lieferungen und Leistungen"},
		{"de-skr04", "1200", "Forderungen aus Lieferungen und Leistungen"},
		{"de-skr04", "1400", ""},
		{"fr-pcg", "411000", "Clients"},
		{"us-common", "4000", "Service Revenue"},
		{"se-bas", "3740", "Öres- och kronutjämning"},
		{"ch-kmu", "6640", ""},
	} {
		if got := ChartFor(tc.chart).AccountName(tc.code); got != tc.name {
			t.Errorf("%s %s: %q, want %q", tc.chart, tc.code, got, tc.name)
		}
	}
}

// TestKMUUnchanged: the Swiss chart posts, names and carries exactly as the hard-coded defaults did before charts.
func TestKMUUnchanged(t *testing.T) {
	before := Accounts{Receivables: "1100", Revenue: "3200", OutputVAT: "2200", Rounding: "3800", Payables: "2000",
		MemberPayable: "2210", InputVATMaterial: "1170", InputVATOther: "1171",
		Bank: map[string]string{"bank_transfer": "1020", "card": "1020", "twint": "1020", "other": "1020", "cash": "1000"}}
	after := DefaultAccounts()
	if after.Chart != LegacyChart {
		t.Errorf("chart %q", after.Chart)
	}
	after.Chart = ""
	if !reflect.DeepEqual(after, before) {
		t.Errorf("accounts %+v", after)
	}
	if p := kmu.Payroll(); p != (PayrollAccounts{Salary: "5000", EmployerCosts: "5700", NetPayable: "2279", DeductionsPayable: "2270", Bank: "1020"}) {
		t.Errorf("payroll %+v", p)
	}
	for code, name := range map[string]string{"1000": "Kasse", "1020": "Bank", "1100": "Debitoren",
		"1170": "Vorsteuer Material und Dienstleistungen", "1171": "Vorsteuer Investitionen und übriger Betriebsaufwand",
		"2000": "Kreditoren", "2200": "Geschuldete MWST", "2210": "Übrige kurzfristige Verbindlichkeiten",
		"3200": "Dienstleistungserlöse", "3800": "Erlösminderungen", "2970": "Gewinnvortrag / Verlustvortrag"} {
		if got := kmu.AccountName(code); got != name {
			t.Errorf("%s: %q, want %q", code, got, name)
		}
	}

	e := Expense{ID: "e", Ref: "E1", Party: "Sup", Date: "2026-02-01", Currency: "CHF", Account: "6500", Total: 10810,
		Deductible: 810, PaidOn: "2026-02-03", Method: "card", PaidByMember: true, ReimbursedOn: "2026-02-10",
		ReverseCharge: true, AcquisitionTax: 810, AcquisitionDeductible: 810}
	src := Sources{
		Invoices: []Invoice{{ID: "i", Ref: "R1", Party: "Acme", Date: "2026-01-05", Currency: "CHF", Sign: 1, Groups: g(100000, 8100), Rounding: -2}},
		Payments: []Payment{{InvoiceID: "i", Ref: "R1", Date: "2026-01-20", Method: "twint", Currency: "CHF", Amount: 108098},
			{InvoiceID: "i", Ref: "R1", Date: "2026-01-21", Method: "cash", Currency: "CHF", Amount: 100, Refund: true}},
		Expenses: []Expense{e},
	}
	if a, b := Post(before, src), Post(DefaultAccounts(), src); !reflect.DeepEqual(a, b) {
		t.Errorf("postings changed:\n%v\n%v", a, b)
	}
}

// TestBalancesCarryByChart: before the year, only the chart's income-statement classes move into its retained earnings
// (the French 4xx accounts are third parties, not income).
func TestBalancesCarryByChart(t *testing.T) {
	fr := ChartFor("fr-pcg")
	rows := Post(fr.Ledger(), Sources{Invoices: []Invoice{{Ref: "F1", Party: "Client", Date: "2025-06-01", Currency: "EUR", Sign: 1, Groups: g(100000, 20000)}}})
	got := map[string]int64{}
	for _, b := range Balances(rows, "2026-01-01", "2026-12-31", fr, nil) {
		got[b.Account+" "+b.Name] = int64(b.Opening)
	}
	want := map[string]int64{
		"411000 Clients": 120000, "445710 TVA collectée": -20000, "110000 Report à nouveau (solde créditeur)": -100000,
		"706000 Prestations de services": 0,
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%s: %d, want %d (all: %v)", k, got[k], v, got)
		}
	}
}
