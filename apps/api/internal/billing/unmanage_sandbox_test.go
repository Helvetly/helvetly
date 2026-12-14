package billing

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"
)

// TestUnmanageInTheStripeSandbox runs Unmanage against Stripe test mode when HELVETLY_STRIPE_SANDBOX_KEY holds an
// sk_test_ key (never in CI). Managed Payments subscriptions come only from Checkout, so it takes the sandbox's first
// live one, moves it and checks both at Stripe: the new one live without Managed Payments, same price, card and
// coupons, first billed at the old one's period end; the old one ending then. Afterwards the old one is set to renew
// again and the new one is cancelled, which leaves the sandbox as it was.
func TestUnmanageInTheStripeSandbox(t *testing.T) {
	key := os.Getenv("HELVETLY_STRIPE_SANDBOX_KEY")
	if !strings.HasPrefix(key, "sk_test_") {
		t.Skip("HELVETLY_STRIPE_SANDBOX_KEY is not a Stripe test key")
	}
	ctx := context.Background()
	sc := NewStripeClient(key, "https://api.stripe.com")
	get := func(id string) subscription {
		t.Helper()
		var s subscription
		if err := sc.Call(ctx, http.MethodGet, "/v1/subscriptions/"+id, url.Values{"expand[]": subscriptionExpand}, "", &s); err != nil {
			t.Fatalf("reading %s: %v", id, err)
		}
		return s
	}
	var subs list[struct { // unexpanded, so only what the choice needs
		ID              string `json:"id"`
		ManagedPayments struct {
			Enabled bool `json:"enabled"`
		} `json:"managed_payments"`
		CancelAtPeriodEnd bool    `json:"cancel_at_period_end"`
		Schedule          *string `json:"schedule"`
	}]
	if err := sc.Call(ctx, http.MethodGet, "/v1/subscriptions", url.Values{"status": {"active"}, "limit": {"100"}}, "", &subs); err != nil {
		t.Fatal(err)
	}
	var old subscription
	for _, s := range subs.Data {
		if s.ManagedPayments.Enabled && !s.CancelAtPeriodEnd && s.Schedule == nil {
			old = get(s.ID)
			break
		}
	}
	if old.ID == "" {
		t.Skip("the sandbox has no live Managed Payments subscription: buy one through Checkout with STRIPE_MANAGED_PAYMENTS=true")
	}
	e := newEnv(t, false)
	ws := e.workspace().workspace
	e.exec(`INSERT INTO workspace_billing (workspace_id, stripe_customer_id, stripe_subscription_id, status, plan, billing_interval, offer_id, updated_at)
		VALUES ($1, $2, $3, 'active', 'business', 'year', $4, now())
		ON CONFLICT (workspace_id) DO UPDATE SET stripe_customer_id = $2, stripe_subscription_id = $3, status = 'active'`,
		ws, old.Customer, old.ID, currentOffer)

	var out bytes.Buffer
	err := Unmanage(ctx, e.st, sc, ws, true, true, &out, time.Now().UTC())
	t.Log(out.String())
	b, _ := e.st.WorkspaceBilling(ctx, ws)
	t.Cleanup(func() { // the sandbox as it was, whatever happened
		_ = sc.Call(ctx, http.MethodPost, "/v1/subscriptions/"+old.ID, url.Values{"cancel_at_period_end": {"false"}}, "", nil)
		if b.SubscriptionID != old.ID {
			_ = sc.Call(ctx, http.MethodDelete, "/v1/subscriptions/"+b.SubscriptionID, url.Values{"prorate": {"false"}}, "", nil)
		}
	})
	if err != nil {
		t.Fatalf("unmanage %s: %v", old.ID, err)
	}
	made, ended := get(b.SubscriptionID), get(old.ID)
	if made.ID == old.ID || made.ManagedPayments.Enabled || made.Status != "active" || made.priceID() != old.priceID() ||
		made.quantity() != old.quantity() || made.Currency != old.Currency || made.paymentMethodID() != old.paymentMethodID() ||
		len(made.Discounts) != len(old.Discounts) || made.periodEnd() != old.periodEnd() || made.Metadata["workspace_id"] != ws {
		t.Fatalf("new subscription %+v\nold %+v", made, old)
	}
	if !ended.CancelAtPeriodEnd || ended.Status != "active" {
		t.Fatalf("old subscription %s %s, cancel_at_period_end %v", ended.ID, ended.Status, ended.CancelAtPeriodEnd)
	}
	var inv struct {
		AmountDue int64 `json:"amount_due"`
	}
	_ = json.Unmarshal(made.LatestInvoice, &inv)
	if inv.AmountDue != 0 {
		t.Fatalf("the move billed %d now", inv.AmountDue)
	}
}
