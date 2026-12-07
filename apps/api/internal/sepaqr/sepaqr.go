// Package sepaqr encodes EPC QR codes for SEPA credit transfers.
package sepaqr

import (
	"regexp"
	"strings"
	"unicode/utf8"

	"helvetly.com/api/internal/invoicecalc"
	"helvetly.com/api/internal/swissqr"
)

var paymentIBAN = regexp.MustCompile(`^(AT[0-9]{18}|DE[0-9]{20})$`)

func Eligible(iban, currency string) bool {
	_, valid := swissqr.NormalizeIBAN(iban)
	return currency == "EUR" && paymentIBAN.MatchString(iban) && valid
}

func ValidAmount(amount invoicecalc.Money) bool {
	return amount > 0 && amount <= 99999999999
}

// Payload uses EPC version 002 and UTF-8. The structured reference and free-text
// remittance are mutually exclusive. Drafts use their number as free text.
func Payload(payee, iban string, amount invoicecalc.Money, reference, number string) string {
	if !Eligible(iban, "EUR") || !ValidAmount(amount) {
		return ""
	}
	name := []rune(strings.Join(strings.Fields(payee), " "))
	if len(name) == 0 {
		return ""
	}
	name = name[:min(len(name), 70)]
	fields := []string{"BCD", "002", "1", "SCT", "", string(name), iban, "EUR" + amount.String(), "", reference}
	if !swissqr.ValidSCOR(reference) {
		fields[9] = ""
		text := []rune(strings.Join(strings.Fields(number), " "))
		fields = append(fields, string(text[:min(len(text), 50)]))
	}
	payload := strings.TrimRight(strings.Join(fields, "\n"), "\n")
	for len(payload) > 331 { // EPC payload byte limit, including multibyte names.
		_, size := utf8.DecodeLastRuneInString(fields[5])
		if size == 0 {
			return ""
		}
		fields[5] = fields[5][:len(fields[5])-size]
		payload = strings.TrimRight(strings.Join(fields, "\n"), "\n")
	}
	return payload
}
