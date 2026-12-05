package scheduling

import (
	"context"
	"slices"
	"testing"
	"time"

	"helvetly.com/api/internal/store"
)

func TestPublicHolidaysToFill(t *testing.T) {
	year := func(y int) *int { return &y }
	days := func(list []store.SchedHoliday) []string {
		out := make([]string, len(list))
		for i, d := range list {
			out[i] = d.Day
		}
		return out
	}
	tests := []struct {
		name     string
		saved    []store.SchedHoliday
		filled   *int
		has, not []string
	}{
		{name: "never filled: every year", has: []string{"2026-08-01", "2027-08-01", "2027-12-25"}},
		{name: "never filled: a year with one of its public holidays was the owner's",
			saved: []store.SchedHoliday{{Day: "2027-08-01", Name: "Bundesfeier"}},
			has:   []string{"2026-08-01"}, not: []string{"2027-08-01", "2027-12-25"}},
		{name: "never filled: a day of the owner's own does not count",
			saved: []store.SchedHoliday{{Day: "2027-07-20", Name: "Closed"}},
			has:   []string{"2026-12-25", "2027-12-25"}, not: []string{"2027-07-20"}},
		{name: "filled through 2026: only 2027, and not over a saved day",
			saved:  []store.SchedHoliday{{Day: "2027-12-25", Name: "Weihnachten"}},
			filled: year(2026), has: []string{"2027-08-01"}, not: []string{"2026-08-01", "2027-12-25"}},
		{name: "filled through the last year: nothing", filled: year(2027), not: []string{"2026-08-01", "2027-08-01"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := publicHolidaysToFill(tt.saved, "ZH", "en", tt.filled, 2026, 2027)
			if err != nil {
				t.Fatal(err)
			}
			for _, d := range tt.has {
				if !slices.Contains(days(got), d) {
					t.Errorf("missing %s in %v", d, days(got))
				}
			}
			for _, d := range tt.not {
				if slices.Contains(days(got), d) {
					t.Errorf("unexpected %s in %v", d, days(got))
				}
			}
		})
	}
}

func TestPublicHolidaysFillEachYearOnce(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	const path = "/api/v1/scheduling/holidays"
	var response struct {
		Data struct {
			Days []store.SchedHoliday `json:"days"`
		}
	}
	get := func() []store.SchedHoliday {
		t.Helper()
		e.do(b, "GET", path, nil, 200, &response)
		return response.Data.Days
	}
	has := func(list []store.SchedHoliday, day string) bool {
		return slices.ContainsFunc(list, func(h store.SchedHoliday) bool { return h.Day == day })
	}
	// No canton and no Swiss address: nothing is added.
	if days := get(); len(days) != 0 {
		t.Fatalf("a workspace without a canton got %v", days)
	}
	// A Swiss company that never touched its holidays gets none either.
	settings := map[string]store.Party{"seller": {Country: "CH", Zip: "8001", City: "Zürich"}}
	if err := e.st.PutInvoiceSettings(context.Background(), b.workspace, settings, fixedNow); err != nil {
		t.Fatal(err)
	}
	if days := get(); len(days) != 0 {
		t.Fatalf("an untouched Swiss workspace got %v", days)
	}
	// Choosing the canton adds this year's and next year's public holidays (the horizon reaches 2027).
	e.do(b, "PUT", path, map[string]string{"canton": "ZH"}, 200, &response)
	days := response.Data.Days
	for _, d := range []string{"2026-12-25", "2026-12-26", "2027-01-01", "2027-01-02", "2027-08-01", "2027-12-26"} {
		if !has(days, d) {
			t.Fatalf("missing %s in %v", d, days)
		}
	}
	if has(days, "2028-01-01") {
		t.Fatalf("filled beyond the horizon: %v", days)
	}
	// The owner removes one; it stays removed.
	kept := slices.DeleteFunc(slices.Clone(days), func(h store.SchedHoliday) bool { return h.Day == "2027-12-26" })
	e.do(b, "PUT", path, map[string]any{"days": kept}, 200, nil)
	if days := get(); has(days, "2027-12-26") || len(days) != len(kept) {
		t.Fatalf("a removed holiday came back: %v", days)
	}
	// Next year the horizon reaches 2028: its holidays come, the removed 2027 one does not.
	e.at(time.Date(2027, 1, 10, 9, 0, 0, 0, time.UTC))
	days = get()
	if !has(days, "2028-08-01") || has(days, "2027-12-26") {
		t.Fatalf("next year's fill: %v", days)
	}
	if again := get(); len(again) != len(days) {
		t.Fatalf("a second read added more: %d then %d", len(days), len(again))
	}
}
