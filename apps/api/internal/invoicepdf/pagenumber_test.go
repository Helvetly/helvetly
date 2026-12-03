package invoicepdf

import (
	"bytes"
	"fmt"
	"math"
	"testing"

	"codeberg.org/go-pdf/fpdf"

	"helvetly.com/api/internal/pdffont"
)

// footerWidth: the width in mm of s in the footer's font.
func footerWidth(s string) float64 {
	txt := pdffont.New(fpdf.New("P", "mm", "A4", ""))
	txt.Font("", 8)
	return txt.Width(s)
}

// A one-page invoice prints no page number; a longer one "Page N of M" on each invoice page. The page number and
// the contact line are centred on the page's width, on A4 and on US Letter.
func TestPageNumbers(t *testing.T) {
	tests := []struct {
		name   string
		d      Document
		pageW  float64
		single bool
	}{
		{"one page, A4", sample("en", 1), 210, true},
		{"several pages, A4", sample("en", 60), 210, false},
		{"one page, Letter", usSample(1), 215.9, true},
		{"several pages, Letter", usSample(60), 215.9, false},
	}
	centred := func(t *testing.T, page []byte, s string, pageW float64) {
		t.Helper()
		p, ok := at(page, s)
		if !ok {
			t.Fatalf("%q not printed", s)
		}
		if mid := p.x + footerWidth(s)/2; math.Abs(mid-pageW/2) > 0.35 { // 1 pt
			t.Errorf("%q centred at %.2f mm, want %.2f", s, mid, pageW/2)
		}
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			pages := invoicePages(t, tt.d)
			if tt.single != (len(pages) == 1) {
				t.Fatalf("%d invoice pages", len(pages))
			}
			contact := *tt.d.Seller.Email
			for i, page := range pages {
				centred(t, page, contact, tt.pageW)
				if tt.single {
					for _, p := range texts(page) {
						if bytes.Contains(p.literal, unicodePDFLiteral("Page")[:len(unicodePDFLiteral("Page"))-1]) {
							t.Errorf("one page prints a page number: %s", p.literal)
						}
					}
					continue
				}
				centred(t, page, fmt.Sprintf("Page %d of %d", i+1, len(pages)), tt.pageW)
			}
		})
	}
}

// "Created with Helvetly" stays on a one-page document, alone and centred.
func TestSentWithOnOnePage(t *testing.T) {
	d := sample("en", 1)
	d.SentWith = true
	pages := invoicePages(t, d)
	if len(pages) != 1 {
		t.Fatalf("%d pages", len(pages))
	}
	p, ok := at(pages[0], "Created with Helvetly")
	if !ok {
		t.Fatal("no Created with Helvetly")
	}
	if mid := p.x + footerWidth("Created with Helvetly")/2; math.Abs(mid-105) > 0.35 {
		t.Errorf("centred at %.2f mm", mid)
	}
}
