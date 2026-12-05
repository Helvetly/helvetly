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

type PrivateRevisionAddress struct {
	Record   string `json:"record"`
	Revision string `json:"revision"`
}

func (q Q) PrivateRevisionAddresses(ctx context.Context, workspace, user, afterRecord, afterRevision, selectedRecord string) ([]PrivateRevisionAddress, error) {
	query := `SELECT record_id::text, revision_id::text FROM private_record_revisions
 WHERE workspace_id=$1 AND created_by=$2 AND (record_id,revision_id)>($3::uuid,$4::uuid)
 `
	args := []any{workspace, user, afterRecord, afterRevision}
	if selectedRecord != "" {
		query += " AND record_id=$5::uuid"
		args = append(args, selectedRecord)
	}
	rows, err := q.db.Query(ctx, query+" ORDER BY record_id,revision_id LIMIT 100", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	addresses := []PrivateRevisionAddress{}
	for rows.Next() {
		var a PrivateRevisionAddress
		if err := rows.Scan(&a.Record, &a.Revision); err != nil {
			return nil, err
		}
		addresses = append(addresses, a)
	}
	return addresses, rows.Err()
}
