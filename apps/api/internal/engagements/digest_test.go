package engagements

import (
	"context"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/mail/mailtest"
	"helvetly.com/api/internal/store"
)

// keySource is a digest source whose lines (keys) the test sets day by day.
type keySource struct {
	ws   store.Workspace
	keys []string
}

func (k *keySource) DigestWorkspaces(context.Context, time.Time) ([]store.Workspace, error) {
	if len(k.keys) == 0 {
		return nil, nil
	}
	return []store.Workspace{k.ws}, nil
}

func (k *keySource) DigestSection(context.Context, store.Workspace, time.Time) (string, []DigestLine, error) {
	lines := make([]DigestLine, len(k.keys))
	for i, key := range k.keys {
		lines[i] = DigestLine{Key: key, Text: "Line " + key, Path: "/invoices?id=" + key}
	}
	return "Instalments", lines, nil
}

func civilDay(s string) time.Time {
	d, err := time.Parse(time.DateOnly, s)
	if err != nil {
		panic(err)
	}
	return d
}

func TestRoundupDay(t *testing.T) {
	cases := []struct {
		frequency string
		weekday   int
		day, want string
	}{
		{"daily", 1, "2026-11-18", "2026-11-18"},
		{"weekly", 1, "2026-11-16", "2026-11-16"}, // a Monday
		{"weekly", 1, "2026-11-18", "2026-11-16"},
		{"weekly", 1, "2026-11-22", "2026-11-16"},
		{"weekly", 5, "2026-11-16", "2026-11-13"},
		{"weekly", 0, "2026-11-21", "2026-11-15"},
		{"weekly", 1, "2027-01-01", "2026-12-28"}, // across the year
		{"biweekly", 1, "2026-11-16", "2026-11-09"},
		{"biweekly", 1, "2026-11-22", "2026-11-09"},
		{"biweekly", 1, "2026-11-23", "2026-11-23"},
		{"biweekly", 1, "2026-12-06", "2026-11-23"},
		{"biweekly", 1, "2026-12-07", "2026-12-07"},
		{"biweekly", 0, "2026-11-22", "2026-11-15"},
		{"biweekly", 0, "2026-11-29", "2026-11-29"},
		{"monthly", 1, "2026-11-30", "2026-11-01"},
		{"monthly", 1, "2026-12-01", "2026-12-01"},
		{"monthly", 1, "2027-01-15", "2027-01-01"},
	}
	for _, c := range cases {
		s := store.EngagementSettings{Digest: true, DigestFrequency: c.frequency, DigestWeekday: c.weekday}
		if got := roundupDay(s, civilDay(c.day)).Format(time.DateOnly); got != c.want {
			t.Errorf("%s/%d on %s: %s, want %s", c.frequency, c.weekday, c.day, got, c.want)
		}
	}
}

func TestRoundupDue(t *testing.T) {
	weekly := store.EngagementSettings{Digest: true, DigestFrequency: "weekly", DigestWeekday: 1}
	cases := []struct {
		name, day, last string
		want            bool
	}{
		{"never had one", "2026-11-18", "", true},
		{"its day", "2026-11-16", "2026-11-09", true},
		{"sent on its day", "2026-11-18", "2026-11-16", false},
		{"missed day catches up", "2026-11-18", "2026-11-12", true},
		{"sent off schedule after its day", "2026-11-20", "2026-11-17", false},
	}
	for _, c := range cases {
		var last time.Time
		if c.last != "" {
			last = civilDay(c.last)
		}
		if got := roundupDue(weekly, civilDay(c.day), last); got != c.want {
			t.Errorf("%s: %v, want %v", c.name, got, c.want)
		}
	}
}

func TestNewLines(t *testing.T) {
	sections := []digestSection{
		{heading: "A", lines: []DigestLine{{Key: "a1"}, {Key: "a2"}}},
		{heading: "B", lines: []DigestLine{{Key: "b1"}}},
	}
	got := newLines(sections, []string{"a1", "b1"})
	if len(got) != 1 || got[0].heading != "A" || len(got[0].lines) != 1 || got[0].lines[0].Key != "a2" {
		t.Fatalf("%+v", got)
	}
	if len(sections[0].lines) != 2 {
		t.Fatal("the sections were changed")
	}
}

// Weekly (Monday 2026-11-16 is day 0): the full roundup lists every line on its day; in between only lines never
// mailed since it go out, at most one email a day.
func TestDigestRoundupAndNewLines(t *testing.T) {
	e := newEnv(t)
	m := &jobMailer{}
	e.svc.SetMailer(m, "https://app.example.com")
	src := &keySource{ws: store.Workspace{ID: e.workspace().workspace, Name: "Acme", Timezone: "Europe/Zurich"}}
	e.svc.AddDigestSource(src)
	steps := []struct {
		name        string
		day         int
		keys, later []string // later: the lines at noon, after the morning's digest
		want        string   // "roundup", "new" or "" (no email)
		lines       []string // the lines the email lists, and no other
	}{
		{"first digest is a roundup", 0, []string{"a"}, nil, "roundup", []string{"a"}},
		{"unchanged", 1, []string{"a"}, nil, "", nil},
		{"a new line alone", 2, []string{"a", "b"}, []string{"a", "b", "d"}, "new", []string{"b"}},
		{"the noon line the next day", 3, []string{"a", "b", "d"}, nil, "new", []string{"d"}},
		{"a line changes", 4, []string{"a2", "b", "d"}, nil, "new", []string{"a2"}},
		{"lines go away", 5, nil, nil, "", nil},
		{"a mailed line comes back", 6, []string{"b"}, nil, "", nil},
		{"next Monday: everything", 7, []string{"b", "c"}, nil, "roundup", []string{"b", "c"}},
		{"after the roundup, unchanged", 8, []string{"c", "b"}, nil, "", nil},
		{"a line mailed before the roundup is new again", 9, []string{"b", "c", "a"}, nil, "new", []string{"a"}},
		{"nothing on Monday", 14, nil, nil, "", nil},
		{"the missed roundup catches up", 15, []string{"b"}, nil, "roundup", []string{"b"}},
		{"then quiet", 16, []string{"b"}, nil, "", nil},
	}
	all := []string{"a", "a2", "b", "c", "d"}
	for _, s := range steps {
		before := m.count()
		src.keys = s.keys
		e.svc.sendDigests(context.Background(), zurich("07:05").AddDate(0, 0, s.day))
		if s.later != nil {
			src.keys = s.later
		}
		e.svc.sendDigests(context.Background(), zurich("12:05").AddDate(0, 0, s.day)) // never twice a day
		sent := m.count() - before
		if s.want == "" {
			if sent != 0 {
				t.Fatalf("%s: %d mails, want none", s.name, sent)
			}
			continue
		}
		if sent != 1 {
			t.Fatalf("%s: %d mails, want one", s.name, sent)
		}
		last := m.msgs[len(m.msgs)-1]
		title, subject := "Your workspace roundup", "Workspace roundup: "
		if s.want == "new" {
			title, subject = "New since your last roundup", "New since your last roundup: "
		}
		if !strings.Contains(last.HTML, title) || !strings.HasPrefix(last.Subject, subject) {
			t.Fatalf("%s: not a %s: %s", s.name, s.want, last.Subject)
		}
		for _, k := range all {
			listed := strings.Contains(last.Text, "invoices?id="+k+"\n") || strings.HasSuffix(last.Text, "invoices?id="+k)
			if want := strings.Contains(" "+strings.Join(s.lines, " ")+" ", " "+k+" "); listed != want {
				t.Fatalf("%s: line %s listed %v, want %v\n%s", s.name, k, listed, want, last.Text)
			}
		}
	}
}

// Engagement notices are new lines: they send the new-items email with only themselves, never the unchanged lines.
func TestDigestNoticesAreNewLines(t *testing.T) {
	e := newEnv(t)
	m := &jobMailer{}
	e.svc.SetMailer(m, "https://app.example.com")
	b := e.workspace()
	src := &keySource{ws: store.Workspace{ID: b.workspace, Name: "Acme", Timezone: "Europe/Zurich"}, keys: []string{"due:inv_a:1"}}
	e.svc.AddDigestSource(src)
	e.svc.sendDigests(context.Background(), zurich("07:05")) // Monday: the roundup
	e.endingSoon(b)
	e.tick(zurich("07:05").AddDate(0, 0, 1))
	if m.count() != 2 {
		t.Fatalf("%d mails", m.count())
	}
	got := m.msgs[1]
	if !strings.HasPrefix(got.Subject, "New since your last roundup: 2 updates") || strings.Contains(got.Text, "Line due:inv_a:1") ||
		!strings.Contains(got.Text, "/engagements?id=") {
		t.Fatalf("%s\n%s", got.Subject, got.Text)
	}
}

// The schedule follows the workspace's own calendar: a monthly roundup goes out from 07:00 on the 1st in Auckland,
// while it is still the 30th in UTC.
func TestDigestMonthlyInWorkspaceZone(t *testing.T) {
	e := newEnv(t)
	m := &jobMailer{}
	e.svc.SetMailer(m, "https://app.example.com")
	b := e.workspace()
	e.do(b, "PUT", "/api/v1/engagement-settings", map[string]any{"digest": true, "digest_frequency": "monthly"}, 200, nil)
	auckland := store.Workspace{Timezone: "Pacific/Auckland"}.Location()
	src := &keySource{ws: store.Workspace{ID: b.workspace, Name: "Acme", Timezone: "Pacific/Auckland"}, keys: []string{"a"}}
	e.svc.AddDigestSource(src)
	steps := []struct {
		name string
		at   time.Time
		want int
	}{
		{"first digest", time.Date(2026, 11, 16, 7, 5, 0, 0, auckland), 1},
		{"the 30th", time.Date(2026, 11, 30, 7, 5, 0, 0, auckland), 1},
		{"the 1st before 07:00", time.Date(2026, 12, 1, 6, 55, 0, 0, auckland), 1},
		{"the 1st from 07:00 (the 30th in UTC)", time.Date(2026, 12, 1, 7, 5, 0, 0, auckland), 2},
		{"the 2nd", time.Date(2026, 12, 2, 7, 5, 0, 0, auckland), 2},
	}
	for _, s := range steps {
		e.svc.sendDigests(context.Background(), s.at)
		if m.count() != s.want {
			t.Fatalf("%s (%s): %d mails, want %d", s.name, s.at.UTC(), m.count(), s.want)
		}
	}
	if m.msgs[1].Subject != "Workspace roundup: 1 update" {
		t.Fatal(m.msgs[1].Subject)
	}
}

func TestDigestSettingsSchedule(t *testing.T) {
	e := newEnv(t)
	owner := e.workspace()
	var got struct{ Data store.EngagementSettings }
	e.do(owner, "GET", "/api/v1/engagement-settings", nil, 200, &got)
	if got.Data != (store.EngagementSettings{Digest: true, DigestFrequency: "weekly", DigestWeekday: 1}) {
		t.Fatalf("default %+v", got.Data)
	}
	for _, c := range []struct {
		body  map[string]any
		field string
	}{
		{map[string]any{"digest": true, "digest_frequency": "hourly"}, "digest_frequency"},
		{map[string]any{"digest": true, "digest_frequency": "off"}, "digest_frequency"},
		{map[string]any{"digest": true, "digest_weekday": 7}, "digest_weekday"},
		{map[string]any{"digest": true, "digest_weekday": -1}, "digest_weekday"},
	} {
		e.fails(owner, "PUT", "/api/v1/engagement-settings", c.body, 422, "validation_failed", c.field)
	}
	e.do(owner, "PUT", "/api/v1/engagement-settings", map[string]any{"digest": true, "digest_frequency": "biweekly", "digest_weekday": 4}, 200, nil)
	e.do(owner, "PUT", "/api/v1/engagement-settings", map[string]any{"digest": false}, 200, nil) // the switch alone keeps the schedule
	e.do(owner, "GET", "/api/v1/engagement-settings", nil, 200, &got)
	if got.Data != (store.EngagementSettings{Digest: false, DigestFrequency: "biweekly", DigestWeekday: 4}) {
		t.Fatalf("saved %+v", got.Data)
	}
}

func TestRoundupEmailGolden(t *testing.T) {
	notices := []store.EngagementNotice{{Kind: "ending_soon", EngagementID: "eng_1", Number: 3, Title: "Deutschkurs B2"},
		{Kind: "period_closed", EngagementID: "eng_2", Number: 4, Title: "Coaching"}}
	section := digestSection{heading: "Instalments", icon: "◷", lines: []DigestLine{
		{Key: "due:inv_a:1", Text: "2026/IN/031, instalment 1/3, Muster AG: CHF 1'200.00, due 01.12.2026", Path: "/invoices?id=inv_a"},
		{Key: "overdue:inv_b:2", Text: "Overdue: 2026/IN/027, instalment 2/2, Beispiel GmbH: CHF 450.00, due 20.11.2026", Path: "/invoices?id=inv_b"}}}
	mailtest.Golden(t, "roundup", digestMessage("en", "", "Dein Deutsch Coach", true, notices, mailtest.PublicURL, section))
	section.lines = section.lines[1:]
	mailtest.Golden(t, "roundup-new", digestMessage("en", "", "Dein Deutsch Coach", false, notices[:1], mailtest.PublicURL, section))
}
