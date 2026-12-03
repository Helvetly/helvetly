package heidi

import (
	"fmt"
	"strings"
	"time"

	"helvetly.com/api/internal/engagements"
	"helvetly.com/api/internal/store"
)

// Record is one workspace record shown as a card under an answer; the platform opens it in place.
type Record struct {
	Kind     string    `json:"kind"` // client | invoice | engagement | session
	ID       string    `json:"id"`
	Title    string    `json:"title"`
	Detail   string    `json:"detail,omitempty"`
	Status   string    `json:"status,omitempty"` // client: active | inactive | draft; invoice: the platform's display status; session: its status
	Amount   string    `json:"amount,omitempty"` // invoice: what is still due, exact decimal
	Currency string    `json:"currency,omitempty"`
	Progress *Progress `json:"progress,omitempty"` // engagement: the current period
}

// Progress is how much of an engagement's current period is used.
type Progress struct {
	Used      string `json:"used"`
	Available string `json:"available"`
	Unit      string `json:"unit"`
}

// maxRecords bounds the cards of one answer, as the lists it answers are bounded.
const maxRecords = 20

// count is "1 client", "3 clients".
func count(n int, one, many string) string {
	if n == 1 {
		return "1 " + one
	}
	return fmt.Sprintf("%d %s", n, many)
}

// day is "30 Nov 2026" for an ISO date; anything else stays as it is.
func day(iso string) string {
	t, err := time.Parse(time.DateOnly, iso)
	if err != nil {
		return iso
	}
	return t.Format("2 Jan 2006")
}

func joinDetail(parts ...string) string {
	kept := parts[:0]
	for _, p := range parts {
		if p != "" {
			kept = append(kept, p)
		}
	}
	return strings.Join(kept, " · ")
}

// invoiceStatus is the status the platform shows for an invoice (displayStatus in src/lib/invoices.ts).
func invoiceStatus(inv store.InvoiceListItem) string {
	switch {
	case inv.Kind == "credit_note" && inv.Status == "draft":
		return "credit_draft"
	case inv.Kind == "credit_note":
		return "credit_applied"
	case inv.Status == "open" && inv.IsOverdue:
		return "overdue"
	}
	return inv.Status
}

func invoiceRecord(inv store.InvoiceListItem) Record {
	title, due := "Draft invoice", ""
	if inv.Number != nil {
		title = *inv.Number
	}
	if inv.DueDate != "" && inv.Status != "draft" {
		due = "due " + day(inv.DueDate)
	}
	amount := inv.AmountDue
	if inv.Status == "draft" || inv.Status == "paid" {
		amount = inv.PayableTotal
	}
	return Record{Kind: "invoice", ID: inv.ID, Title: title, Status: invoiceStatus(inv), Amount: amount.String(), Currency: inv.Currency, Detail: joinDetail(inv.Client.Name, due)}
}
