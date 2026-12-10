package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// TrialLimits are the trial limits operators added to a published offer (offer_trial_limits), by limit key.
func (q Q) TrialLimits(ctx context.Context, offerID string) (map[string]int64, error) {
	rows, err := q.db.Query(ctx, `SELECT limit_key, value FROM offer_trial_limits WHERE offer_id = $1`, offerID)
	if err != nil {
		return nil, err
	}
	out := map[string]int64{}
	var key string
	var value int64
	_, err = pgx.ForEachRow(rows, []any{&key, &value}, func() error {
		out[key] = value
		return nil
	})
	return out, err
}

// LastInvoiceEmail is when a person last emailed the invoice itself (a delivery of kind invoice; the automatic sends of
// an instalment plan do not count); nil when never.
func (q Q) LastInvoiceEmail(ctx context.Context, invoiceID string) (*time.Time, error) {
	var t *time.Time
	err := q.db.QueryRow(ctx, `SELECT max(sent_at) FROM invoice_deliveries WHERE invoice_id = $1 AND kind = 'invoice' AND sent_by IS NOT NULL`, invoiceID).Scan(&t)
	return t, err
}

// QuoteEmailedAt is when the quote was last emailed; nil when never.
func (q Q) QuoteEmailedAt(ctx context.Context, workspaceID, quoteID string) (*time.Time, error) {
	var t *time.Time
	err := q.db.QueryRow(ctx, `SELECT emailed_at FROM quotes WHERE workspace_id = $1 AND id = $2`, workspaceID, quoteID).Scan(&t)
	return t, err
}

// SetQuoteEmailed records that the quote was emailed at the time given.
func (q Q) SetQuoteEmailed(ctx context.Context, workspaceID, quoteID string, at time.Time) error {
	_, err := q.db.Exec(ctx, `UPDATE quotes SET emailed_at = $3 WHERE workspace_id = $1 AND id = $2`, workspaceID, quoteID, at)
	return err
}

// RecentEmailRecipients is the business email recipients a workspace used since the time given (usage_events).
func (q Q) RecentEmailRecipients(ctx context.Context, workspaceID string, since time.Time) (int64, error) {
	var n int64
	err := q.db.QueryRow(ctx, `SELECT coalesce(sum(consumed + reserved), 0) FROM usage_events
		WHERE workspace_id = $1 AND resource = $2 AND created_at >= $3`, workspaceID, EmailRecipients, since).Scan(&n)
	return n, err
}

// ClaimEmailAlert records an alert of its kind for the workspace unless one was made after quiet; false when one was.
func (q Q) ClaimEmailAlert(ctx context.Context, workspaceID, kind string, now time.Time, quiet time.Duration) (bool, error) {
	tag, err := q.db.Exec(ctx, `INSERT INTO email_watch_alerts (workspace_id, kind, alerted_at) VALUES ($1, $2, $3)
		ON CONFLICT (workspace_id, kind) DO UPDATE SET alerted_at = EXCLUDED.alerted_at
			WHERE email_watch_alerts.alerted_at < $4`, workspaceID, kind, now, now.Add(-quiet))
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() == 1, nil
}

// WorkspaceCreatedAt is when the workspace was made.
func (q Q) WorkspaceCreatedAt(ctx context.Context, workspaceID string) (time.Time, error) {
	var t time.Time
	err := q.db.QueryRow(ctx, `SELECT created_at FROM workspaces WHERE id = $1`, workspaceID).Scan(&t)
	return t, err
}

// QueueEmailScreening queues a client email for the scam check, once per workspace and content.
func (q Q) QueueEmailScreening(ctx context.Context, workspaceID, contentHash, subject, body string, recipients int) error {
	_, err := q.db.Exec(ctx, `INSERT INTO email_screenings (workspace_id, content_hash, subject, body, recipients)
		VALUES ($1, $2, $3, $4, $5) ON CONFLICT (workspace_id, content_hash) DO NOTHING`,
		workspaceID, contentHash, subject, body, recipients)
	return err
}

// EmailScreening is a queued client email to check.
type EmailScreening struct {
	ID                         int64
	WorkspaceID, Subject, Body string
	Recipients                 int
	Attempts                   int
}

// ClaimEmailScreening leases the oldest unchecked email for lease; ErrNotFound when none is due.
func (q Q) ClaimEmailScreening(ctx context.Context, now time.Time, lease time.Duration) (EmailScreening, error) {
	var s EmailScreening
	err := q.db.QueryRow(ctx, `UPDATE email_screenings SET claimed_until = $1, attempts = attempts + 1
		WHERE id = (SELECT id FROM email_screenings WHERE verdict IS NULL AND (claimed_until IS NULL OR claimed_until < $2)
			ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
		RETURNING id, workspace_id, subject, body, recipients, attempts`, now.Add(lease), now).
		Scan(&s.ID, &s.WorkspaceID, &s.Subject, &s.Body, &s.Recipients, &s.Attempts)
	return s, err
}

// FinishEmailScreening stores the verdict and clears the email's body.
func (q Q) FinishEmailScreening(ctx context.Context, id int64, verdict, reason string, now time.Time) error {
	_, err := q.db.Exec(ctx, `UPDATE email_screenings SET verdict = $2, reason = $3, body = '', checked_at = $4, claimed_until = NULL
		WHERE id = $1`, id, verdict, reason, now)
	return err
}

// ReleaseEmailScreening gives a claim back to be tried again after delay.
func (q Q) ReleaseEmailScreening(ctx context.Context, id int64, retryAt time.Time) error {
	_, err := q.db.Exec(ctx, `UPDATE email_screenings SET claimed_until = $2 WHERE id = $1`, id, retryAt)
	return err
}
