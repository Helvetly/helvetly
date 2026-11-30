package invoicepdf

import (
	"regexp"
	"strings"
	"time"

	"helvetly.com/api/internal/invoicecalc"
	"helvetly.com/api/internal/store"
)

// Format is how a seller's PDFs and client emails write dates and amounts: the Swiss way for every seller
// (31.01.2026, CHF 1'234.50), en-US for a seller in the US (01/31/2026, $1,234.50).
type Format struct{ us bool }

// FormatOf: the format of the seller's country.
func FormatOf(sellerCountry string) Format { return Format{us: sellerCountry == "US"} }

// InvoiceFormat: the format of the invoice's seller (its snapshot), Swiss without one.
func InvoiceFormat(inv store.Invoice) Format {
	if inv.Seller == nil {
		return Format{}
	}
	return FormatOf(inv.Seller.Country)
}

// Date: "2026-01-31" as printed, any other text as it is.
func (f Format) Date(d string) string {
	if !f.us {
		return swissDate(d)
	}
	if t, err := time.Parse(time.DateOnly, d); err == nil {
		return t.Format("01/02/2006")
	}
	return d
}

// Number: the amount without currency, 1'234.50 or 1,234.50.
func (f Format) Number(m invoicecalc.Money) string {
	if f.us {
		return m.Swiss(",")
	}
	return m.Swiss("'")
}

// Amount: the amount with its currency, "CHF 1'234.50"; a US seller's dollars as "$1,234.50" (and "-$1,234.50").
func (f Format) Amount(currency string, m invoicecalc.Money) string {
	if f.us && currency == "USD" {
		if m < 0 {
			return "-$" + (-m).Swiss(",")
		}
		return "$" + m.Swiss(",")
	}
	return currency + " " + f.Number(m)
}

// einPattern: an EIN as stored (NN-NNNNNNN).
var einPattern = regexp.MustCompile(`^\d{2}-\d{7}$`)

// taxID: a party's tax number as printed: a Swiss UID with its VAT suffix, a US party's EIN of a US seller after
// "EIN", anything else as it is.
func (f Format) taxID(v *string, country, vatSuffix string) string {
	switch {
	case v == nil:
		return ""
	case f.us && country == "US" && einPattern.MatchString(*v):
		return "EIN " + *v
	case strings.HasPrefix(*v, "CHE-") && !strings.Contains(*v, " "):
		return *v + " " + vatSuffix
	}
	return *v
}
