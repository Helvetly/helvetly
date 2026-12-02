package instalments

import (
	"context"
	"errors"
	"fmt"
	"time"

	"helvetly.com/api/internal/invoices"
	"helvetly.com/api/internal/mail"
	"helvetly.com/api/internal/store"
)

// Run ticks hourly, and on Wake, until ctx ends (like engagements.Service.Run).
func (s *Service) Run(ctx context.Context) {
	tick := time.NewTicker(time.Hour)
	defer tick.Stop()
	for {
		if err := s.Tick(ctx, time.Now()); err != nil {
			s.log.ErrorContext(ctx, "instalments job", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		case <-s.wake:
		}
	}
}

// Tick is one idempotent run at now: retry the failed automatic sends, then issue the due plan items. A failure on one
// item is logged and retried next run; only a failed lookup is returned. Reminders of instalments are dunning's.
func (s *Service) Tick(ctx context.Context, now time.Time) error {
	if err := s.retrySends(ctx, now); err != nil {
		return err
	}
	due, err := s.db.DuePlanItems(ctx, now)
	if err != nil {
		return fmt.Errorf("list due plan items: %w", err)
	}
	for _, d := range due {
		if err := guard(func() error { return s.issue(ctx, d, now) }); err != nil {
			s.log.ErrorContext(ctx, "plan item not issued", "plan", d.Plan.ID, "seq", d.Item.Seq, "error", err)
		}
	}
	return nil
}

// issue issues one plan item and, with auto_send, emails it; a failed send leaves it issued and unsent (logged). Over
// the plan's invoice limit the item waits (the digest says why) until the limit allows it.
func (s *Service) issue(ctx context.Context, d store.DuePlanItem, now time.Time) error {
	// A plan waits while the workspace's plan lacks instalment plans; nothing is issued or sent.
	if on, err := s.db.FeatureAllowed(ctx, d.Workspace.ID, store.FeatureInvoiceInstalments); err != nil || !on {
		return err
	}
	if wait, err := s.db.AutomationWaits(ctx, d.Workspace.ID, store.AutomationActions); err != nil || wait {
		return err // automatic actions used up: the item waits for a new month or a bigger cap
	}
	if over, err := s.overLimit(ctx, d.Workspace); err != nil || over {
		if over {
			s.log.WarnContext(ctx, "plan item not issued: plan limit reached", "plan", d.Plan.ID, "seq", d.Item.Seq)
		}
		return err
	}
	inv, err := s.inv.IssuePlanItem(ctx, d.Workspace, d.Plan, d.Item)
	if errors.Is(err, invoices.ErrAlreadyIssued) {
		return nil // a concurrent run got there first
	}
	if errors.Is(err, store.ErrAdmissionDenied) {
		s.log.WarnContext(ctx, "plan item not issued: automatic actions used up", "plan", d.Plan.ID, "seq", d.Item.Seq)
		return nil // the item waits for room: a new month, more seats or a bigger plan
	}
	if err != nil || !d.Plan.AutoSend {
		return err
	}
	if err := s.sendOnce(ctx, d.Workspace, inv.ID, now); err != nil {
		s.log.WarnContext(ctx, "plan partial issued, not sent", "plan", d.Plan.ID, "invoice", inv.ID, "error", err)
	}
	return nil
}

// retrySends sends again the plan partials whose automatic send failed (store.UnsentPlanPartials). It runs before
// issuing, so a send that just failed waits for the next run.
func (s *Service) retrySends(ctx context.Context, now time.Time) error {
	if s.mailer == nil {
		return nil
	}
	unsent, err := s.db.UnsentPlanPartials(ctx, now)
	if err != nil {
		return fmt.Errorf("list unsent plan partials: %w", err)
	}
	for _, u := range unsent {
		err := guard(func() error { return s.sendOnce(ctx, u.Workspace, u.InvoiceID, now) })
		if err != nil {
			s.log.WarnContext(ctx, "plan partial still not sent", "invoice", u.InvoiceID, "error", err)
		}
	}
	return nil
}

// sendOnce sends an issued plan partial unless it was sent, under a claim, so two instances never both send it.
func (s *Service) sendOnce(ctx context.Context, ws store.Workspace, invoiceID string, now time.Time) error {
	if on, err := s.db.FeatureAllowed(ctx, ws.ID, store.FeatureInvoiceInstalments); err != nil || !on {
		return err
	}
	if wait, err := s.db.AutomationWaits(ctx, ws.ID, store.AutomationActions, store.EmailRecipients); err != nil || wait {
		return err // it stays among the unsent partials until the month or the cap changes
	}
	won, err := s.db.ClaimPlanSend(ctx, invoiceID, now)
	if err != nil || !won {
		return err
	}
	// The send is an automatic action of its own: an issued item whose send waits for room is sent, not issued again.
	action := "instalments.send:" + invoiceID
	err = s.db.ReserveAutomation(ctx, ws.ID, action, now)
	if errors.Is(err, store.ErrAdmissionDenied) {
		return s.db.ReleasePlanSend(context.WithoutCancel(ctx), invoiceID, now) // it waits among the unsent partials
	}
	if err == nil {
		var inv store.Invoice
		if inv, err = s.db.Invoice(ctx, ws.ID, invoiceID, ws.Today(now), false); err != nil {
			err = fmt.Errorf("load invoice: %w", err)
		} else if err = s.inv.SendIssued(ctx, ws, inv); errors.Is(err, invoices.ErrAlreadySent) {
			return errors.Join(s.db.ReleaseAutomation(context.WithoutCancel(ctx), ws.ID, action), s.db.ReleasePlanSend(context.WithoutCancel(ctx), invoiceID, now))
		} else if err == nil || errors.Is(err, mail.ErrUncertain) {
			// A transport that may have accepted the message consumes the action.
			return errors.Join(err, s.db.SettleAutomation(context.WithoutCancel(ctx), ws.ID, action, now))
		}
	}
	if err != nil {
		if rerr := s.db.ReleasePlanSend(context.WithoutCancel(ctx), invoiceID, now); rerr != nil {
			return errors.Join(err, fmt.Errorf("release send claim: %w", rerr))
		}
	}
	return err
}

// guard turns a panic in one unit of work into an error, so one bad plan or reminder cannot stop the job.
func guard(f func() error) (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("panic: %v", r)
		}
	}()
	return f()
}
