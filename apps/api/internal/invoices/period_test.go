package invoices

import (
	"net/http"
	"testing"
	"time"

	"helvetly.com/api/internal/store"
)

func TestPeriod(t *testing.T) {
	for _, tc := range []struct {
		name, today string
		want        [4]string
	}{
		{"this_month", "2026-11-10", [4]string{"2026-11-01", "2026-11-10", "2026-10-01", "2026-10-10"}},
		{"this_month", "2026-03-31", [4]string{"2026-03-01", "2026-03-31", "2026-02-01", "2026-02-28"}},
		{"this_month", "2028-03-30", [4]string{"2028-03-01", "2028-03-30", "2028-02-01", "2028-02-29"}},
		{"this_month", "2026-01-31", [4]string{"2026-01-01", "2026-01-31", "2025-12-01", "2025-12-31"}},
		{"this_month", "2026-05-31", [4]string{"2026-05-01", "2026-05-31", "2026-04-01", "2026-04-30"}},
		{"last_month", "2026-01-15", [4]string{"2025-12-01", "2025-12-31", "2025-11-01", "2025-11-30"}},
		{"last_month", "2026-03-31", [4]string{"2026-02-01", "2026-02-28", "2026-01-01", "2026-01-31"}},
		{"this_quarter", "2026-11-10", [4]string{"2026-10-01", "2026-11-10", "2026-07-01", "2026-08-10"}},
		{"this_quarter", "2026-05-31", [4]string{"2026-04-01", "2026-05-31", "2026-01-01", "2026-02-28"}},
		{"this_quarter", "2026-02-28", [4]string{"2026-01-01", "2026-02-28", "2025-10-01", "2025-11-28"}},
		{"this_year", "2026-11-10", [4]string{"2026-01-01", "2026-11-10", "2025-01-01", "2025-11-10"}},
		{"this_year", "2028-02-29", [4]string{"2028-01-01", "2028-02-29", "2027-01-01", "2027-02-28"}},
		{"last_12_months", "2026-11-10", [4]string{"2025-12-01", "2026-11-10", "2024-12-01", "2025-11-10"}},
	} {
		today, _ := time.Parse(time.DateOnly, tc.today)
		from, to, prevFrom, prevTo, ok := period(tc.name, today)
		got := [4]string{from.Format(time.DateOnly), to.Format(time.DateOnly), prevFrom.Format(time.DateOnly), prevTo.Format(time.DateOnly)}
		if !ok || got != tc.want {
			t.Errorf("%s on %s = %v %v, want %v", tc.name, tc.today, got, ok, tc.want)
		}
	}
	if _, _, _, _, ok := period("next_week", time.Now()); ok {
		t.Error("an unknown period resolved")
	}
}

func TestSummaryPeriod(t *testing.T) {
	e := newEnv(t)
	b, client := e.ready()
	paid := e.issued(b, client, nil) // 216.20, paid today
	e.invoice(b, "POST", path(paid.ID, "mark-paid"), map[string]any{}, http.StatusOK)
	e.issued(b, client, nil) // 216.20, still open

	var plain struct{ Data store.InvoiceSummary }
	e.do(b, "GET", "/api/v1/invoices/summary", nil, http.StatusOK, &plain)
	if plain.Data.Period != nil {
		t.Fatalf("period without asking: %+v", plain.Data.Period)
	}
	for _, tc := range []struct {
		name       string
		paid       store.Money
		count      int
		collection float64
		avgDays    bool
	}{
		{"this_month", 21620, 1, 0.5, true},
		{"this_year", 21620, 1, 0.5, true},
		{"last_month", 0, 0, -1, false},
	} {
		var got struct{ Data store.InvoiceSummary }
		e.do(b, "GET", "/api/v1/invoices/summary?period="+tc.name, nil, http.StatusOK, &got)
		p := got.Data.Period
		if p == nil || p.Name != tc.name || p.Paid.Amount != tc.paid || p.Paid.Count != tc.count || p.PaidPrevious.Amount != 0 {
			t.Fatalf("%s: %+v", tc.name, p)
		}
		if (p.AvgDaysToPay != nil) != tc.avgDays || (tc.avgDays && *p.AvgDaysToPay != 0) {
			t.Errorf("%s: avg days %v", tc.name, p.AvgDaysToPay)
		}
		if tc.collection < 0 && p.CollectionRate != nil || tc.collection >= 0 && (p.CollectionRate == nil || *p.CollectionRate != tc.collection) {
			t.Errorf("%s: collection rate %v, want %v", tc.name, p.CollectionRate, tc.collection)
		}
	}
	e.fails(b, "GET", "/api/v1/invoices/summary?period=forever", nil, http.StatusBadRequest, "invalid_request")
}

// The summary compares to the same date and counts the oldest overdue day in the workspace's zone: at 00:30 on
// 15 April in Zurich (still the 14th in UTC), March to date is 1 to 15 March and last year to date ends on
// 15 April 2025.
func TestSummaryToDate(t *testing.T) {
	e := newEnv(t)
	e.svc.SetNow(func() time.Time { return time.Date(2026, 4, 14, 22, 30, 0, 0, time.UTC) })
	b, client := e.ready()
	paidOn := func(issue, on string) {
		inv := e.issued(b, client, map[string]any{"issue_date": issue, "due_date": issue})
		e.invoice(b, "POST", path(inv.ID, "mark-paid"), map[string]any{"paid_on": on}, http.StatusOK)
	}
	paidOn("2025-04-01", "2025-04-10")                                                        // last year to date
	paidOn("2025-04-01", "2025-04-20")                                                        // after the same date last year
	paidOn("2026-03-01", "2026-03-10")                                                        // March to date
	paidOn("2026-03-01", "2026-03-20")                                                        // after the same date in March
	paidOn("2026-04-01", "2026-04-02")                                                        // this month
	e.issued(b, client, map[string]any{"issue_date": "2026-03-10", "due_date": "2026-03-16"}) // 30 days late
	e.issued(b, client, map[string]any{"issue_date": "2026-04-01", "due_date": "2026-04-05"}) // 10 days late

	var got struct{ Data store.InvoiceSummary }
	e.do(b, "GET", "/api/v1/invoices/summary?period=this_month", nil, http.StatusOK, &got)
	s, p := got.Data, got.Data.Period
	if p.From != "2026-04-01" || p.To != "2026-04-15" {
		t.Fatalf("period %s to %s", p.From, p.To)
	}
	if p.Paid.Amount != 21620 || p.PaidPrevious.Amount != 21620 {
		t.Errorf("paid %v, previous to date %v, want 216.20 each", p.Paid.Amount, p.PaidPrevious.Amount)
	}
	if p.Invoiced.Amount != 43240 || p.Invoiced.Count != 2 || p.InvoicedPrevious.Amount != 64860 {
		t.Errorf("invoiced %+v, previous to date %v, want 432.40 (2) and 648.60", p.Invoiced, p.InvoicedPrevious.Amount)
	}
	if s.CollectedThisYear.Amount != 64860 || s.CollectedThisYear.Count != 3 || s.CollectedLastYear.Amount != 21620 {
		t.Errorf("collected %+v, last year to date %v, want 648.60 (3) and 216.20", s.CollectedThisYear, s.CollectedLastYear.Amount)
	}
	if s.Overdue.Count != 2 || s.Overdue.OldestDays == nil || *s.Overdue.OldestDays != 30 {
		t.Errorf("overdue %d, oldest %v days late, want 2 and 30", s.Overdue.Count, s.Overdue.OldestDays)
	}
}

// With instalments the oldest unpaid instalment past due counts, not the invoice's first one once it is paid.
func TestSummaryOldestOverdueInstalment(t *testing.T) {
	e := newEnv(t)
	e.svc.SetNow(func() time.Time { return time.Date(2026, 6, 15, 10, 0, 0, 0, time.UTC) })
	b, client := e.ready()
	var got struct{ Data store.InvoiceSummary }
	e.do(b, "GET", "/api/v1/invoices/summary", nil, http.StatusOK, &got)
	if got.Data.Overdue.OldestDays != nil {
		t.Fatalf("nothing overdue, oldest %v days late", *got.Data.Overdue.OldestDays)
	}
	inv := e.draft1081(b, client, map[string]any{"issue_date": "2026-03-01",
		"instalments": map[string]any{"count": 3, "interval": "monthly", "first_due_date": "2026-04-01"}})
	inv = e.sched(b, "POST", path(inv.ID, "issue"), nil, http.StatusOK)
	first := inv.Instalments.Items[0].Amount
	e.do(b, "POST", path(inv.ID, "payments"), map[string]any{"amount": first, "paid_on": "2026-04-01", "method": "cash"}, http.StatusCreated, nil)
	e.do(b, "GET", "/api/v1/invoices/summary", nil, http.StatusOK, &got)
	if got.Data.Overdue.OldestDays == nil || *got.Data.Overdue.OldestDays != 45 { // 1 May
		t.Errorf("oldest %v days late, want 45", got.Data.Overdue.OldestDays)
	}
}
