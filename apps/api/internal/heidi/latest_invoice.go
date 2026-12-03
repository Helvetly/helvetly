package heidi

import (
	"context"
	"encoding/json"

	"helvetly.com/api/internal/store"
)

// latestInvoice is latest_issued_invoice: the latest issued sales invoice by issue date, as data for the model.
func (s *Service) latestInvoice(ctx context.Context, q store.Q, sess store.Session) (json.RawMessage, error) {
	if err := need(sess, "read:invoices"); err != nil {
		return nil, err
	}
	rows, _, err := q.ListInvoices(ctx, sess.Workspace.ID, sess.Workspace.Today(s.now()), store.InvoiceFilter{IssuedSales: true}, 1, 0)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return json.Marshal(map[string]any{"data": nil})
	}
	inv := rows[0]
	card := invoiceRecord(inv)
	return json.Marshal(map[string]any{"data": map[string]any{"id": inv.ID, "number": card.Title, "client": inv.Client.Name, "issue_date": inv.IssueDate, "due_date": inv.DueDate, "currency": inv.Currency, "total": inv.PayableTotal.String(), "status": card.Status}})
}
