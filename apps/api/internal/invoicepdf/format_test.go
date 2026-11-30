package invoicepdf

import (
	"bytes"
	"fmt"
	"regexp"
	"testing"

	"helvetly.com/api/internal/dunningcalc"
	"helvetly.com/api/internal/invoicecalc"
	"helvetly.com/api/internal/store"
)

func TestFormat(t *testing.T) {
	ch, us := FormatOf("CH"), FormatOf("US")
	for _, c := range []struct{ got, want string }{
		{ch.Date("2026-11-30"), "30.11.2026"},
		{FormatOf("DE").Date("2026-11-30"), "30.11.2026"},
		{us.Date("2026-11-30"), "11/30/2026"},
		{us.Date("soon"), "soon"},
		{ch.Number(123456), "1'234.56"},
		{us.Number(123456), "1,234.56"},
		{ch.Amount("CHF", 123456), "CHF 1'234.56"},
		{ch.Amount("USD", 123456), "USD 1'234.56"},
		{us.Amount("USD", 123456789), "$1,234,567.89"},
		{us.Amount("USD", -5000), "-$50.00"},
		{us.Amount("EUR", 123456), "EUR 1,234.56"},
		{InvoiceFormat(store.Invoice{}).Date("2026-11-30"), "30.11.2026"},
		{InvoiceFormat(store.Invoice{Seller: &store.Party{Country: "US"}}).Date("2026-11-30"), "11/30/2026"},
	} {
		if c.got != c.want {
			t.Errorf("%q, want %q", c.got, c.want)
		}
	}
}

func TestTaxID(t *testing.T) {
	ein, uid, de := "12-3456789", "CHE-109.322.551", "DE123456789"
	for _, c := range []struct {
		f       Format
		v       *string
		country string
		want    string
	}{
		{FormatOf("US"), &ein, "US", "EIN 12-3456789"},
		{FormatOf("US"), &ein, "CA", "12-3456789"},
		{FormatOf("CH"), &ein, "US", "12-3456789"}, // a Swiss seller's documents stay as they are
		{FormatOf("US"), &uid, "CH", "CHE-109.322.551 MWST"},
		{FormatOf("CH"), &uid, "CH", "CHE-109.322.551 MWST"},
		{FormatOf("US"), &de, "DE", "DE123456789"},
		{FormatOf("US"), nil, "US", ""},
	} {
		if got := c.f.taxID(c.v, c.country, "MWST"); got != c.want {
			t.Errorf("%v %s: %q, want %q", c.v, c.country, got, c.want)
		}
	}
}

// usSample: an invoice of a US seller to a US client, in dollars, without VAT or QR bill.
func usSample(lines int) Document {
	d := sample("en", lines)
	d.Bill, d.Invoice.Payment = nil, store.InvoicePaymentInfo{}
	d.Invoice.VATMode, d.Invoice.Currency = invoicecalc.None, "USD"
	d.Seller = store.Party{Name: "Acme Consulting LLC", Street: "Market Street", StreetNumber: "100", Zip: "94105", City: "San Francisco",
		Country: "US", VATNumber: ptr("12-3456789"), Email: ptr("billing@acme.test")}
	d.Buyer = store.Party{Name: "Globex Corp", Street: "Main Street", StreetNumber: "5", Zip: "10001", City: "New York", Country: "US",
		VATNumber: ptr("98-7654321")}
	return d
}

var mediaBox = regexp.MustCompile(`/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]`)

// A US seller's invoices and reminders are on US Letter (612 × 792 pt); everyone else's stay on A4.
func TestPageSize(t *testing.T) {
	notice := func(d Document) Notice {
		n := Notice{Words: ReminderWords("en", 1, 2, false), SentOn: "2026-12-20",
			Amounts: dunningcalc.Notice(d.Invoice.Payable(), 0, 0, "", "2026-12-20", d.Invoice.Currency)}
		n.Title = n.Words.Title
		return n
	}
	for _, c := range []struct {
		name string
		d    Document
		want string
	}{
		{"CH", sample("de", 2), "595.28 841.89"},
		{"US", usSample(2), "612.00 792.00"},
	} {
		invoice, err := Render(c.d)
		if err != nil {
			t.Fatal(err)
		}
		reminder, err := RenderReminder(c.d, notice(c.d))
		if err != nil {
			t.Fatal(err)
		}
		for kind, out := range map[string][]byte{"invoice": invoice, "reminder": reminder} {
			boxes := mediaBox.FindAllSubmatch(out, -1)
			if len(boxes) == 0 {
				t.Fatalf("%s %s: no page size", c.name, kind)
			}
			for _, b := range boxes {
				if got := string(b[1]) + " " + string(b[2]); got != c.want {
					t.Errorf("%s %s: page %s, want %s", c.name, kind, got, c.want)
				}
			}
		}
	}
}

// On Letter the footer keeps its distance from the bottom edge and the body stays above it, over several pages;
// amounts, dates and the EIN are printed the American way.
func TestUSLetterLayout(t *testing.T) {
	d := usSample(60)
	d.Invoice.Footer = ptr("Thank you for your business.")
	pages := invoicePages(t, d)
	if len(pages) < 2 {
		t.Fatalf("%d pages, want several", len(pages))
	}
	const letterH, offset = 279.4, 297 - 279.4
	for i, page := range pages {
		for _, p := range texts(page) {
			if y := p.y - offset; y > letterH-8 { // texts measures from an A4 page's top edge; A4 keeps the same 9 mm below the page number
				t.Errorf("page %d: %s at %.1f mm, past the Letter page's bottom margin", i+1, p.literal, y)
			}
		}
		number, ok := at(page, fmt.Sprintf("Page %d of %d", i+1, len(pages)))
		if !ok {
			t.Errorf("page %d: no page number", i+1)
		} else if number.y-offset < 260 {
			t.Errorf("page %d: page number at %.1f mm, not in the footer", i+1, number.y-offset)
		}
	}
	text := pageText(t, usSample(1))
	for _, want := range []string{"EIN 12-3456789", "EIN 98-7654321", "Date: 11/05/2026", "Due date: 12/05/2026", "$225.00", "Price USD"} {
		if !bytes.Contains(text, unicodePDFLiteral(want)) {
			t.Errorf("%q missing", want)
		}
	}
	for _, unwanted := range []string{"Date: 05.11.2026", "USD 225.00"} {
		if bytes.Contains(text, unicodePDFLiteral(unwanted)) {
			t.Errorf("%q printed", unwanted)
		}
	}
}
