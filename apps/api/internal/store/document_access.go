package store

import (
	"context"
	"strconv"
	"strings"
)

// DocumentRestriction names source records a reader cannot access. A document kept by
// more than one record requires all of their permissions.
type DocumentRestriction uint8

const (
	RestrictInvoiceDocuments DocumentRestriction = 1 << iota
	RestrictQuoteDocuments
	RestrictExpenseDocuments
	RestrictEngagementDocuments
	RestrictClientDocuments
)

type documentRestrictionKey struct{}

// WithDocumentRestrictions scopes document readers to one workspace. Workers and external
// recipients use their own authorization when no member restrictions are installed.
func WithDocumentRestrictions(ctx context.Context, workspaceID string, denied DocumentRestriction) context.Context {
	return context.WithValue(ctx, documentRestrictionKey{}, documentRestrictions{workspaceID, denied})
}

type documentRestrictions struct {
	workspaceID string
	denied      DocumentRestriction
}

// DocumentRestrictionsOf: the restrictions installed for workspaceID in ctx (none for workers and external recipients).
// A folder share keeps its sharer's, so every file read through it later is held to them.
func DocumentRestrictionsOf(ctx context.Context, workspaceID string) DocumentRestriction {
	policy, _ := ctx.Value(documentRestrictionKey{}).(documentRestrictions)
	if policy.workspaceID != workspaceID {
		return 0
	}
	return policy.denied
}

// restrictionChecks: per restriction, whether the source document src is a record it hides.
var restrictionChecks = []struct {
	bit DocumentRestriction
	sql string
}{
	{RestrictInvoiceDocuments, `EXISTS (SELECT 1 FROM invoices i WHERE i.workspace_id = src.workspace_id AND (i.pdf_key = src.object_key OR i.source_document_id = src.id))
			OR EXISTS (SELECT 1 FROM document_links l WHERE l.document_id = src.id AND l.target_type IN ('invoice', 'payment', 'refund'))`},
	{RestrictQuoteDocuments, `EXISTS (SELECT 1 FROM quotes q WHERE q.workspace_id = src.workspace_id AND q.pdf_key = src.object_key)
			OR EXISTS (SELECT 1 FROM quote_revisions r WHERE r.workspace_id = src.workspace_id AND r.pdf_key = src.object_key)
			OR EXISTS (SELECT 1 FROM quote_contracts r WHERE r.workspace_id = src.workspace_id AND r.document_id = src.id)`},
	{RestrictExpenseDocuments, `EXISTS (SELECT 1 FROM document_links l WHERE l.document_id = src.id AND l.target_type = 'expense')
			OR EXISTS (SELECT 1 FROM expense_receipts r WHERE r.workspace_id = src.workspace_id AND r.object_key = src.object_key)`},
	{RestrictEngagementDocuments, `EXISTS (SELECT 1 FROM engagements e WHERE e.workspace_id = src.workspace_id AND e.document_id = src.id)`},
	// The record's own client link (store.AutoTag) is no source of its own: the record's access decides.
	{RestrictClientDocuments, `EXISTS (SELECT 1 FROM document_links l WHERE l.document_id = src.id AND l.target_type = 'client'
			AND l.target_id IS DISTINCT FROM src.auto_linked_client)`},
}

// documentAccessSQL applies the source checks while selecting rows, before totals or pagination.
// A signed copy retains the restrictions on its original. HR documents use their separate reader.
func documentAccessSQL(ctx context.Context, workspaceID string) string {
	denied := DocumentRestrictionsOf(ctx, workspaceID)
	if denied == 0 {
		return ""
	}
	checks := []string{}
	for _, c := range restrictionChecks {
		if denied&c.bit != 0 {
			checks = append(checks, c.sql)
		}
	}
	return hiddenSourceSQL(checks)
}

// storedAccessSQL: documentAccessSQL for restrictions kept in a row, mask an SQL expression of them (a folder share's).
func storedAccessSQL(mask string) string {
	checks := []string{}
	for _, c := range restrictionChecks {
		checks = append(checks, "("+mask+" & "+strconv.Itoa(int(c.bit))+" <> 0 AND ("+c.sql+"))")
	}
	return hiddenSourceSQL(checks)
}

func hiddenSourceSQL(checks []string) string {
	const source = "(src.id = d.id OR src.object_key = d.object_key OR (d.sha256 IS NOT NULL AND src.sha256 = d.sha256) OR EXISTS (SELECT 1 FROM signature_requests sr WHERE sr.workspace_id = d.workspace_id AND sr.signed_document_id = d.id AND sr.document_id = src.id))"
	return " AND NOT EXISTS (SELECT 1 FROM documents src WHERE src.workspace_id = d.workspace_id AND " + source +
		" AND (" + strings.Join(checks, " OR ") + "))"
}

// CheckDocumentAccess checks the member's access to a document without loading or returning its contents.
func (q Q) CheckDocumentAccess(ctx context.Context, workspaceID, id string) error {
	var found string
	return q.db.QueryRow(ctx, `SELECT d.id FROM documents d WHERE d.workspace_id = $1 AND d.id = $2 AND NOT d.hr_private`+
		documentAccessSQL(ctx, workspaceID), workspaceID, id).Scan(&found)
}

// DocumentMember reads the membership together so a concurrent scope change cannot mix old and new access.
func (q Q) DocumentMember(ctx context.Context, workspaceID, userID string) (Session, error) {
	return q.documentMember(ctx, workspaceID, "u.id", userID)
}

func (q Q) DocumentMemberByEmail(ctx context.Context, workspaceID, email string) (Session, error) {
	return q.documentMember(ctx, workspaceID, "lower(u.email)", strings.ToLower(email))
}

func (q Q) documentMember(ctx context.Context, workspaceID, field, value string) (Session, error) {
	sess := Session{Workspace: Workspace{ID: workspaceID}}
	err := q.db.QueryRow(ctx, `SELECT u.id, m.role, m.scopes FROM workspace_members m
		JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL
		JOIN workspaces w ON w.id = m.workspace_id AND w.deleted_at IS NULL
		WHERE m.workspace_id = $1 AND `+field+` = $2`, workspaceID, value).Scan(&sess.User.ID, &sess.Role, &sess.Scopes)
	return sess, err
}

// CheckDocumentSetAccess verifies that every member of a previously built ZIP is still readable.
func (q Q) CheckDocumentSetAccess(ctx context.Context, workspaceID string, ids []string) error {
	var readable int
	err := q.db.QueryRow(ctx, `SELECT count(*) FROM documents d WHERE d.workspace_id = $1 AND d.id = ANY($2)
		AND d.deleted_at IS NULL AND NOT d.hr_private`+documentAccessSQL(ctx, workspaceID), workspaceID, ids).Scan(&readable)
	if err == nil && (len(ids) == 0 || readable != len(ids)) {
		return ErrNotFound
	}
	return err
}
