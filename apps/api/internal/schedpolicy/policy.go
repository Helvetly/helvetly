// Package schedpolicy holds Scheduling's pure rules: cancellation deadlines and their wording, free booking
// slots, conflicts of a session and the Swiss public holidays.
package schedpolicy

import (
	"fmt"
	"slices"
	"time"

	"helvetly.com/api/internal/recur"
)

// Clock is a wall-clock time of day; 24:00 is the end of a day.
type Clock struct{ Hour, Minute int }

// ParseClock reads "HH:MM" (00:00–24:00).
func ParseClock(s string) (Clock, error) {
	var c Clock
	if len(s) != 5 || s[2] != ':' {
		return c, fmt.Errorf("time %q is not HH:MM", s)
	}
	if _, err := fmt.Sscanf(s, "%02d:%02d", &c.Hour, &c.Minute); err != nil ||
		c.Hour > 24 || c.Minute > 59 || c.Hour == 24 && c.Minute != 0 || c.Hour < 0 || c.Minute < 0 {
		return Clock{}, fmt.Errorf("time %q is not HH:MM", s)
	}
	return c, nil
}

func (c Clock) String() string { return fmt.Sprintf("%02d:%02d", c.Hour, c.Minute) }

func (c Clock) on(d recur.Date, zone *time.Location) time.Time {
	return d.At(c.Hour, c.Minute).In(zone)
}

// DateSet is a set of civil dates, such as the workspace holidays. A nil set is empty.
type DateSet map[recur.Date]bool

func (s DateSet) Has(d recur.Date) bool { return s[d] }

// The kinds of free-cancellation deadline.
const (
	KindNotice = "notice" // a fixed time before the start
	KindCutoff = "cutoff" // a time of day on chosen weekdays, at least the notice before the start
	KindWeek   = "week"   // a weekday and time of the week before the session's (weeks start on Monday)
	KindMonth  = "month"  // a day and time of the month before the session's
)

// Rule is one free-cancellation deadline, as the API sends it and the database keeps it (jsonb). Fields a kind does
// not use stay zero.
type Rule struct {
	Kind string `json:"kind"`
	// NoticeMinutes: notice, and cutoff's "at least this long before".
	NoticeMinutes int `json:"notice_minutes"`
	// NoticeUnit is how texts word the notice: "days", "hours", or "" for days once it is several whole days.
	NoticeUnit string `json:"notice_unit"`
	// Time is "HH:MM" in the workspace zone (cutoff, week, month); week and month may say 24:00, the end of the day.
	Time string `json:"time"`
	// Days: cutoff's weekdays, ISO (1 = Monday … 7 = Sunday).
	Days []int `json:"days"`
	// Weekday: week's day of the week before, ISO.
	Weekday int `json:"weekday"`
	// Day: month's day of the month before, 1–31 (a shorter month's last day), 0 = its last day.
	Day int `json:"day"`
}

// Policy is a free-cancellation policy: the workspace's, an event type's or a series' own.
type Policy struct {
	Rule Rule `json:"rule"`
	// Weekend, when set, is the rule for sessions starting on a Saturday or Sunday in the workspace zone.
	Weekend *Rule `json:"weekend"`
	// SkipHolidays moves a cutoff, week or month deadline that falls on a holiday to the working day before.
	SkipHolidays bool `json:"skip_holidays"`
}

// RuleFor is the rule for a session starting at start: Weekend for a Saturday or Sunday in zone, else Rule.
func (p Policy) RuleFor(start time.Time, zone *time.Location) Rule {
	if d := start.In(zone).Weekday(); p.Weekend != nil && (d == time.Saturday || d == time.Sunday) {
		return *p.Weekend
	}
	return p.Rule
}

// Deadline is the last moment a cancellation of a session starting at start is on time, by the rule for its day
// (RuleFor): start − notice; with a cut-off the latest cut-off moment (a cut-off day at the cut-off time in zone)
// at or before start − notice; the chosen weekday of the week before at its time; or the chosen day of the month
// before at its time. With SkipHolidays a cut-off, week or month deadline never falls on a holiday: a cut-off takes
// the cut-off day before, a week or month deadline the day before at the same time. A request at or before the
// deadline is on time.
func Deadline(start time.Time, p Policy, holidays DateSet, zone *time.Location) time.Time {
	r := p.RuleFor(start, zone)
	off := func(d recur.Date) bool { return p.SkipHolidays && holidays.Has(d) }
	at, _ := ParseClock(r.Time) // settings validation keeps it a time
	day := recur.DateOf(start.In(zone))
	switch r.Kind {
	case KindWeek:
		monday := day.AddDays(-(int(day.Weekday()) + 6) % 7)
		return at.on(workingDay(monday.AddDays(-7+(r.Weekday+6)%7), off), zone)
	case KindMonth:
		last := recur.Date{Year: day.Year, Month: day.Month, Day: 1}.AddDays(-1)
		if r.Day > 0 && r.Day < last.Day {
			last.Day = r.Day
		}
		return at.on(workingDay(last, off), zone)
	}
	base := start.Add(-time.Duration(r.NoticeMinutes) * time.Minute)
	if r.Kind != KindCutoff {
		return base
	}
	day = recur.DateOf(base.In(zone))
	for range 366 {
		t := at.on(day, zone)
		if !t.After(base) && slices.Contains(r.Days, isoWeekday(day.Weekday())) && !off(day) {
			return t
		}
		day = day.AddDays(-1)
	}
	return base // no cut-off day in a year: settings validation keeps this from happening
}

// workingDay is d, else the nearest day before it that is not off (a year at most).
func workingDay(d recur.Date, off func(recur.Date) bool) recur.Date {
	for i := 0; i < 366 && off(d); i++ {
		d = d.AddDays(-1)
	}
	return d
}

// isoWeekday: 1 = Monday … 7 = Sunday.
func isoWeekday(d time.Weekday) int { return (int(d)+6)%7 + 1 }

// MaxNoticeMinutes is the longest notice a policy may ask: 14 days.
const MaxNoticeMinutes = 20160

// Problems is what is wrong with p, by field (prefix + "rule.time", prefix + "weekend.days", …), worded as the API
// answers; empty when p is fine.
func Problems(p Policy, prefix string) map[string]string {
	out := map[string]string{}
	rules := map[string]*Rule{"rule.": &p.Rule, "weekend.": p.Weekend}
	for at, r := range rules {
		if r == nil {
			continue
		}
		fail := func(field, msg string) { out[prefix+at+field] = msg }
		switch r.Kind {
		case KindNotice, KindCutoff:
			if r.NoticeMinutes < 0 || r.NoticeMinutes > MaxNoticeMinutes {
				fail("notice_minutes", "Enter 0 to 20160 minutes (14 days).")
			}
			if r.NoticeUnit != "" && r.NoticeUnit != "hours" && r.NoticeUnit != "days" {
				fail("notice_unit", "Choose hours or days.")
			}
		case KindWeek:
			if r.Weekday < 1 || r.Weekday > 7 {
				fail("weekday", "Choose a weekday (1 = Monday … 7 = Sunday).")
			}
		case KindMonth:
			if r.Day < 0 || r.Day > 31 {
				fail("day", "Choose a day of the month (1 to 31), or 0 for its last day.")
			}
		default:
			fail("kind", "Choose notice, cutoff, week or month.")
		}
		if r.Kind == KindCutoff {
			if c, err := ParseClock(r.Time); err != nil || c.Hour == 24 {
				fail("time", "Enter a time such as 14:00.")
			}
			days := slices.Clone(r.Days)
			slices.Sort(days)
			if len(days) == 0 || len(slices.Compact(days)) != len(r.Days) || days[0] < 1 || days[len(days)-1] > 7 {
				fail("days", "Choose the weekdays (1 = Monday … 7 = Sunday), each once.")
			}
		}
		if _, err := ParseClock(r.Time); err != nil && (r.Kind == KindWeek || r.Kind == KindMonth) {
			fail("time", "Enter a time from 00:00 to 24:00.")
		}
	}
	return out
}
