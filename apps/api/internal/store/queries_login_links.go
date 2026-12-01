package store

import (
	"context"
	"time"
)

// LoginLink is an operator's sign-in link for a person in one workspace: used once, or until it expires when reusable.
type LoginLink struct {
	ID, UserID, WorkspaceID, Note string
	Reusable                      bool
}

func (q Q) CreateLoginLink(ctx context.Context, l LoginLink, tokenHash string, now, expires time.Time) error {
	_, err := q.db.Exec(ctx, `INSERT INTO login_links (id, token_hash, user_id, workspace_id, note, reusable, created_at, expires_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, l.ID, tokenHash, l.UserID, l.WorkspaceID, l.Note, l.Reusable, now, expires)
	return err
}

// ClaimLoginLink marks an open single-use link used (a reusable one stays open) and returns it while its person is still a member of its live workspace;
// ErrNotFound for any other (unknown, used, expired, no longer a member).
func (q Q) ClaimLoginLink(ctx context.Context, tokenHash string, now time.Time) (LoginLink, error) {
	var l LoginLink
	err := q.db.QueryRow(ctx, `UPDATE login_links l SET used_at = CASE WHEN l.reusable THEN NULL ELSE $2::timestamptz END
		WHERE l.token_hash = $1 AND l.used_at IS NULL AND l.expires_at > $2 AND EXISTS (SELECT 1 FROM workspace_members m
			JOIN workspaces w ON w.id = m.workspace_id WHERE m.workspace_id = l.workspace_id AND m.user_id = l.user_id
			AND w.deleted_at IS NULL)
		RETURNING l.id, l.user_id, l.workspace_id, l.note, l.reusable`, tokenHash, now).Scan(&l.ID, &l.UserID, &l.WorkspaceID, &l.Note, &l.Reusable)
	return l, err
}

// IsLiveMember says whether the person is a member of the workspace and it is not deleted.
func (q Q) IsLiveMember(ctx context.Context, workspaceID, userID string) (bool, error) {
	var ok bool
	err := q.db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
		WHERE m.workspace_id = $1 AND m.user_id = $2 AND w.deleted_at IS NULL)`, workspaceID, userID).Scan(&ok)
	return ok, err
}
