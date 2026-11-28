package billing

import (
	"context"
	"net/http"
	"testing"
	"time"
)

func TestFirstPlanChoice(t *testing.T) {
	e := newEnv(t, true)
	owner := e.workspace()
	member := e.join(owner.workspace, "member")
	const path = "/api/v1/billing/choose-free"
	status := func(b *browser, route string, want int) {
		t.Helper()
		if got, body := e.do(b, http.MethodPost, route, nil); got != want {
			t.Fatalf("%s: status %d, want %d: %v", route, got, want, body)
		}
	}
	required := func(b *browser, want bool) {
		t.Helper()
		if got, body := e.do(b, http.MethodGet, "/api/v1/session", nil); got != http.StatusOK || body["plan_choice_required"] != want {
			t.Fatalf("session: %d, plan_choice_required=%v, want %v", got, body["plan_choice_required"], want)
		}
	}
	required(owner, true)
	status(owner, path, http.StatusConflict)
	e.exec(`UPDATE workspaces SET onboarded_at = now() WHERE id = $1`, owner.workspace)
	required(owner, true)
	status(member, path, http.StatusForbidden)
	status(owner, path, http.StatusNoContent)
	required(owner, false)
	required(member, false)
	recordedAt := func() time.Time {
		t.Helper()
		var at time.Time
		if err := e.raw.QueryRow(context.Background(), `SELECT plan_chosen_at FROM workspaces WHERE id = $1`, owner.workspace).Scan(&at); err != nil {
			t.Fatal(err)
		}
		return at
	}
	first := recordedAt()
	status(owner, path, http.StatusNoContent)
	if !first.Equal(recordedAt()) || e.stripe.called("POST /v1/customers") != 0 {
		t.Fatal("continuing Free again changed the choice or contacted Stripe")
	}
}

func TestFirstPaidPlanChoiceWaitsForStripe(t *testing.T) {
	e := newEnv(t, true)
	owner := e.workspace()
	e.exec(`UPDATE workspaces SET onboarded_at = now() WHERE id = $1`, owner.workspace)
	choose := map[string]string{"plan": Pro, "interval": "month"}
	if status, body := e.do(owner, http.MethodPost, "/api/v1/billing/checkout", choose); status != http.StatusOK {
		t.Fatalf("checkout: %d %v", status, body)
	}
	form := e.stripe.form("POST /v1/checkout/sessions")
	if got := form.Get("cancel_url"); got != "https://helvetly.example.com/settings/billing/plans?checkout=canceled" {
		t.Fatalf("checkout cancellation returns to %q", got)
	}
	assertRequired := func(want bool) {
		t.Helper()
		if _, body := e.do(owner, http.MethodGet, "/api/v1/session", nil); body["plan_choice_required"] != want {
			t.Fatalf("session plan choice required = %v, want %v", body["plan_choice_required"], want)
		}
	}
	assertRequired(true)
	for _, state := range []string{"incomplete", "trialing", "canceled"} {
		e.stripe.put("sub_initial", owner.workspace, "cus_1", state, "price_pm")
		if got := e.event("evt_"+state, "customer.subscription.updated", map[string]any{"id": "sub_initial"}); got != http.StatusOK {
			t.Fatalf("Stripe webhook for %s: %d", state, got)
		}
		assertRequired(state == "incomplete")
	}
}
