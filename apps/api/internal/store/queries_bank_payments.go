package store

import (
	"context"

	"github.com/jackc/pgx/v5"
)

func (q Q) ClaimBankPayment(ctx context.Context, workspace, key string) (bool, error) {
	tag, err := q.db.Exec(ctx, `INSERT INTO bank_payment_imports (workspace_id, transaction_key)
		VALUES ($1, $2) ON CONFLICT DO NOTHING`, workspace, key)
	return tag.RowsAffected() == 1, err
}

func (q Q) BankPaymentImported(ctx context.Context, workspace, key string) (bool, error) {
	var exists bool
	err := q.db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM bank_payment_imports
		WHERE workspace_id = $1 AND transaction_key = $2)`, workspace, key).Scan(&exists)
	return exists, err
}

func (q Q) BankPaymentCandidates(ctx context.Context, workspace, account, currency, bookedOn string, refs, numbers []string) ([]string, error) {
	rows, err := q.db.Query(ctx, `SELECT i.id FROM invoices i
		WHERE i.workspace_id = $1 AND i.iban = $2 AND i.currency = $3 AND i.issue_date <= $4::text::date
		  AND i.status = 'open' AND i.kind IN `+receivableKinds+`
		  AND (i.payment_reference = ANY($5) OR upper(i.number) = ANY($6)
		    OR EXISTS (SELECT 1 FROM invoice_instalments x WHERE x.invoice_id = i.id AND x.reference = ANY($5)))
		LIMIT 2`, workspace, account, currency, bookedOn, refs, numbers)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}
