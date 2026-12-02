package instalments

import (
	"testing"
	"time"

	"helvetly.com/api/internal/billing"
	"helvetly.com/api/internal/billing/billingtest"
)

// TestDueItemWaitsForAPlanWithInstalments: on Basic a due plan item is neither issued nor sent; after the upgrade to
// Pro the next tick issues and sends it.
func TestDueItemWaitsForAPlanWithInstalments(t *testing.T) {
	e := newEnv(t)
	b := e.ready()
	p := e.plan(b, e.client(b, "ap@kunde.ch"), nil) // item 1 due now
	billingtest.Wire(t, e.st)
	billingtest.On(t, e.st, b.workspace, billing.Basic)

	e.tick(time.Now())
	if n := e.partials(b); n != 0 || len(e.mail.with("")) != 0 {
		t.Fatalf("Basic: %d partials, %d mails", n, len(e.mail.with("")))
	}
	if got := e.get(b, p.ID); got.Items[0].Status != "scheduled" {
		t.Fatalf("Basic: plan %+v", got)
	}

	billingtest.On(t, e.st, b.workspace, billing.Pro)
	e.tick(time.Now())
	if n := e.partials(b); n != 1 || len(e.mail.with("")) != 1 {
		t.Fatalf("Pro: %d partials, %d mails", n, len(e.mail.with("")))
	}
}
