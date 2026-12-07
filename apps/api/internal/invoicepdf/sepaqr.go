package invoicepdf

import (
	"fmt"
	"strings"

	"helvetly.com/api/internal/invoicecalc"
	"helvetly.com/api/internal/sepaqr"
)

func (r *renderer) sepaQR(y float64, amount invoicecalc.Money, ref *string, detail string) float64 {
	inv := r.d.Invoice
	if !inv.Payment.QRBill || (r.d.Seller.Country != "AT" && r.d.Seller.Country != "DE") || inv.Currency != "EUR" || inv.Payment.IBAN == nil {
		return y
	}
	var reference string
	if ref != nil {
		reference = *ref
	}
	payload := sepaqr.Payload(r.d.Seller.Name, *inv.Payment.IBAN, amount, reference, strings.TrimSpace(number(inv)+" "+detail))
	if payload == "" {
		return y
	}
	const size, quiet = 26.0, 4.0
	const height = size + 2*quiet
	y += 4
	if y+height > r.bottom {
		y = r.newPage()
	}
	if err := r.qrModules(payload, left+quiet, y+quiet, size); err != nil {
		r.pdf.SetError(fmt.Errorf("SEPA payment QR: %w", err))
		return y
	}
	x := left + height
	r.set("B", 9.5)
	r.cell(x, y+quiet, right-x, 5, "SEPA QR", "L")
	r.set("", 9)
	r.cell(x, y+quiet+5, right-x, 5, r.f.Amount(inv.Currency, amount), "L")
	if detail != "" {
		r.cell(x, y+quiet+10, right-x, 5, detail, "L")
	}
	return y + height
}
