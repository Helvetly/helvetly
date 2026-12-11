package billing

import (
	"bytes"
	"context"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/auth"
)

// TestUnmanageMovesOffManagedPayments: a live Managed Payments subscription with a coupon for good is replaced only with
// -apply by a new one of the same price, quantity, currency, card and coupon, billed from the old one's period end and
// not before; the record points to the new one, the old one ends at its period end, and the webhooks of both that
// follow cancel neither (settleDuplicate). A coupon that isn't for good refuses the move.
func TestUnmanageMovesOffManagedPayments(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t, true)
	ws := e.workspace().workspace
	e.subscribe(ws, "price_xm")
	old := "sub_" + ws
	managed := func(duration string) { e.managed(old, duration) }
	now := time.Now().UTC()

	managed("once")
	var out bytes.Buffer
	if err := Unmanage(ctx, e.st, e.svc.stripe, ws, true, true, &out, now); err == nil || !strings.Contains(err.Error(), "not forever") {
		t.Fatalf("a once coupon: %v", err)
	}
	managed("forever")
	if err := Unmanage(ctx, e.st, e.svc.stripe, ws, true, false, &out, now); err != nil || !strings.Contains(out.String(), "dry run") {
		t.Fatalf("dry run: %v %s", err, out.String())
	}
	if n := e.stripe.called("POST /v1/subscriptions"); n != 0 {
		t.Fatalf("a dry run made %d subscriptions", n)
	}

	out.Reset()
	if err := Unmanage(ctx, e.st, e.svc.stripe, ws, true, true, &out, now); err != nil || !strings.Contains(out.String(), "moved") {
		t.Fatalf("apply: %v %s", err, out.String())
	}
	f := e.stripe.form("POST /v1/subscriptions")
	if f.Get("customer") != "cus_"+ws || f.Get("items[0][price]") != "price_xm" || f.Get("items[0][quantity]") != "1" ||
		f.Get("currency") != "chf" || f.Get("default_payment_method") != "pm_card" || f.Get("proration_behavior") != "none" ||
		f.Get("billing_cycle_anchor") != strconv.FormatInt(periodEnd, 10) || f.Get("discounts[0][coupon]") != "lifetime" ||
		f.Get("automatic_tax[enabled]") != "true" || f.Get("metadata[migrated_from]") != old || f.Get("metadata[plan]") != Business ||
		f.Has("metadata[workspace_id]") || f.Has("metadata[checkout_id]") {
		t.Fatalf("new subscription form %v", f)
	}
	b, err := e.st.WorkspaceBilling(ctx, ws)
	if err != nil || b.SubscriptionID == old || !strings.HasPrefix(b.SubscriptionID, "sub_made_") {
		t.Fatalf("record %q %v", b.SubscriptionID, err)
	}
	made := b.SubscriptionID
	e.stripe.mu.Lock()
	ended, tagged := e.stripe.subs[old]["cancel_at_period_end"], e.stripe.subs[made]["metadata"].(map[string]string)["workspace_id"]
	e.stripe.mu.Unlock()
	if ended != true || tagged != ws {
		t.Fatalf("old cancel_at_period_end %v, new workspace %q", ended, tagged)
	}

	for _, id := range []string{old, made} {
		if code := e.event(auth.NewID("evt"), "customer.subscription.updated", map[string]any{"id": id}); code != http.StatusOK {
			t.Fatalf("event for %s: %d", id, code)
		}
	}
	if n := e.stripe.called("DELETE /v1/subscriptions/"+old) + e.stripe.called("DELETE /v1/subscriptions/"+made); n != 0 {
		t.Fatalf("the webhooks cancelled %d subscriptions", n)
	}
	if b, err = e.st.WorkspaceBilling(ctx, ws); err != nil || b.SubscriptionID != made || !live(b.Status) || b.CancelAtPeriodEnd {
		t.Fatalf("after the webhooks: %+v %v", b, err)
	}

	out.Reset()
	if err := Unmanage(ctx, e.st, e.svc.stripe, ws, true, true, &out, now); err != nil || !strings.Contains(out.String(), "nothing to do") {
		t.Fatalf("again: %v %s", err, out.String())
	}
}

// managed puts subscription id under Managed Payments, with a card and a 100 % coupon of the duration.
func (e *env) managed(id, duration string) {
	e.stripe.mu.Lock()
	defer e.stripe.mu.Unlock()
	s := e.stripe.subs[id]
	s["managed_payments"] = map[string]any{"enabled": true}
	s["currency"] = "chf"
	s["default_payment_method"] = map[string]any{"id": "pm_card", "card": map[string]any{"fingerprint": "fp"}}
	s["discounts"] = []map[string]any{{"source": map[string]any{"coupon": map[string]any{"id": "lifetime", "percent_off": 100.0, "duration": duration}}}}
	s["metadata"].(map[string]string)["plan"] = Business
	s["metadata"].(map[string]string)["checkout_id"] = "bco_old"
}

// TestUnmanageRacesAndReruns: the old subscription's webhook arriving after the record moved but before it is set to
// end leaves it alone (its replacement's migrated_from); a run whose record changed meanwhile cancels its new
// subscription, and the next run makes another under a key of its own; a run stopped before the old one is set to end is
// finished by the next; a past_due subscription doesn't move.
func TestUnmanageRacesAndReruns(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t, true)
	var out bytes.Buffer
	now := time.Now().UTC()

	// The record changes while the new subscription is being made: it is cancelled, and a rerun makes a fresh one.
	ws := e.workspace().workspace
	e.subscribe(ws, "price_xm")
	old := "sub_" + ws
	e.managed(old, "forever")
	e.stripe.mu.Lock()
	e.stripe.held, e.stripe.reached, e.stripe.resume = "POST /v1/subscriptions", make(chan struct{}), make(chan struct{})
	e.stripe.mu.Unlock()
	done := make(chan error, 1)
	go func() { done <- Unmanage(ctx, e.st, e.svc.stripe, ws, true, true, &bytes.Buffer{}, now) }()
	<-e.stripe.reached
	e.exec(`UPDATE workspace_billing SET stripe_subscription_id = 'sub_other' WHERE workspace_id = $1`, ws)
	close(e.stripe.resume)
	if err := <-done; err == nil || !strings.Contains(err.Error(), "was cancelled and nothing else changed") {
		t.Fatalf("a record changed meanwhile: %v", err)
	}
	e.stripe.mu.Lock()
	first, firstKey := "", e.stripe.keys["POST /v1/subscriptions"]
	for id, s := range e.stripe.subs {
		if s["metadata"].(map[string]string)["migrated_from"] == old {
			first = id
		}
	}
	firstStatus, oldEnds := e.stripe.subs[first]["status"], e.stripe.subs[old]["cancel_at_period_end"]
	e.stripe.mu.Unlock()
	if firstStatus != "canceled" || oldEnds != false {
		t.Fatalf("after the undo: new %s %v, old ends %v", first, firstStatus, oldEnds)
	}
	e.exec(`UPDATE workspace_billing SET stripe_subscription_id = $2 WHERE workspace_id = $1`, ws, old)

	// The rerun: the old one's webhook comes while the call setting it to end waits.
	e.stripe.mu.Lock()
	e.stripe.held, e.stripe.reached, e.stripe.resume = "POST /v1/subscriptions/"+old, make(chan struct{}), make(chan struct{})
	e.stripe.mu.Unlock()
	go func() { done <- Unmanage(ctx, e.st, e.svc.stripe, ws, true, true, &out, now.Add(time.Second)) }()
	<-e.stripe.reached
	if code := e.event(auth.NewID("evt"), "customer.subscription.updated", map[string]any{"id": old}); code != http.StatusOK {
		t.Fatalf("old event: %d", code)
	}
	close(e.stripe.resume)
	if err := <-done; err != nil {
		t.Fatalf("rerun: %v", err)
	}
	if e.stripe.called("DELETE /v1/subscriptions/"+old) != 0 {
		t.Fatal("the old subscription's webhook cancelled it")
	}
	b, _ := e.st.WorkspaceBilling(ctx, ws)
	e.stripe.mu.Lock()
	key := e.stripe.keys["POST /v1/subscriptions"]
	e.stripe.mu.Unlock()
	if b.SubscriptionID == first || b.SubscriptionID == old || key == firstKey {
		t.Fatalf("rerun reused %q (first %q) or its key %q", b.SubscriptionID, first, key)
	}

	// Stopped before the old one was set to end: the next run finishes it.
	ws2 := e.workspace().workspace
	e.subscribe(ws2, "price_xm")
	old2 := "sub_" + ws2
	e.managed(old2, "forever")
	e.stripe.mu.Lock()
	e.stripe.failNext = "POST /v1/subscriptions/" + old2
	e.stripe.mu.Unlock()
	if err := Unmanage(ctx, e.st, e.svc.stripe, ws2, true, true, &out, now); err == nil || !strings.Contains(err.Error(), "Run unmanage again") {
		t.Fatalf("a failed end: %v", err)
	}
	out.Reset()
	if err := Unmanage(ctx, e.st, e.svc.stripe, ws2, true, true, &out, now); err != nil || !strings.Contains(out.String(), "moved") {
		t.Fatalf("finishing: %v %s", err, out.String())
	}
	b2, _ := e.st.WorkspaceBilling(ctx, ws2)
	e.stripe.mu.Lock()
	ended, tagged := e.stripe.subs[old2]["cancel_at_period_end"], e.stripe.subs[b2.SubscriptionID]["metadata"].(map[string]string)["workspace_id"]
	e.stripe.mu.Unlock()
	if ended != true || tagged != ws2 {
		t.Fatalf("finished: old ends %v, new workspace %q", ended, tagged)
	}

	// past_due doesn't move.
	ws3 := e.workspace().workspace
	e.subscribe(ws3, "price_xm")
	e.managed("sub_"+ws3, "forever")
	e.stripe.mu.Lock()
	e.stripe.subs["sub_"+ws3]["status"] = "past_due"
	e.stripe.mu.Unlock()
	if err := Unmanage(ctx, e.st, e.svc.stripe, ws3, true, true, &out, now); err == nil || !strings.Contains(err.Error(), "only an active, paid one") {
		t.Fatalf("past_due: %v", err)
	}
}
