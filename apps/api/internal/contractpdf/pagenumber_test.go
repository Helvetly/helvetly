package contractpdf

import (
	"bytes"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"testing"

	"codeberg.org/go-pdf/fpdf"

	"helvetly.com/api/internal/pdffont"
)

var placedText = regexp.MustCompile(`BT ([\d.]+) [\d.]+ Td \(((?:\\.|[^\\)])*)\)Tj`)

// footerX: where s last starts (the footer is drawn after the page's body, the title head too), in mm; false when
// it is not printed.
func footerX(pdf []byte, s string) (x float64, ok bool) {
	for _, m := range placedText.FindAllSubmatch(pdf, -1) {
		if bytes.Equal(m[2], text(s)) {
			pt, _ := strconv.ParseFloat(string(m[1]), 64)
			x, ok = pt*25.4/72, true
		}
	}
	return x, ok
}

// A one-page contract prints no page number, a longer one "Page N of M" after its label; the line is centred on
// the page, A4 or US Letter.
func TestPageNumbers(t *testing.T) {
	tests := []struct {
		name, law string
		clauses   int
		pageW     float64
	}{
		{"one page, A4", "CH", 0, 210},
		{"several pages, A4", "CH", 30, 210},
		{"one page, Letter", "US-CA", 0, 215.9},
		{"several pages, Letter", "US-CA", 30, 215.9},
	}
	measure := pdffont.New(fpdf.New("P", "mm", "A4", ""))
	measure.Font("", 8)
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			d := sample("en", tt.clauses)
			d.Law, d.Schedule = tt.law, nil
			if tt.clauses == 0 {
				d.NoSignatures = true
			}
			out := render(t, d)
			if tt.clauses == 0 && out.Pages != 1 || tt.clauses > 0 && out.Pages < 2 {
				t.Fatalf("%d pages", out.Pages)
			}
			if out.Pages == 1 && bytes.Contains(out.PDF, text("Page ")) {
				t.Error("one page prints a page number")
			}
			lines := []string{"Contract 2026/C/001"}
			if out.Pages > 1 {
				lines = nil
				for i := 1; i <= out.Pages; i++ {
					lines = append(lines, fmt.Sprintf("Contract 2026/C/001  ·  Page %d of %d", i, out.Pages))
				}
			}
			for _, s := range append(lines, "info@muster.ch") {
				x, ok := footerX(out.PDF, s)
				if !ok {
					t.Fatalf("%q not printed", s)
				}
				if mid := x + measure.Width(s)/2; math.Abs(mid-tt.pageW/2) > 0.35 { // 1 pt
					t.Errorf("%q centred at %.2f mm, want %.2f", s, mid, tt.pageW/2)
				}
			}
		})
	}
}
