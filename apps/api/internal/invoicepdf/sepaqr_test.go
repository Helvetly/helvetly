package invoicepdf

import (
	"bytes"
	"testing"

	"helvetly.com/api/internal/dunningcalc"
	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/swissqr"
)

func TestAustrianPaymentQRInPDF(t *testing.T) {
	d := sample("de", 1)
	d.Seller.Country = "AT"
	d.Invoice.Currency, d.Bill = "EUR", nil
	d.Invoice.Payment = store.InvoicePaymentInfo{
		IBAN: ptr("AT611904300234573201"), ReferenceType: "SCOR",
		Reference: ptr(swissqr.SCOR("2026000001")), QRBill: true,
	}
	label := unicodePDFLiteral("SEPA QR")
	if got := bytes.Count(pageText(t, d), label); got != 1 {
		t.Fatalf("printed %d SEPA codes, want 1", got)
	}
	scheduled := withInstalments(d)
	if got := bytes.Count(pageText(t, scheduled), label); got != len(scheduled.Invoice.Instalments.Items) {
		t.Fatalf("printed %d SEPA codes for %d instalments", got, len(scheduled.Invoice.Instalments.Items))
	}
	notice := Notice{Words: ReminderWords("de", 1, 1, false), SentOn: "2026-12-20",
		Amounts: dunningcalc.Notice(d.Invoice.Payable(), 2000, 0, "", "2026-12-20", "EUR")}
	for _, enabled := range []bool{true, false} {
		d.Invoice.Payment.QRBill = enabled
		out, err := RenderReminder(d, notice)
		if err != nil {
			t.Fatal(err)
		}
		if found := bytes.Contains(bytes.Join(inflate(out), nil), label); found != enabled {
			t.Fatalf("SEPA QR on reminder = %t with payment QR enabled = %t", found, enabled)
		}
	}
	if bytes.Contains(pageText(t, d), label) {
		t.Fatal("invoice printed a payment QR after it was disabled")
	}
}
