package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// Dunning (docs/invoices-contract.md "Dunning"): the notices sent and the invoices they may concern.

// DunningNotice is one notice sent for an invoice, or for one instalment of its schedule.
type DunningNotice struct {
	InvoiceID    string    `json:"-"`
	Seq          int       `json:"seq"` // the instalment of the invoice's schedule, 0 for the whole invoice
	Level        int       `json:"level"`
	Levels       int       `json:"levels"`
	SentAt       time.Time `json:"sent_at"`
	SentOn       string    `json:"sent_on"`
	Open         Money     `json:"open_amount"`
	Fee          Money     `json:"fee"`
	Interest     Money     `json:"interest"`
	InterestRate Percent   `json:"interest_rate"`
	InterestFrom *string   `json:"interest_from"`
	Total        Money     `json:"total"`
	Email        string    `json:"email"`
	SentBy       *string   `json:"sent_by"` // the person's name for a notice sent by hand, null for the hourly job
	StoredTitle  *string   `json:"-"`       // the title sent; nil for a notice sent before titles were stored
	QRBill       bool      `json:"qr_bill"`
	// Confirmed: the mail server took the email; false while it is being sent, or when it may have gone (never sent
	// again by itself).
	Confirmed bool `json:"confirmed"`
}

// dunningTarget: the invoices dunning applies to: issued, open, receivable; instalments of either kind too.
const dunningTarget = `i.status = 'open' AND i.kind IN ('invoice', 'partial', 'prepayment', 'debit_note', 'corrected')`

// instalmentInvoice: an invoice paid in instalments, a schedule's or a plan's partial: its automatic dunning follows
// settings instalments.reminders_enabled instead of dunning.enabled, and its own reminders_enabled (from before
// pausing did the same) pauses it.
const instalmentInvoice = `(i.instalment_interval IS NOT NULL OR i.plan_id IS NOT NULL)`

// dunningPaused: the invoice's automatic dunning is paused.
const dunningPaused = `(i.dunning_paused OR ` + instalmentInvoice + ` AND NOT i.reminders_enabled)`

func notFound(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

// DunningCandidate is an open invoice, or an open instalment of one (Seq), of a workspace whose automatic dunning
// runs for it, its client not opted out, not paused.
type DunningCandidate struct {
	Workspace   Workspace
	InvoiceID   string
	Seq         int // the instalment of the invoice's schedule, 0 for the whole invoice
	IssueDate   string
	DueDate     string // the instalment's for an instalment
	ClientEmail string // "" when the client has none
	LastLevel   int    // the last step sent, 0 before the first notice
	LastSentOn  string
}

// DunningCandidates lists, at now, the open invoices and open instalments that dunning may concern: past due or due
// within the days before (the workspace's civil date), for notes before the due date.
func (q Q) DunningCandidates(ctx context.Context, now time.Time, daysBefore int) ([]DunningCandidate, error) {
	rows, err := q.db.Query(ctx, `WITH inst AS (`+openInstalments("true")+`)
		SELECT w.id, w.name, w.timezone, i.id, t.seq, i.issue_date::text, t.due_date::text, `+clientEmail+`,
			COALESCE(max(n.level), 0), COALESCE(max(n.sent_on)::text, '')
		FROM invoices i JOIN workspaces w ON w.id = i.workspace_id JOIN clients c ON c.id = i.client_id
		LEFT JOIN invoice_settings s ON s.workspace_id = w.id
		CROSS JOIN LATERAL (SELECT 0 AS seq, i.due_date WHERE i.instalment_interval IS NULL
			UNION ALL SELECT x.seq, x.due_date FROM inst x WHERE x.invoice_id = i.id AND x.open > 0) t
		LEFT JOIN dunning_notices n ON n.invoice_id = i.id AND n.seq = t.seq
		WHERE w.deleted_at IS NULL AND `+dunningTarget+` AND NOT `+dunningPaused+` AND c.dunning_enabled
			AND CASE WHEN `+instalmentInvoice+` THEN COALESCE((s.settings->'instalments'->>'reminders_enabled')::boolean, true)
				ELSE COALESCE((s.settings->'dunning'->>'enabled')::boolean, false) END
			AND i.total + i.rounding_amount - i.amount_paid - i.amount_credited > 0
			AND t.due_date <= ($1::timestamptz AT TIME ZONE w.timezone)::date + $2::int
		GROUP BY w.id, i.id, c.id, t.seq, t.due_date
		ORDER BY w.id, t.due_date, i.id, t.seq`, now, daysBefore)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (DunningCandidate, error) {
		var d DunningCandidate
		err := r.Scan(&d.Workspace.ID, &d.Workspace.Name, &d.Workspace.Timezone, &d.InvoiceID, &d.Seq, &d.IssueDate, &d.DueDate,
			&d.ClientEmail, &d.LastLevel, &d.LastSentOn)
		return d, err
	})
}

// clientEmail: where an invoice's reminders go: the participant it is addressed to (participants mode), else the
// client's primary contact, else the billing email, else the client's email; "" for none. The query joins the
// invoice as i and its client as c.
const clientEmail = `COALESCE((SELECT nullif(cc.email, '') FROM client_contacts cc WHERE cc.id = i.participant_contact_id AND cc.client_id = c.id),
	(SELECT cc.email FROM client_contacts cc WHERE cc.client_id = c.id AND cc.is_primary), c.billing_email, c.email, '')`

// DunningRecipient: the client email of the invoice's client, "" for none.
func (q Q) DunningRecipient(ctx context.Context, workspaceID, invoiceID string) (string, error) {
	var email string
	err := q.db.QueryRow(ctx, `SELECT `+clientEmail+` FROM invoices i JOIN clients c ON c.id = i.client_id
		WHERE i.workspace_id = $1 AND i.id = $2`, workspaceID, invoiceID).Scan(&email)
	return email, notFound(err)
}

// DunningFlags of an invoice: whether dunning applies to it at all (issued, open, receivable), whether it is paid in
// instalments (a schedule or a plan's partial), whether it is paused, and whether its client takes dunning.
type DunningFlags struct {
	Applies, Instalments, Paused, ClientEnabled bool
}

func (q Q) DunningFlags(ctx context.Context, workspaceID, invoiceID string) (DunningFlags, error) {
	var f DunningFlags
	err := q.db.QueryRow(ctx, `SELECT `+dunningTarget+`, `+instalmentInvoice+`, `+dunningPaused+`, c.dunning_enabled
		FROM invoices i JOIN clients c ON c.id = i.client_id WHERE i.workspace_id = $1 AND i.id = $2`,
		workspaceID, invoiceID).Scan(&f.Applies, &f.Instalments, &f.Paused, &f.ClientEnabled)
	return f, notFound(err)
}

// DunningNotices: the invoice's notices, by instalment, oldest first.
func (q Q) DunningNotices(ctx context.Context, workspaceID, invoiceID string) ([]DunningNotice, error) {
	rows, err := q.db.Query(ctx, `SELECT n.invoice_id, n.seq, n.level, n.levels, n.sent_at, n.sent_on::text, n.open_amount, n.fee, n.interest,
			n.interest_rate, n.interest_from::text, n.total, n.email, NULLIF(COALESCE(NULLIF(u.name, ''), u.email), ''),
			n.title, n.qr_bill, n.confirmed
		FROM dunning_notices n LEFT JOIN users u ON u.id = n.sent_by
		WHERE n.workspace_id = $1 AND n.invoice_id = $2 ORDER BY n.seq, n.level`, workspaceID, invoiceID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (DunningNotice, error) {
		var n DunningNotice
		err := r.Scan(&n.InvoiceID, &n.Seq, &n.Level, &n.Levels, &n.SentAt, &n.SentOn, &n.Open, &n.Fee, &n.Interest, &n.InterestRate,
			&n.InterestFrom, &n.Total, &n.Email, &n.SentBy, &n.StoredTitle, &n.QRBill, &n.Confirmed)
		return n, err
	})
}

// LogDunningNotice records a notice in the caller's transaction, before it is sent; false when that step of the
// invoice or instalment was recorded before (it went out, or another run is sending it and this insert waited for it).
func (q Q) LogDunningNotice(ctx context.Context, workspaceID string, n DunningNotice, sentBy *string) (bool, error) {
	tag, err := q.db.Exec(ctx, `INSERT INTO dunning_notices (workspace_id, invoice_id, seq, level, levels, sent_at, sent_on, open_amount,
			fee, interest, interest_rate, interest_from, total, email, sent_by, title, qr_bill, confirmed)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, false) ON CONFLICT DO NOTHING`,
		workspaceID, n.InvoiceID, n.Seq, n.Level, n.Levels, n.SentAt, n.SentOn, n.Open, n.Fee, n.Interest, n.InterestRate, n.InterestFrom,
		n.Total, n.Email, sentBy, n.StoredTitle, n.QRBill)
	return tag.RowsAffected() == 1, err
}

// ConfirmDunningNotice records that the mail server took the notice's email.
func (q Q) ConfirmDunningNotice(ctx context.Context, workspaceID, invoiceID string, seq, level int) error {
	_, err := q.db.Exec(ctx, `UPDATE dunning_notices SET confirmed = true WHERE workspace_id = $1 AND invoice_id = $2 AND seq = $3 AND level = $4`,
		workspaceID, invoiceID, seq, level)
	return err
}

// DropUnsentDunningNotice removes a notice whose email was refused, so the next run sends it again.
func (q Q) DropUnsentDunningNotice(ctx context.Context, workspaceID, invoiceID string, seq, level int) error {
	_, err := q.db.Exec(ctx, `DELETE FROM dunning_notices WHERE workspace_id = $1 AND invoice_id = $2 AND seq = $3 AND level = $4 AND NOT confirmed`,
		workspaceID, invoiceID, seq, level)
	return err
}

// LegacyReminder is an instalment reminder sent before instalments were dunned (reminder_log): kind before or after,
// days its offset from the due date, sent on the workspace's civil date.
type LegacyReminder struct {
	Seq    int
	Kind   string
	Days   int
	SentAt time.Time
}

// LegacyReminders: the invoice's instalment reminders from before instalments were dunned, oldest first. A plan
// partial's carry its plan seq.
func (q Q) LegacyReminders(ctx context.Context, workspaceID, invoiceID string) ([]LegacyReminder, error) {
	rows, err := q.db.Query(ctx, `SELECT seq, kind, offset_days, sent_at FROM reminder_log WHERE workspace_id = $1 AND target_id = $2
		ORDER BY sent_at`, workspaceID, invoiceID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (LegacyReminder, error) {
		var l LegacyReminder
		err := r.Scan(&l.Seq, &l.Kind, &l.Days, &l.SentAt)
		return l, err
	})
}

// SetDunningPaused pauses or resumes the dunning of an invoice; resuming also turns on the reminders an instalment
// invoice had switched off before it could be paused.
func (q Q) SetDunningPaused(ctx context.Context, workspaceID, invoiceID string, paused bool) error {
	tag, err := q.db.Exec(ctx, `UPDATE invoices SET dunning_paused = $3, reminders_enabled = reminders_enabled OR NOT $3
		WHERE workspace_id = $1 AND id = $2 AND status <> 'draft'`, workspaceID, invoiceID, paused)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return err
}

// DunningDigestRow is a notice sent in the 24 hours before the digest.
type DunningDigestRow struct {
	Confirmed                               bool
	InvoiceID, Number, ClientName, Currency string
	Seq, Level, Levels                      int
	Title                                   *string // nil for a notice sent before titles were stored
	Total                                   Money
}

// DunningDigestWorkspaces: the live workspaces with a notice sent in the 24 hours before now.
func (q Q) DunningDigestWorkspaces(ctx context.Context, now time.Time) ([]Workspace, error) {
	rows, err := q.db.Query(ctx, `SELECT DISTINCT w.id, w.name, w.timezone FROM dunning_notices n JOIN workspaces w ON w.id = n.workspace_id
		WHERE w.deleted_at IS NULL AND n.sent_at > $1::timestamptz - interval '24 hours' AND n.sent_at <= $1 ORDER BY w.id`, now)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Workspace, error) {
		var w Workspace
		err := r.Scan(&w.ID, &w.Name, &w.Timezone)
		return w, err
	})
}

// DunningDigestRows: the workspace's notices sent in the 24 hours before now, oldest first.
func (q Q) DunningDigestRows(ctx context.Context, workspaceID string, now time.Time) ([]DunningDigestRow, error) {
	rows, err := q.db.Query(ctx, `SELECT n.invoice_id, COALESCE(i.number, ''), COALESCE(i.buyer->>'name', ''), i.currency, n.seq, n.level,
			n.levels, n.title, n.total, n.confirmed
		FROM dunning_notices n JOIN invoices i ON i.id = n.invoice_id
		WHERE n.workspace_id = $1 AND n.sent_at > $2::timestamptz - interval '24 hours' AND n.sent_at <= $2
		ORDER BY n.sent_at, n.invoice_id, n.seq`, workspaceID, now)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (DunningDigestRow, error) {
		var d DunningDigestRow
		err := r.Scan(&d.InvoiceID, &d.Number, &d.ClientName, &d.Currency, &d.Seq, &d.Level, &d.Levels, &d.Title, &d.Total, &d.Confirmed)
		return d, err
	})
}

// OverdueInvoice is an open invoice that fell due recently, for the "invoice.overdue" notification.
type OverdueInvoice struct {
	WorkspaceID, InvoiceID, Number, Client, Currency, DueDate string
	Open                                                      Money
}

// RecentlyOverdue lists, at now, the open invoices without instalments dunning applies to whose due date passed
// within the last days (each workspace's civil date), with dunning on or off. Instalments are in the digest's own section.
func (q Q) RecentlyOverdue(ctx context.Context, now time.Time, days int) ([]OverdueInvoice, error) {
	rows, err := q.db.Query(ctx, `SELECT w.id, i.id, COALESCE(i.number, ''), `+invoiceClientName+`, i.currency, i.due_date::text,
			i.total + i.rounding_amount - i.amount_paid - i.amount_credited
		FROM invoices i JOIN workspaces w ON w.id = i.workspace_id JOIN clients c ON c.id = i.client_id
		WHERE w.deleted_at IS NULL AND `+dunningTarget+` AND NOT `+instalmentInvoice+`
			AND i.total + i.rounding_amount - i.amount_paid - i.amount_credited > 0 AND i.due_date < ($1::timestamptz AT TIME ZONE w.timezone)::date
			AND i.due_date >= ($1::timestamptz AT TIME ZONE w.timezone)::date - $2::int
		ORDER BY w.id, i.due_date, i.id`, now, days)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (OverdueInvoice, error) {
		var o OverdueInvoice
		err := r.Scan(&o.WorkspaceID, &o.InvoiceID, &o.Number, &o.Client, &o.Currency, &o.DueDate, &o.Open)
		return o, err
	})
}
