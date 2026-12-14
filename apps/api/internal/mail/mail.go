// Package mail sends the server's own email over SMTP: STARTTLS, implicit TLS or (for a local relay such as
// Mailpit) plaintext, as multipart text + HTML.
package mail

import (
	"bytes"
	"cmp"
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/base64"
	"errors"
	"fmt"
	"mime"
	"mime/quotedprintable"
	"net"
	"net/mail"
	"net/smtp"
	"net/textproto"
	"slices"
	"strconv"
	"strings"
	"time"

	"helvetly.com/api/internal/config"
	"helvetly.com/api/internal/ical"
)

// Tone styles the label above the message title.
type Tone uint8

const (
	Positive Tone = iota + 1
	Negative
	Attention
	Amended
)

type Message struct {
	// Workspace is the workspace a business email is sent for (an invoice, a reminder, a signature request, a portal
	// invitation, a report, a notification): Metered counts it against that workspace's allowances. Empty for the
	// email no business limit may stop: sign-in codes, security notices, invitations to join, feedback to Helvetly.
	Workspace            string
	To, Cc               []string
	Bcc                  []string // envelope recipients only: never written into a header
	ReplyTo              string   // optional
	Subject, Text, HTML  string
	Attachments          []Attachment
	ListUnsubscribe      string // optional: the one-click unsubscribe URL (RFC 8058)
	NotificationSettings string // optional URL for the shared Helvetly footer
	Advisory             string // optional note between the card and the footer
	Footer               string // optional HTML: why the email came, in Helvetly's own footer; a branded email's whole footer
	Eyebrow              string // optional: the pill above the title saying what the email is ("Invoice")
	Tone                 Tone
	// Uncounted: a workspace's email no business limit may stop or count (a client's portal sign-in code): branded as
	// the business, never metered.
	Uncounted bool
	Language  string // optional: the email's language (de, fr, it, en) for the business footer
	// Members: a workspace's email to its own members (notifications, a signer's answer): sent as Helvetly, unbranded.
	Members bool
	Brand   *Brand // set by Branded: the business a client email comes from
	// Calendar is an iCalendar invitation (RFC 6047): a text/calendar part with its Method (REQUEST, CANCEL) next to
	// the text and HTML, so mail clients offer to add, update or remove the event, and invite.ics for the clients that
	// only read attachments. Its ORGANIZER is the From address (organize), named as the events name it.
	Calendar *ical.Calendar
	// Organizer replaces From's address as the calendar's ORGANIZER: the calendar-reply address on Helvetly's own
	// receiving subdomain, so a client's answer comes back to the app. Empty = From's.
	Organizer string
}

// The hard limits of a send a person fills in, so a business's email never goes to many people at once: To takes
// one address, Cc and Bcc five each, and the same document is emailed again at most once in ResendWait.
const (
	MaxTo            = 1
	MaxCopies        = 5
	OneAddressOnly   = "Enter one address only."
	AtMostFiveCopies = "Use at most 5 addresses."
	ResendWait       = time.Hour
	ResendTooSoon    = "This was emailed less than an hour ago. Send it again later."
)

// AddressLimit is the most addresses a send field takes and the answer past it: To (a key ending in "to") one, Cc
// and Bcc five.
func AddressLimit(field string) (int, string) {
	if strings.HasSuffix(field, "to") {
		return MaxTo, OneAddressOnly
	}
	return MaxCopies, AtMostFiveCopies
}

type Attachment struct {
	Name, ContentType string
	Data              []byte
}

type Sender struct {
	cfg       config.SMTP
	publicURL string // hosts the logo, and the footer links to it
}

func NewSender(cfg config.SMTP, publicURL string) *Sender {
	return &Sender{cfg: cfg, publicURL: publicURL}
}

// Addresses are the addresses Helvetly sends from (MAIL_FROM's and CLIENT_MAIL_FROM's): never a Reply-To.
func (s *Sender) Addresses() []string {
	var out []string
	for _, v := range []string{s.cfg.From, s.cfg.ClientFrom} {
		if a, err := mail.ParseAddress(v); err == nil {
			out = append(out, a.Address)
		}
	}
	return out
}

// from is the one place that decides the sending address: a business's email to its clients (Brand set) comes from
// CLIENT_MAIL_FROM (build names it after the business), everything else from MAIL_FROM. Both are on Helvetly's own
// domain, which SPF and DKIM vouch for, so DMARC passes; a business's address only ever goes in Reply-To.
func (s *Sender) from(m Message) (*mail.Address, error) {
	if m.Brand != nil && s.cfg.ClientFrom != "" {
		a, err := mail.ParseAddress(s.cfg.ClientFrom)
		if err != nil {
			return nil, fmt.Errorf("CLIENT_MAIL_FROM: %w", err)
		}
		return a, nil
	}
	a, err := mail.ParseAddress(s.cfg.From)
	if err != nil {
		return nil, fmt.Errorf("MAIL_FROM: %w", err)
	}
	return a, nil
}

// Raw is m as Send writes it for cfg: every header and part, for the tests that read it as a mail client would.
func Raw(cfg config.SMTP, m Message, publicURL string, now time.Time) ([]byte, error) {
	from, err := (&Sender{cfg: cfg}).from(m)
	if err != nil {
		return nil, err
	}
	return build(from, m, publicURL, now), nil
}

// ErrUncertain: the server may have accepted the message although Send failed (the connection dropped after the
// whole message was sent). It is not safe to send again as if nothing happened.
var ErrUncertain = errors.New("delivery outcome unknown")

func (s *Sender) Send(ctx context.Context, m Message) error {
	c := s.cfg
	from, err := s.from(m)
	if err != nil {
		return err
	}
	raw := build(from, m, s.publicURL, time.Now())

	dialer := &net.Dialer{Timeout: 15 * time.Second}
	conn, err := dialer.DialContext(ctx, "tcp", net.JoinHostPort(c.Host, strconv.Itoa(c.Port)))
	if err != nil {
		return fmt.Errorf("smtp connect: %w", err)
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(45 * time.Second))
	tlsCfg := &tls.Config{ServerName: c.Host, MinVersion: tls.VersionTLS12}
	if c.TLS == "tls" {
		tc := tls.Client(conn, tlsCfg)
		if err := tc.HandshakeContext(ctx); err != nil {
			return fmt.Errorf("smtp tls: %w", err)
		}
		conn = tc
	}
	cl, err := smtp.NewClient(conn, c.Host)
	if err != nil {
		return fmt.Errorf("smtp: %w", err)
	}
	defer cl.Close()
	if err := cl.Hello("helvetly"); err != nil {
		return fmt.Errorf("smtp hello: %w", err)
	}
	if c.TLS == "starttls" {
		if ok, _ := cl.Extension("STARTTLS"); !ok {
			return errors.New("smtp server does not offer STARTTLS (SMTP_TLS=none only for a trusted local relay)")
		}
		if err := cl.StartTLS(tlsCfg); err != nil {
			return fmt.Errorf("smtp starttls: %w", err)
		}
	}
	if c.Username != "" {
		// PlainAuth refuses to send credentials over an unencrypted connection (except to localhost).
		if err := cl.Auth(smtp.PlainAuth("", c.Username, c.Password, c.Host)); err != nil {
			return fmt.Errorf("smtp auth: %w", err)
		}
	}
	if err := cl.Mail(from.Address); err != nil {
		return fmt.Errorf("smtp MAIL FROM: %w", err)
	}
	for _, rcpt := range slices.Concat(m.To, m.Cc, m.Bcc) {
		if err := cl.Rcpt(rcpt); err != nil {
			return fmt.Errorf("smtp RCPT TO: %w", err)
		}
	}
	w, err := cl.Data()
	if err != nil {
		return fmt.Errorf("smtp DATA: %w", err)
	}
	if _, err := w.Write(raw); err != nil {
		return fmt.Errorf("smtp write: %w", err)
	}
	if err := w.Close(); err != nil {
		var reply *textproto.Error
		if !errors.As(err, &reply) { // the message was sent and no answer came: it may have been accepted
			return fmt.Errorf("smtp: %w: %w", ErrUncertain, err)
		}
		return fmt.Errorf("smtp: %w", err)
	}
	_ = cl.Quit()
	return nil
}

// Copies drops from cc the addresses already in to, and from bcc those in to or cc, so nobody gets the message
// twice and a hidden copy never doubles a visible one.
func Copies(to, cc, bcc []string) (ccOut, bccOut []string) {
	ccOut = slices.DeleteFunc(slices.Clone(cc), func(a string) bool { return slices.Contains(to, a) })
	bccOut = slices.DeleteFunc(slices.Clone(bcc), func(a string) bool {
		return slices.Contains(to, a) || slices.Contains(ccOut, a)
	})
	return ccOut, bccOut
}

// headerSafe: no CR or LF from a value can start a header of its own.
func headerSafe(v string) string { return strings.NewReplacer("\r", " ", "\n", " ").Replace(v) }

func build(from *mail.Address, m Message, publicURL string, now time.Time) []byte {
	var b bytes.Buffer
	boundary := "helvetly-" + rand.Text()
	hdr := func(k, v string) { fmt.Fprintf(&b, "%s: %s\r\n", k, v) }
	sender := *from
	if m.Brand != nil {
		if name := displayName(m.Brand.Name); name != "" {
			sender.Name = name // the address stays MAIL_FROM's: SPF and DKIM pass for it alone
		}
	}
	hdr("From", sender.String())
	hdr("To", headerSafe(strings.Join(m.To, ", ")))
	if len(m.Cc) > 0 {
		hdr("Cc", headerSafe(strings.Join(m.Cc, ", ")))
	}
	if m.ReplyTo != "" {
		hdr("Reply-To", headerSafe(m.ReplyTo))
	}
	hdr("Subject", mime.QEncoding.Encode("utf-8", headerSafe(m.Subject)))
	hdr("Date", now.UTC().Format(time.RFC1123Z))
	domain := "helvetly.local"
	if _, d, ok := strings.Cut(from.Address, "@"); ok {
		domain = d
	}
	hdr("Message-ID", "<"+rand.Text()+"@"+domain+">")
	hdr("Auto-Submitted", "auto-generated")
	if m.ListUnsubscribe != "" {
		hdr("List-Unsubscribe", "<"+headerSafe(m.ListUnsubscribe)+">")
		hdr("List-Unsubscribe-Post", "List-Unsubscribe=One-Click")
	}
	hdr("MIME-Version", "1.0")
	var ics []byte
	if m.Calendar != nil {
		org := sender
		org.Address = cmp.Or(headerSafe(m.Organizer), org.Address)
		ics = organize(*m.Calendar, &org)
		m.Attachments = append(slices.Clip(m.Attachments), Attachment{Name: "invite.ics", ContentType: "application/ics", Data: ics})
	}
	mixed := "helvetly-mixed-" + rand.Text()
	if len(m.Attachments) > 0 {
		hdr("Content-Type", `multipart/mixed; boundary="`+mixed+`"`)
		fmt.Fprintf(&b, "\r\n--%s\r\nContent-Type: multipart/alternative; boundary=\"%s\"\r\n", mixed, boundary)
	} else {
		hdr("Content-Type", `multipart/alternative; boundary="`+boundary+`"`)
	}
	b.WriteString("\r\n")
	parts := []struct{ ct, body string }{{"text/plain", plainText(m)}, {"text/html", layout(m, publicURL)}}
	if ics != nil {
		// the .ics has CRLF line ends already; the part after the HTML is the one clients prefer
		parts = append(parts, struct{ ct, body string }{"text/calendar; method=" + headerSafe(string(m.Calendar.Method)), string(ics)})
	}
	for _, part := range parts {
		fmt.Fprintf(&b, "--%s\r\nContent-Type: %s; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n", boundary, part.ct)
		qp := quotedprintable.NewWriter(&b)
		_, _ = qp.Write([]byte(strings.ReplaceAll(strings.ReplaceAll(part.body, "\r\n", "\n"), "\n", "\r\n")))
		_ = qp.Close()
		b.WriteString("\r\n")
	}
	fmt.Fprintf(&b, "--%s--\r\n", boundary)
	if len(m.Attachments) == 0 {
		return b.Bytes()
	}
	for _, a := range m.Attachments {
		// a quoted-string parameter: a quote or backslash from a typed title must not end it
		name := strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(mime.QEncoding.Encode("utf-8", headerSafe(a.Name)))
		fmt.Fprintf(&b, "\r\n--%s\r\nContent-Type: %s; name=\"%s\"\r\nContent-Disposition: attachment; filename=\"%s\"\r\n"+
			"Content-Transfer-Encoding: base64\r\n\r\n", mixed, cmp.Or(a.ContentType, "application/octet-stream"), name, name)
		enc := base64.StdEncoding.EncodeToString(a.Data)
		for len(enc) > 76 {
			b.WriteString(enc[:76] + "\r\n")
			enc = enc[76:]
		}
		b.WriteString(enc + "\r\n")
	}
	fmt.Fprintf(&b, "--%s--\r\n", mixed)
	return b.Bytes()
}

// organize makes the sender every event's ORGANIZER: the From address, which SPF, DKIM and DMARC vouch for (an
// organizer on another domain, such as the business's own, makes Outlook file the invitation as a spoofed one), named
// as the event names its organizer (the business), else as From.
func organize(cal ical.Calendar, from *mail.Address) []byte {
	cal.Events = slices.Clone(cal.Events)
	for i, e := range cal.Events {
		name := from.Name
		if e.Organizer != nil {
			name = cmp.Or(displayName(e.Organizer.Name), name)
		}
		cal.Events[i].Organizer = &ical.Person{Name: name, Email: from.Address}
	}
	return cal.Bytes()
}
