package permissions

import (
	"context"
	"net/http"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

// DocumentContext applies membership and bearer scopes to reads of business files through Documents or another record.
func DocumentContext(ctx context.Context, r *http.Request, sess store.Session) context.Context {
	var denied store.DocumentRestriction
	for _, source := range []struct {
		need, resource string
		restriction    store.DocumentRestriction
	}{
		{"read:invoices", "invoices", store.RestrictInvoiceDocuments},
		{"read:invoices", "quotes", store.RestrictQuoteDocuments},
		{"read:expenses", "expenses", store.RestrictExpenseDocuments},
		{"read:engagements", "engagements", store.RestrictEngagementDocuments},
		{"read:clients", "clients", store.RestrictClientDocuments},
	} {
		if !Allows(sess.Role, sess.Scopes, source.need) || r != nil && !auth.TokenAllows(r, source.resource, false) {
			denied |= source.restriction
		}
	}
	return store.WithDocumentRestrictions(ctx, sess.Workspace.ID, denied)
}
