package store

import "context"

func (q Q) AddPrivateRevision(ctx context.Context, workspace, user, record, revision string, envelope []byte) (bool, error) {
	tag, err := q.db.Exec(ctx, `INSERT INTO private_record_revisions (workspace_id,created_by,record_id,revision_id,envelope) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, workspace, user, record, revision, envelope)
	return tag.RowsAffected() == 1, err
}

func (q Q) PrivateRevision(ctx context.Context, workspace, user, record, revision string) ([]byte, error) {
	var b []byte
	err := q.db.QueryRow(ctx, `SELECT envelope FROM private_record_revisions WHERE workspace_id=$1 AND created_by=$2 AND record_id=$3 AND revision_id=$4`, workspace, user, record, revision).Scan(&b)
	return b, err
}
