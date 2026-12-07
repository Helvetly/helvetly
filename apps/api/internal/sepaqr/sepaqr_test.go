package sepaqr

import (
	"strings"
	"testing"

	"helvetly.com/api/internal/swissqr"
)

func TestPayload(t *testing.T) {
	const iban = "AT611904300234573201"
	ref := swissqr.SCOR("2026000001")
	const prefix = "BCD\n002\n1\nSCT\n\nMüller GmbH\n" + iban + "\nEUR123.45\n\n"
	if got := Payload("Müller\nGmbH", iban, 12345, ref, "2026-001"); got != prefix+ref {
		t.Fatalf("structured payload = %q", got)
	}
	if got := Payload("Müller GmbH", iban, 12345, "", "2026-001"); got != prefix+"\n2026-001" {
		t.Fatalf("free-text payload = %q", got)
	}
	if got := Payload("Müller GmbH", iban, 0, ref, ""); got != "" {
		t.Fatalf("zero-amount payload = %q", got)
	}
	if got := Payload(strings.Repeat("𐐀", 70), iban, 12345, "", strings.Repeat("𐐀", 50)); len(got) == 0 || len(got) > 331 {
		t.Fatalf("multibyte payload length = %d", len(got))
	}
}
