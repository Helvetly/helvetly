package mail

import (
	"bytes"
	"context"
	"errors"
	"io"
	"mime"
	"mime/multipart"
	"net/mail"
	"strings"
	"testing"
	"time"
)

func TestBuildFromDisplayName(t *testing.T) {
	from := &mail.Address{Name: "Helvetly", Address: "no-reply@helvetly.local"}
	for _, c := range []struct{ name, want string }{
		{"Muster GmbH", "Muster GmbH"},
		{`Müller & "Söhne" AG`, `Müller & "Söhne" AG`},
		{"Evil AG\r\nBcc: victim@example.com", "Evil AG Bcc: victim example.com"},
		{"Support <help@bank.example>", "Support help bank.example"}, // never reads as another address
		{"  Spaced \t  Name  ", "Spaced Name"},
		{strings.Repeat("Ä", 80), strings.Repeat("Ä", 70)},
		{"\r\n", "Helvetly"}, // nothing left: MAIL_FROM's own name
	} {
		raw := build(from, Message{To: []string{"a@example.com"}, Text: "x", Brand: &Brand{Name: c.name}}, "https://app.example.com", time.Now())
		msg, err := mail.ReadMessage(bytes.NewReader(raw))
		if err != nil {
			t.Fatal(err)
		}
		if msg.Header.Get("Bcc") != "" {
			t.Fatalf("%q: a header was injected through the name", c.name)
		}
		got, err := msg.Header.AddressList("From")
		if err != nil || len(got) != 1 || got[0].Name != c.want || got[0].Address != "no-reply@helvetly.local" {
			t.Fatalf("%q: From = %v (%q), %v", c.name, got, msg.Header.Get("From"), err)
		}
		if strings.ContainsFunc(msg.Header.Get("From"), func(r rune) bool { return r > 127 }) {
			t.Fatalf("%q: From not RFC 2047-encoded: %q", c.name, msg.Header.Get("From"))
		}
	}
}

func TestBrandedReplyTo(t *testing.T) {
	brand := Brand{Name: "Muster GmbH", ReplyTo: "office@muster.ch", Owner: "owner@muster.ch", Language: "de"}
	for _, c := range []struct {
		name      string
		brand     Brand
		msg       Message
		want      string
		branded   bool
		wantLang  string
		brandsNil bool
	}{
		{"the workspace's address first", brand, Message{Workspace: "w", ReplyTo: "ana@muster.ch"}, "office@muster.ch", true, "de", false},
		{"else the sender's", Brand{Owner: "owner@muster.ch"}, Message{Workspace: "w", ReplyTo: "ana@muster.ch"}, "ana@muster.ch", true, "", false},
		{"else the owner's", Brand{Owner: "owner@muster.ch"}, Message{Workspace: "w"}, "owner@muster.ch", true, "", false},
		{"never no-reply", Brand{ReplyTo: "No-Reply@helvetly.local", Owner: "owner@muster.ch"}, Message{Workspace: "w", ReplyTo: "no-reply@helvetly.local"},
			"owner@muster.ch", true, "", false},
		{"never the client sending address", Brand{ReplyTo: "notifications@helvetly.local", Owner: "owner@muster.ch"}, Message{Workspace: "w"},
			"owner@muster.ch", true, "", false},
		{"the message's language wins", brand, Message{Workspace: "w", Language: "fr"}, "office@muster.ch", true, "fr", false},
		{"members: as Helvetly", brand, Message{Workspace: "w", Members: true, ReplyTo: "signer@x.ch"}, "signer@x.ch", false, "", false},
		{"no workspace: as Helvetly", brand, Message{ReplyTo: "ana@x.ch"}, "ana@x.ch", false, "", false},
		{"not wired: as Helvetly", brand, Message{Workspace: "w"}, "", false, "", true},
	} {
		sent := &fakeSending{}
		b := &Branded{Sender: sent, Ours: []string{"no-reply@helvetly.local", "notifications@helvetly.local"},
			Brands: func(context.Context, string) (Brand, error) { return c.brand, nil }}
		if c.brandsNil {
			b.Brands = nil
		}
		if err := b.Send(context.Background(), c.msg); err != nil {
			t.Fatal(err)
		}
		got := sent.sent[0]
		if got.ReplyTo != c.want || (got.Brand != nil) != c.branded || got.Language != c.wantLang && c.branded {
			t.Errorf("%s: reply-to %q brand %v language %q", c.name, got.ReplyTo, got.Brand, got.Language)
		}
	}
	failed := errors.New("db down")
	sent := &fakeSending{}
	b := &Branded{Sender: sent, Brands: func(context.Context, string) (Brand, error) { return Brand{}, failed }}
	if err := b.Send(context.Background(), Message{Workspace: "w"}); !errors.Is(err, failed) || len(sent.sent) != 0 {
		t.Fatalf("a brand that cannot load: %v, %d sent", err, len(sent.sent))
	}
}

// Only the sender's Members mark makes a workspace's email Helvetly's: a client address that is also a member's (an
// owner testing on themselves) still gets the business's invoice and reminders.
func TestBrandedByMark(t *testing.T) {
	for _, c := range []struct {
		name    string
		msg     Message
		branded bool
	}{
		{"a client", Message{Workspace: "w", To: []string{"client@kunde.ch"}}, true},
		{"a client who is also a member", Message{Workspace: "w", To: []string{"owner@muster.ch"}}, true},
		{"marked for members", Message{Workspace: "w", Members: true, To: []string{"owner@muster.ch"}}, false},
		{"no workspace", Message{To: []string{"client@kunde.ch"}}, false},
	} {
		sent := &fakeSending{}
		b := &Branded{Sender: sent, Brands: func(context.Context, string) (Brand, error) { return Brand{Name: "Muster GmbH"}, nil }}
		if err := b.Send(context.Background(), c.msg); err != nil {
			t.Fatal(err)
		}
		if got := sent.sent[0]; (got.Brand != nil) != c.branded {
			t.Errorf("%s: brand %v", c.name, got.Brand)
		}
	}
}

func TestBrandedLayout(t *testing.T) {
	const site = "https://app.example.com"
	full := Brand{Name: "Müller & Co AG", LogoPath: "/api/v1/public/email-logo/w/lgo_1", Address: []string{"Bahnhofstrasse 1", "8001 Zürich"},
		Phone: "+41441234567", Email: "info@mueller.ch", VAT: "CHE-123.456.789", SentWith: true}
	for _, c := range []struct {
		name      string
		m         Message
		want, not []string
	}{
		{"every detail, in German", Message{HTML: "<p>Hallo</p>", Language: "de", Brand: &full}, []string{
			`<html lang="de">`, `src="https://app.example.com/api/v1/public/email-logo/w/lgo_1"`, ">Müller &amp; Co AG</strong>",
			">Müller &amp; Co AG</strong>", "<br>Bahnhofstrasse &#8203;1, &#8203;8001 &#8203;Zürich",
			`<br><a href="tel:+41441234567" style="color:#71717a;text-decoration:none">+41 44 123 45 67</a> · <a href="mailto:info@mueller.ch" style="color:#71717a;text-decoration:none">info@mueller.ch</a>`,
			"<br>CHE-123.456.789 MWST", `Im Auftrag von Müller &amp; Co AG über <a href="https://www.helvetly.com"`}, []string{"Sent by"}},
		{"a website: a link with the domain", Message{HTML: "<p>Hi</p>", Brand: &Brand{Name: "X", Email: "a@x.ch", Website: "https://www.firma.ch/"}},
			[]string{`">a@x.ch</a> · <a href="https://www.firma.ch/" style="color:#71717a;text-decoration:none">firma.ch</a>`}, nil},
		{"name only, in French", Message{HTML: "<p>Bonjour</p>", Language: "fr", Brand: &Brand{Name: "Dupont SA", VAT: "FR12345678901", SentWith: true}}, []string{
			">Dupont SA</strong><br>FR12345678901<br><br>", "Envoyé via <a", "</a> pour le compte de Dupont SA."}, []string{"<img", " TVA"}},
		{"an unknown language: English", Message{HTML: "<p>Hi</p>", Language: "pl", Brand: &Brand{Name: "X", VAT: "CHE-111.222.333", SentWith: true}},
			[]string{"CHE-111.222.333 VAT", `Sent via <a href="https://www.helvetly.com" style="color:#71717a"><strong>Helvetly.com</strong></a> on behalf of X.</span>`}, nil},
		{"a plan with remove_branding: no link, still who sends", Message{HTML: "<p>Hi</p>", ReplyTo: "a@x.ch", Brand: &Brand{Name: "X", VAT: "CHE-111.222.333"}},
			[]string{"CHE-111.222.333 VAT", `Sent on behalf of X. Your reply goes to <a href="mailto:a@x.ch" style="color:#71717a">a@x.ch</a>.`},
			[]string{"Helvetly"}},
		{"a footer of its own stays", Message{HTML: "<p>Hi</p>", Footer: "Why you got this", Brand: &Brand{Name: "X"}},
			[]string{">X</strong>", "Why you got this</td>"}, []string{"Sent with"}},
	} {
		got := layout(c.m, site)
		for _, w := range c.want {
			if !strings.Contains(got, w) {
				t.Errorf("%s: no %q in %s", c.name, w, got)
			}
		}
		for _, w := range c.not {
			if strings.Contains(got, w) {
				t.Errorf("%s: %q in %s", c.name, w, got)
			}
		}
	}
}

func TestBrandedPlainText(t *testing.T) {
	from := &mail.Address{Address: "no-reply@helvetly.local"}
	brand := &Brand{Name: "Muster GmbH", Address: []string{"Weg 1", "3000 Bern"}, Email: "info@muster.ch", VAT: "CHE-123.456.789", SentWith: true}
	unbranded := *brand
	unbranded.SentWith = false
	for _, c := range []struct {
		name string
		m    Message
		want string
	}{
		{"branded", Message{Text: "Guten Tag\n", HTML: "<p>x</p>", Language: "de", Brand: brand},
			"Guten Tag\r\n\r\n-- \r\nMuster GmbH\r\nWeg 1, 3000 Bern\r\ninfo@muster.ch\r\nCHE-123.456.789 MWST\r\n\r\nIm Auftrag von Muster GmbH über Helvetly versandt.\r\nhttps://www.helvetly.com\r\n"},
		{"branded, without Sent with", Message{Text: "Guten Tag\n", HTML: "<p>x</p>", Language: "de", ReplyTo: "info@muster.ch", Brand: &unbranded},
			"Guten Tag\r\n\r\n-- \r\nMuster GmbH\r\nWeg 1, 3000 Bern\r\ninfo@muster.ch\r\nCHE-123.456.789 MWST\r\n\r\nIm Auftrag von Muster GmbH versandt. Ihre Antwort geht an info@muster.ch.\r\n"},
		{"no text: read from the HTML", Message{HTML: "<p>Guten&nbsp;Tag</p>\n\n\n<p>Zahlung   <b>erhalten</b><br>Danke</p>"},
			"Guten Tag\r\n\r\nZahlung erhalten\r\nDanke\r\n\r\n-- \r\nHelvetly · The online back office for freelancers and small businesses.\r\n" +
				"Help: https://www.helvetly.com/help\r\nPrivacy: https://www.helvetly.com/privacy\r\nTerms: https://www.helvetly.com/terms\r\n"},
		{"Helvetly's own", Message{Text: "Code: 1\n", HTML: "<p>x</p>"}, "Code: 1\r\n\r\n-- \r\nHelvetly · The online back office for freelancers and small businesses.\r\n" +
			"Help: https://www.helvetly.com/help\r\nPrivacy: https://www.helvetly.com/privacy\r\nTerms: https://www.helvetly.com/terms\r\n"},
		{"a phone spaced as the app shows it", Message{Text: "Hallo\n", HTML: "<p>x</p>", Brand: &Brand{Name: "M", Phone: "+41786533224"}},
			"Hallo\r\n\r\n-- \r\nM\r\n+41 78 653 32 24\r\n\r\nSent on behalf of M.\r\n"},
	} {
		msg, err := mail.ReadMessage(bytes.NewReader(build(from, c.m, "https://app.example.com", time.Now())))
		if err != nil {
			t.Fatal(err)
		}
		_, params, _ := mime.ParseMediaType(msg.Header.Get("Content-Type"))
		p, err := multipart.NewReader(msg.Body, params["boundary"]).NextPart()
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(p)
		if string(body) != c.want {
			t.Errorf("%s: text = %q, want %q", c.name, body, c.want)
		}
	}
}
