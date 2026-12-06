package store

import (
	"context"
	"time"
)

// LockHRMigrationRoster serializes roster changes, including membership inserts through the workspace FK.
func (q Q) LockHRMigrationRoster(ctx context.Context, workspace string) error {
	if err := q.LockAddress(ctx, "workspace-owners:"+workspace); err != nil {
		return err
	}
	var id string
	return q.db.QueryRow(ctx, `SELECT id FROM workspaces WHERE id=$1 AND deleted_at IS NULL FOR UPDATE`, workspace).Scan(&id)
}

// ReplaceEmployeeFile seals only the file. The employee document and its retention dates are left on their existing row.
func (q Q) ReplaceEmployeeFile(ctx context.Context, workspace, employee, actor string, source, replacement Document, proof []byte, grants map[string][]byte, now time.Time) error {
	tag, err := q.db.Exec(ctx, `UPDATE documents SET object_key=$5, name=$6, content_type='application/json',
		sha256=$7, size=$8, updated_at=$9, private_hr_migrator_id=$10
		WHERE workspace_id=$1 AND employee_id=$2 AND id=$3 AND object_key=$4 AND hr_private AND deleted_at IS NULL`,
		workspace, employee, source.ID, source.ObjectKey, replacement.ObjectKey, replacement.Name, replacement.SHA256, replacement.Size, now, actor)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return ErrNotFound
	}
	for recipient, grant := range grants {
		if err := q.SetDocumentMemberGrant(ctx, source.ID, recipient, grant); err != nil {
			return err
		}
	}
	_, err = q.db.Exec(ctx, `INSERT INTO private_receipt_purges(object_key,workspace_id,migration_receipt,next_attempt_at)
		VALUES($1,$2,$3,$4)`, source.ObjectKey, workspace, proof, now)
	return err
}
