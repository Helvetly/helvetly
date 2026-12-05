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

// GrantPrivateRevision accepts retries of the same signed grant and only the revision author's writes.
func (q Q) GrantPrivateRevision(ctx context.Context, workspace, author, record, revision, recipient string, grant []byte) (bool, error) {
	tag, err := q.db.Exec(ctx, `INSERT INTO private_revision_grants (workspace_id,record_id,revision_id,recipient_id,envelope)
 SELECT r.workspace_id,r.record_id,r.revision_id,m.user_id,$6 FROM private_record_revisions r
 JOIN workspace_members m ON m.workspace_id=r.workspace_id AND m.user_id=$5
 WHERE r.workspace_id=$1 AND r.created_by=$2 AND r.record_id=$3 AND r.revision_id=$4
 ON CONFLICT (workspace_id,record_id,revision_id,recipient_id) DO UPDATE SET envelope=EXCLUDED.envelope
 WHERE private_revision_grants.envelope=EXCLUDED.envelope`, workspace, author, record, revision, recipient, grant)
	return tag.RowsAffected() == 1, err
}
func (q Q) GrantedPrivateRevision(ctx context.Context, workspace, recipient, record, revision string) ([]byte, error) {
	var bundle []byte
	err := q.db.QueryRow(ctx, `SELECT g.envelope || r.envelope FROM private_revision_grants g
 JOIN private_record_revisions r USING (workspace_id,record_id,revision_id)
 WHERE g.workspace_id=$1 AND g.recipient_id=$2 AND g.record_id=$3 AND g.revision_id=$4`, workspace, recipient, record, revision).Scan(&bundle)
	return bundle, err
}

func (q Q) RevokePrivateRevisionGrant(ctx context.Context, workspace, author, record, revision, recipient string) error {
	_, err := q.db.Exec(ctx, `DELETE FROM private_revision_grants g USING private_record_revisions r
 WHERE (r.workspace_id,r.record_id,r.revision_id)=(g.workspace_id,g.record_id,g.revision_id)
 AND r.workspace_id=$1 AND r.created_by=$2 AND r.record_id=$3 AND r.revision_id=$4 AND g.recipient_id=$5`, workspace, author, record, revision, recipient)
	return err
}
