package engagements

import (
	"context"
	"strings"
	"testing"
	"time"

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

// Unchanged lines send no digest the next day; a new or changed line does, and unchanged ones again after 7 days.
func TestDigestOnlyWithSomethingNew(t *testing.T) {
	e := newEnv(t)
	m := &jobMailer{}
	e.svc.SetMailer(m, "https://app.example.com")
	src := &keySource{ws: store.Workspace{ID: e.workspace().workspace, Name: "Acme", Timezone: "Europe/Zurich"}}
	e.svc.AddDigestSource(src)
	steps := []struct {
		name string
		day  int
		keys []string
		mail bool
	}{
		{"first digest", 0, []string{"due:inv_a:1"}, true},
		{"same lines the next day", 1, []string{"due:inv_a:1"}, false},
		{"the instalment turns overdue", 2, []string{"overdue:inv_a:1"}, true},
		{"unchanged again", 3, []string{"overdue:inv_a:1"}, false},
		{"a line goes away", 4, nil, false},
		{"a new line", 5, []string{"overdue:inv_a:1", "due:inv_b:2"}, true},
		{"a line paid, the rest unchanged", 6, []string{"due:inv_b:2"}, false},
		{"6 days unchanged", 11, []string{"due:inv_b:2"}, false},
		{"7 days unchanged: weekly reminder", 12, []string{"due:inv_b:2"}, true},
		{"unchanged after the reminder", 13, []string{"due:inv_b:2"}, false},
	}
	sent := 0
	for _, s := range steps {
		src.keys = s.keys
		e.svc.sendDigests(context.Background(), zurich("07:05").AddDate(0, 0, s.day))
		e.svc.sendDigests(context.Background(), zurich("12:05").AddDate(0, 0, s.day)) // never twice a day
		if s.mail {
			sent++
		}
		if m.count() != sent {
			t.Fatalf("%s: %d mails, want %d", s.name, m.count(), sent)
		}
		if s.mail {
			last := m.msgs[len(m.msgs)-1]
			for _, k := range s.keys { // every current line, new or not
				if !strings.Contains(last.Text, "Line "+k) {
					t.Fatalf("%s: %q missing from\n%s", s.name, k, last.Text)
				}
			}
		}
	}
}

// Engagement notices send the digest with unchanged lines.
func TestDigestNoticesSendWithUnchangedLines(t *testing.T) {
	e := newEnv(t)
	m := &jobMailer{}
	e.svc.SetMailer(m, "https://app.example.com")
	b := e.workspace()
	src := &keySource{ws: store.Workspace{ID: b.workspace, Name: "Acme", Timezone: "Europe/Zurich"}, keys: []string{"due:inv_a:1"}}
	e.svc.AddDigestSource(src)
	e.svc.sendDigests(context.Background(), zurich("07:05").AddDate(0, 0, -1))
	e.endingSoon(b)
	e.tick(zurich("07:05"))
	if m.count() != 2 || !strings.Contains(m.msgs[1].Text, "Line due:inv_a:1") || !strings.Contains(m.msgs[1].Text, "/engagements?id=") {
		t.Fatalf("%d mails", m.count())
	}
}
