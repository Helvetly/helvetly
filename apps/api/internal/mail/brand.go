package mail

import (
	"context"
	"fmt"
	"html"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"helvetly.com/api/internal/phone"
)

// Brand is the business a workspace's email to its clients comes from: its name is the From display name and signs
// the footer under the card with its details; the workspace's name heads the email beside its logo.
type Brand struct {
	Name      string
	Workspace string   // the workspace's name, for the header; empty: Name
	LogoPath  string   // the logo's path under the public URL; empty for none
	Address   []string // the printed address lines: street, zip and city
	Phone     string
	Email     string
	Website   string // an http(s) URL; shown as its domain
	VAT       string // the VAT or UID number as registered
	Language  string // the workspace's document language, for a message without its own
	ReplyTo   string // the workspace's reply address, else the company email; empty when it has neither
	Owner     string // the owner's email: replies go there when neither the brand nor the sender names an address
	SentWith  bool   // the "sent via Helvetly" line links Helvetly.com (Free and Basic; not with remove_branding)
	Footer    string // the workspace's own plain-text lines after its details; empty for none
}

// Branded sends a workspace's email to its clients as the business: its name in From (the address is CLIENT_MAIL_FROM's),
// Reply-To its own mailbox, its logo and details on the card. Email without a Workspace, or to the workspace's own
// members (marked Members by its sender), passes through as Helvetly's. The address never decides: a client whose email
// is also a member's still gets the business's email.
type Branded struct {
	Sender Sending
	Ours   []string // the addresses Helvetly sends from: never a Reply-To
	Brands func(ctx context.Context, workspaceID string) (Brand, error)
}

func (b *Branded) Send(ctx context.Context, m Message) error {
	if m.Workspace == "" || m.Members || b.Brands == nil {
		return b.Sender.Send(ctx, m)
	}
	brand, err := b.Brands(ctx, m.Workspace)
	if err != nil {
		return fmt.Errorf("email brand: %w", err)
	}
	m.Brand = &brand
	m.ReplyTo = b.replyTo(brand, m.ReplyTo)
	if m.Language == "" {
		m.Language = brand.Language
	}
	return b.Sender.Send(ctx, m)
}

// replyTo: the workspace's address, else the one the sender gave (the member who sends), else the owner's.
func (b *Branded) replyTo(brand Brand, given string) string {
	for _, a := range []string{brand.ReplyTo, given, brand.Owner} {
		if a = strings.TrimSpace(a); a != "" && !slices.ContainsFunc(b.Ours, func(o string) bool { return strings.EqualFold(a, o) }) {
			return a
		}
	}
	return ""
}

// displayName makes a company name safe as a From display name: no control characters (a CR or LF could start a
// header), no "@", "<" or ">" (a name that reads as another address is a spoofing sign to Outlook and Gmail), spaces
// collapsed, at most 70 characters. net/mail quotes or RFC 2047-encodes the rest.
func displayName(name string) string {
	name = strings.Join(strings.FieldsFunc(name, func(r rune) bool {
		return unicode.IsSpace(r) || unicode.IsControl(r) || r == '@' || r == '<' || r == '>'
	}), " ")
	if utf8.RuneCountInString(name) > 70 {
		name = strings.TrimSpace(string([]rune(name)[:70]))
	}
	return name
}

// footerCopy says why From is on Helvetly's domain: via who sends for whom (%[1]s the business, %[2]s Helvetly, on
// Free and Basic), behalf the same without naming Helvetly (remove_branding); reply where an answer goes (the Reply-To).
type footerCopy struct{ via, behalf, reply, vat string }

var footerWords = map[string]footerCopy{
	"de": {"Im Auftrag von %[1]s über %[2]s versandt.", "Im Auftrag von %s versandt.", "Ihre Antwort geht an %s.", "MWST"},
	"fr": {"Envoyé via %[2]s pour le compte de %[1]s.", "Envoyé pour le compte de %s.", "Votre réponse parvient à %s.", "TVA"},
	"it": {"Inviato tramite %[2]s per conto di %[1]s.", "Inviato per conto di %s.", "La sua risposta arriva a %s.", "IVA"},
	"en": {"Sent via %[2]s on behalf of %[1]s.", "Sent on behalf of %s.", "Your reply goes to %s.", "VAT"},
}

// onBehalf is the footer's sentence on who sends, with helvetly (plain or a link) named on Free and Basic.
func (w footerCopy) onBehalf(b Brand, name, helvetly string) string {
	if b.SentWith {
		return fmt.Sprintf(w.via, name, helvetly)
	}
	return fmt.Sprintf(w.behalf, name)
}

func wordsFor(language string) footerCopy {
	if w, ok := footerWords[language]; ok {
		return w
	}
	return footerWords["en"]
}

// vatLine is the number as on the invoices: a bare Swiss UID gets the VAT suffix in the email's language.
func vatLine(b Brand, language string) string {
	if strings.HasPrefix(b.VAT, "CHE-") && !strings.Contains(b.VAT, " ") {
		return b.VAT + " " + wordsFor(language).vat
	}
	return b.VAT
}

// lines are the footer's text lines: name, address, contact, VAT number; empty ones left out. With rich the lines
// are HTML (escaped; phone, email and website muted links, the address broken for data detectors, so no mail app
// turns them blue); without, plain text. The phone is spaced as the app shows it.
func (b Brand) lines(language string, rich bool) []string {
	esc := func(v string) string {
		if rich {
			return html.EscapeString(v)
		}
		return v
	}
	quiet := func(href, label string) string {
		if !rich {
			return label
		}
		return `<a href="` + html.EscapeString(href) + `" style="color:` + muted + `;text-decoration:none">` + html.EscapeString(label) + `</a>`
	}
	contact := []string{}
	if p := phone.Display(b.Phone); p != "" {
		contact = append(contact, quiet("tel:"+strings.ReplaceAll(p, " ", ""), p))
	}
	if b.Email != "" {
		contact = append(contact, quiet("mailto:"+b.Email, b.Email))
	}
	if d := websiteDomain(b.Website); d != "" {
		contact = append(contact, quiet(b.Website, d))
	}
	address := esc(strings.Join(b.Address, ", "))
	if rich { // a zero-width space after each space: Gmail no longer reads it as an address to link
		address = strings.ReplaceAll(address, " ", " &#8203;")
	}
	out := []string{}
	for _, l := range []string{esc(b.Name), address, strings.Join(contact, " · "), esc(vatLine(b, language))} {
		if strings.TrimSpace(l) != "" {
			out = append(out, l)
		}
	}
	return out
}

// websiteDomain: "https://www.firma.ch/" as "firma.ch".
func websiteDomain(u string) string {
	u = strings.TrimPrefix(strings.TrimPrefix(strings.TrimSpace(u), "https://"), "http://")
	return strings.TrimSuffix(strings.TrimPrefix(u, "www."), "/")
}

// brandFooter is the business footer under the card, then who sends it on its behalf and where a reply goes.
func brandFooter(b Brand, language, replyTo string) string {
	var f strings.Builder
	for i, l := range b.lines(language, true) {
		if i == 0 {
			f.WriteString(`<strong style="color:` + text + `">` + l + "</strong>")
			continue
		}
		f.WriteString("<br>" + l)
	}
	if b.Footer != "" {
		f.WriteString("<br><br>" + strings.ReplaceAll(html.EscapeString(b.Footer), "\n", "<br>"))
	}
	w := wordsFor(language)
	link := `<a href="` + html.EscapeString(SiteURL) + `" style="color:` + muted + `"><strong>Helvetly.com</strong></a>`
	f.WriteString(`<br><br><span style="font-size:11px">` + w.onBehalf(b, html.EscapeString(b.Name), link))
	if replyTo != "" {
		f.WriteString(" " + fmt.Sprintf(html.EscapeString(w.reply), `<a href="mailto:`+html.EscapeString(replyTo)+`" style="color:`+muted+`">`+html.EscapeString(replyTo)+`</a>`))
	}
	f.WriteString("</span>")
	return f.String()
}

// brandText is the plain-text part's footer, after the signature delimiter.
func brandText(b Brand, language, replyTo string) string {
	out := "\n\n-- \n" + strings.Join(b.lines(language, false), "\n") + "\n"
	if b.Footer != "" {
		out += "\n" + b.Footer + "\n"
	}
	w := wordsFor(language)
	out += "\n" + w.onBehalf(b, b.Name, "Helvetly")
	if replyTo != "" {
		out += " " + fmt.Sprintf(w.reply, replyTo)
	}
	if b.SentWith {
		out += "\n" + SiteURL
	}
	return out + "\n"
}

// Preview is the HTML a workspace's client would get for m, as Branded and Sender build it, without sending.
func Preview(m Message, brand Brand, publicURL string) string {
	h, _ := Render(m, brand, publicURL)
	return h
}

// Render is the HTML and text parts a workspace's client gets for m, as Branded and Sender build them; with a brand
// without a name, Helvetly's own email.
func Render(m Message, brand Brand, publicURL string) (htmlPart, textPart string) {
	if brand.Name == "" {
		return layout(m, publicURL), plainText(m)
	}
	m.Brand = &brand
	if m.Language == "" {
		m.Language = brand.Language
	}
	m.ReplyTo = (&Branded{}).replyTo(brand, m.ReplyTo)
	return layout(m, publicURL), plainText(m)
}
