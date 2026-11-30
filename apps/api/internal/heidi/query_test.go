package heidi

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestRunQueryFiltersSortsAndTotalsEveryRecord(t *testing.T) {
	var rows []map[string]string
	for _, r := range []struct{ number, client, currency, total, issued string }{
		{"2026-001", "Alpenrose Hotels AG", "CHF", "100.10", "2026-01-05"},
		{"2026-010", "Pixel Plus", "EUR", "2500.00", "2026-03-01"},
		{"2026-011", "Pixel Plus", "EUR", "99.90", "2026-03-09"},
		{"2026-020", "Lumen Health SA", "CHF", "1000.00", "2026-04-01"},
	} {
		rows = append(rows, map[string]string{"number": r.number, "client.name": r.client, "currency": r.currency, "total": r.total, "issue_date": r.issued})
	}
	for _, tc := range []struct {
		name  string
		query recordQuery
		want  []string
	}{
		{"prefix", recordQuery{Source: "invoices", Where: []queryCondition{{"number", "prefix", "2026-01"}}}, []string{`"matched":2`, "2026-010", "2026-011"}},
		{"client starts with p, any case", recordQuery{Source: "invoices", Where: []queryCondition{{"client.name", "prefix", "p"}}}, []string{`"matched":2`}},
		{"amount over 100 is numeric", recordQuery{Source: "invoices", Where: []queryCondition{{"total", "gt", "100"}}}, []string{`"matched":3`}},
		{"date range", recordQuery{Source: "invoices", Where: []queryCondition{{"issue_date", "ge", "2026-03-01"}, {"issue_date", "lt", "2026-04-01"}}}, []string{`"matched":2`}},
		{"top 1 by total", recordQuery{Source: "invoices", Sort: "total", Desc: true, Limit: 1}, []string{`"number":"2026-010"`, `"rows_complete":false`}},
		{"sum per currency, exact", recordQuery{Source: "invoices", GroupBy: "currency", Aggregate: "sum", Of: "total"}, []string{`"sum_total":"1100.10"`, `"sum_total":"2599.90"`}},
		{"average", recordQuery{Source: "invoices", Aggregate: "avg", Of: "total"}, []string{`"avg_total":"925.00"`}},
	} {
		raw, err := runQuery(tc.query, rows)
		if err != nil {
			t.Fatal(tc.name, err)
		}
		for _, want := range tc.want {
			if !strings.Contains(string(raw), want) {
				t.Errorf("%s: missing %s in %s", tc.name, want, raw)
			}
		}
	}
	if _, err := runQuery(recordQuery{Source: "invoices", Sort: "amount"}, rows); err == nil || !strings.Contains(err.Error(), "fields: ") || !strings.Contains(err.Error(), "currency") {
		t.Errorf("unknown field: %v", err)
	}
}

func TestFlattenKeepsOnlyBusinessFields(t *testing.T) {
	row := map[string]string{}
	var v map[string]any
	_ = json.Unmarshal([]byte(`{"number":"1","client":{"name":"Mika","iban":"secret"},"tags":["a","b"],"private_key":"secret"}`), &v)
	flatten("", v, row)
	if row["client.name"] != "Mika" || row["tags"] != "a, b" || strings.Contains(strings.Join(func() (s []string) {
		for k, x := range row {
			s = append(s, k+x)
		}
		return
	}(), ""), "secret") {
		t.Fatal(row)
	}
}

func TestNoMatchShowsTheValuesPresent(t *testing.T) {
	rows := []map[string]string{{"name": "Wisła Craft", "country": "PL"}, {"name": "Alpenrose", "country": "CH"}}
	raw, err := runQuery(recordQuery{Source: "clients", Where: []queryCondition{{"country", "eq", "Poland"}}}, rows)
	if err != nil || !strings.Contains(string(raw), `"values_present":{"country":["CH","PL"]}`) {
		t.Fatal(string(raw), err)
	}
}

func TestGroupByMonthOfADate(t *testing.T) {
	rows := []map[string]string{{"issue_date": "2026-01-05", "total": "10.00", "currency": "CHF"}, {"issue_date": "2026-01-20", "total": "5.50", "currency": "CHF"}, {"issue_date": "2026-03-01", "total": "1.00", "currency": "CHF"}}
	raw, err := runQuery(recordQuery{Source: "invoices", GroupBy: "issue_date:month", Aggregate: "sum", Of: "total"}, rows)
	if err != nil || !strings.Contains(string(raw), `"issue_date:month":"2026-01","sum_total":"15.50"`) {
		t.Fatal(string(raw), err)
	}
}

func TestATranslatedNameFindsCandidates(t *testing.T) {
	rows := []map[string]string{{"name": "Product photography", "unit_price": "1400.00"}, {"name": "UX / UI design", "unit_price": "160.00"}}
	raw, err := runQuery(recordQuery{Source: "products", Where: []queryCondition{{"name", "contains", "fotografia produktowa"}}}, rows)
	if err != nil || !strings.Contains(string(raw), `"candidates":[`) || !strings.Contains(string(raw), "Product photography") {
		t.Fatal(string(raw), err)
	}
}
