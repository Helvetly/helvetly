package invoices

import "time"

// period resolves a named reporting period on the workspace's civil date today: its dates and those of the
// period it is compared with, all inclusive. A period still running ends today and is compared with the
// preceding one up to the same date (this month so far with last month to the same day), so both cover the
// same span; an ended month is compared with the whole month before. ok is false for an unknown name.
func period(name string, today time.Time) (from, to, prevFrom, prevTo time.Time, ok bool) {
	month := time.Date(today.Year(), today.Month(), 1, 0, 0, 0, 0, time.UTC)
	day := -24 * time.Hour
	switch name {
	case "this_month":
		return month, today, month.AddDate(0, -1, 0), sameDate(today, -1), true
	case "last_month":
		last := month.AddDate(0, -1, 0)
		return last, month.Add(day), last.AddDate(0, -1, 0), last.Add(day), true
	case "this_quarter":
		quarter := month.AddDate(0, -(int(today.Month()-1) % 3), 0)
		return quarter, today, quarter.AddDate(0, -3, 0), sameDate(today, -3), true
	case "this_year":
		year := month.AddDate(0, -int(today.Month()-1), 0)
		return year, today, year.AddDate(-1, 0, 0), sameDate(today, -12), true
	case "last_12_months":
		start := month.AddDate(0, -11, 0)
		return start, today, start.AddDate(-1, 0, 0), sameDate(today, -12), true
	}
	return from, to, prevFrom, prevTo, false
}

// sameDate: today's day of the month, months away, held to that month's last day (31 March → 28 February).
func sameDate(today time.Time, months int) time.Time {
	first := time.Date(today.Year(), today.Month()+time.Month(months), 1, 0, 0, 0, 0, time.UTC)
	last := first.AddDate(0, 1, -1).Day()
	return first.AddDate(0, 0, min(today.Day(), last)-1)
}
