package notifications

import (
	"context"
	"encoding/json"
	"maps"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/mail"
	"helvetly.com/api/internal/store"
)

// args lists a template's arguments as "name" or "name,select:a|b|other" / "name,plural", nested ones too.
func args(t *testing.T, s string) []string {
	t.Helper()
	var out []string
	for i := 0; i < len(s); i++ {
		if s[i] != '{' {
			continue
		}
		end := closing(s, i)
		if end < 0 {
			t.Fatalf("unclosed brace in %q", s)
		}
		name, rest, complex := strings.Cut(s[i+1:end], ",")
		name = strings.TrimSpace(name)
		if !complex {
			out = append(out, name)
			i = end
			continue
		}
		kind, branches, _ := strings.Cut(rest, ",")
		kind = strings.TrimSpace(kind)
		var keys []string
		for b := branches; ; {
			open := strings.IndexByte(b, '{')
			if open < 0 {
				break
			}
			close := closing(b, open)
			keys = append(keys, strings.TrimSpace(b[:open]))
			out = append(out, args(t, b[open+1:close])...)
			b = b[close+1:]
		}
		if !slices.Contains(keys, "other") {
			t.Errorf("%q: %s has no other branch", s, name)
		}
		if kind == "plural" {
			out = append(out, name+",plural")
		} else {
			slices.Sort(keys)
			out = append(out, name+","+kind+":"+strings.Join(keys, "|"))
		}
		i = end
	}
	slices.Sort(out)
	return slices.Compact(out)
}

// TestCatalogsMatch: every language has every message, with the same arguments and select cases as English.
func TestCatalogsMatch(t *testing.T) {
	en := catalogs["en"]
	for _, lang := range Languages[1:] {
		c := catalogs[lang]
		for key, s := range en {
			tr, ok := c[key]
			if !ok {
				t.Errorf("%s: no %s", lang, key)
				continue
			}
			if want, got := args(t, s), args(t, tr); !slices.Equal(want, got) {
				t.Errorf("%s %s: arguments %v, want %v", lang, key, got, want)
			}
			if strings.HasPrefix(key, "_") && strings.Contains(key, "s") && strings.Count(tr, ",") != strings.Count(s, ",") {
				t.Errorf("%s %s: %d names, want %d", lang, key, strings.Count(tr, ",")+1, strings.Count(s, ",")+1)
			}
		}
		for key := range c {
			if _, ok := en[key]; !ok {
				t.Errorf("%s: %s is not in en.json", lang, key)
			}
		}
	}
}

func TestFormat(t *testing.T) {
	for _, c := range []struct{ lang, s, want string }{
		{"en", "{n, plural, one {# file} other {# files}}", "1 file"},
		{"fr", "{n, plural, one {# fichier} other {# fichiers}}", "0 fichier"},
		{"cs", "{n, plural, one {# soubor} few {# soubory} other {# souborů}}", "3 soubory"},
		{"cs", "{n, plural, one {# soubor} few {# soubory} other {# souborů}}", "12 souborů"},
		{"de", "{n, plural, =0 {keine} one {eine Datei} other {# Dateien}}", "keine"},
		{"en", "To {client, select, none {the client} other {{client}}}.", "To the client."},
		{"en", "Paid{client, select, none {} other { from {client}}}.", "Paid from Acme."},
	} {
		p := map[string]string{"client": "", "n": "0"}
		switch c.want {
		case "1 file":
			p["n"] = "1"
		case "3 soubory":
			p["n"] = "3"
		case "12 souborů":
			p["n"] = "12"
		case "Paid from Acme.":
			p["client"] = "Acme"
		}
		if got := format(c.lang, c.s, p); got != c.want {
			t.Errorf("%s %q = %q, want %q", c.lang, c.s, got, c.want)
		}
	}
}

// full is data with every field any notification reads, so each event renders its whole template.
const full = `{"invoice_id":"inv_1","number":"RE-1","client":"Acme AG","currency":"CHF","amount":"120.00","open":"20.00",
"due_date":"2026-01-31","level":2,"position":2,"count":3,"channel":"peppol","client_id":"cli_1","client_name":"Acme AG",
"contact_name":"Ana","actor":"Bo","doc_type":"quote","doc_id":"quo_1","kind":"expenses","quote_id":"quo_1","quote_number":"Q-1",
"occurrence_id":"soc_1","title":"Coaching","starts_at":"2026-12-01T08:00:00Z","ends_at":"2026-12-01T09:00:00Z","late":true,
"late_count":2,"answer":"accepted","provider":"google","account_email":"ana@example.com","hostname":"portal.example.com",
"document_id":"doc_1","document_name":"Offer.pdf","signer":"Lea","remaining":2,"request_id":"sig_1","description":"Train",
"reimbursed_on":"2026-02-03","engagement":"Retainer","engagement_id":"eng_1","period":"2026-01-01 – 2026-01-31",
"overage":"5","unit":"h","email":"new@example.com","role":"admin","name":"Max","trial_end":"2026-03-01","plan":"Pro",
"status":"active","for":"ai_tokens","used":"9","max":"10","limit":"clients","month":"January 2026","last":"2026-06-30",
"records":12,"files":3,"path":"/expenses","batch_id":"imp_1","export_id":"zip_1","make_up":"added","make_up_pending":1,
"make_ups":[{"starts_at":"2026-12-29T08:00:00Z","ends_at":"2026-12-29T09:00:00Z"}]}`

// TestEveryEventInEveryLanguage: every event is worded in every language without a missing message or a stray brace,
// in the bell and in its email.
func TestEveryEventInEveryLanguage(t *testing.T) {
	onMissing = func(key string) { t.Errorf("no message %s", key) }
	defer func() { onMissing = func(string) {} }()
	s := &Service{publicURL: "https://app.example.com", key: make([]byte, 32)}
	for _, lang := range Languages {
		for _, ev := range Events {
			n := store.Notification{Event: ev.Name, Data: []byte(full), WorkspaceName: "Acme", Email: "a@example.com", Language: lang}
			m := render(n, readerFor(lang, time.UTC))
			for _, s := range []string{m.title, m.body, m.action} {
				if strings.ContainsAny(s, "{}#") || s == "" && m.body != "" {
					t.Errorf("%s %s: %q", lang, ev.Name, s)
				}
			}
			msg := s.message([]store.Notification{n, n})
			msg1 := s.message([]store.Notification{n})
			for _, x := range []string{msg.Subject, msg.Text, msg1.Subject, msg1.Text} {
				if strings.ContainsAny(x, "{}") {
					t.Errorf("%s %s email: %q", lang, ev.Name, x)
				}
			}
		}
	}
}

func TestRenderInGerman(t *testing.T) {
	de := readerFor("de", time.UTC)
	for _, c := range []struct{ event, data, title, body string }{
		{"import.ready", `{"batch_id":"imp_1","kind":"document","path":"/documents","records":1,"files":1}`,
			"Ihr Dokumentimport ist bereit zur Prüfung", "1 Datensatz in 1 Datei gefunden."},
		{"import.ready", `{"kind":"expenses","records":12,"files":3}`, "", "12 Datensätze in 3 Dateien gefunden."},
		{"invoice.overdue", `{"number":"RE-1","client":"Acme AG","currency":"CHF","amount":"120.00","due_date":"2026-03-31"}`,
			"Rechnung RE-1 ist überfällig", "CHF 120.00 von Acme AG noch offen, fällig am 31. März 2026."},
	} {
		m := render(store.Notification{Event: c.event, Data: []byte(c.data)}, de)
		if c.title != "" && m.title != c.title || m.body != c.body {
			t.Errorf("%s: %q / %q", c.event, m.title, m.body)
		}
	}
	if m := render(store.Notification{Event: "import.failed", Data: []byte(`{"reason":"No records were found in the files."}`)}, de); m.body !=
		catalogs["de"]["import.failed.noRecords"] {
		t.Errorf("import.failed: %q", m.body)
	}
	// A settled notification says it is done in the reader's language.
	v := view(store.Notification{ID: 1, Event: "import.ready", Data: []byte(`{"records":1,"files":1}`), ResolvedAt: new(time.Now())},
		nil, nil, de)
	if v.Resolved == nil || v.Resolved.Body == nil || *v.Resolved.Body != catalogs["de"]["done"] || v.Resolved.Title != v.Title {
		t.Fatalf("resolved %+v", v.Resolved)
	}
}

// TestOldRowsFallBack: notifications stored before their times were kept still read in another language, with the
// session's stored English time.
func TestOldRowsFallBack(t *testing.T) {
	m := render(store.Notification{Event: "scheduling.cancelled_by_client", Data: []byte(`{"client_name":"Anna","title":"Yoga",
		"when":"Fri, 4 Dec 2026, 12:00–13:00 (Europe/Zurich)","make_up":"added","make_up_dates":["Fri, 25 Dec 2026"]}`)},
		readerFor("de", time.UTC))
	if !strings.HasPrefix(m.body, "Fri, 4 Dec 2026, 12:00–13:00 (Europe/Zurich) · ") || !strings.Contains(m.body, "Fri, 25 Dec 2026") ||
		!strings.HasPrefix(m.title, "Anna ") {
		t.Fatalf("%+v", m)
	}
	// New rows word the time in the reader's language and the workspace's zone.
	zurich, _ := time.LoadLocation("Europe/Zurich")
	m = render(store.Notification{Event: "scheduling.booked", Data: []byte(`{"client_name":"Anna","title":"Yoga",
		"when":"Tue, 1 Dec 2026, 09:00–10:00 (Zurich time)","starts_at":"2026-12-01T08:00:00Z","ends_at":"2026-12-01T09:00:00Z"}`)},
		readerFor("de", zurich))
	if m.body != "Di, 1. Dez. 2026, 09:00–10:00" {
		t.Fatalf("%q", m.body)
	}
	if m := render(store.Notification{Event: "period.closed", Data: []byte(`{"month":"March 2026"}`)}, readerFor("fr", time.UTC)); !strings.HasPrefix(m.title, "mars 2026") && !strings.HasPrefix(m.title, "Mars 2026") {
		t.Fatalf("%q", m.title)
	}
}

// TestEmailInRecipientsLanguage: a notification email is written in the person's language, the footer too.
func TestEmailInRecipientsLanguage(t *testing.T) {
	s := &Service{publicURL: "https://app.example.com", key: make([]byte, 32)}
	n := store.Notification{UserID: "usr_1", Event: "invoice.paid", WorkspaceName: "Acme", Email: "a@example.com", Language: "de",
		Data: []byte(`{"invoice_id":"inv_1","number":"RE-1","client":"Berg AG","currency":"CHF","amount":"10.00"}`)}
	m := s.message([]store.Notification{n})
	body, text := mail.Render(m, mail.Brand{}, s.publicURL)
	for _, w := range []string{"Rechnung RE-1 wurde bezahlt", "</strong> von Berg AG erhalten.", catalogs["de"]["email.outcome.paid"],
		"Benachrichtigungseinstellungen", `lang="de"`} {
		if !strings.Contains(body, w) {
			t.Errorf("HTML has no %q", w)
		}
	}
	if m.Subject != "Rechnung RE-1 wurde bezahlt" || !strings.Contains(text, "CHF 10.00 von Berg AG erhalten.") || !strings.Contains(text, catalogs["de"]["action.invoice.paid"]+": https://app.example.com/invoices?id=inv_1") {
		t.Errorf("%s\n%s", m.Subject, text)
	}
	two := s.message([]store.Notification{n, n})
	if two.Subject != "2 Rechnungen wurden bezahlt" {
		t.Errorf("burst subject %q", two.Subject)
	}
	n.Language = ""
	if m := s.message([]store.Notification{n}); m.Subject != "Invoice RE-1 was paid" {
		t.Errorf("no language: %q", m.Subject)
	}
	if keys := slices.Collect(maps.Keys(catalogs)); len(keys) != len(Languages) {
		t.Errorf("catalogs %v", keys)
	}
}

// TestLanguagesEndToEnd: the bell answers in the UI's language (Accept-Language); an email goes out in the language the
// person saved (PUT /account/language), else the workspace's document language, else English.
func TestLanguagesEndToEnd(t *testing.T) {
	e := newEnv(t)
	ws := e.workspace()
	owner, admin, member := e.join(ws, "owner"), e.join(ws, "admin"), e.join(ws, "member")
	now := time.Now()
	e.svc.now = func() time.Time { return now }

	e.want(admin, "PUT", "/api/v1/account/language", map[string]string{"language": "de"}, 204)
	e.want(admin, "PUT", "/api/v1/account/language", map[string]string{"language": "pl"}, 422)
	var sess struct{ User struct{ Language *string } }
	if err := json.Unmarshal(e.want(admin, "GET", "/api/v1/session", nil, 200), &sess); err != nil || sess.User.Language == nil ||
		*sess.User.Language != "de" {
		t.Fatalf("session language %v %v", sess.User.Language, err)
	}
	e.exec(`INSERT INTO invoice_settings (workspace_id, settings, updated_at) VALUES ($1, '{"language":"fr"}', now())`, ws)

	// overdue emails start off: this person turned them on
	e.exec(`UPDATE users SET notification_prefs = '{"invoice.overdue":{"email":true,"in_app":true}}'`)
	e.notify(ws, "invoice.overdue", map[string]any{"invoice_id": "inv_1", "number": "RE-1", "client": "Muster AG", "amount": "10.00",
		"currency": "CHF", "due_date": "2026-03-31"}, store.NotifyTo{UserIDs: []string{owner.user, admin.user, member.user}},
		now.Add(-2*time.Minute))
	now = now.Add(time.Minute)
	e.svc.Tick(context.Background())
	subjects := map[string]string{}
	for _, m := range e.mail.sent {
		subjects[m.To[0]] = m.Subject
	}
	emails := map[string]string{}
	for _, b := range []*browser{owner, admin, member} {
		var email string
		if err := e.pool.QueryRow(context.Background(), `SELECT email FROM users WHERE id = $1`, b.user).Scan(&email); err != nil {
			t.Fatal(err)
		}
		emails[b.user] = email
	}
	if got := subjects[emails[admin.user]]; got != "Rechnung RE-1 ist überfällig" {
		t.Errorf("admin (de): %q", got)
	}
	if got := subjects[emails[owner.user]]; !strings.Contains(got, "RE-1") || got == "Invoice RE-1 is overdue" || strings.Contains(got, "Rechnung") {
		t.Errorf("owner (workspace fr): %q", got)
	}

	req, _ := http.NewRequest("GET", e.srv.URL+"/api/v1/notifications", nil)
	req.AddCookie(&http.Cookie{Name: "helvetly_session", Value: member.token})
	req.Header.Set("Accept-Language", "de")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var p page
	if err := json.NewDecoder(resp.Body).Decode(&p); err != nil || len(p.Data) != 1 || p.Data[0].Title != "Rechnung RE-1 ist überfällig" ||
		p.Data[0].Body == nil || !strings.Contains(*p.Data[0].Body, "fällig am 31. März 2026") {
		t.Fatalf("bell: %+v %v", p, err)
	}
	if p := e.bell(member, ""); p.Data[0].Title != "Invoice RE-1 is overdue" {
		t.Fatalf("english bell %q", p.Data[0].Title)
	}
}
