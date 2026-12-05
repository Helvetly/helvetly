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

// ClaimPrivateReceiptPurge leases one job without holding a database connection during S3 calls.
func (q Q) ClaimPrivateReceiptPurge(ctx context.Context, now, retryAt time.Time) (string, time.Time, error) {
	var key string
	err := q.db.QueryRow(ctx, `UPDATE private_receipt_purges SET next_attempt_at=$2 WHERE object_key=(
  SELECT object_key FROM private_receipt_purges WHERE next_attempt_at<=$1
  ORDER BY next_attempt_at,object_key LIMIT 1 FOR UPDATE SKIP LOCKED
) RETURNING object_key,next_attempt_at`, now, retryAt).Scan(&key, &retryAt)
	return key, retryAt, err
}

func (q Q) FinishPrivateReceiptPurge(ctx context.Context, key string, lease time.Time) error {
	_, err := q.db.Exec(ctx, `DELETE FROM private_receipt_purges WHERE object_key=$1 AND next_attempt_at=$2`, key, lease)
	return err
}
