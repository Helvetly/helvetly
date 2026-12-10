package billing

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"helvetly.com/api/internal/store"
)

// Offer billing: per-person prices, seats, checkout settlement, trial, pro-rata allowances, downgrades and grace.

func (e *env) ownerID(ws string) string {
	e.t.Helper()
	var id string
	if err := e.raw.QueryRow(context.Background(), `SELECT user_id FROM workspace_members WHERE workspace_id = $1 AND role = 'owner'`, ws).Scan(&id); err != nil {
		e.t.Fatal(err)
	}
	return id
}

func (e *env) cap(ws string, l Limit) int64 {
	e.t.Helper()
	n, err := mustRights(e.t, e, ws).Cap(l)
	if err != nil {
		e.t.Fatal(err)
	}
	return n
}

// midMonth fixes the service's clock in the middle of the current UTC month (before the fake subscriptions end).
func (e *env) midMonth() time.Time {
	start, end := utcMonth(time.Now())
	at := start.Add(end.Sub(start) / 2)
	e.svc.now = func() time.Time { return at }
	return at
}

// TestTieredPricesForOneToTenPeople: each plan's price covers its included people and each further person adds the
// same amount; a year is twelve months less 20 %, rounded up to a whole franc, of each part (variant B, 2026-11-24).
func TestTieredPricesForOneToTenPeople(t *testing.T) {
	type tier struct{ base, included, extra int64 }
	want := map[string]map[string]tier{
		Basic:    {"month": {1900, 1, 1000}, "year": {18300, 1, 9600}},
		Pro:      {"month": {4900, 2, 1500}, "year": {47100, 2, 14400}},
		Business: {"month": {9900, 5, 2000}, "year": {95100, 5, 19200}},
	}
	for plan, byInterval := range want {
		for interval, w := range byInterval {
			for people := int64(1); people <= 10; people++ {
				total := w.base + max(people-w.included, 0)*w.extra
				if got := PlanTotal(plan, interval, people); got != total {
					t.Errorf("%s %s for %d: %d, want %d", plan, interval, people, got, total)
				}
			}
		}
	}
	// Spot checks in francs: Basic for 3 people is 19 + 2 × 10 a month; Pro for 4 a year is 471 + 2 × 144.
	if PlanTotal(Basic, "month", 3) != 3900 || PlanTotal(Pro, "year", 4) != 75900 || PlanTotal(Business, "month", 10) != 19900 {
		t.Fatal("spot checks")
	}
	if PlanTotal(Free, "month", 1) != 0 || PlanTotal(Free, "year", 1) != 0 {
		t.Fatal("Free costs something")
	}
	for _, zone := range []struct{ tz, cur string }{{"Europe/Zurich", Currency}, {"Europe/Berlin", EUR}, {"America/New_York", USD}} {
		t.Run(zone.cur, func(t *testing.T) { checkoutPrices(t, zone.tz, zone.cur) })
	}
}

// checkoutPrices checks Checkout's price, currency and quantity for 1, 2, 5 and 10 people in a workspace in tz.
func checkoutPrices(t *testing.T, tz, cur string) {
	zone := struct{ tz, cur string }{tz, cur}
	{
		e := newEnv(t, true)
		e.stripe.setPerSeat()
		for _, people := range []int64{1, 2, 5, 10} {
			owner := e.workspaceIn(zone.tz)
			for range people - 1 {
				e.join(owner.workspace, "member")
			}
			for _, plan := range planOrder {
				for _, interval := range intervals {
					code, body := e.do(owner, http.MethodPost, "/api/v1/billing/checkout", map[string]string{"plan": plan, "interval": interval})
					if errBody, _ := body["error"].(map[string]any); plan == Basic && people > 5 { // Basic's people limit
						if code != http.StatusConflict || errBody["code"] != "too_many_seats" {
							t.Fatalf("%s: %d × basic %s: %d %v", zone.cur, people, interval, code, body)
						}
						continue
					}
					f := e.stripe.form("POST /v1/checkout/sessions")
					id := f.Get("line_items[0][price]")
					_, ok := e.stripe.catalog[priceKey(plan, interval)]["currency_options"].(map[string]any)[zone.cur].(map[string]any)
					ok = ok || zone.cur == Currency
					// One tiered price per plan and interval whatever the people; Stripe's tiers make the total.
					if code != http.StatusOK || id != priceIDs[priceKey(plan, interval)] || f.Get("currency") != zone.cur ||
						f.Get("line_items[0][quantity]") != strconv.FormatInt(people, 10) || !ok {
						t.Fatalf("%s: %d × %s %s: %d %v %v", zone.cur, people, plan, interval, code, body, f)
					}
				}
			}
		}
	}
}

func TestPooledAllowancesForEveryPaidSeat(t *testing.T) {
	for _, tc := range []struct {
		plan, price               string
		seats, month              int64
		storage, tokens, cost, ai int64
		clients                   int64
	}{
		{Pro, "price_pm", 2, 4900, 10 * gb, 10_000_000, 6_000_000, 0, 300},
		{Pro, "price_pm", 3, 6400, 15 * gb, 15_000_000, 9_000_000, 0, 300},
		{Business, "price_xm", 5, 9900, 100 * gb, 100_000_000, 60_000_000, 0, Unlimited},
	} {
		t.Run(fmt.Sprint(tc.plan, tc.seats), func(t *testing.T) {
			e := newEnv(t, true)
			e.stripe.setPerSeat()
			owner := e.workspace()
			for range tc.seats - 1 {
				e.join(owner.workspace, "member")
			}
			e.subscribe(owner.workspace, tc.price) // the webhook syncs the quantity to every member
			if seatsOf(e, owner.workspace) != tc.seats || PlanTotal(tc.plan, "month", tc.seats) != tc.month {
				t.Fatalf("seats %d, %d a month", seatsOf(e, owner.workspace), PlanTotal(tc.plan, "month", tc.seats))
			}
			for l, want := range map[Limit]int64{Storage: tc.storage, AITokens: tc.tokens, AICost: tc.cost, Clients: tc.clients} {
				if got := e.cap(owner.workspace, l); got != want {
					t.Errorf("%s: %d, want %d", l, got, want)
				}
			}
		})
	}
}

func TestGrantedProRata(t *testing.T) {
	start := time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC) // 30 days
	at := func(days float64) time.Time { return start.Add(time.Duration(days * 24 * float64(time.Hour))) }
	rights := func(plan string, trial bool, tokens, cost int64) Rights {
		return Rights{Plan: plan, Trial: trial, Items: map[string]Entitlement{
			string(AITokens): {State: StateLimited, Value: tokens}, string(AICost): {State: StateLimited, Value: cost}}}
	}
	for _, tc := range []struct {
		name         string
		before       Rights
		earlier      map[string]int64
		after        Rights
		now          time.Time
		tokens, cost int64 // 0: nothing granted (nil)
	}{
		{"a new subscription mid-month", Rights{}, nil, rights(Pro, false, 5_000_000, 3_000_000), at(15), 2_500_000, 1_500_000},
		{"at the month's start: in full", Rights{}, nil, rights(Pro, false, 5_000_000, 3_000_000), start, 5_000_000, 3_000_000},
		{"a second seat with a quarter left", rights(Pro, false, 5_000_000, 3_000_000), nil, rights(Pro, false, 10_000_000, 6_000_000), at(22.5), 6_250_000, 3_750_000},
		{"a second seat after a mid-month start", rights(Pro, false, 5_000_000, 3_000_000), map[string]int64{string(AITokens): 2_500_000, string(AICost): 1_500_000},
			rights(Pro, false, 10_000_000, 6_000_000), at(22.5), 3_750_000, 2_250_000},
		{"a converted trial: no full month on top", rights(Business, true, 250_000, 200_000), nil, rights(Basic, false, 250_000, 200_000), at(15), 125_000, 100_000},
		{"no growth", rights(Pro, false, 5_000_000, 3_000_000), nil, rights(Basic, false, 250_000, 200_000), at(15), 0, 0},
		{"the same again", rights(Pro, false, 5_000_000, 3_000_000), map[string]int64{string(AITokens): 2_500_000}, rights(Pro, false, 5_000_000, 3_000_000), at(20), 0, 0},
	} {
		g := granted(tc.before, tc.earlier, tc.after, tc.now)
		if (g == nil) != (tc.tokens == 0) || g[string(AITokens)] != tc.tokens || g[string(AICost)] != tc.cost {
			t.Errorf("%s: %v", tc.name, g)
		}
	}
	if share(1<<62, 1, 3) != (1<<62)/3 {
		t.Fatal("share overflows")
	}
}

func TestNewSubscriptionMidMonthGetsCostlyAllowancesProRata(t *testing.T) {
	e := newEnv(t, true)
	owner := e.workspace()
	now := e.midMonth()
	e.stripe.put("sub_1", owner.workspace, "cus_1", "active", "price_pm")
	e.event("evt_1", "customer.subscription.created", map[string]any{"id": "sub_1"})
	start, end := utcMonth(now)
	left, total := int64(end.Sub(now)/time.Second), int64(end.Sub(start)/time.Second)
	if got := e.cap(owner.workspace, AITokens); got != share(10_000_000, left, total) {
		t.Fatalf("AI tokens mid-month: %d", got)
	}
	if got := e.cap(owner.workspace, "emails_per_month"); got != 20+share(1000-20, left, total) { // Free's 20 were whole already
		t.Fatalf("emails mid-month: %d", got)
	}
	if got := e.cap(owner.workspace, Invoices); got != 200 { // not a costly allowance: whole at once (100 for each of 2)
		t.Fatalf("invoices: %d", got)
	}
	// A duplicate delivery grants nothing more; the next month is whole.
	e.event("evt_1b", "customer.subscription.updated", map[string]any{"id": "sub_1"})
	if got := e.cap(owner.workspace, AITokens); got != share(10_000_000, left, total) {
		t.Fatalf("after a second event: %d", got)
	}
	e.svc.now = func() time.Time { return end.Add(time.Hour) }
	if got := e.cap(owner.workspace, AITokens); got != 10_000_000 {
		t.Fatalf("next month: %d", got)
	}
}

func TestSeatsArePaidBeforeTheyCountAndReducedAtTheRenewal(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t, true)
	e.stripe.setPerSeat()
	owner := e.workspace()
	ws := owner.workspace
	sub := "sub_" + ws
	e.subscribe(ws, "price_bm") // Basic: one person included, so a second one is a paid seat
	path := "POST /v1/subscriptions/" + sub

	// A second person whose seat is not paid yet adds nothing to the pool.
	e.join(ws, "member")
	e.stripe.mu.Lock()
	e.stripe.declines = true
	e.stripe.mu.Unlock()
	e.svc.SyncSeats(ctx, ws)
	if f := e.stripe.form(path); f.Get("payment_behavior") != "pending_if_incomplete" || f.Get("proration_behavior") != "always_invoice" {
		t.Fatalf("seat form %v", f)
	}
	if seatsOf(e, ws) != 1 || e.cap(ws, Storage) != gb/2 {
		t.Fatalf("an unpaid seat counts: seats %d, storage %d", seatsOf(e, ws), e.cap(ws, Storage))
	}
	// While Stripe holds the change for its payment, nothing is asked again.
	e.stripe.set(sub, map[string]any{"pending_update": map[string]any{"expires_at": time.Now().Add(time.Hour).Unix()}})
	calls := e.stripe.called(path)
	if err := e.svc.SeatsTick(ctx); err != nil || e.stripe.called(path) != calls {
		t.Fatalf("asked again while pending: %v", err)
	}
	// Paid: the seat counts.
	e.stripe.set(sub, map[string]any{"pending_update": nil})
	e.stripe.mu.Lock()
	e.stripe.declines = false
	e.stripe.mu.Unlock()
	e.svc.SyncSeats(ctx, ws)
	if seatsOf(e, ws) != 2 || e.cap(ws, Storage) != gb {
		t.Fatalf("a paid seat: seats %d, storage %d", seatsOf(e, ws), e.cap(ws, Storage))
	}

	// A person leaving: billed from the renewal, nothing credited, the seat stays paid until then.
	e.exec(`DELETE FROM workspace_members WHERE workspace_id = $1 AND role = 'member'`, ws)
	e.svc.SyncSeats(ctx, ws)
	if f := e.stripe.form(path); f.Get("proration_behavior") != "none" || f.Get("items[0][quantity]") != "1" || f.Has("payment_behavior") {
		t.Fatalf("reduction form %v", f)
	}
	if b := e.billing(ws); seatsOf(e, ws) != 1 || paidSeats(b) != 2 || e.cap(ws, Storage) != gb {
		t.Fatalf("after a reduction: %+v, storage %d", b, e.cap(ws, Storage))
	}
	// Someone taking the paid seat is charged nothing.
	e.join(ws, "member")
	e.svc.SyncSeats(ctx, ws)
	if f := e.stripe.form(path); f.Get("proration_behavior") != "none" || f.Get("items[0][quantity]") != "2" || f.Has("payment_behavior") {
		t.Fatalf("replacement form %v", f)
	}
	// Reduced again, then renewed: one seat paid.
	e.exec(`DELETE FROM workspace_members WHERE workspace_id = $1 AND role = 'member'`, ws)
	e.svc.SyncSeats(ctx, ws)
	e.stripe.set(sub, map[string]any{"current_period_end": time.Now().Add(60 * 24 * time.Hour).Unix()})
	e.event("evt_renewal", "customer.subscription.updated", map[string]any{"id": sub})
	if b := e.billing(ws); paidSeats(b) != 1 || e.cap(ws, Storage) != gb/2 {
		t.Fatalf("after the renewal: %+v", b)
	}
}

func TestMembersUpToTheSelfServiceSeats(t *testing.T) {
	e := newEnv(t, true)
	e.stripe.setPerSeat()
	owner := e.workspace()
	e.subscribe(owner.workspace, "price_pm")
	if got, err := mustRights(t, e, owner.workspace).capFor(Members); err != nil || got != 24 {
		t.Fatalf("members besides the owner: %d %v", got, err)
	}
	e.setPlanValue(Pro, MaxSeats, StateLimited, n64(2))
	e.join(owner.workspace, "member")
	code, body := e.do(owner, http.MethodPost, "/api/v1/members/invitations", map[string]string{"email": "x@example.com"})
	if errBody, _ := body["error"].(map[string]any); code != http.StatusPaymentRequired || errBody["code"] != "limit_reached" {
		t.Fatalf("a third person on 2 seats: %d %v", code, body)
	}
}

func TestDowngradeAtThePeriodEndKeepsTheData(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t, true)
	e.stripe.setPerSeat()
	owner := e.workspace()
	ws := owner.workspace
	e.subscribe(ws, "price_pm")
	e.setPlanValue(Basic, Clients, StateLimited, n64(1))
	for _, id := range []string{"c1", "c2"} {
		if err := e.st.CreateClient(ctx, ws, id, map[string]any{"name": id}, time.Now()); err != nil {
			t.Fatal(err)
		}
	}
	if code, body := e.do(owner, http.MethodPost, "/api/v1/billing/checkout", map[string]string{"plan": Basic, "interval": "month"}); code != http.StatusOK {
		t.Fatalf("downgrade: %d %v", code, body)
	}
	if b := e.billing(ws); b.Plan != Pro || b.PendingPlan != Basic {
		t.Fatalf("scheduled: %+v", b)
	}
	if err := e.svc.AllowResource(ctx, e.st.Q, ws, string(Clients), 1); err != nil {
		t.Fatalf("Pro until the period's end: %v", err)
	}
	// The period ends: Stripe moves the subscription to Basic and releases the schedule.
	e.stripe.set("sub_"+ws, map[string]any{"items": items("price_bm", true, 1), "schedule": nil,
		"current_period_end": time.Now().Add(60 * 24 * time.Hour).Unix()})
	e.event("evt_phase", "customer.subscription.updated", map[string]any{"id": "sub_" + ws})
	b := e.billing(ws)
	if b.Plan != Basic || b.PendingPlan != "" {
		t.Fatalf("after the period: %+v", b)
	}
	var clients int
	if err := e.raw.QueryRow(ctx, `SELECT count(*) FROM clients WHERE workspace_id = $1 AND deleted_at IS NULL`, ws).Scan(&clients); err != nil || clients != 2 {
		t.Fatalf("clients kept: %d %v", clients, err)
	}
	if err := e.svc.AllowResource(ctx, e.st.Q, ws, string(Clients), 1); !errors.Is(err, store.ErrAdmissionDenied) {
		t.Fatalf("a new client beyond Basic: %v", err)
	}
}

func TestCheckoutIsSettledOnTheOfferItWasSoldOn(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t, true)
	e.stripe.setPerSeat()
	owner := e.workspace()
	sold := e.currentOffer().ID
	if code, body := e.do(owner, http.MethodPost, "/api/v1/billing/checkout", map[string]string{"plan": Pro, "interval": "month"}); code != http.StatusOK {
		t.Fatalf("checkout: %d %v", code, body)
	}
	f := e.stripe.form("POST /v1/checkout/sessions")
	checkout, cur := f.Get("subscription_data[metadata][checkout_id]"), f.Get("currency")
	if checkout == "" || f.Get("subscription_data[metadata][offer_id]") != sold {
		t.Fatalf("checkout metadata %v", f)
	}
	// A newer offer goes on sale before the payment: the subscription keeps what it was sold.
	e.setPlanValue(Basic, Clients, StateLimited, n64(31))
	e.exec(`UPDATE workspace_billing SET offer_id = NULL WHERE workspace_id = $1`, owner.workspace)

	paid := func(id, ws, price, offer string) {
		e.stripe.put(id, ws, "cus_1", "active", price)
		e.stripe.set(id, map[string]any{"currency": cur, "metadata": map[string]string{"workspace_id": ws, "checkout_id": checkout, "offer_id": offer}})
	}
	// Tampered: another price than the checkout's is not recorded.
	paid("sub_bad", owner.workspace, "price_xm", sold)
	if code := e.event("evt_bad", "customer.subscription.created", map[string]any{"id": "sub_bad"}); code != http.StatusOK || e.billing(owner.workspace).Status != "" {
		t.Fatalf("tampered subscription: %d %+v", code, e.billing(owner.workspace))
	}
	paid("sub_ok", owner.workspace, "price_pm", sold)
	if code := e.event("evt_ok", "customer.subscription.created", map[string]any{"id": "sub_ok"}); code != http.StatusOK {
		t.Fatalf("event: %d", code)
	}
	offer, err := e.st.WorkspaceOffer(ctx, owner.workspace)
	if b := e.billing(owner.workspace); err != nil || b.Plan != Pro || offer != sold {
		t.Fatalf("settled: %+v on %s %v", b, offer, err)
	}
	// The same event again with another payload, and an older event arriving late, leave what Stripe says.
	if code := e.event("evt_ok", "customer.subscription.deleted", map[string]any{"id": "sub_bad"}); code != http.StatusOK {
		t.Fatalf("replay: %d", code)
	}
	if code := e.event("evt_older", "customer.subscription.created", map[string]any{"id": "sub_ok"}); code != http.StatusOK || e.billing(owner.workspace).Status != "active" {
		t.Fatalf("out of order: %d %+v", code, e.billing(owner.workspace))
	}
	// An operator moving the workspace later is not undone by another delivery of the settled checkout.
	e.setPlanValue(Basic, Clients, StateLimited, n64(32))
	newer := e.currentOffer().ID
	e.event("evt_ok_again", "customer.subscription.updated", map[string]any{"id": "sub_ok"})
	if offer, _ := e.st.WorkspaceOffer(ctx, owner.workspace); offer != newer {
		t.Fatalf("offer after a redelivery: %s", offer)
	}
	// Another workspace's subscription claiming the settled checkout is not recorded.
	other := e.workspace()
	paid("sub_copy", other.workspace, "price_pm", sold)
	e.stripe.set("sub_copy", map[string]any{"customer": "cus_other"})
	e.event("evt_copy", "customer.subscription.created", map[string]any{"id": "sub_copy"})
	if b := e.billing(other.workspace); b.Status != "" {
		t.Fatalf("a copied checkout: %+v", b)
	}
}

// trialing puts the workspace on a trialing Pro subscription started by its owner with card fp, as Checkout
// makes it, since start.
func (e *env) trialing(ws, fp string, start time.Time) string {
	e.t.Helper()
	id, customer := "sub_"+ws, e.billing(ws).CustomerID
	if customer == "" {
		customer = "cus_" + ws
	}
	e.stripe.put(id, ws, customer, "trialing", "price_pm")
	e.stripe.set(id, map[string]any{"trial_start": start.Unix(), "default_payment_method": map[string]any{"card": map[string]any{"fingerprint": fp}},
		"metadata": map[string]string{"workspace_id": ws, "trial_user": e.ownerID(ws)}})
	if code := e.event("evt_"+id, "customer.subscription.created", map[string]any{"id": id}); code != http.StatusOK {
		e.t.Fatalf("trial: %d", code)
	}
	return id
}

// TestTrialGivesTheFullLimitsOfPro: a trial has Pro's own limits for its two included people (the offer has no trial
// overrides), as paid Pro for one or two people has them, and email recipients a day from offer_trial_limits.
func TestTrialGivesTheFullLimitsOfPro(t *testing.T) {
	e := newEnv(t, true)
	owner := e.workspace()
	e.join(owner.workspace, "member")
	e.trialing(owner.workspace, "fp_1", time.Now().Add(-time.Hour))
	r := mustRights(t, e, owner.workspace)
	if !r.Trial || r.Plan != Pro || !r.Includes(Feature("expenses")) || !r.Includes(Feature("heidi")) {
		t.Fatalf("trial rights %+v", r)
	}
	for l, want := range map[Limit]int64{Clients: 300, Invoices: 200, Quotes: 200, Expenses: 600, Signatures: 100, Storage: 10_000_000_000,
		AITokens: 10_000_000, AICost: 6_000_000, "automation_actions_per_month": 3000, MaxSeats: 2,
		Emails: 1000, EmailsPerDay: trialEmailsPerDay} {
		if got := e.cap(owner.workspace, l); got != want { // Pro's 2 included people
			t.Errorf("%s: %d, want %d", l, got, want)
		}
	}
	code, body := e.do(owner, http.MethodPost, "/api/v1/members/invitations", map[string]string{"email": "x@example.com"})
	if errBody, _ := body["error"].(map[string]any); code != http.StatusPaymentRequired || errBody["code"] != "limit_reached" {
		t.Fatalf("a third person in the trial: %d %v", code, body)
	}
	_, body = e.do(owner, http.MethodGet, "/api/v1/billing", nil)
	for _, it := range body["data"].(map[string]any)["entitlements"].([]any) {
		if it := it.(map[string]any); it["key"] == string(Invoices) && (it["reset_at"] != nil || it["source"] != "plan") {
			t.Fatalf("trial invoices %v", it)
		}
	}
}

// trialEmailsPerDay is the trial's email recipients a day that migration 20261210154510 added to helvetly-v2.
const trialEmailsPerDay = 25

// TestTrialLimitsAddedToTheOfferApplyAtOnce: an operator's offer_trial_limits row changes a running trial's limit
// without a new offer.
func TestTrialLimitsAddedToTheOfferApplyAtOnce(t *testing.T) {
	e := newEnv(t, true)
	owner := e.workspace()
	e.trialing(owner.workspace, "fp_1", time.Now().Add(-time.Hour))
	e.exec(`UPDATE offer_trial_limits SET value = 7 WHERE limit_key = $1`, string(EmailsPerDay))
	if got := e.cap(owner.workspace, EmailsPerDay); got != 7 {
		t.Fatalf("trial emails a day after the operator's change: %d, want 7", got)
	}
	e.exec(`DELETE FROM offer_trial_limits`)
	if got := e.cap(owner.workspace, EmailsPerDay); got != Unlimited {
		t.Fatalf("trial emails a day without an added limit: %d, want unlimited", got)
	}
}

// TestTrialEmailsADay: a trial emails 25 recipients a UTC day (yesterday's do not count), the 26th is refused; a paid
// plan has no daily cap.
func TestTrialEmailsADay(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t, true)
	owner := e.workspace()
	e.trialing(owner.workspace, "fp_1", time.Now().Add(-48*time.Hour))
	month := time.Now().UTC().Format("2006-01")
	e.exec(`INSERT INTO usage_events (workspace_id, resource, operation, params_hash, period, reserved, consumed, created_at, settled_at)
		VALUES ($1, $2, 'yesterday', '', $3, 0, 20, now() - interval '1 day', now()), ($1, $2, 'today', '', $3, 0, 24, now(), now())`,
		owner.workspace, string(Emails), month)
	settle, err := e.svc.ReserveEmail(ctx, owner.workspace, 1, 0)
	if err != nil {
		t.Fatalf("the trial's 25th recipient today: %v", err)
	}
	settle(true)
	if _, err := e.svc.ReserveEmail(ctx, owner.workspace, 1, 0); !denied(err) || !strings.Contains(err.Error(), "25 recipients a day") {
		t.Fatalf("the 26th recipient today: %v", err)
	}
	paid := e.workspace()
	e.subscribe(paid.workspace, "price_pm")
	if got := e.cap(paid.workspace, EmailsPerDay); got != Unlimited {
		t.Fatalf("a paid plan's emails a day: %d", got)
	}
}

func TestTrialAllowancesLastAcrossTheMonth(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t, true)
	owner := e.workspace()
	now := time.Now().UTC()
	month := store.UsagePeriodStart(now)
	e.trialing(owner.workspace, "fp_1", month.Add(-48*time.Hour)) // began in the previous month
	e.exec(`INSERT INTO heidi_usage (workspace_id, pool, period, tokens_used, cost_micros, updated_at) VALUES ($1, 'heidi', $2, 200000, 150000, now())`,
		owner.workspace, month.AddDate(0, 0, -1).Format("2006-01"))
	tokens, err := e.svc.AITokens(ctx, e.st.Q, owner.workspace)
	if err != nil || tokens != 9_800_000 {
		t.Fatalf("trial tokens left this month: %d %v", tokens, err)
	}
	cost, err := e.svc.AICost(ctx, e.st.Q, owner.workspace)
	if err != nil || cost != 5_850_000 {
		t.Fatalf("trial cost left this month: %d %v", cost, err)
	}
	_, body := e.do(owner, http.MethodGet, "/api/v1/billing", nil)
	for _, u := range body["data"].(map[string]any)["usage"].([]any) {
		if u := u.(map[string]any); u["limit"] == string(AITokens) && u["used"] != 200_000.0 {
			t.Fatalf("trial AI usage %v", u)
		}
	}
}

func TestTrialIsOncePerCustomer(t *testing.T) {
	e := newEnv(t, true)
	first := e.workspace()
	e.trialing(first.workspace, "fp_1", time.Now().Add(-time.Hour))
	var email string
	if err := e.raw.QueryRow(context.Background(), `SELECT email FROM users WHERE id = $1`, e.ownerID(first.workspace)).Scan(&email); err != nil {
		t.Fatal(err)
	}
	trialIn := func(b *browser) bool {
		t.Helper()
		_, body := e.do(b, http.MethodGet, "/api/v1/billing", nil)
		offered := body["data"].(map[string]any)["trial_available"] == true
		if code, _ := e.do(b, http.MethodPost, "/api/v1/billing/checkout", map[string]string{"plan": Pro, "interval": "month"}); code != http.StatusOK {
			t.Fatalf("checkout: %d", code)
		}
		if got := e.stripe.form("POST /v1/checkout/sessions").Get("subscription_data[trial_period_days]") == "14"; got != offered {
			t.Fatalf("overview says %v, checkout %v", offered, got)
		}
		return offered
	}
	// The same email with a +tag in a new workspace: no second trial.
	tagged := e.workspace()
	local, domain, _ := strings.Cut(email, "@")
	e.exec(`UPDATE users SET email = $2 WHERE id = $1`, e.ownerID(tagged.workspace), local+"+again@"+domain)
	if trialIn(tagged) {
		t.Fatal("a second trial for the same email")
	}
	// Three people are more than the trial's two.
	team := e.workspace()
	e.join(team.workspace, "member")
	e.join(team.workspace, "member")
	if trialIn(team) {
		t.Fatal("a trial for three people")
	}
	// Someone new with the same card: Checkout offers it, the webhook ends it at once.
	card := e.workspace()
	if !trialIn(card) {
		t.Fatal("no trial for a new customer")
	}
	id := "sub_" + card.workspace
	e.stripe.put(id, card.workspace, e.billing(card.workspace).CustomerID, "trialing", "price_pm")
	e.stripe.set(id, map[string]any{"default_payment_method": map[string]any{"card": map[string]any{"fingerprint": "fp_1"}}})
	e.stripe.mu.Lock()
	e.stripe.failNext = "POST /v1/subscriptions/" + id
	e.stripe.mu.Unlock()
	deliver := func() int { return e.event("evt_"+id, "customer.subscription.created", map[string]any{"id": id}) }
	if code := deliver(); code < 500 {
		t.Fatalf("provider failure acknowledged: %d", code)
	}
	postTrial := "POST /v1/subscriptions/" + id
	firstKey := e.stripe.keys[postTrial]
	if code := deliver(); code != http.StatusOK {
		t.Fatalf("redelivery: %d", code)
	}
	if want := fmt.Sprintf("helvetly-end-trial-%s-%d", id, periodEnd); firstKey != want || e.stripe.keys[postTrial] != want {
		t.Fatalf("end-trial idempotency keys: %q then %q, want %q", firstKey, e.stripe.keys[postTrial], want)
	}
	if f := e.stripe.form(postTrial); f.Get("trial_end") != "now" {
		t.Fatalf("second trial not ended: %v", f)
	}
	if b := e.billing(card.workspace); b.Status != "active" || !b.TrialUsed || b.TrialEnd == nil || mustRights(t, e, card.workspace).Trial {
		t.Fatalf("after ending it: %+v", b)
	}

	// A lost response is different: Stripe already ended this customer's trial. Replay must not bill again.
	lost := e.workspace()
	lostID := "sub_" + lost.workspace
	e.stripe.put(lostID, lost.workspace, "cus_"+lost.workspace, "trialing", "price_pm")
	e.stripe.set(lostID, map[string]any{"default_payment_method": map[string]any{"card": map[string]any{"fingerprint": "fp_1"}},
		"metadata": map[string]string{"workspace_id": lost.workspace, "trial_user": e.ownerID(lost.workspace)}})
	post := "POST /v1/subscriptions/" + lostID
	e.stripe.mu.Lock()
	e.stripe.loseReply = post
	e.stripe.mu.Unlock()
	deliverLost := func() int {
		return e.event("evt_"+lostID, "customer.subscription.created", map[string]any{"id": lostID})
	}
	if code := deliverLost(); code < 500 {
		t.Fatalf("lost response acknowledged: %d", code)
	}
	if code := deliverLost(); code != http.StatusOK {
		t.Fatalf("redelivery after lost response: %d", code)
	}
	if n, b := e.stripe.called(post), e.billing(lost.workspace); n != 1 || b.Status != "active" || !b.TrialUsed || b.TrialEnd == nil || mustRights(t, e, lost.workspace).Trial {
		t.Fatalf("after lost response: %d Stripe writes, local status %s", n, b.Status)
	}
	claimed, err := e.st.TrialClaimed(context.Background(), trialClaims(e.ownerID(lost.workspace), "", ""))
	if err != nil || !claimed {
		t.Fatalf("trial claim after lost response: claimed=%v err=%v", claimed, err)
	}
}

func TestTrialConvertsToBasicWithoutABonus(t *testing.T) {
	e := newEnv(t, true)
	e.stripe.setPerSeat()
	owner := e.workspace()
	e.join(owner.workspace, "member")
	now := e.midMonth()
	id := e.trialing(owner.workspace, "fp_1", now.Add(-time.Hour))
	e.exec(`INSERT INTO heidi_usage (workspace_id, pool, period, tokens_used, updated_at) VALUES ($1, 'heidi', $2, 100000, now())`,
		owner.workspace, now.Format("2006-01"))
	// The trial ends into Basic for both people.
	e.stripe.set(id, map[string]any{"status": "active", "trial_end": nil, "items": items("price_bm", true, 2)})
	e.event("evt_converted", "customer.subscription.updated", map[string]any{"id": id})
	r := mustRights(t, e, owner.workspace)
	if r.Trial || r.Plan != Basic || !r.Includes(Feature("expenses")) || r.Includes(Feature("heidi")) || seatsOf(e, owner.workspace) != 2 {
		t.Fatalf("after the trial: %+v", r)
	}
	// Basic has neither Heidi nor the AI import, so no AI tokens: none carry over from the trial either.
	if got := e.cap(owner.workspace, AITokens); got != 0 {
		t.Fatalf("AI tokens of the first month: %d, want 0", got)
	}
	_, body := e.do(owner, http.MethodGet, "/api/v1/billing", nil)
	for _, u := range body["data"].(map[string]any)["usage"].([]any) {
		if u := u.(map[string]any); u["limit"] == string(AITokens) && u["used"] != 100_000.0 { // the trial's use counts
			t.Fatalf("AI usage after the trial %v", u)
		}
	}
}

func TestTrialAICostStaysWithinTheDailyTrialBudget(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t, true)
	owner := e.workspace()
	e.trialing(owner.workspace, "fp_1", time.Now().Add(-time.Hour))
	other := e.workspace()
	e.trialing(other.workspace, "fp_2", time.Now().Add(-time.Hour))
	spend := func(id string, micros int64) {
		e.exec(`INSERT INTO ai_calls (id, workspace_id, period, kind, operation, step, status, rate_card, model, tier, region,
				reserved_tokens, reserved_micros, cost_micros, created_at, pool)
			VALUES ($1, $2, to_char(now(), 'YYYY-MM'), 'heidi', 'op', 'step', 'settled', 'card', 'm', 't', 'r', 0, $3, $3, now(), 'heidi')`,
			id, other.workspace, micros)
	}
	spend("call_1", TrialAIDailyCap-100_000)
	if cost, err := e.svc.AICost(ctx, e.st.Q, owner.workspace); err != nil || cost != 100_000 {
		t.Fatalf("cost with USD 0.10 of the day's trial budget left: %d %v", cost, err)
	}
	spend("call_2", 200_000)
	if cost, err := e.svc.AICost(ctx, e.st.Q, owner.workspace); err != nil || cost != 0 {
		t.Fatalf("cost with the day's trial budget spent: %d %v", cost, err)
	}
}

func TestOverduePaymentFreezesModelCostWithinTheGrace(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t, true)
	owner := e.workspace()
	ws := owner.workspace
	e.subscribe(ws, "price_pm")
	e.stripe.set("sub_"+ws, map[string]any{"status": "past_due"})
	e.event("evt_due", "customer.subscription.updated", map[string]any{"id": "sub_" + ws})
	expires := e.billing(ws).PlanExpiresAt
	tokens, errT := e.svc.AITokens(ctx, e.st.Q, ws)
	cost, errC := e.svc.AICost(ctx, e.st.Q, ws)
	if errT != nil || errC != nil || tokens != 0 || cost != 0 {
		t.Fatalf("model while overdue: %d %d %v %v", tokens, cost, errT, errC)
	}
	if err := e.svc.AllowResource(ctx, e.st.Q, ws, string(Clients), 1); err != nil {
		t.Fatalf("other work within the grace: %v", err)
	}
	// Stripe delivering again, a day later, does not move the grace.
	e.svc.now = func() time.Time { return time.Now().UTC().Add(24 * time.Hour) }
	e.event("evt_due_again", "customer.subscription.updated", map[string]any{"id": "sub_" + ws})
	if b := e.billing(ws); b.PlanExpiresAt == nil || expires == nil || !b.PlanExpiresAt.Equal(*expires) {
		t.Fatalf("grace moved: %v → %v", expires, b.PlanExpiresAt)
	}
}
