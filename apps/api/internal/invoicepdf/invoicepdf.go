// Package invoicepdf renders an invoice or credit note as an A4 PDF (US Letter for a US seller) in its language, with a
// Swiss QR bill page laid out to the SIX implementation guidelines (Swiss Payment Standards 2.3).
package invoicepdf

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg" // logo sizes
	_ "image/png"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"codeberg.org/go-pdf/fpdf"
	"golang.org/x/text/language"
	"golang.org/x/text/language/display"

	"helvetly.com/api/internal/invoicecalc"
	"helvetly.com/api/internal/pdffont"
	phonefmt "helvetly.com/api/internal/phone"
	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/swissqr"
)

type Document struct {
	HideFooterPhone bool
	HideFooterEmail bool
	Invoice         store.Invoice // lines, totals, dates, kind, number and payment details
	Seller          store.Party
	Phone           *string
	Website         *string // printed as its domain in the footer contact line
	Buyer           store.Party
	BankName        *string
	BIC             *string
	Bill            *swissqr.Bill // nil: no QR bill page
	Draft           bool          // watermark the invoice pages; the QR bill page says so above the slip
	Created         time.Time     // the PDF's creation date
	Logo            []byte        // PNG or JPEG (checked with CheckLogo), nil for none
	Refund          bool          // credit note on a paid invoice: its amount is paid back, not offset
	SelfBilled      bool          // credit note against a self-billed invoice: printed like one
	SentWith        bool          // the page footer ends with "Created with Helvetly" (Free and Basic)
}

// LogoMaxW × LogoMaxH: the logo box on the first page, in mm, the shape the platform crops every document logo to
// (DOCUMENT_LOGO_BOX_MM in apps/platform/src/lib/logo-crop.ts, held to it by a test): 4.88 : 1, so a wordmark like
// a 697 × 143 one prints at the box's full width and height. It is as wide as the text beside it leaves room for,
// never less than logoMinW. A logo is never drawn larger than its pixels at 96 dpi, so a small image is not blown up
// into a blurry one.
const (
	LogoMaxW, LogoMaxH = 80.0, 16.4
	logoMinW           = 45.0
	logoGap            = 5.0 // between the logo and the header's title and details
	letterheadGap      = 10.0
	mmPerPixel         = 25.4 / 96
)

// logoType: the fpdf image type of PNG or JPEG bytes, "" for anything else.
func logoType(b []byte) string {
	switch http.DetectContentType(b) {
	case "image/png":
		return "PNG"
	case "image/jpeg":
		return "JPG"
	}
	return ""
}

// CheckLogo: nil when the image is a PNG or JPEG that fpdf can embed (it refuses, for one, interlaced and
// 16-bit PNGs).
func CheckLogo(b []byte) (err error) {
	defer func() { // fpdf panics on some malformed images instead of returning an error
		if p := recover(); p != nil {
			err = fmt.Errorf("image cannot be embedded: %v", p)
		}
	}()
	t := logoType(b)
	if t == "" {
		return errors.New("not a PNG or JPEG image")
	}
	pdf := fpdf.New("P", "mm", "A4", "")
	pdf.RegisterImageOptionsReader("logo", fpdf.ImageOptions{ImageType: t}, bytes.NewReader(b))
	return pdf.Error()
}

// logoSize fits w × h pixels into the logo box, room mm wide within logoMinW – LogoMaxW, keeping the aspect ratio.
func logoSize(w, h, room float64) (float64, float64) {
	maxW := min(max(room, logoMinW), LogoMaxW)
	scale := min(maxW/(w*mmPerPixel), LogoMaxH/(h*mmPerPixel), 1)
	return w * mmPerPixel * scale, h * mmPerPixel * scale
}

// logo draws the document's logo top left, at most room mm wide (logoSize), and returns its size; 0, 0 for none.
func (r *renderer) logo(room float64) (float64, float64) {
	if r.d.Logo == nil {
		return 0, 0
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(r.d.Logo))
	if err != nil {
		return 0, 0
	}
	opts := fpdf.ImageOptions{ImageType: logoType(r.d.Logo)}
	r.pdf.RegisterImageOptionsReader("logo", opts, bytes.NewReader(OnWhite(r.d.Logo)))
	w, h := logoSize(float64(cfg.Width), float64(cfg.Height), room)
	r.pdf.ImageOptions("logo", left, 15, w, h, false, opts, 0, "")
	return w, h
}

// widest: the width of the longest of lines in the given font.
func (r *renderer) widest(style string, size float64, lines ...string) float64 {
	r.set(style, size)
	w := 0.0
	for _, s := range lines {
		w = max(w, r.txt.Width(s))
	}
	return w
}

const (
	left, right, contentW = 20.0, 190.0, 170.0
	pageBottom            = 272.0  // the body's lowest line without a footer text
	footerH, footerMax    = 3.4, 8 // the footer text's line height and most lines: it must leave the body room
	// the page footer's rows, apart enough to read as footer text, contact line and page number, not one block
	contactY, pageNoY, footerGap = 279.0, 285.0, 6.0
)

type renderer struct {
	pdf *fpdf.Fpdf
	txt *pdffont.Text // Liberation Sans (SIX IG 2.3 §3.4), any other script from its fallbacks
	l   labels
	d   Document
	// contact: the issuer's email and phone, one line in the footer of the invoice pages ("" prints none)
	contact string
	footer  []string // the document's footer text, wrapped, printed above the contact line on every invoice page
	bottom  float64  // the body's lowest line: above the footer text
	f       Format   // the seller's dates and amounts
	pageW   float64  // 210 on A4, 215.9 on US Letter
	offset  float64  // how much shorter than A4 the page is: the footer keeps its distance from the bottom edge
	pages   int      // the numbered pages, known from a first rendering; under 2 prints no page number
}

// paper: a seller's page, A4, or US Letter for a seller in the US.
func paper(sellerCountry string) (size string, w, offset float64) {
	if sellerCountry == "US" {
		return "Letter", 215.9, 297 - 279.4
	}
	return "A4", 210, 0
}

// Render returns the PDF; an error means the document could not be produced and must not be shipped.
func Render(d Document) ([]byte, error) {
	return Numbered(func(pages int) ([]byte, int, error) { return render(d, pages) })
}

// render returns the PDF and its invoice pages (the QR bill pages are not numbered), numbered as of pages.
func render(d Document, pages int) ([]byte, int, error) {
	r, onQRPage, err := newRenderer(d, TitleFor(d.Invoice)+" "+number(d.Invoice))
	if err != nil {
		return nil, 0, err
	}
	pdf, l := r.pdf, r.l
	r.pages = pages
	r.invoicePages()
	numbered := pdf.PageNo()
	if bills := instalmentBills(d); bills != nil {
		for i, b := range bills {
			pdf.AddPage() // closes the previous page, running its footer first
			*onQRPage = true
			r.set("B", 12)
			r.cell(left, 20, contentW, 6, instalmentOf(l, d.Invoice.Instalments.Items[i], len(bills)), "L")
			if err := r.qrBill(b); err != nil {
				return nil, 0, err
			}
		}
	} else if d.Bill != nil {
		pdf.AddPage() // closes the last invoice page, running its footer first
		*onQRPage = true
		if err := r.qrBill(*d.Bill); err != nil {
			return nil, 0, err
		}
	}
	out, err := r.output()
	return out, numbered, err
}

// newRenderer starts the PDF of d: fonts, metadata and the footer (draft mark, page numbers). The footer reads
// *onQRPage, which the caller sets once it adds the QR bill pages.
func newRenderer(d Document, title string) (*renderer, *bool, error) {
	l, ok := languages[d.Invoice.Language]
	if !ok {
		return nil, nil, fmt.Errorf("invoice pdf: no labels for language %q", d.Invoice.Language)
	}
	size, pageW, offset := paper(d.Seller.Country)
	pdf := fpdf.New("P", "mm", size, "")
	pdf.SetCreationDate(d.Created)
	pdf.SetMargins(left, 15, pageW-right)
	pdf.SetAutoPageBreak(false, 0)
	pdf.SetTitle(title, true)
	pdf.SetAuthor(d.Seller.Name, true)
	r := &renderer{pdf: pdf, txt: pdffont.New(pdf), l: l, d: d, bottom: pageBottom - offset, f: FormatOf(d.Seller.Country),
		pageW: pageW, offset: offset}
	onQRPage := new(bool)
	pdf.SetFooterFunc(func() {
		switch {
		case r.d.Draft && *onQRPage: // nothing may be printed over the payment part (SIX IG 3.5)
			r.set("B", 40)
			pdf.SetTextColor(220, 150, 150)
			r.cell(0, 80, pageW, 16, l.Draft, "C")
			pdf.SetTextColor(0, 0, 0)
		case r.d.Draft:
			r.watermark()
		}
		if !*onQRPage { // the QR bill page has no page number
			r.set("", 8)
			pdf.SetTextColor(110, 110, 110)
			// centred on the page, not the content column: on US Letter that is 3 mm left of the middle
			if r.contact != "" {
				r.cell(0, contactY-offset, pageW, 4, r.contact, "C")
			}
			r.lines(0, r.footerTop(), pageW, footerH, r.footer, "C")
			r.cell(0, pageNoY-offset, pageW, 4, footerLine(l, r.d.SentWith, PageText(l.Page, pdf.PageNo(), r.pages)), "C")
			pdf.SetTextColor(0, 0, 0)
		}
	})
	return r, onQRPage, nil
}

func (r *renderer) output() ([]byte, error) {
	var out bytes.Buffer
	if err := r.pdf.Output(&out); err != nil {
		return nil, fmt.Errorf("invoice pdf: %w", err)
	}
	return out.Bytes(), nil
}

// receivable: the kinds the buyer pays to the workspace, which print the payment terms.
var receivable = map[string]bool{"invoice": true, "partial": true, "prepayment": true, "debit_note": true, "corrected": true}

func number(inv store.Invoice) string {
	if inv.Number == nil {
		return ""
	}
	return *inv.Number
}

// ---- drawing helpers ----

func (r *renderer) set(style string, size float64) { r.txt.Font(style, size) }

func (r *renderer) cell(x, y, w, h float64, s, align string) {
	r.pdf.SetXY(x, y)
	r.txt.Cell(w, h, s, align)
}

// wrap splits text at its line breaks and to width w in the current font.
func (r *renderer) wrap(s string, w float64) []string { return r.txt.Wrap(s, w) }

// lines writes pre-wrapped (translated) lines from y and returns the y below them.
func (r *renderer) lines(x, y, w, h float64, ls []string, align string) float64 {
	for _, s := range ls {
		r.cell(x, y, w, h, s, align)
		y += h
	}
	return y
}

func swissDate(d string) string {
	if t, err := time.Parse(time.DateOnly, d); err == nil {
		return t.Format("02.01.2006")
	}
	return d
}

func (r *renderer) watermark() {
	p := r.pdf
	p.TransformBegin()
	p.TransformRotate(45, r.pageW/2, 148-r.offset/2)
	p.SetAlpha(0.12, "Normal")
	r.set("B", 96)
	p.SetTextColor(200, 0, 0)
	r.cell(0, 136-r.offset/2, r.pageW, 24, r.l.Draft, "C")
	p.SetTextColor(0, 0, 0)
	p.SetAlpha(1, "Normal")
	p.TransformEnd()
}

// taxID: a party's tax number as printed (Format.taxID).
func (r *renderer) taxID(p store.Party) string {
	return r.f.taxID(p.VATNumber, p.Country, r.l.VATSuffix)
}

func addressLines(p store.Party, sellerCountry string) []string {
	out := []string{p.Name, p.StreetLine()}
	city := strings.TrimSpace(p.Zip + " " + p.City)
	if p.Country != "" && p.Country != sellerCountry {
		city = p.Country + "-" + city
	}
	return append(out, city)
}

// ---- invoice pages ----

func (r *renderer) invoicePages() {
	p, inv, l := r.pdf, r.d.Invoice, r.l
	p.AddPage()
	// a self-billed invoice is drawn up by the buyer: the buyer heads it and the seller gets it
	issuer, recipient, phone, website := r.d.Seller, r.d.Buyer, r.d.Phone, r.d.Website
	if inv.Kind == "self_billed" || r.d.SelfBilled {
		issuer, recipient, phone, website = r.d.Buyer, r.d.Seller, nil, nil
	}

	// document details, beside the title in the header
	meta := [][2]string{{l.IssueDate, r.f.Date(inv.IssueDate)}}
	switch {
	case inv.ServiceDate != nil && inv.ServiceDateEnd != nil:
		meta = append(meta, [2]string{l.ServicePeriod, r.f.Date(*inv.ServiceDate) + " – " + r.f.Date(*inv.ServiceDateEnd)})
	case inv.ServiceDate != nil:
		meta = append(meta, [2]string{l.ServiceDate, r.f.Date(*inv.ServiceDate)})
	}
	if receivable[inv.Kind] || inv.Kind == "self_billed" {
		meta = append(meta, [2]string{l.DueDate, r.f.Date(inv.DueDate)})
	}
	if inv.Kind == "quote" { // a quote carries its valid-until date in DueDate
		meta = append(meta, [2]string{l.ValidUntil, r.f.Date(inv.DueDate)})
	}
	if inv.Reference != nil {
		meta = append(meta, [2]string{l.Reference, *inv.Reference})
	}
	y := r.header(strings.TrimSpace(TitleFor(inv)+" "+number(inv)), meta)
	email := issuer.Email
	if r.d.HideFooterEmail {
		email = nil
	}
	if r.d.HideFooterPhone {
		phone = nil
	}
	r.contact = contactLine(email, phone, website)
	r.setFooter(inv.Footer) // before any page closes: each page's footer prints it
	// clear room under the header's dates, and the lines table clear of the addresses
	y = r.parties(max(y+10, 49), issuer, recipient) + 9

	var subtitles []string
	if f := l.Preceding[inv.Kind]; f != "" && inv.CreditedInvoice != nil {
		subtitles = append(subtitles, fmt.Sprintf(f, inv.CreditedInvoice.Number))
	}
	switch {
	case inv.Kind == "self_billed" || r.d.SelfBilled:
		subtitles = append(subtitles, l.SelfBilling)
	case inv.Kind == "proforma":
		subtitles = append(subtitles, l.NotVATInvoice)
	}
	if inv.Plan != nil && inv.Plan.Seq >= 1 {
		subtitles = append(subtitles, fmt.Sprintf(l.PlanPart, inv.Plan.Seq, inv.Plan.Count))
	}
	r.set("B", 10)
	for _, s := range subtitles {
		r.cell(left, y, contentW, 5, s, "L")
		y += 6
	}
	if inv.Intro != nil {
		r.set("", 10)
		y = r.lines(left, y+1, contentW, 5, r.wrap(*inv.Intro, contentW), "L") + 4 // with the +3 below: as far from the table as the address block is above
	}
	y = r.table(y + 3)
	y = r.totals(y + 3)
	y = r.schedule(y)
	r.closing(y + 6)
}

// header draws the logo (top left) and, top right, the title with the number and the document's label: value pairs;
// it returns the y below the taller of the two.
func (r *renderer) header(title string, meta [][2]string) float64 {
	lines := make([]string, len(meta))
	for i, m := range meta {
		lines[i] = m[0] + ": " + m[1]
	}
	// The title and details are right-aligned: the logo may reach as far as the longest of them leaves free.
	text := max(r.widest("B", 14, title), r.widest("", 9.5, lines...))
	_, h := r.logo(right - text - logoGap - left)
	bottomY := 15 + h
	r.set("B", 14)
	r.cell(100, 15, right-100, 7, title, "R")
	y := 23.0
	r.set("", 9.5)
	for _, m := range meta {
		r.cell(100, y, right-100, 4.6, m[0]+": "+m[1], "R")
		y += 4.6
	}
	return max(y, bottomY)
}

// parties draws who bills (left) and who is billed (right, where a right-window envelope shows it) from y, each
// under its bold heading; it returns the y below the longer column.
func (r *renderer) parties(y float64, issuer, recipient store.Party) float64 {
	return r.partiesUnder(y, r.l.BilledBy, r.l.BilledTo, issuer, recipient)
}

// partiesUnder: parties with its own two headings (a contract's "Contractor" and "Client").
func (r *renderer) partiesUnder(y float64, leftHeading, rightHeading string, issuer, recipient store.Party) float64 {
	const colW, rightX = 80.0, 110.0
	column := func(x float64, heading string, p store.Party, extra []string) float64 {
		r.set("B", 10.5)
		r.cell(x, y, colW, 5, heading+":", "L")
		cy := y + 6.5
		r.set("", 10)
		for _, s := range addressLines(p, p.Country) { // the country gets its own line, by name
			if strings.TrimSpace(s) != "" {
				r.cell(x, cy, colW, 4.8, s, "L")
				cy += 4.8
			}
		}
		if c := countryName(p.Country, r.d.Invoice.Language); c != "" {
			r.cell(x, cy, colW, 4.8, c, "L")
			cy += 4.8
		}
		r.set("", 8.5)
		r.pdf.SetTextColor(90, 90, 90)
		for _, s := range extra {
			r.cell(x, cy+1, colW, 4, s, "L")
			cy += 4
		}
		r.pdf.SetTextColor(0, 0, 0)
		return cy
	}
	var info []string
	if v := r.taxID(issuer); v != "" {
		info = append(info, v)
	}
	var buyerInfo []string
	if v := r.taxID(recipient); v != "" {
		buyerInfo = append(buyerInfo, v)
	}
	return max(column(left, leftHeading, issuer, info), column(rightX, rightHeading, recipient, buyerInfo))
}

// contactLine joins the issuer's email and phone for the footer: "info@muster.ch · +41 44 123 45 67".
func contactLine(email, phone, website *string) string {
	var parts []string
	if email != nil && strings.TrimSpace(*email) != "" {
		parts = append(parts, strings.TrimSpace(*email))
	}
	if phone != nil && strings.TrimSpace(*phone) != "" {
		parts = append(parts, phonefmt.Display(*phone))
	}
	if website != nil && strings.TrimSpace(*website) != "" {
		parts = append(parts, websiteDomain(*website))
	}
	return strings.Join(parts, " · ")
}

// websiteDomain is a stored website as people read it: "https://www.firma.ch/" becomes "firma.ch/".
func websiteDomain(u string) string {
	u = strings.TrimSpace(u)
	u = strings.TrimPrefix(strings.TrimPrefix(u, "https://"), "http://")
	return strings.TrimSuffix(strings.TrimPrefix(u, "www."), "/")
}

// countryName: the country's name in the document's language ("Schweiz", "Switzerland"), "" for an unknown code.
func countryName(code, lang string) string {
	region, err := language.ParseRegion(code)
	if err != nil {
		return ""
	}
	return display.Regions(language.Make(lang)).Name(region)
}

// letterhead draws the issuer's block (beside the logo when there is one) and the recipient in the envelope window.
func (r *renderer) letterhead(issuer, recipient store.Party, phone *string) {
	p := r.pdf
	info := addressLines(issuer, "")[1:]
	info[len(info)-1] = strings.TrimSpace(issuer.Zip + " " + issuer.City)
	for _, s := range []*string{issuer.Email, phone} {
		if s != nil {
			info = append(info, *s)
		}
	}
	if phone != nil {
		info[len(info)-1] = phonefmt.Display(*phone)
	}
	if v := r.taxID(issuer); v != "" {
		info = append(info, v)
	}
	// seller block, right-aligned beside the logo (top left) when there is one, and clear of it
	sellerX, align := left, "L"
	text := max(r.widest("B", 11, issuer.Name), r.widest("", 8.5, info...))
	if w, _ := r.logo(right - text - letterheadGap - left); w > 0 {
		sellerX, align = max(90, left+w+letterheadGap), "R"
	}
	r.set("B", 11)
	r.cell(sellerX, 15, right-sellerX, 5, issuer.Name, align)
	r.set("", 8.5)
	y := 20.5
	for _, s := range info {
		r.cell(sellerX, y, right-sellerX, 3.8, s, align)
		y += 3.8
	}

	// buyer in the left window of a C5/6 envelope
	r.set("", 7)
	p.SetTextColor(110, 110, 110)
	r.cell(left, 47, 85, 3, senderLine(issuer.Name, issuer.StreetLine(), issuer.Zip+" "+issuer.City), "L")
	p.SetTextColor(0, 0, 0)
	y = 52
	for i, s := range addressLines(recipient, issuer.Country) {
		r.set(map[bool]string{true: "B", false: ""}[i == 0], 10)
		r.cell(left, y, 85, 4.6, s, "L")
		y += 4.6
	}
	if v := r.taxID(recipient); v != "" {
		r.set("", 8.5)
		r.cell(left, y+1, 85, 4, v, "L")
	}
}

// details writes the document's label/value pairs to the right of the address.
// clientNumber: the client number as printed (the one the person chose, else the client's own); false for none.
func clientNumber(inv store.Invoice) (string, bool) {
	if inv.ClientNumberDisplay != nil {
		return *inv.ClientNumberDisplay, *inv.ClientNumberDisplay != ""
	}
	return fmt.Sprint(inv.Client.Number), true
}

func (r *renderer) details(meta [][2]string) {
	y := 52.0
	for _, m := range meta {
		r.set("", 9)
		r.cell(120, y, 32, 4.6, m[0], "L")
		r.set("B", 9)
		r.cell(152, y, 38, 4.6, m[1], "R")
		y += 4.6
	}
}

type column struct {
	key, title string
	w          float64
	align      string
}

func (r *renderer) columns() []column {
	inv, l := r.d.Invoice, r.l
	hasDiscount := false
	for _, ln := range inv.Lines {
		hasDiscount = hasDiscount || ln.DiscountPercent > 0
	}
	cols := []column{{"pos", l.Pos, 10, "L"}, {"desc", l.Description, 0, "L"}, {"qty", l.Quantity, 24, "R"},
		{"price", l.UnitPrice + " " + inv.Currency, 24, "R"}}
	if hasDiscount {
		cols = append(cols, column{"discount", l.Discount, 15, "R"})
	}
	if inv.VATMode != invoicecalc.None {
		cols = append(cols, column{"vat", l.VAT, 15, "R"})
	}
	cols = append(cols, column{"amount", l.Amount + " " + inv.Currency, 26, "R"})
	rest := contentW
	for _, c := range cols {
		rest -= c.w
	}
	cols[1].w = rest
	return cols
}

func (r *renderer) tableHeader(cols []column, y float64) float64 {
	r.set("B", 10)
	x := left
	for _, c := range cols {
		r.cell(x, y, c.w, 6, c.title, c.align)
		x += c.w
	}
	r.pdf.SetLineWidth(0.4)
	r.pdf.Line(left, y+7.5, right, y+7.5)
	return y + 10
}

func (r *renderer) newPage() float64 {
	r.pdf.AddPage()
	return 20
}

func (r *renderer) table(y float64) float64 {
	cols := r.columns()
	y = r.tableHeader(cols, y)
	const h = 4.7
	for _, ln := range r.d.Invoice.Lines {
		r.set("", 9.5)
		desc := r.wrap(ln.Description, cols[1].w-2)
		if y+float64(len(desc))*h > r.bottom {
			y = r.tableHeader(cols, r.newPage())
			r.set("", 9.5)
		}
		qty := ln.Quantity.String()
		if ln.Unit != nil {
			qty += " " + r.l.Units[*ln.Unit]
		}
		vat := ln.VATRate.String() + " %"
		if ln.VATCategory != "S" {
			vat = ln.VATCategory
		}
		discount := ""
		if ln.DiscountPercent > 0 {
			discount = ln.DiscountPercent.String() + " %"
		}
		values := map[string]string{"pos": fmt.Sprint(ln.Position), "qty": qty, "price": r.f.Number(ln.UnitPrice),
			"discount": discount, "vat": vat, "amount": r.f.Number(ln.Amount)}
		x := left
		for _, c := range cols {
			if c.key == "desc" {
				r.lines(x, y, c.w-2, h, desc, "L")
			} else {
				r.cell(x, y, c.w, h, values[c.key], c.align)
			}
			x += c.w
		}
		y += float64(len(desc))*h + 1.5
	}
	r.pdf.SetLineWidth(0.4)
	r.pdf.Line(left, y, right, y)
	return y
}

func (r *renderer) totals(y float64) float64 {
	inv, l := r.d.Invoice, r.l
	type row struct {
		label string
		value invoicecalc.Money
		bold  bool
	}
	rows := []row{{l.Subtotal, inv.Subtotal, false}}
	if inv.DiscountAmount != 0 {
		rows = append(rows, row{fmt.Sprintf(l.DocDiscount, inv.DiscountPercent), -inv.DiscountAmount, false})
	}
	// the stored totals of a final invoice are after the deduction (invoicecalc.Deduct): each prepayment comes
	// off the subtotal at the level it is in (net when prices exclude VAT, gross otherwise)
	for _, pp := range inv.Prepayments {
		var v invoicecalc.Money
		for _, g := range pp.VATBreakdown {
			v += g.TaxableAmount
			if inv.VATMode == invoicecalc.Inclusive {
				v += g.VATAmount
			}
		}
		n := ""
		if pp.Number != nil {
			n = *pp.Number
		}
		rows = append(rows, row{strings.TrimSpace(l.Titles["prepayment"] + " " + n), -v, false})
	}
	total, final := l.TotalNoVAT, l.Payable
	if inv.VATMode != invoicecalc.None {
		total = l.Total
	}
	switch {
	case inv.Kind == "credit_note":
		final = l.Credited
	case inv.Kind == "quote": // nothing is payable yet
		final = total
	case len(inv.Prepayments) > 0 && inv.RoundingAmount == 0:
		total = l.AmountDue
	case len(inv.Prepayments) > 0:
		final = l.AmountDue
	}
	if inv.VATMode != invoicecalc.None {
		rows = append(rows, row{l.NetTotal, inv.NetTotal, false})
		for _, g := range inv.VATBreakdown {
			label := fmt.Sprintf(l.VATOn, g.Rate, r.f.Number(g.TaxableAmount))
			if g.Category != "S" {
				label += " (" + g.Category + ")"
			}
			rows = append(rows, row{label, g.VATAmount, false})
		}
	}
	if st := inv.SalesTax; st != nil { // a US seller: sales tax per jurisdiction instead of VAT
		for _, j := range st.Jurisdictions {
			rows = append(rows, row{SalesTaxLabel(j), j.Amount, false})
		}
		if len(st.Jurisdictions) == 0 {
			rows = append(rows, row{l.SalesTaxNone, 0, false})
		}
	}
	rows = append(rows, row{total, inv.Total, inv.RoundingAmount == 0})
	if inv.RoundingAmount != 0 {
		rows = append(rows, row{l.Rounding, inv.RoundingAmount, false}, row{final, inv.Payable(), true})
	}
	if y+float64(len(rows))*5.4+4 > r.bottom {
		y = r.newPage()
	}
	// labels bold and right-aligned beside their amounts; a full-width rule above the amount that counts
	for _, rw := range rows {
		if rw.bold {
			y += 1.5
			r.pdf.SetLineWidth(0.4)
			r.pdf.Line(left, y, right, y)
			y += 2.5
		}
		r.set("B", 10)
		r.cell(90, y, 66, 6, rw.label, "R")
		r.set("", 10)
		r.cell(158, y, 32, 6, r.f.Amount(inv.Currency, rw.value), "R")
		y += 5.4
	}
	return y
}

// schedule lists the instalments below the totals; it returns y unchanged without them.
func (r *renderer) schedule(y float64) float64 {
	if r.d.Invoice.Instalments == nil || len(r.d.Invoice.Instalments.Items) == 0 {
		return y
	}
	items, l, cur := r.d.Invoice.Instalments.Items, r.l, r.d.Invoice.Currency
	if y+6+float64(len(items)+2)*5 > r.bottom {
		y = r.newPage()
	} else {
		y += 6
	}
	r.set("B", 9)
	r.cell(110, y, 80, 5, l.Schedule, "L")
	y += 5
	r.cell(110, y, 16, 5, l.InstalmentNo, "L")
	r.cell(126, y, 30, 5, l.InstalmentDue, "L")
	r.cell(156, y, 34, 5, l.Amount, "R")
	r.pdf.SetLineWidth(0.2)
	r.pdf.Line(110, y+5.3, right, y+5.3)
	y += 6
	r.set("", 9)
	for _, it := range items {
		r.cell(110, y, 16, 5, fmt.Sprint(it.Seq), "L")
		r.cell(126, y, 30, 5, r.f.Date(it.DueDate), "L")
		r.cell(156, y, 34, 5, r.f.Amount(cur, it.Amount), "R")
		y += 5
	}
	return y
}

// closing writes the VAT notes, the payment terms and bank details, and the footer text.
func (r *renderer) closing(y float64) {
	inv, l := r.d.Invoice, r.l
	var notes []string
	switch inv.VATMode {
	case invoicecalc.None:
		// Only a German small business must say why it charges no VAT (§ 19 UStG); elsewhere no note is required.
		if r.d.Seller.Country == "DE" {
			notes = append(notes, l.SmallBusinessDE)
		}
	case invoicecalc.Inclusive:
		notes = append(notes, l.InclusiveNote)
	}
	for _, c := range invoicecalc.Categories {
		for _, g := range inv.VATBreakdown {
			if g.Category == c && l.CategoryNotes[c] != "" && inv.VATMode != invoicecalc.None {
				note := l.CategoryNotes[c]
				if r.d.Seller.Country != "CH" && r.d.Seller.Country != "LI" {
					// The language does not identify the applicable tax jurisdiction.
					if generic := foreignCategoryNotes[inv.Language][c]; generic != "" {
						note = generic
					}
				}
				notes = append(notes, note)
				break
			}
		}
	}
	var block []string
	r.set("", 9)
	for _, n := range notes {
		block = append(block, r.wrap(n, contentW)...)
	}
	y = r.block(y, block)
	// the editor's groups as labelled blocks: client and contract numbers, then the bank and reference
	var contract, payment [][2]string
	if n, ok := clientNumber(inv); ok {
		contract = append(contract, [2]string{l.ClientNumber, n})
	}
	if inv.ContractReference != nil && *inv.ContractReference != "" {
		contract = append(contract, [2]string{l.ContractNumber, *inv.ContractReference})
	}
	if receivable[inv.Kind] {
		if inv.Payment.IBAN != nil && r.d.Seller.Name != "" { // the payee a transfer names
			payment = append(payment, [2]string{l.AccountHolder, r.d.Seller.Name})
		}
		if r.d.BankName != nil && *r.d.BankName != "" {
			payment = append(payment, [2]string{l.BankName, *r.d.BankName})
		}
		if r.d.BIC != nil && *r.d.BIC != "" {
			payment = append(payment, [2]string{l.BIC, *r.d.BIC})
		}
		if inv.Payment.IBAN != nil {
			payment = append(payment, [2]string{"IBAN", swissqr.FormatIBAN(*inv.Payment.IBAN)})
		}
		if ref := paymentReference(inv.Payment.ReferenceType, inv.Payment.Reference); ref != "" {
			payment = append(payment, [2]string{l.PaymentReference, ref})
		}
	}
	y = r.pairs(y, 4, l.ContractDetails, contract)
	y = r.pairs(y, map[bool]float64{true: 8, false: 4}[len(contract) > 0], l.PaymentDetails, payment)
	if inv.Kind == "credit_note" && r.d.Refund {
		y = r.block(y, []string{"", l.Refunded})
	}
	if inv.Instalments == nil || len(inv.Instalments.Items) == 0 {
		y = r.sepaQR(y, inv.Payable(), inv.Payment.Reference, "")
	} else {
		for _, it := range inv.Instalments.Items {
			y = r.sepaQR(y, it.Amount, it.Reference, instalmentOf(l, it, len(inv.Instalments.Items)))
		}
	}
	if inv.Payment.RevolutURL != nil {
		y = r.revolut(y+4, *inv.Payment.RevolutURL)
	}
}

// setFooter wraps the footer text for the page footer (at most footerMax lines, the last one ending in "…" when
// cut) and raises the body's bottom above it.
func (r *renderer) setFooter(text *string) {
	if text == nil || strings.TrimSpace(*text) == "" {
		return
	}
	r.set("", 8)
	r.footer = r.wrap(strings.TrimSpace(*text), contentW)
	if len(r.footer) > footerMax {
		r.footer = r.footer[:footerMax]
		r.footer[footerMax-1] += " …"
	}
	r.bottom = min(pageBottom-r.offset, r.footerTop()-3)
}

// footerTop: where the footer text starts, footerGap above the contact line, or the page number without one.
func (r *renderer) footerTop() float64 {
	y := pageNoY - r.offset
	if r.contact != "" {
		y = contactY - r.offset
	}
	return y - footerGap - float64(len(r.footer))*footerH
}

// pairs writes a bold heading and its rows (grey label, black value beside the block's own longest label), kept
// together on one page; nothing without rows. It returns the y below them.
// pairs prints a labelled block gap below y (more between two blocks than after the text above them).
func (r *renderer) pairs(y, gap float64, heading string, rows [][2]string) float64 {
	const h = 4.4
	if len(rows) == 0 {
		return y
	}
	r.set("", 9)
	labelW := 0.0
	for _, p := range rows {
		labelW = max(labelW, r.txt.Width(p[0]+":"))
	}
	labelW += pairGap
	if y += gap; y+float64(len(rows)+1)*h > r.bottom {
		y = r.newPage()
	}
	r.set("B", 9)
	r.cell(left, y, contentW, h, heading+":", "L")
	y += h
	r.set("", 9)
	for _, p := range rows {
		r.pdf.SetTextColor(110, 110, 110)
		r.cell(left, y, labelW, h, p[0]+":", "L")
		r.pdf.SetTextColor(0, 0, 0)
		r.cell(left+labelW, y, contentW-labelW, h, p[1], "L")
		y += h
	}
	return y
}

const pairGap = 4.0 // between a block's longest label and its values

// paymentReference: the reference as printed, in blocks; "" without one.
func paymentReference(refType string, ref *string) string {
	switch {
	case ref == nil:
		return ""
	case refType == "QRR":
		return swissqr.FormatQRR(*ref)
	}
	return swissqr.FormatSCOR(*ref)
}

// block writes pre-wrapped lines from y, continuing on a new page at the bottom; returns the y below them.
func (r *renderer) block(y float64, block []string) float64 {
	const h = 4.4
	r.set("", 9)
	for _, s := range block {
		if y+h > r.bottom {
			y = r.newPage()
			r.set("", 9)
		}
		y = r.lines(left, y, contentW, h, []string{s}, "L")
	}
	return y
}

// revolut draws "Pay with Revolut": a small QR code of the revolut.me link, the link (clickable), and the
// amount and reference to enter, since the link itself carries neither.
func (r *renderer) revolut(y float64, url string) float64 {
	const size = 22.0
	if y+size > r.bottom {
		y = r.newPage()
	}
	if err := r.qrModules(url, left, y, size); err != nil {
		r.pdf.SetError(fmt.Errorf("revolut qr: %w", err))
		return y
	}
	inv, x := r.d.Invoice, left+size+4
	r.set("B", 9.5)
	r.cell(x, y+2, contentW-size-4, 5, r.l.PayWithRevolut, "L")
	r.set("", 9)
	r.pdf.SetTextColor(0, 80, 200)
	r.pdf.SetXY(x, y+7.5)
	r.pdf.CellFormat(r.pdf.GetStringWidth(url), 4.4, url, "", 0, "L", false, 0, url)
	r.pdf.SetTextColor(0, 0, 0)
	details := fmt.Sprintf(r.l.RevolutAmount, inv.Currency, r.f.Number(inv.Payable()))
	if n := number(inv); n != "" {
		details += " · " + fmt.Sprintf(r.l.RevolutNote, n)
	}
	r.cell(x, y+12.5, contentW-size-4, 4.4, details, "L")
	return y + size
}

// senderLine is the return address over the window: the parts that are filled in, so missing company details
// never print as ", ,".
func senderLine(parts ...string) string {
	kept := make([]string, 0, len(parts))
	for _, p := range parts {
		if p = strings.TrimSpace(p); p != "" {
			kept = append(kept, p)
		}
	}
	return strings.Join(kept, ", ")
}

// footerLine joins a page's footer texts that are not empty, followed by "Created with Helvetly" when sent says so.
func footerLine(l labels, sent bool, parts ...string) string {
	if sent {
		parts = append(parts, l.MadeWith+" Helvetly")
	}
	return strings.Join(slices.DeleteFunc(parts, func(s string) bool { return s == "" }), "  ·  ")
}

// PageText is a page's number in format ("Page %d of {nb}") once there are pages pages; "" for a single page.
func PageText(format string, page, pages int) string {
	if pages < 2 {
		return ""
	}
	return strings.Replace(fmt.Sprintf(format, page), "{nb}", strconv.Itoa(pages), 1)
}

// Numbered renders a document whose page count its footers print, known only once it is rendered: first as one
// page (no page number), then, when it took more, again with the count. render returns the document and its pages.
func Numbered[T any](render func(pages int) (T, int, error)) (T, error) {
	out, pages, err := render(1)
	if err != nil || pages < 2 {
		return out, err
	}
	out, _, err = render(pages)
	return out, err
}

// SalesTaxLabel names a jurisdiction's row: "California State 6.00%", "Los Angeles County 0.25%".
func SalesTaxLabel(j store.SalesTaxJurisdiction) string {
	name := j.Name
	suffix := map[string]string{"state": " State", "county": " County", "city": " City"}[j.Level]
	if suffix != "" && !strings.HasSuffix(name, suffix) {
		name += suffix
	}
	rate := j.Rate
	if r, err := strconv.ParseFloat(j.Rate, 64); err == nil {
		rate = strconv.FormatFloat(r, 'f', 2, 64)
	}
	return name + " " + rate + "%"
}
