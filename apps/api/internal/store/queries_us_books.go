package store

import "context"

// QBOInvoiceLine is one line of an issued invoice for a QuickBooks Online import, its amounts as stored: the line's
// amount, its share of the sales tax (invoices.sales_tax lines, by position) and the invoice's total.
type QBOInvoiceLine struct {
	Number, Customer, IssueDate, DueDate, Currency, Description string
	Amount, Tax, Total                                          Money
}

// QBOInvoiceLines lists the lines of invoices issued from..to (open or paid; never drafts, proformas, credit notes, or
// what a void or a correction cancelled), in number order, and counts the credit notes issued then, which the import
// cannot take.
func (q Q) QBOInvoiceLines(ctx context.Context, workspaceID, from, to string) ([]QBOInvoiceLine, int, error) {
	rows, err := q.db.Query(ctx, `
		SELECT i.number, coalesce(i.buyer->>'name', c.name, ''), i.issue_date::text, i.due_date::text, i.currency,
			l.description, l.amount, coalesce((i.sales_tax->'lines'->>(row_number() OVER w - 1)::int)::numeric * 100, 0)::bigint,
			i.total
		FROM invoices i JOIN clients c ON c.id = i.client_id JOIN invoice_lines l ON l.invoice_id = i.id
		WHERE i.workspace_id = $1 AND i.status IN ('open', 'paid') AND i.kind NOT IN ('credit_note', 'proforma')
			AND i.issue_date BETWEEN $2 AND $3
		WINDOW w AS (PARTITION BY i.id ORDER BY l.position)
		ORDER BY i.issue_date, i.number, l.position`, workspaceID, from, to)
	if err != nil {
		return nil, 0, err
	}
	var out []QBOInvoiceLine
	for rows.Next() {
		var l QBOInvoiceLine
		if err := rows.Scan(&l.Number, &l.Customer, &l.IssueDate, &l.DueDate, &l.Currency, &l.Description, &l.Amount,
			&l.Tax, &l.Total); err != nil {
			rows.Close()
			return nil, 0, err
		}
		out = append(out, l)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}
	var credits int
	err = q.db.QueryRow(ctx, `SELECT count(*) FROM invoices WHERE workspace_id = $1 AND kind = 'credit_note'
		AND status <> 'draft' AND issue_date BETWEEN $2 AND $3`, workspaceID, from, to).Scan(&credits)
	return out, credits, err
}

// QBOBill is a booked expense for a QuickBooks Online bill import: its total as stored, in its own currency.
type QBOBill struct {
	Number                                                int64
	Vendor, Date, DueDate, Account, Description, Currency string
	Total                                                 Money
}

// QBOBills lists the expenses booked with a document date from..to, oldest first.
func (q Q) QBOBills(ctx context.Context, workspaceID, from, to string) ([]QBOBill, error) {
	rows, err := q.db.Query(ctx, `
		SELECT e.number, coalesce(e.supplier_name, ''), e.document_date::text, coalesce(e.due_date, e.document_date)::text,
			coalesce(k.name, ''), coalesce(e.description, ''), e.currency, e.total
		FROM expenses e LEFT JOIN expense_categories k ON k.id = e.category_id
		WHERE e.workspace_id = $1 AND e.status = 'booked' AND e.document_date BETWEEN $2 AND $3
		ORDER BY e.document_date, e.number`, workspaceID, from, to)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []QBOBill
	for rows.Next() {
		var b QBOBill
		if err := rows.Scan(&b.Number, &b.Vendor, &b.Date, &b.DueDate, &b.Account, &b.Description, &b.Currency, &b.Total); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// Payee is what the workspace paid one supplier in a year through booked expenses, in the base currency.
type Payee struct {
	Name  string
	TaxID string // the supplier's tax number as stored on its expenses; "" when none
	Total Money
	Count int
}

// Payees sums the booked expenses paid in the calendar year per supplier (by name, case and spaces ignored), largest
// first; expenses without a supplier name are left out.
func (q Q) Payees(ctx context.Context, workspaceID string, year int) ([]Payee, error) {
	rows, err := q.db.Query(ctx, `
		SELECT min(btrim(supplier_name)), coalesce(max(supplier_vat_number), ''), sum(base_total), count(*)
		FROM expenses
		WHERE workspace_id = $1 AND status = 'booked' AND payment_status = 'paid'
			AND extract(year FROM paid_on) = $2 AND btrim(coalesce(supplier_name, '')) <> ''
		GROUP BY lower(btrim(supplier_name))
		ORDER BY 3 DESC, 1`, workspaceID, year)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Payee{}
	for rows.Next() {
		var p Payee
		if err := rows.Scan(&p.Name, &p.TaxID, &p.Total, &p.Count); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}
