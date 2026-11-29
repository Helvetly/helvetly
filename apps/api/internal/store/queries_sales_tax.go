package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// SalesTax is the US sales tax a document was issued with (internal/salestax): Stripe Tax's calculation for an
// invoice, or a credit note's share of its invoice's tax. Amount is part of the document's total.
type SalesTax struct {
	Calculation   string                 `json:"calculation,omitempty"` // Stripe's tax calculation (invoices)
	Amount        Money                  `json:"amount"`
	Lines         []Money                `json:"lines"` // per document line, in order
	Jurisdictions []SalesTaxJurisdiction `json:"jurisdictions"`
	// Reason is Stripe's taxability reason when no tax applies (not_collecting, customer_exempt, product_exempt, …).
	Reason string `json:"reason,omitempty"`
	// Record: the document goes to the account's Stripe Tax reports (a tax transaction, or a reversal for a credit
	// note); Transaction is set once Stripe recorded it.
	Record      bool   `json:"record,omitempty"`
	Transaction string `json:"transaction,omitempty"`
	// Reverses: a credit note's invoice, whose transaction it reverses (in full when Full).
	Reverses string `json:"reverses,omitempty"`
	Full     bool   `json:"full,omitempty"`
	// Gross: what a partial reversal takes back, tax included (the credit note's payable amount).
	Gross Money `json:"gross,omitempty"`
}

// SalesTaxJurisdiction is one line of the tax summary: "California State 6.00%".
type SalesTaxJurisdiction struct {
	Name    string `json:"name"`
	Level   string `json:"level"` // state, county, city, district
	State   string `json:"state"`
	Rate    string `json:"rate"` // percent, as Stripe gives it ("6.0")
	Taxable Money  `json:"taxable"`
	Amount  Money  `json:"amount"`
}

// StripeAccount is the Stripe account a workspace connected for sales tax.
type StripeAccount struct {
	AccountID        string
	DetailsSubmitted bool
}

// WorkspaceStripeAccount is the workspace's connected account; ErrNotFound when it has none.
func (q Q) WorkspaceStripeAccount(ctx context.Context, workspaceID string) (StripeAccount, error) {
	var a StripeAccount
	err := q.db.QueryRow(ctx, `SELECT account_id, details_submitted FROM workspace_stripe_accounts WHERE workspace_id = $1`,
		workspaceID).Scan(&a.AccountID, &a.DetailsSubmitted)
	if errors.Is(err, pgx.ErrNoRows) {
		return a, ErrNotFound
	}
	return a, err
}

// LockWorkspaceStripeAccount is WorkspaceStripeAccount with the workspace's row locked, so two connects make one account.
func (q Q) LockWorkspaceStripeAccount(ctx context.Context, workspaceID string) (StripeAccount, error) {
	if _, err := q.db.Exec(ctx, `SELECT 1 FROM workspaces WHERE id = $1 FOR UPDATE`, workspaceID); err != nil {
		return StripeAccount{}, err
	}
	return q.WorkspaceStripeAccount(ctx, workspaceID)
}

func (q Q) SetWorkspaceStripeAccount(ctx context.Context, workspaceID, accountID string, now time.Time) error {
	_, err := q.db.Exec(ctx, `INSERT INTO workspace_stripe_accounts (workspace_id, account_id, created_at, updated_at)
		VALUES ($1, $2, $3, $3) ON CONFLICT (workspace_id) DO UPDATE SET account_id = $2, details_submitted = false, updated_at = $3`,
		workspaceID, accountID, now)
	return err
}

// SetStripeAccountState records whether the account finished onboarding (account.updated, or a read of the account).
func (q Q) SetStripeAccountState(ctx context.Context, accountID string, detailsSubmitted bool, now time.Time) error {
	_, err := q.db.Exec(ctx, `UPDATE workspace_stripe_accounts SET details_submitted = $2, updated_at = $3
		WHERE account_id = $1 AND details_submitted <> $2`, accountID, detailsSubmitted, now)
	return err
}

// ForgetWorkspaceStripeAccount disconnects the account; it stays in Stripe.
func (q Q) ForgetWorkspaceStripeAccount(ctx context.Context, workspaceID string) error {
	_, err := q.db.Exec(ctx, `DELETE FROM workspace_stripe_accounts WHERE workspace_id = $1`, workspaceID)
	return err
}

// SetInvoiceSalesTax stores a draft's sales tax and the totals it gives, inside its issue's transaction.
func (q Q) SetInvoiceSalesTax(ctx context.Context, workspaceID string, inv Invoice) error {
	_, err := q.db.Exec(ctx, `UPDATE invoices SET sales_tax = $3, total = $4, rounding_amount = $5
		WHERE id = $1 AND workspace_id = $2 AND status = 'draft'`, inv.ID, workspaceID, inv.SalesTax, inv.Total, inv.RoundingAmount)
	return err
}

// UnrecordedSalesTax is an issued document whose tax Stripe has not recorded yet.
type UnrecordedSalesTax struct {
	InvoiceID   string
	WorkspaceID string
	SalesTax    SalesTax
	// Original is the transaction of the invoice a credit note reverses ("" while that one is unrecorded too).
	Original string
}

// UnrecordedSalesTaxes lists issued documents waiting for their tax transaction, the oldest first; workspaceID ""
// lists every workspace's.
func (q Q) UnrecordedSalesTaxes(ctx context.Context, workspaceID string, limit int) ([]UnrecordedSalesTax, error) {
	rows, err := q.db.Query(ctx, `SELECT i.id, i.workspace_id, i.sales_tax, coalesce(o.sales_tax ->> 'transaction', '')
		FROM invoices i LEFT JOIN invoices o ON o.id = i.sales_tax ->> 'reverses' AND o.workspace_id = i.workspace_id
		WHERE ($1 = '' OR i.workspace_id = $1) AND i.status <> 'draft' AND i.sales_tax IS NOT NULL
			AND (i.sales_tax ->> 'record')::boolean AND i.sales_tax ->> 'transaction' IS NULL
		ORDER BY i.issued_at, i.id LIMIT $2`, workspaceID, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (UnrecordedSalesTax, error) {
		var u UnrecordedSalesTax
		err := r.Scan(&u.InvoiceID, &u.WorkspaceID, &u.SalesTax, &u.Original)
		return u, err
	})
}

// SetSalesTaxTransaction records the Stripe tax transaction (or reversal) of an issued document.
func (q Q) SetSalesTaxTransaction(ctx context.Context, invoiceID, transaction string) error {
	_, err := q.db.Exec(ctx, `UPDATE invoices SET sales_tax = jsonb_set(sales_tax, '{transaction}', to_jsonb($2::text))
		WHERE id = $1 AND sales_tax IS NOT NULL`, invoiceID, transaction)
	return err
}
