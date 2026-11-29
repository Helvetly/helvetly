package invoicepdf

import (
	"bytes"
	"testing"

	"helvetly.com/api/internal/invoicecalc"
	"helvetly.com/api/internal/store"
)

func TestSalesTaxLabel(t *testing.T) {
	for _, c := range []struct {
		j    store.SalesTaxJurisdiction
		want string
	}{
		{store.SalesTaxJurisdiction{Name: "California", Level: "state", Rate: "6.0"}, "California State 6.00%"},
		{store.SalesTaxJurisdiction{Name: "Los Angeles", Level: "county", Rate: "0.25"}, "Los Angeles County 0.25%"},
		{store.SalesTaxJurisdiction{Name: "Los Angeles County", Level: "county", Rate: "0.25"}, "Los Angeles County 0.25%"},
		{store.SalesTaxJurisdiction{Name: "Los Angeles County Transactions and Use Tax", Level: "district", Rate: "1.0"},
			"Los Angeles County Transactions and Use Tax 1.00%"},
	} {
		if got := SalesTaxLabel(c.j); got != c.want {
			t.Errorf("%+v: %q, want %q", c.j, got, c.want)
		}
	}
}

// A US seller's invoice prints the sales tax per jurisdiction instead of the VAT summary.
func TestSalesTaxRows(t *testing.T) {
	d := sample("en", 1)
	d.Bill, d.Invoice.Payment.QRBill, d.Invoice.VATMode, d.Invoice.Currency = nil, false, invoicecalc.None, "USD"
	d.Invoice.VATBreakdown = []invoicecalc.Group{{Category: "O", TaxableAmount: d.Invoice.NetTotal}}
	d.Invoice.VATTotal, d.Invoice.RoundingAmount = 0, 0
	d.Invoice.SalesTax = &store.SalesTax{Amount: 2350, Jurisdictions: []store.SalesTaxJurisdiction{
		{Name: "California", Level: "state", Rate: "6.0", Amount: 1500}, {Name: "Los Angeles County", Level: "county", Rate: "3.4", Amount: 850}}}
	d.Invoice.Total = d.Invoice.NetTotal + 2350
	text := pageText(t, d)
	for _, want := range []string{"California State 6.00%", "Los Angeles County 3.40%", "USD 15.00", "USD 8.50"} {
		if !bytes.Contains(text, unicodePDFLiteral(want)) {
			t.Errorf("%q missing", want)
		}
	}
	if bytes.Contains(text, unicodePDFLiteral("VAT")) {
		t.Error("a sales tax invoice mentions VAT")
	}
	d.Invoice.SalesTax = &store.SalesTax{Reason: "not_collecting", Jurisdictions: []store.SalesTaxJurisdiction{}}
	if !bytes.Contains(pageText(t, d), unicodePDFLiteral("Sales tax (none)")) {
		t.Error("no row for an invoice without sales tax")
	}
}
