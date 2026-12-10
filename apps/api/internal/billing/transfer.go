package billing

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

// ReserveEmail holds a business email's recipients (To, Cc and Bcc alike) in emails_per_month before the SMTP send
// (mail.Meter). A message whose attachments exceed max_email_attachment_bytes is refused as too large. settle(true)
// records the whole reservation used (the server accepted the message), settle(false) releases it (it was not sent); an outcome
// that stays unknown is not settled, so it keeps counting. Emails are often sent from inside a transaction that holds
// the workspace's billing lock, so the reservation takes only the limits' own locks (store.ReserveCapped).
func (s *Service) ReserveEmail(ctx context.Context, workspaceID string, recipients, attachmentBytes int64) (func(sent bool), error) {
	noop := func(bool) {}
	if !s.enabled {
		return noop, nil
	}
	b, err := s.db.WorkspaceBilling(ctx, workspaceID)
	if err != nil {
		return nil, err
	}
	r, err := s.entitlementsOf(ctx, s.db.Q, workspaceID, b)
	if err != nil {
		return nil, err
	}
	if r.SelfHosted {
		return noop, nil
	}
	if r.Plan == "" {
		return nil, fmt.Errorf("%w: %w", store.ErrAdmissionDenied, errPlanRequired)
	}
	if max, err := r.Cap(MaxEmailAttach); err == nil && max != Unlimited && attachmentBytes > max {
		// a fixed message, so it is answered in the UI's language; details carry the cap for the UI to name
		return nil, auth.Error(http.StatusUnprocessableEntity, "attachments_too_large",
			"The attachments are larger than one email can carry. Send fewer files, or download them to send yourself.",
			map[string]any{"limit": MaxEmailAttach, "max": max, "size": attachmentBytes})
	}
	if recipients == 0 {
		return noop, nil
	}
	max, err := r.Cap(Emails)
	if err != nil {
		return nil, err
	}
	now := s.now()
	if perDay, err := r.Cap(TrialEmailsPerDay); r.Trial && err == nil && perDay != Unlimited {
		// shortcut: counted, not reserved, so two sends at the same instant may pass it by one message
		today, err := s.db.RecentEmailRecipients(ctx, workspaceID, now.UTC().Truncate(24*time.Hour))
		if err != nil {
			return nil, err
		}
		if today+recipients > perDay {
			s.noteRefused(workspaceID, TrialEmailsPerDay, recipients)
			return nil, fmt.Errorf("%w: %w", store.ErrAdmissionDenied, auth.Error(http.StatusPaymentRequired, "limit_reached",
				limitMessage(r.Plan, TrialEmailsPerDay, perDay), map[string]any{"limit": TrialEmailsPerDay, "used": today, "max": perDay, "plan": r.Plan}))
		}
		if err := notifyNear(ctx, s.db.Q, workspaceID, r.Plan, TrialEmailsPerDay, now, "", today+recipients, perDay); err != nil {
			s.log.ErrorContext(ctx, "notify trial email limit near", "workspace", workspaceID, "error", err)
		}
	}
	id := "email:" + auth.NewID("eml")
	op := store.UsageOp{Resource: string(Emails), ID: id, Amount: recipients}
	err = s.db.ReserveCapped(ctx, workspaceID, []store.UsageOp{op}, []int64{max}, store.UsagePeriod(quotaStart(b, now)), now)
	var over *store.CapExceeded
	if errors.As(err, &over) {
		l := Limit(over.Resource)
		s.noteRefused(workspaceID, l, over.Requested)
		return nil, fmt.Errorf("%w: %w", store.ErrAdmissionDenied, auth.Error(http.StatusPaymentRequired, "limit_reached",
			limitMessage(r.Plan, l, over.Max), map[string]any{"limit": l, "used": over.Used, "max": over.Max, "plan": r.Plan}))
	}
	if err != nil {
		return nil, err
	}
	// Owners and admins hear once a period when the recipients reach 90 % (the other limits do so in their guard).
	start := quotaStart(b, now)
	if n, err := s.db.RecentEmailRecipients(ctx, workspaceID, start); err != nil {
		s.log.ErrorContext(ctx, "count email recipients", "workspace", workspaceID, "error", err)
	} else if err := notifyNear(ctx, s.db.Q, workspaceID, r.Plan, Emails, now, store.UsagePeriod(start), n, max); err != nil {
		s.log.ErrorContext(ctx, "notify email limit near", "workspace", workspaceID, "error", err)
	}
	return func(sent bool) {
		used := int64(0)
		if sent {
			used = op.Amount
		}
		s.settle(ctx, workspaceID, Emails, id, used)
	}, nil
}

func (s *Service) settle(ctx context.Context, workspaceID string, limit Limit, id string, used int64) {
	if err := s.db.SettleUsage(context.WithoutCancel(ctx), workspaceID, string(limit), id, used, s.now()); err != nil {
		s.log.ErrorContext(ctx, "settle usage", "workspace", workspaceID, "limit", limit, "operation", id, "error", err)
	}
}

// The owner's whole-workspace export has its own small allowance (own_data_export), because one export reads every
// file the workspace keeps: one export at a time, one a week, four a month, of at most four times the larger of what
// it keeps and what its plan lets it keep.
const (
	snapshotResource   = "own_data_export"
	snapshotsPerMonth  = 4
	snapshotEvery      = 7 * 24 * time.Hour
	snapshotMultiplier = 4
)

// ReserveSnapshot admits one whole-workspace export (the route already requires data_export and the owner);
// settle records the bytes it sent. An export that fails before sending anything does not count. Without billing
// nothing is counted.
func (s *Service) ReserveSnapshot(ctx context.Context, workspaceID string) (func(sent int64), error) {
	noop := func(int64) {}
	if !s.enabled {
		return noop, nil
	}
	r, err := s.Entitlements(ctx, s.db.Q, workspaceID)
	if err != nil {
		return nil, err
	}
	if r.SelfHosted {
		return noop, nil
	}
	kept, err := s.db.StoredBytes(ctx, workspaceID)
	if err != nil {
		return nil, err
	}
	entitled, err := r.Cap(Storage)
	if err != nil {
		return nil, err
	}
	base := max(kept, entitled)
	id := "export:" + auth.NewID("exp")
	now := s.now()
	err = s.db.ReserveSnapshot(ctx, workspaceID, snapshotResource, id, base, now, func(h store.Snapshots) error {
		switch {
		case h.Running:
			return auth.Error(http.StatusTooManyRequests, "export_running", "An export of this workspace is already running. Wait until it finishes.", nil)
		case h.LastAt != nil:
			next := h.LastAt.Add(snapshotEvery)
			return auth.Error(http.StatusTooManyRequests, "export_weekly",
				"The whole workspace can be exported once a week. The next export is possible from "+next.Format("2 January 2006, 15:04")+" UTC.",
				map[string]any{"retry_at": next})
		case h.ThisMonth >= snapshotsPerMonth || h.Bytes+base > snapshotMultiplier*base:
			return auth.Error(http.StatusTooManyRequests, "export_monthly",
				fmt.Sprintf("The whole workspace can be exported %d times a month. The next export is possible on the 1st (UTC).", snapshotsPerMonth), nil)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return func(sent int64) { s.settle(ctx, workspaceID, snapshotResource, id, sent) }, nil
}
