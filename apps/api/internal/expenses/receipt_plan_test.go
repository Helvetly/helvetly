package expenses

import (
	"testing"

	"helvetly.com/api/internal/billing/billingtest"
)

// TestManualReceiptIsOnFree: an expense entered by hand with its receipt attached (no AI reading) needs no paid plan;
// only importing receipts and reading them with the model are Pro (see imports).
func TestManualReceiptIsOnFree(t *testing.T) {
	e := newEnv(t)
	billingtest.Wire(t, e.st)
	owner := e.workspace() // never subscribed: Free
	x := e.create(owner, map[string]any{})
	if resp := e.upload(owner, x.ID, "receipt.pdf", pdf); resp.StatusCode != 201 || len(e.files.receiptKeys()) != 1 {
		t.Fatalf("upload on Free: %d", resp.StatusCode)
	}
}
