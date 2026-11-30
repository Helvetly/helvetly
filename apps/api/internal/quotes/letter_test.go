package quotes

import (
	"testing"

	"helvetly.com/api/internal/invoicepdf"
	"helvetly.com/api/internal/mail"
	"helvetly.com/api/internal/mail/mailtest"
	"helvetly.com/api/internal/store"
)

func TestQuoteEmailGolden(t *testing.T) {
	number := "Q-2026-007"
	q := store.Quote{Number: &number, Revision: 2, Currency: "CHF", Language: "fr", PayableTotal: 1250000, ValidUntil: "2027-01-15"}
	m := mail.Message{Workspace: "ws", Subject: "Offre Q-2026-007", Language: "fr", Text: "Bonjour,\n\nVeuillez trouver ci-joint notre offre révisée.\n\nMeilleures salutations",
		Attachments: []mail.Attachment{{Name: FileName(q)}}}
	mailtest.Golden(t, "quote-revision", withLetter(m, q, invoicepdf.Format{}))
}

func TestUSQuoteEmailGolden(t *testing.T) {
	number := "Q-2026-007"
	q := store.Quote{Number: &number, Revision: 1, Currency: "USD", Language: "en", PayableTotal: 1250000, ValidUntil: "2027-01-15"}
	m := mail.Message{Workspace: "ws", Subject: "Quote Q-2026-007", Language: "en", Text: "Hello,\n\nPlease find attached our quote.",
		Attachments: []mail.Attachment{{Name: FileName(q)}}}
	mailtest.Golden(t, "quote-us", withLetter(m, q, invoicepdf.FormatOf("US")))
}
