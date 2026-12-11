package billing

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"helvetly.com/api/internal/store"
)

// Unmanage moves a workspace's live Managed Payments subscription (Stripe the merchant of record) onto one of
// Helvetly's own (`helvetly billing unmanage`), as Stripe can't turn Managed Payments off on a subscription. The new
// one bills the same price, quantity, currency, card and forever coupons from the old one's period end
// (billing_cycle_anchor, nothing prorated or charged now); the old one is set to end then, its period paid for. Only an
// active, paid subscription moves. The new one is made without a workspace, the record is pointed at it, and only then
// does it get its workspace, whose webhook brings the record up to date; its migrated_from keeps the webhook from
// cancelling the old one as a second live subscription (settleDuplicate). A run that stopped after the record moved is
// finished by running it again. Without apply it only says what it would do.
func Unmanage(ctx context.Context, db *store.Store, stripe *StripeClient, workspaceID string, automaticTax, apply bool, out io.Writer, now time.Time) error {
	get := func(id string) (subscription, error) {
		var s subscription
		err := stripe.Call(ctx, http.MethodGet, "/v1/subscriptions/"+url.PathEscape(id), url.Values{"expand[]": subscriptionExpand}, "", &s)
		if err != nil {
			err = fmt.Errorf("reading subscription %s: %w", id, err)
		}
		return s, err
	}
	b, err := db.WorkspaceBilling(ctx, workspaceID)
	if err != nil {
		return fmt.Errorf("workspace %s: %w", workspaceID, err)
	}
	if b.SubscriptionID == "" || !live(b.Status) {
		return fmt.Errorf("workspace %s has no live subscription (status %q)", workspaceID, b.Status)
	}
	sub, err := get(b.SubscriptionID)
	if err != nil {
		return err
	}
	if !sub.ManagedPayments.Enabled {
		if from := sub.Metadata["migrated_from"]; from != "" {
			return finishUnmanage(ctx, stripe, get, workspaceID, sub, from, apply, out)
		}
		fmt.Fprintf(out, "workspace %s: subscription %s is not under Managed Payments; nothing to do\n", workspaceID, sub.ID)
		return nil
	}
	switch {
	case sub.Status != "active" || sub.unpaidRenewal(): // an unpaid period would be given away, its invoices left open
		return fmt.Errorf("subscription %s is %s or its latest invoice is unpaid: only an active, paid one moves", sub.ID, sub.Status)
	case sub.CancelAtPeriodEnd || sub.CancelAt != nil:
		return fmt.Errorf("subscription %s is set to end already: nothing to move", sub.ID)
	case sub.schedule() != "" || sub.PendingUpdate != nil:
		return fmt.Errorf("subscription %s has a scheduled change or a pending update: let it apply or release it first", sub.ID)
	case len(sub.Items.Data) != 1:
		return fmt.Errorf("subscription %s has %d items", sub.ID, len(sub.Items.Data))
	case sub.paymentMethodID() == "":
		return fmt.Errorf("subscription %s has no default payment method to bill the new one", sub.ID)
	case sub.periodEnd() <= now.Unix():
		return fmt.Errorf("subscription %s's period has ended: let it renew first", sub.ID)
	}
	coupons := []string{}
	for _, d := range sub.Discounts {
		if c := d.Source.Coupon; c.Duration != "forever" { // once or repeating would apply again from the start
			return fmt.Errorf("coupon %s lasts %s, not forever: it would apply again on the new subscription, so nothing was changed", c.ID, c.Duration)
		}
		coupons = append(coupons, d.Source.Coupon.ID)
	}
	anchor := sub.periodEnd()
	fmt.Fprintf(out, "workspace %s: subscription %s (%s, Managed Payments) -> a new one: price %s × %d %s, card %s, coupons %v, first billed %s; %s ends then\n",
		workspaceID, sub.ID, sub.Status, sub.priceID(), sub.quantity(), sub.Currency, sub.paymentMethodID(), coupons,
		time.Unix(anchor, 0).UTC().Format(time.RFC3339), sub.ID)
	if !apply {
		fmt.Fprintln(out, "dry run: nothing changed; run again with -apply to move it")
		return nil
	}

	form := url.Values{"customer": {sub.Customer}, "items[0][price]": {sub.priceID()},
		"items[0][quantity]": {strconv.FormatInt(sub.quantity(), 10)}, "currency": {sub.Currency},
		"default_payment_method": {sub.paymentMethodID()}, "billing_cycle_anchor": {strconv.FormatInt(anchor, 10)},
		"proration_behavior": {"none"}, "metadata[migrated_from]": {sub.ID}}
	for _, k := range []string{"plan", "interval", "offer_id"} { // not checkout_id: that checkout is the old one's
		if v := sub.Metadata[k]; v != "" {
			form.Set("metadata["+k+"]", v)
		}
	}
	for i, c := range coupons {
		form.Set(fmt.Sprintf("discounts[%d][coupon]", i), c)
	}
	if automaticTax {
		form.Set("automatic_tax[enabled]", "true")
	}
	// A key of this run: Stripe answers a reused key with its first response for a day, even for one cancelled since.
	var created struct {
		ID string `json:"id"`
	}
	if err := stripe.Call(ctx, http.MethodPost, "/v1/subscriptions", form, fmt.Sprintf("helvetly-unmanage-%s-%d", sub.ID, now.UnixNano()), &created); err != nil {
		return fmt.Errorf("making the new subscription: %w (nothing was changed)", err)
	}
	undo := func(cause error) error {
		if err := stripe.Call(ctx, http.MethodDelete, "/v1/subscriptions/"+url.PathEscape(created.ID), url.Values{"prorate": {"false"}}, "", nil); err != nil {
			return fmt.Errorf("%w; cancelling the new subscription %s failed too (%v): cancel it in the Dashboard", cause, created.ID, err)
		}
		return fmt.Errorf("%w; the new subscription %s was cancelled and nothing else changed", cause, created.ID)
	}
	made, err := get(created.ID)
	if err != nil {
		return undo(err)
	}
	if made.ManagedPayments.Enabled || made.Status != "active" || len(made.Discounts) < len(coupons) || made.periodEnd() != anchor {
		return undo(fmt.Errorf("stripe made %s %s with Managed Payments %v, %d discounts, period end %d", made.ID, made.Status,
			made.ManagedPayments.Enabled, len(made.Discounts), made.periodEnd()))
	}
	err = db.Tx(ctx, func(q store.Q) error {
		if err := q.LockBilling(ctx, workspaceID); err != nil {
			return err
		}
		// A plan change since the first read would be lost on the new one.
		again, err := get(sub.ID)
		if err != nil {
			return err
		}
		if again.priceID() != sub.priceID() || again.quantity() != sub.quantity() || again.CancelAtPeriodEnd || again.Status != "active" {
			return fmt.Errorf("subscription %s changed meanwhile", sub.ID)
		}
		ok, err := q.SwitchSubscription(ctx, workspaceID, sub.ID, made.ID, now)
		if err == nil && !ok {
			err = errors.New("the workspace's subscription changed meanwhile")
		}
		return err
	})
	if err != nil {
		return undo(fmt.Errorf("pointing workspace %s at %s: %w", workspaceID, made.ID, err))
	}
	return finishUnmanage(ctx, stripe, get, workspaceID, made, sub.ID, true, out)
}

// finishUnmanage sets the replaced subscription to end at its period's end and gives the new one, on record, its
// workspace. Both steps are idempotent, so running unmanage again finishes a run that stopped between them.
func finishUnmanage(ctx context.Context, stripe *StripeClient, get func(string) (subscription, error), workspaceID string,
	made subscription, from string, apply bool, out io.Writer) error {
	old, err := get(from)
	if err != nil {
		return err
	}
	end, tag := live(old.Status) && !old.CancelAtPeriodEnd, made.Metadata["workspace_id"] != workspaceID
	if !end && !tag {
		fmt.Fprintf(out, "workspace %s: subscription %s replaced %s (Managed Payments) already; nothing to do\n", workspaceID, made.ID, from)
		return nil
	}
	if !apply {
		fmt.Fprintf(out, "workspace %s is on %s, but %s still renews: %v, or %s has no workspace: %v\ndry run: nothing changed; run again with -apply to finish\n",
			workspaceID, made.ID, from, end, made.ID, tag)
		return nil
	}
	if end {
		if err := stripe.Call(ctx, http.MethodPost, "/v1/subscriptions/"+url.PathEscape(from), url.Values{"cancel_at_period_end": {"true"}},
			"", nil); err != nil {
			return fmt.Errorf("workspace %s is on %s, but setting %s to end at its period's end failed: %w. Run unmanage again "+
				"before that period ends, or it renews and bills twice", workspaceID, made.ID, from, err)
		}
	}
	if tag {
		if err := stripe.Call(ctx, http.MethodPost, "/v1/subscriptions/"+url.PathEscape(made.ID), url.Values{"metadata[workspace_id]": {workspaceID}},
			"", nil); err != nil {
			return fmt.Errorf("workspace %s is on %s, but giving it its workspace failed: %w. Run unmanage again", workspaceID, made.ID, err)
		}
	}
	fmt.Fprintf(out, "moved: workspace %s is on %s (no Managed Payments); %s ends at its period's end %s; Stripe's webhook brings the workspace up to date\n",
		workspaceID, made.ID, from, time.Unix(old.periodEnd(), 0).UTC().Format(time.RFC3339))
	return nil
}
