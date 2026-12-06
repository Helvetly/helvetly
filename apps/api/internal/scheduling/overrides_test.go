package scheduling

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/schedpolicy"
	"helvetly.com/api/internal/store"
)

func TestOverrideProblems(t *testing.T) {
	s := func(v string) *string { return &v }
	off := func(day string) store.SchedOverride { return store.SchedOverride{Day: day} }
	win := func(day, start, end string) store.SchedOverride {
		return store.SchedOverride{Day: day, Start: s(start), End: s(end)}
	}
	for _, c := range []struct {
		name string
		in   []store.SchedOverride
		want string // the problems joined by "|", "" for none
	}{
		{"a day off", []store.SchedOverride{off("2026-12-24")}, ""},
		{"a range of days off", []store.SchedOverride{off("2026-12-22"), off("2026-12-23"), off("2026-12-24")}, "||"},
		{"two windows on one date", []store.SchedOverride{win("2026-12-21", "08:00", "10:00"), win("2026-12-21", "14:00", "16:00")}, "|"},
		{"windows touching", []store.SchedOverride{win("2026-12-21", "08:00", "10:00"), win("2026-12-21", "10:00", "12:00")}, "|"},
		{"overlapping windows", []store.SchedOverride{win("2026-12-21", "08:00", "11:00"), win("2026-12-21", "10:00", "12:00")},
			"Windows of the same date may not overlap.|Windows of the same date may not overlap."},
		{"a day off beside a window", []store.SchedOverride{off("2026-12-21"), win("2026-12-21", "08:00", "10:00")},
			"A day off is the only entry of its date.|A day off is the only entry of its date."},
		{"a day off twice", []store.SchedOverride{off("2026-12-21"), off("2026-12-21")},
			"A day off is the only entry of its date.|A day off is the only entry of its date."},
		{"start after end", []store.SchedOverride{win("2026-12-21", "12:00", "10:00")}, "Enter a start before the end (HH:MM), or neither for the day off."},
		{"a start alone", []store.SchedOverride{{Day: "2026-12-21", Start: s("10:00")}}, "Enter a start before the end (HH:MM), or neither for the day off."},
		{"not a date", []store.SchedOverride{off("2026-13-01")}, "Enter a date (YYYY-MM-DD)."},
		{"a note of 100 characters", []store.SchedOverride{{Day: "2026-12-21", Note: s(strings.Repeat("ü", 100))}}, ""},
		{"a note too long", []store.SchedOverride{{Day: "2026-12-21", Note: s(strings.Repeat("a", 101))}}, "Use at most 100 characters."},
	} {
		t.Run(c.name, func(t *testing.T) {
			if got := strings.Join(overrideProblems(c.in), "|"); got != c.want {
				t.Fatalf("overrideProblems = %q, want %q", got, c.want)
			}
		})
	}
}

// An exception's note is saved trimmed, a blank one as none, and read back with its day; a long one is refused.
func TestOverrideNote(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	put := func(notes []any, want int) {
		overrides := []map[string]any{}
		for i, note := range notes {
			overrides = append(overrides, map[string]any{"date": fmt.Sprintf("2026-12-2%d", i+1), "note": note})
		}
		e.do(b, "PUT", "/api/v1/scheduling/hosts/me", map[string]any{"weekly": []any{}, "overrides": overrides}, want, nil)
	}
	put([]any{"  Vacation ", "   ", nil}, 200)
	var got struct {
		Data struct{ Overrides []store.SchedOverride }
	}
	e.do(b, "GET", "/api/v1/scheduling/hosts/me", nil, 200, &got)
	notes := []string{}
	for _, o := range got.Data.Overrides {
		note := "<nil>"
		if o.Note != nil {
			note = *o.Note
		}
		notes = append(notes, o.Day+"="+note)
	}
	if s := strings.Join(notes, " "); s != "2026-12-21=Vacation 2026-12-22=<nil> 2026-12-23=<nil>" {
		t.Fatalf("notes = %s", s)
	}
	put([]any{strings.Repeat("a", 101)}, 422)
}

// A range saved as one override per day (here 22 Dec – 4 Jan off, 21 Dec in two windows) is honoured on its first
// and last day and inside, and not outside it.
func TestOverrideRangeHours(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	weekly := []map[string]any{}
	for d := 1; d <= 5; d++ {
		weekly = append(weekly, map[string]any{"day": d, "start": "09:00", "end": "17:00"})
	}
	overrides := []map[string]any{
		{"date": "2026-12-21", "start": "08:00", "end": "10:00"},
		{"date": "2026-12-21", "start": "14:00", "end": "16:00"},
	}
	for d := time.Date(2026, 12, 22, 0, 0, 0, 0, time.UTC); !d.After(time.Date(2027, 1, 4, 0, 0, 0, 0, time.UTC)); d = d.AddDate(0, 0, 1) {
		overrides = append(overrides, map[string]any{"date": d.Format(time.DateOnly), "start": nil, "end": nil})
	}
	e.do(b, "PUT", "/api/v1/scheduling/hosts/me", map[string]any{"weekly": weekly, "overrides": overrides}, 200, nil)

	ws, err := e.st.Q.AdmissionWorkspace(context.Background(), b.workspace)
	if err != nil {
		t.Fatal(err)
	}
	hours, _, err := hostHours(context.Background(), e.st.Q, ws, b.user)
	if err != nil {
		t.Fatal(err)
	}
	zurich, _ := time.LoadLocation("Europe/Zurich")
	for _, c := range []struct {
		name, day string
		want      string
	}{
		{"the day before: two windows", "2026-12-21", "08:00 09:00 14:00 15:00"},
		{"the first day off", "2026-12-22", ""},
		{"inside the range", "2026-12-30", ""},
		{"the last day off", "2027-01-04", ""},
		{"the day after: weekly hours", "2027-01-05", "09:00 10:00 11:00 12:00 13:00 14:00 15:00 16:00"},
	} {
		t.Run(c.name, func(t *testing.T) {
			from, _ := time.ParseInLocation(time.DateOnly, c.day, zurich)
			slots := schedpolicy.Slots(schedpolicy.SlotQuery{Hours: hours, Duration: time.Hour,
				Now: from.AddDate(0, 0, -1), Horizon: 400 * 24 * time.Hour, From: from, To: from.AddDate(0, 0, 1)})
			var got []string
			for _, s := range slots {
				got = append(got, s.In(zurich).Format("15:04"))
			}
			if s := strings.Join(got, " "); s != c.want {
				t.Fatalf("slots on %s = %q, want %q", c.day, s, c.want)
			}
			inside := schedpolicy.Conflicts(schedpolicy.Candidate{Start: from.Add(9 * time.Hour), End: from.Add(10 * time.Hour)},
				nil, nil, hours, nil)
			if off := len(inside) > 0; off != (c.want == "") {
				t.Fatalf("09:00 on %s outside hours = %v", c.day, off)
			}
		})
	}
}
