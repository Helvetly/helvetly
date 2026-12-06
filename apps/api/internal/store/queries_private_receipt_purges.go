package store

import (
	"context"
	"time"
)

func (q Q) PrivateReceiptPurgePending(ctx context.Context, workspace string, receipt []byte) (bool, error) {
	var pending bool
	err := q.db.QueryRow(ctx, `SELECT EXISTS(SELECT FROM private_receipt_purges WHERE workspace_id=$1 AND migration_receipt=$2)`,
		workspace, receipt).Scan(&pending)
	return pending, err
}

func (q Q) PrivateExpenseMigrationStatus(ctx context.Context, workspace, user, record, revision string) (string, error) {
	var status string
	err := q.db.QueryRow(ctx, `SELECT CASE WHEN r.draft_migration_receipt IS NULL THEN 'copy'
  WHEN EXISTS (SELECT FROM private_receipt_purges p WHERE p.workspace_id=r.workspace_id
    AND p.migration_receipt=r.draft_migration_receipt) THEN 'pending' ELSE 'complete' END
FROM private_record_revisions r WHERE r.workspace_id=$1 AND r.created_by=$2 AND r.record_id=$3
  AND r.revision_id=$4 AND r.read_resource='expenses'`, workspace, user, record, revision).Scan(&status)
	return status, err
}

// ClaimPrivateReceiptPurge leases one job without holding a database connection during S3 calls.
func (q Q) ClaimPrivateReceiptPurge(ctx context.Context, now, retryAt time.Time) (string, time.Time, error) {
	var key string
	err := q.db.QueryRow(ctx, `UPDATE private_receipt_purges SET next_attempt_at=$2 WHERE object_key=(
  SELECT object_key FROM private_receipt_purges WHERE next_attempt_at<=$1
  ORDER BY next_attempt_at,object_key LIMIT 1 FOR UPDATE SKIP LOCKED
) RETURNING object_key,next_attempt_at`, now, retryAt).Scan(&key, &retryAt)
	return key, retryAt, err
}

// FinishPrivateReceiptPurge removes the original key from the queue and expired retention metadata.
// The caller must have confirmed that every version of the object was deleted.
func (q Q) FinishPrivateReceiptPurge(ctx context.Context, key string, lease, now time.Time) error {
	_, err := q.db.Exec(ctx, `WITH finished AS (
	  DELETE FROM private_receipt_purges p WHERE p.object_key=$1 AND p.next_attempt_at=$2
	  AND NOT EXISTS (SELECT FROM object_retention r WHERE r.object_key=p.object_key
	    AND (greatest(r.requested_until,r.locked_until) IS NULL OR greatest(r.requested_until,r.locked_until)>$3))
	  RETURNING object_key,workspace_id
	)
	DELETE FROM object_retention r USING finished f
	WHERE r.object_key=f.object_key AND r.workspace_id=f.workspace_id
	  AND greatest(r.requested_until,r.locked_until)<=$3`, key, lease, now)
	return err
}
