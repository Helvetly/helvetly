package store

import "context"

// SetWorkspaceNumberFormat sets the BCP 47 tag the workspace's numbers and dates are shown in (nil: each browser's).
func (q Q) SetWorkspaceNumberFormat(ctx context.Context, workspaceID string, tag *string) error {
	_, err := q.db.Exec(ctx, `UPDATE workspaces SET number_format = $2 WHERE id = $1 AND deleted_at IS NULL`, workspaceID, tag)
	return err
}
