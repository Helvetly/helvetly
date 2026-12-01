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
	// Verify names the roles whose number is a documented fallback still to be confirmed ("all": every role).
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

var charts = loadCharts()

func loadCharts() []Chart {
	var f struct{ Charts []Chart }
	if err := json.Unmarshal(chartsJSON, &f); err != nil {
		panic("ledgercalc: charts.json: " + err.Error())
	}
	for i := range f.Charts {
		f.Charts[i].pattern = regexp.MustCompile(f.Charts[i].Pattern)
	}
	return f.Charts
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
