package invoices

import (
	"net/http"
	"slices"
	"testing"
)

// SIX IG 2.4 (§2.8, §4.3.2): a QR-IBAN with its QR reference is for CHF only; a normal Swiss IBAN takes CHF and EUR.
func TestQRBillCurrencyByAccount(t *testing.T) {
	cases := []struct {
		name, iban, currency string
		qrBill               bool
		reference            string
	}{
		{"QR-IBAN in CHF: QR reference", "CH44 3199 9123 0008 8901 2", "CHF", true, "QRR"},
		{"IBAN in CHF: creditor reference", "CH93 0076 2011 6238 5295 7", "CHF", true, "SCOR"},
		{"IBAN in EUR: creditor reference", "CH93 0076 2011 6238 5295 7", "EUR", true, "SCOR"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			e := newEnv(t)
			b, clientID := e.ready()
			e.do(b, "PUT", "/api/v1/invoice-settings", map[string]any{"iban": c.iban}, http.StatusOK, nil)
			draft := e.draft(b, clientID, map[string]any{"currency": c.currency})
			if draft.PaymentMethods.QRBill != c.qrBill {
				t.Fatalf("draft QR bill %v, want %v", draft.PaymentMethods.QRBill, c.qrBill)
			}
			issued := e.invoice(b, "POST", "/api/v1/invoices/"+draft.ID+"/issue", nil, http.StatusOK)
			if issued.Payment.ReferenceType != c.reference || issued.Payment.QRBill != c.qrBill {
				t.Fatalf("issued payment %+v, want %s with QR bill %v", issued.Payment, c.reference, c.qrBill)
			}
		})
	}

	t.Run("QR-IBAN in EUR: no QR bill and refused on issue", func(t *testing.T) {
		e := newEnv(t)
		b, clientID := e.ready() // a QR-IBAN
		draft := e.draft(b, clientID, map[string]any{"currency": "EUR", "payment_methods": map[string]any{"qr_bill": true}})
		if draft.PaymentMethods.QRBill || draft.Payment.QRBill {
			t.Fatalf("EUR draft to a QR-IBAN offers a QR bill: %+v %+v", draft.PaymentMethods, draft.Payment)
		}
		out := e.fails(b, "POST", "/api/v1/invoices/"+draft.ID+"/issue", nil, http.StatusUnprocessableEntity, "cannot_issue")
		if !slices.ContainsFunc(out.Error.Details.Reasons, func(r reason) bool { return r.Code == "qr_iban_currency" && r.Field == "currency" }) {
			t.Fatalf("reasons %+v, want qr_iban_currency on currency", out.Error.Details.Reasons)
		}
	})
}

func TestPaymentQRBySellerCountry(t *testing.T) {
	for _, tc := range []struct {
		country, iban, currency string
		want                    bool
	}{
		{"CH", "CH9300762011623852957", "CHF", true},
		{"LI", "LI21088100002324013AA", "EUR", true},
		{"AT", "CH9300762011623852957", "EUR", false},
		{"DE", "CH9300762011623852957", "EUR", false},
		{"DE", "DE89370400440532013000", "EUR", true},
		{"DE", "AT611904300234573201", "EUR", true},
		{"DE", "DE89370400440532013000", "CHF", false},
		{"AT", "AT611904300234573201", "EUR", true},
		{"AT", "AT611904300234573201", "CHF", false},
		{"CH", "AT611904300234573201", "EUR", false},
	} {
		t.Run(tc.country+"/"+tc.iban+"/"+tc.currency, func(t *testing.T) {
			settings := defaultSettings()
			settings.Seller.Country, settings.IBAN = tc.country, &tc.iban
			if got := defaultMethods(settings, tc.currency).QRBill; got != tc.want {
				t.Fatalf("default QR payment = %t, want %t", got, tc.want)
			}
		})
	}
}

func TestIssueWithSEPAQR(t *testing.T) {
	for _, tc := range []struct{ country, iban string }{
		{"AT", "AT61 1904 3002 3457 3201"},
		{"DE", "DE89 3704 0044 0532 0130 00"},
	} {
		t.Run(tc.country, func(t *testing.T) {
			e := newEnv(t)
			b, clientID := e.ready()
			e.do(b, "PUT", "/api/v1/invoice-settings", map[string]any{
				"seller": map[string]any{"country": tc.country, "legal_form": "gmbh"},
				"iban":   tc.iban, "vat_registered": false,
			}, http.StatusOK, nil)
			issued := e.issued(b, clientID, map[string]any{"currency": "EUR"})
			if !issued.Payment.QRBill || issued.Payment.ReferenceType != "SCOR" {
				t.Fatalf("issued without SEPA QR payment details: %+v", issued.Payment)
			}
			response, _ := e.send(b, "GET", "/api/v1/invoices/"+issued.ID+"/pdf", nil)
			if response.StatusCode != http.StatusOK || response.Header.Get("Content-Type") != "application/pdf" {
				t.Fatalf("issued invoice PDF: %d, %s", response.StatusCode, response.Header.Get("Content-Type"))
			}
		})
	}
}
