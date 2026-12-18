// Package mailtest renders client emails for golden tests and holds them to the HTML every mail client supports.
package mailtest

import (
	"bytes"
	"context"
	"encoding/base64"
	"flag"
	"html"
	"io"
	"mime"
	"mime/multipart"
	netmail "net/mail"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"helvetly.com/api/internal/config"
	"helvetly.com/api/internal/mail"
)

var update = flag.Bool("update", false, "rewrite the email golden files in testdata")

// Unsupported is what email HTML never uses (layout.go): style blocks, <body> CSS, external CSS, scripts, SVG, frames
// and forms, web fonts, CSS positioning, floats, flex and grid. Inline padding, borders, rounded corners, backgrounds
// over a solid colour, widths and bgcolor are allowed: Outlook for Windows ignores some of them and stays readable.
var Unsupported = regexp.MustCompile(`(?i)<style|<body|<link|<script|<svg|<iframe|<object|<embed|<form|@media|@import|@font-face|!important|` +
	`javascript:|[;"]\s*(position|float|flex[a-z-]*|grid[a-z-]*)\s*:|display:\s*(inline-)?(flex|grid)`)

// PublicURL and Brand are the fixtures every golden email is rendered with.
const PublicURL = "https://app.helvetly.example"

var Brand = mail.Brand{Name: "Dein Deutsch Coach", Workspace: "Deutschkurse Zürich", LogoPath: "/api/v1/public/email-logo/ws/logo", Address: []string{"Bahnhofstrasse 1", "8001 Zürich"},
	Phone: "+41 44 000 00 00", Email: "hallo@deutsch.example", Website: "https://www.deutsch.example/", VAT: "CHE-123.456.789", Language: "de", SentWith: true,
	ReplyTo: "hallo@deutsch.example"}

// SMTP is the sending configuration every golden email goes out with: Helvetly's own and its client address on
// Helvetly's one domain, the one DKIM signs for.
var SMTP = config.SMTP{From: "Helvetly <no-reply@helvetly.example>", ClientFrom: "Helvetly <notifications@helvetly.example>"}

// Domain is SMTP's sending domain.
const Domain = "helvetly.example"

// maxWord: a longer run of visible characters without a break (a bare URL) would make a phone scroll sideways.
const maxWord = 60

var tag = regexp.MustCompile(`<[^>]*>`)

// attr is an attribute's name in a tag: one given twice is kept once by a client, so a style or link is lost.
var attr = regexp.MustCompile(`\s([a-z-]+)=`)

// Golden renders m as the client gets it (a workspace's email as the business Brand) and compares its HTML and text with testdata/<name>.html.golden and
// .txt.golden (go test -update rewrites them). The HTML must keep to the supported set and wrap on a phone.
func Golden(t *testing.T, name string, m mail.Message) {
	t.Helper()
	GoldenWith(t, name, m, Brand)
}

// GoldenWith is Golden for the business brand.
func GoldenWith(t *testing.T, name string, m mail.Message, brand mail.Brand) {
	t.Helper()
	if m.Workspace == "" || m.Members { // Helvetly's own, as Branded passes it through
		brand = mail.Brand{}
	}
	h, text := mail.Render(m, brand, PublicURL)
	Check(t, name, h)
	if strings.Contains(text, "<p") || strings.Contains(text, "<br") || strings.Contains(text, "&amp;") {
		t.Errorf("%s: HTML in the text part:\n%s", name, text)
	}
	compare(t, filepath.Join("testdata", name+".html.golden"), h)
	compare(t, filepath.Join("testdata", name+".txt.golden"), text)
	CheckSent(t, name, Send(t, m, brand), brand)
}

// Sent is an email as a mail program reads it: headers, the text, HTML and calendar parts, attachments by name.
type Sent struct {
	Header         netmail.Header
	ContentType    string // the top part's media type
	Text, HTML     string
	Calendar       string // the text/calendar part
	CalendarMethod string // its method parameter
	Attachments    map[string][]byte
	branded        bool
	organizer      string // the message's Organizer: the calendar-reply address, if any
}

type sendFunc func(context.Context, mail.Message) error

func (f sendFunc) Send(ctx context.Context, m mail.Message) error { return f(ctx, m) }

// Send puts m through mail.Branded (as brand) and the Sender's message writer as the server does, and reads back what
// would go on the wire.
func Send(t *testing.T, m mail.Message, brand mail.Brand) Sent {
	t.Helper()
	var raw []byte
	var branded bool
	capture := sendFunc(func(_ context.Context, m mail.Message) (err error) {
		branded = m.Brand != nil
		raw, err = mail.Raw(SMTP, m, PublicURL, time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC))
		return err
	})
	b := &mail.Branded{Sender: capture, Ours: []string{"no-reply@" + Domain, "notifications@" + Domain},
		Brands: func(context.Context, string) (mail.Brand, error) { return brand, nil }}
	if err := b.Send(context.Background(), m); err != nil {
		t.Fatal(err)
	}
	s := Parse(t, raw)
	s.branded, s.organizer = branded, m.Organizer
	return s
}

// Parse reads a raw message's headers and parts (quoted-printable and base64 decoded).
func Parse(t *testing.T, raw []byte) Sent {
	t.Helper()
	msg, err := netmail.ReadMessage(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	s := Sent{Header: msg.Header, Attachments: map[string][]byte{}}
	s.ContentType, _, _ = mime.ParseMediaType(msg.Header.Get("Content-Type"))
	var walk func(ct string, body io.Reader, encoding, disposition string)
	walk = func(ct string, body io.Reader, encoding, disposition string) {
		media, params, err := mime.ParseMediaType(ct)
		if err != nil {
			t.Fatalf("content type %q: %v", ct, err)
		}
		if strings.HasPrefix(media, "multipart/") {
			r := multipart.NewReader(body, params["boundary"])
			for {
				p, err := r.NextPart()
				if err == io.EOF {
					return
				}
				if err != nil {
					t.Fatal(err)
				}
				walk(p.Header.Get("Content-Type"), p, p.Header.Get("Content-Transfer-Encoding"), p.Header.Get("Content-Disposition"))
			}
		}
		if strings.EqualFold(encoding, "base64") {
			body = base64.NewDecoder(base64.StdEncoding, body)
		}
		data, err := io.ReadAll(body)
		if err != nil {
			t.Fatal(err)
		}
		if _, dp, _ := mime.ParseMediaType(disposition); dp["filename"] != "" {
			s.Attachments[dp["filename"]] = data
			return
		}
		switch media {
		case "text/plain":
			s.Text = string(data)
		case "text/html":
			s.HTML = string(data)
		case "text/calendar":
			s.Calendar, s.CalendarMethod = string(data), params["method"]
		}
	}
	walk(msg.Header.Get("Content-Type"), msg.Body, msg.Header.Get("Content-Transfer-Encoding"), "")
	return s
}

var organizer = regexp.MustCompile(`(?m)^ORGANIZER(;[^:]*)?:(.*)$`)

// CheckSent holds a sent email to what keeps it out of junk folders: From on Helvetly's sending domain (DMARC aligns
// with DKIM), a business's email from the client address in its name with its Reply-To, the standard headers, a text
// part, and an invitation whose ORGANIZER is From (never the business's own domain, which would read as spoofed).
func CheckSent(t *testing.T, name string, s Sent, brand mail.Brand) {
	t.Helper()
	from, err := netmail.ParseAddress(s.Header.Get("From"))
	if err != nil {
		t.Fatalf("%s: From %q: %v", name, s.Header.Get("From"), err)
	}
	if !strings.HasSuffix(from.Address, "@"+Domain) {
		t.Errorf("%s: From %s is not on the sending domain %s", name, from.Address, Domain)
	}
	for _, h := range []string{"Date", "MIME-Version", "Message-ID"} {
		if s.Header.Get(h) == "" {
			t.Errorf("%s: no %s header", name, h)
		}
	}
	if id := s.Header.Get("Message-ID"); !strings.HasSuffix(id, "@"+Domain+">") {
		t.Errorf("%s: Message-ID %s is not on %s", name, id, Domain)
	}
	if strings.TrimSpace(s.Text) == "" {
		t.Errorf("%s: no text/plain part", name)
	}
	if s.branded {
		if from.Address != "notifications@"+Domain || from.Name != brand.Name {
			t.Errorf("%s: a client email comes from %s as the business, got %s", name, "notifications@"+Domain, s.Header.Get("From"))
		}
		if brand.ReplyTo != "" && s.Header.Get("Reply-To") != brand.ReplyTo {
			t.Errorf("%s: Reply-To %q, want the business's %s", name, s.Header.Get("Reply-To"), brand.ReplyTo)
		}
	} else if from.Address != "no-reply@"+Domain {
		t.Errorf("%s: Helvetly's own email comes from MAIL_FROM, got %s", name, from.Address)
	}
	if s.Calendar == "" {
		return
	}
	CheckCalendar(t, name, s, from)
	if s.branded {
		for _, o := range organizer.FindAllStringSubmatch(unfold(s.Calendar), -1) {
			if o[1] != `;CN="`+brand.Name+`"` {
				t.Errorf("%s: ORGANIZER%s is not named as the business %q", name, o[1], brand.Name)
			}
		}
	}
}

// CheckCalendar holds an invitation's calendar part: multipart/mixed with invite.ics the same file, METHOD as the
// part's method, a valid VCALENDAR whose every VEVENT names From as its ORGANIZER.
func CheckCalendar(t *testing.T, name string, s Sent, from *netmail.Address) {
	t.Helper()
	ics := unfold(s.Calendar)
	if s.ContentType != "multipart/mixed" || string(s.Attachments["invite.ics"]) != s.Calendar {
		t.Errorf("%s: the calendar goes as an alternative part and as invite.ics (%s)", name, s.ContentType)
	}
	if s.CalendarMethod != "REQUEST" && s.CalendarMethod != "CANCEL" || !strings.Contains(ics, "\r\nMETHOD:"+s.CalendarMethod+"\r\n") {
		t.Errorf("%s: calendar method %q", name, s.CalendarMethod)
	}
	if !strings.HasPrefix(ics, "BEGIN:VCALENDAR\r\nVERSION:2.0\r\n") || !strings.HasSuffix(ics, "END:VCALENDAR\r\n") {
		t.Errorf("%s: not a VCALENDAR:\n%s", name, ics)
	}
	for _, l := range strings.Split(s.Calendar, "\r\n") {
		if len(l) > 75 {
			t.Errorf("%s: calendar line longer than 75 octets: %q", name, l)
		}
	}
	events := strings.Count(ics, "BEGIN:VEVENT\r\n")
	for _, ev := range strings.Split(ics, "BEGIN:VEVENT\r\n")[1:] {
		ev, _, _ = strings.Cut(ev, "END:VEVENT\r\n")
		for _, p := range []string{"UID:", "DTSTAMP:", "DTSTART", "SEQUENCE:", "ORGANIZER"} {
			if !strings.HasPrefix(ev, p) && !strings.Contains(ev, "\r\n"+p) {
				t.Errorf("%s: a VEVENT without %s:\n%s", name, p, ev)
			}
		}
	}
	orgs := organizer.FindAllStringSubmatch(ics, -1)
	if events == 0 || len(orgs) != events || strings.Contains(ics, "SENT-BY") {
		t.Errorf("%s: %d VEVENTs, %d ORGANIZERs:\n%s", name, events, len(orgs), ics)
	}
	want := from.Address
	if s.organizer != "" { // the calendar-reply address, on a subdomain of From's, which DMARC aligns with
		want = s.organizer
		if _, domain, _ := strings.Cut(want, "@"); !strings.HasSuffix(domain, "."+Domain) {
			t.Errorf("%s: reply ORGANIZER %s is not on a subdomain of %s", name, want, Domain)
		}
	}
	for _, o := range orgs {
		if strings.TrimSpace(o[2]) != "mailto:"+want {
			t.Errorf("%s: ORGANIZER %s, want mailto:%s", name, o[2], want)
		}
	}
}

// unfold joins iCalendar's folded lines.
func unfold(ics string) string { return strings.ReplaceAll(ics, "\r\n ", "") }

// Check holds one email's HTML to the supported set and to words that wrap.
func Check(t *testing.T, name, h string) {
	t.Helper()
	if m := Unsupported.FindString(h); m != "" {
		t.Errorf("%s: %q is not supported in every mail client", name, m)
	}
	for _, tg := range tag.FindAllString(h, -1) {
		seen := map[string]bool{}
		for _, m := range attr.FindAllStringSubmatch(tg, -1) {
			if seen[m[1]] {
				t.Errorf("%s: %s given twice in %s", name, m[1], tg)
			}
			seen[m[1]] = true
		}
	}
	for w := range strings.FieldsSeq(html.UnescapeString(tag.ReplaceAllString(h, " "))) {
		if utf8.RuneCountInString(w) > maxWord {
			t.Errorf("%s: %q does not wrap", name, w)
		}
	}
}

func compare(t *testing.T, path, got string) {
	t.Helper()
	if *update {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(got), 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	want, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("%v (go test -update writes it)", err)
	}
	if string(want) != got {
		t.Errorf("%s differs (go test -update rewrites it):\n--- got\n%s", path, got)
	}
}
