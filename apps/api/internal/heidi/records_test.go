package heidi

import (
	"strings"
	"testing"

	"helvetly.com/api/internal/store"
)

func TestInvoiceRecordShowsThePlatformStatus(t *testing.T) {
	number := "2026-007"
	for _, tc := range []struct {
		inv            store.InvoiceListItem
		title, status  string
		detail, amount string
	}{
		{store.InvoiceListItem{Kind: "invoice", Status: "open", IsOverdue: true, Number: &number, DueDate: "2026-10-01", AmountDue: 12050, PayableTotal: 20000}, number, "overdue", "Keller AG · due 1 Oct 2026", "120.50"},
		{store.InvoiceListItem{Kind: "invoice", Status: "draft", DueDate: "2026-10-01", PayableTotal: 20000}, "Draft invoice", "draft", "Keller AG", "200.00"},
		{store.InvoiceListItem{Kind: "credit_note", Status: "draft"}, "Draft invoice", "credit_draft", "Keller AG", "0.00"},
		{store.InvoiceListItem{Kind: "credit_note", Status: "open", Number: &number}, number, "credit_applied", "Keller AG", "0.00"},
		{store.InvoiceListItem{Kind: "invoice", Status: "paid", Number: &number, DueDate: "2026-10-01", PayableTotal: 5000}, number, "paid", "Keller AG · due 1 Oct 2026", "50.00"},
	} {
		tc.inv.Client.Name = "Keller AG"
		r := invoiceRecord(tc.inv)
		if r.Kind != "invoice" || r.Title != tc.title || r.Status != tc.status || r.Detail != tc.detail || r.Amount != tc.amount {
			t.Errorf("%+v: got %+v", tc.inv, r)
		}
	}
}

func TestModelInstructionsAskForReadableSentences(t *testing.T) {
	if !strings.Contains(instructions, formatting) || !strings.Contains(formatting, "correct singular and plural") {
		t.Fatal("the model instructions miss the formatting rules")
	}
}
