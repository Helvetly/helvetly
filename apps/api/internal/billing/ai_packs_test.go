package billing

import (
	"context"
	"net/http"
	"testing"
	"time"

	"helvetly.com/api/internal/store"
)

func TestAITokenPacks(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t, true)
	owner := e.workspace()
	ws := owner.workspace
	allowance := func(f func(context.Context, store.Q, string) (int64, error)) int64 {
		t.Helper()
		n, err := f(ctx, e.st.Q, ws)
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	buy := func(b *browser, pool, pack string) (int, string) {
		t.Helper()
		code, body := e.do(b, http.MethodPost, "/api/v1/billing/ai-tokens", map[string]any{"pool": pool, "pack": pack})
		errBody, _ := body["error"].(map[string]any)
		code2, _ := errBody["code"].(string)
		return code, code2
	}

	// Free has no AI features: the usual upgrade answer, and no Checkout.
	if code, reason := buy(owner, "heidi", "small"); code != http.StatusForbidden || reason != "feature_not_in_plan" {
		t.Fatalf("Free buys: %d %s", code, reason)
	}
	// The trial's tokens are its own: packs wait for the paid plan.
	e.stripe.put("sub_"+ws, ws, "cus_"+ws, "trialing", "price_pm")
	e.event("evt_trial", "customer.subscription.updated", map[string]any{"id": "sub_" + ws})
	if code, reason := buy(owner, "heidi", "small"); code != http.StatusConflict || reason != "ai_pack_trial" {
		t.Fatalf("trial buys: %d %s", code, reason)
	}
	e.subscribe(ws, "price_pm")
	e.override(ws, AITokens, StateLimited, n64(1_000_000), nil)
	e.override(ws, AICost, StateLimited, n64(600_000), nil)
	for _, tc := range []struct {
		pool, pack string
		code       int
		reason     string
	}{
		{"chat", "small", http.StatusBadRequest, "invalid_request"},
		{"heidi", "huge", http.StatusUnprocessableEntity, "ai_pack_unavailable"},
	} {
		if code, reason := buy(owner, tc.pool, tc.pack); code != tc.code || reason != tc.reason {
			t.Fatalf("buy %s/%s: %d %s", tc.pool, tc.pack, code, reason)
		}
	}
	if code, _ := buy(e.join(ws, "member"), "heidi", "small"); code != http.StatusForbidden {
		t.Fatalf("a member buys: %d", code)
	}
	if n := e.stripe.called("POST /v1/checkout/sessions"); n != 0 {
		t.Fatalf("refused buys opened %d Checkouts", n)
	}

	// Pro buys: what is sold is recorded first, and the Checkout carries it.
	if code, reason := buy(owner, "heidi", "small"); code != http.StatusOK {
		t.Fatalf("Pro buys: %d %s", code, reason)
	}
	form := e.stripe.form("POST /v1/checkout/sessions")
	id := form.Get("metadata[" + aiPackCheckoutKey + "]")
	co, err := e.st.AIPackCheckout(ctx, id)
	if err != nil || co.WorkspaceID != ws || co.Pool != "heidi" || co.Tokens != 5_000_000 || co.CostMicros != 3_000_000 ||
		form.Get("mode") != "payment" || form.Get("line_items[0][price]") != "price_helvetly-v2_ai_heidi_small" {
		t.Fatalf("checkout %+v %v, form %v", co, err, form)
	}

	session := func(id, customer, status string) map[string]any {
		return map[string]any{"id": id, "mode": "payment", "customer": customer, "payment_status": status,
			"metadata": map[string]string{"workspace_id": ws, AITokensKey: "5000000", AIPoolKey: "heidi", aiPackCheckoutKey: co.ID}}
	}
	// Unpaid (an async method still pending) and another customer's session add nothing.
	for i, s := range []map[string]any{session("cs_1", "cus_"+ws, "unpaid"), session("cs_2", "cus_other", "paid")} {
		if code := e.event("evt_ai_"+string(rune('a'+i)), "checkout.session.completed", s); code != http.StatusOK || allowance(e.svc.AITokens) != 1_000_000 {
			t.Fatalf("session %d: %d, allowance %d", i, code, allowance(e.svc.AITokens))
		}
	}
	// Paid: the tokens and their cost guard add to Heidi's pool only, once, even when Stripe delivers again.
	before := allowance(e.svc.AIAutomationTokens)
	e.event("evt_ai_paid", "checkout.session.completed", session("cs_3", "cus_"+ws, "paid"))
	e.event("evt_ai_again", "checkout.session.async_payment_succeeded", session("cs_3", "cus_"+ws, "paid"))
	if n, c, a := allowance(e.svc.AITokens), allowance(e.svc.AICost), allowance(e.svc.AIAutomationTokens); n != 6_000_000 || c != 3_600_000 || a != before {
		t.Fatalf("after a paid pack: tokens %d, cost %d, automation %d (was %d)", n, c, a, before)
	}
	packs, err := e.st.AITokenPacks(ctx, ws)
	if err != nil || len(packs) != 1 || packs[0].ExpiresAt.Sub(time.Now().AddDate(0, packMonths, 0)).Abs() > time.Minute {
		t.Fatalf("packs %+v %v, want one lasting %d months", packs, err, packMonths)
	}

	_, body := e.do(owner, http.MethodGet, "/api/v1/billing", nil)
	data := dataOf(body)
	pools, _ := data["ai_pools"].([]any)
	heidi, _ := pools[0].(map[string]any)
	if heidi["pool"] != "heidi" || heidi["allowance"] != float64(1_000_000) || heidi["pack_balance"] != float64(5_000_000) ||
		heidi["can_buy"] != true || len(heidi["packs"].([]any)) != 3 || heidi["pack_expires_at"] == nil {
		t.Fatalf("Heidi's pool %v", heidi)
	}
	for _, item := range data["entitlements"].([]any) {
		if row := item.(map[string]any); row["key"] == string(AITokens) && row["value"] != float64(6_000_000) {
			t.Fatalf("entitlement %v, want the plan's and the pack's", row)
		}
	}

	// A pack paid before checkouts were recorded is honoured for Heidi's pool.
	legacy := map[string]any{"id": "cs_old", "mode": "payment", "customer": "cus_" + ws, "payment_status": "paid",
		"metadata": map[string]string{"workspace_id": ws, AITokensKey: "1000000"}}
	e.event("evt_ai_old", "checkout.session.completed", legacy)
	if n := allowance(e.svc.AITokens); n != 7_000_000 {
		t.Fatalf("after a legacy pack: %d", n)
	}

	// Overdue: the packs wait with the plan, and none is sold.
	e.exec(`UPDATE workspace_billing SET status = 'past_due' WHERE workspace_id = $1`, ws)
	if code, reason := buy(owner, "automation", "small"); code != http.StatusPaymentRequired || reason != "payment_overdue" || allowance(e.svc.AITokens) != 0 {
		t.Fatalf("overdue buys: %d %s", code, reason)
	}
}

func TestManagedPaymentsDropsInvoiceCreation(t *testing.T) {
	form := map[string][]string{"invoice_creation[enabled]": {"true"}}
	managedPayments(form)
	if _, ok := form["invoice_creation[enabled]"]; ok {
		t.Fatal("invoice_creation is refused under Managed Payments")
	}
}
