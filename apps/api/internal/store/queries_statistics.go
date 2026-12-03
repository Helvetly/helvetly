package store

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"

	"helvetly.com/api/internal/invoicecalc"
)

// StatisticsInvoice is who an issued invoice is for and where its revenue comes from: "engagements", "sessions",
// "instalments" or "one_off". A credit note takes the source of the invoice it credits.
type StatisticsInvoice struct{ ClientID, Client, Source string }

// StatisticsInvoices maps every issued invoice of the workspace to its client and source.
func (q Q) StatisticsInvoices(ctx context.Context, workspaceID string) (map[string]StatisticsInvoice, error) {
	rows, err := q.db.Query(ctx, `SELECT i.id, i.client_id, c.name, CASE
			WHEN EXISTS (SELECT 1 FROM engagement_invoices e WHERE e.invoice_id = s.id) THEN 'engagements'
			WHEN EXISTS (SELECT 1 FROM scheduling_occurrences o WHERE o.invoice_id = s.id) THEN 'sessions'
			WHEN s.plan_id IS NOT NULL THEN 'instalments'
			ELSE 'one_off' END
		FROM invoices i JOIN clients c ON c.id = i.client_id
		JOIN invoices s ON s.id = CASE WHEN i.kind = 'credit_note' THEN coalesce(i.credited_invoice_id, i.id) ELSE i.id END
		WHERE i.workspace_id = $1 AND i.status <> 'draft'`, workspaceID)
	if err != nil {
		return nil, err
	}
	out := map[string]StatisticsInvoice{}
	var id string
	var inv StatisticsInvoice
	_, err = pgx.ForEachRow(rows, []any{&id, &inv.ClientID, &inv.Client, &inv.Source}, func() error {
		out[id] = inv
		return nil
	})
	return out, err
}

// StatisticsDraftExpenses counts the business expenses still in draft whose document date is in [from, to], as the
// expenses list's "To review" view filtered to those dates shows them.
func (q Q) StatisticsDraftExpenses(ctx context.Context, workspaceID, from, to string) (int, error) {
	var n int
	err := q.db.QueryRow(ctx, `SELECT count(*) FROM expenses WHERE workspace_id = $1 AND status = 'draft'
		AND deleted_at IS NULL AND kind = 'business' AND document_date BETWEEN $2 AND $3`, workspaceID, from, to).Scan(&n)
	return n, err
}

// AgeingBucket is what is still open of the receivables whose due date lies that many days back.
type AgeingBucket struct {
	Key    string            `json:"key"` // current | 1_30 | 31_60 | 61_90 | over_90
	Amount invoicecalc.Money `json:"amount"`
	Count  int               `json:"count"`
}

var ageingKeys = []string{"current", "1_30", "31_60", "61_90", "over_90"}

// ReceivablesAgeing groups the open receivables of one currency by days past their due date on today, every bucket
// present and in order.
func (q Q) ReceivablesAgeing(ctx context.Context, workspaceID, currency, today string) ([]AgeingBucket, error) {
	rows, err := q.db.Query(ctx, fmt.Sprintf(`SELECT CASE
			WHEN $3::date - i.due_date <= 0 THEN 0 WHEN $3::date - i.due_date <= 30 THEN 1
			WHEN $3::date - i.due_date <= 60 THEN 2 WHEN $3::date - i.due_date <= 90 THEN 3 ELSE 4 END,
			count(*), sum(%[1]s)::bigint
		FROM invoices i WHERE i.workspace_id = $1 AND i.currency = $2 AND i.status = 'open' AND i.kind IN %[2]s
			AND %[1]s > 0
		GROUP BY 1`, amountDue, receivableKinds), workspaceID, currency, today)
	if err != nil {
		return nil, err
	}
	out := make([]AgeingBucket, len(ageingKeys))
	for i, key := range ageingKeys {
		out[i].Key = key
	}
	var bucket, count int
	var amount invoicecalc.Money
	_, err = pgx.ForEachRow(rows, []any{&bucket, &count, &amount}, func() error {
		out[bucket].Count, out[bucket].Amount = count, amount
		return nil
	})
	return out, err
}
