package ledgercalc

import (
	_ "embed"
	"encoding/json"
	"regexp"
	"slices"
)

// Roles are what every chart names an account for: what invoices, payments, expenses and payroll post to, and the
// account that takes over earlier years' result.
var Roles = []string{"receivables", "revenue", "output_vat", "rounding", "payables", "member_payable",
	"input_vat_material", "input_vat_other", "bank", "cash", "salary", "employer_costs", "net_payable",
	"deductions_payable", "retained_earnings"}

// ChartAccount is one account of a chart, with its name in the chart's language.
type ChartAccount struct {
	Code string `json:"code"`
	Name string `json:"name"`
}

// Chart is a chart of accounts (charts.json): the account of every role, which numbers it allows (Pattern) and the
// first characters of its income-statement accounts (Income), which open each year at zero.
type Chart struct {
	ID        string                  `json:"id"`
	Name      string                  `json:"name"`
	Countries []string                `json:"countries"`
	Default   bool                    `json:"default"`
	Language  string                  `json:"language"`
	Pattern   string                  `json:"pattern"`
	Income    string                  `json:"income"`
	Accounts  map[string]ChartAccount `json:"accounts"`
	// Expenses is the account of each expense role (ExpenseRoles); none keeps the catalogue's own (KMU) numbers.
	Expenses map[string]string `json:"expenses,omitempty"`
	// Verify names the roles whose number is a documented fallback still to be confirmed ("all": every role,
	// "expenses": the expense accounts).
	Verify  []string `json:"verify,omitempty"`
	pattern *regexp.Regexp
}

const (
	// LegacyChart is the chart of settings saved before charts existed: every default was the Swiss KMU's.
	LegacyChart  = "ch-kmu"
	GenericChart = "generic"
)

//go:embed charts.json
var chartsJSON []byte

// ExpenseRole is a kind of expense of the category catalogue: the heading its categories are listed under (Group) and
// the catalogue entries (store.CategoryPresets keys) it covers.
type ExpenseRole struct {
	Group   string   `json:"group"`
	Presets []string `json:"presets"`
}

var charts, ExpenseRoles = loadCharts()

func loadCharts() ([]Chart, map[string]ExpenseRole) {
	var f struct {
		Charts       []Chart
		ExpenseRoles map[string]ExpenseRole `json:"expense_roles"`
	}
	if err := json.Unmarshal(chartsJSON, &f); err != nil {
		panic("ledgercalc: charts.json: " + err.Error())
	}
	for i := range f.Charts {
		f.Charts[i].pattern = regexp.MustCompile(f.Charts[i].Pattern)
	}
	return f.Charts, f.ExpenseRoles
}

// expenseRole is the role of a catalogue entry, "" for none.
func expenseRole(preset string) string {
	for role, r := range ExpenseRoles {
		if slices.Contains(r.Presets, preset) {
			return role
		}
	}
	return ""
}

// ExpenseGroup is the heading a catalogue entry's category is listed under, "" for none.
func ExpenseGroup(preset string) string { return ExpenseRoles[expenseRole(preset)].Group }

// ExpenseAccount is the chart's account for a catalogue entry: its role's expense account, else the chart's account of
// that role (wages, social security), else its expense account "other"; "" when the chart keeps the catalogue's own.
func (c Chart) ExpenseAccount(preset string) string {
	if len(c.Expenses) == 0 {
		return ""
	}
	role := expenseRole(preset)
	if code, ok := c.Expenses[role]; ok {
		return code
	}
	if a, ok := c.Accounts[role]; ok {
		return a.Code
	}
	return c.Expenses["other"]
}

// Charts lists every chart in the order of charts.json.
func Charts() []Chart { return slices.Clone(charts) }

// FindChart is the chart with that id.
func FindChart(id string) (Chart, bool) {
	i := slices.IndexFunc(charts, func(c Chart) bool { return c.ID == id })
	if i < 0 {
		return Chart{}, false
	}
	return charts[i], true
}

// ChartFor is the chart saved settings name: none is the legacy KMU chart, an unknown one the generic chart.
func ChartFor(id string) Chart {
	if id == "" {
		id = LegacyChart
	}
	if c, ok := FindChart(id); ok {
		return c
	}
	c, _ := FindChart(GenericChart)
	return c
}

// CountryChart is a seller country's default chart, else the generic one.
func CountryChart(country string) Chart {
	for _, c := range charts {
		if c.Default && slices.Contains(c.Countries, country) {
			return c
		}
	}
	return ChartFor(GenericChart)
}

// Valid tells whether code is an account number of this chart's format.
func (c Chart) Valid(code string) bool { return c.pattern.MatchString(code) }

// AccountName is the chart's name of one of its role accounts, or "" for any other code.
func (c Chart) AccountName(code string) string {
	for _, role := range Roles {
		if a := c.Accounts[role]; a.Code == code {
			return a.Name
		}
	}
	return ""
}

// Ledger is the chart's posting accounts: every bank method on its bank account, cash on its cash account.
func (c Chart) Ledger() Accounts {
	code := func(role string) string { return c.Accounts[role].Code }
	bank := code("bank")
	return Accounts{
		Chart:            c.ID,
		Receivables:      code("receivables"),
		Revenue:          code("revenue"),
		OutputVAT:        code("output_vat"),
		Rounding:         code("rounding"),
		Payables:         code("payables"),
		MemberPayable:    code("member_payable"),
		InputVATMaterial: code("input_vat_material"),
		InputVATOther:    code("input_vat_other"),
		Bank: map[string]string{
			"bank_transfer": bank,
			"card":          bank,
			"twint":         bank,
			"other":         bank,
			"cash":          code("cash"),
		},
	}
}

// Payroll is the chart's payroll accounts; net pay is paid from its bank account.
func (c Chart) Payroll() PayrollAccounts {
	code := func(role string) string { return c.Accounts[role].Code }
	return PayrollAccounts{Salary: code("salary"), EmployerCosts: code("employer_costs"), NetPayable: code("net_payable"),
		DeductionsPayable: code("deductions_payable"), Bank: code("bank")}
}

// isIncomeStatement: an account whose result moves into retained earnings at the start of each year.
func (c Chart) isIncomeStatement(code string) bool {
	return code != "" && slices.Contains([]byte(c.Income), code[0])
}
