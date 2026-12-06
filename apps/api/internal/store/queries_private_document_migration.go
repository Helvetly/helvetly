package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

type ReceiptDocumentGrant struct {
	Client      string `json:"client"`
	Participant string `json:"participant"`
	Envelope    []byte `json:"envelope"`
}

type ReceiptDocumentLink struct {
	ID        string `json:"id"`
	TokenHash []byte `json:"token_hash"`
	Grant     []byte `json:"grant"`
}

type ReceiptFolderRecipient struct {
	Client      string    `json:"client_id"`
	Participant string    `json:"participant_id,omitempty"`
	Label       string    `json:"label"`
	Folder      string    `json:"-"`
	CreatedAt   time.Time `json:"-"`
}

func (q Q) ReceiptFolderRecipients(ctx context.Context, workspace, document string) ([]ReceiptFolderRecipient, error) {
	rows, err := q.db.Query(ctx, `WITH RECURSIVE ancestors(id,parent_id,depth) AS (
		SELECT f.id,f.parent_id,0 FROM document_folders f JOIN documents d ON d.folder_id=f.id
		WHERE d.workspace_id=$1 AND d.id=$2 AND f.workspace_id=$1 AND f.deleted_at IS NULL
		UNION ALL SELECT f.id,f.parent_id,a.depth+1 FROM document_folders f JOIN ancestors a ON a.parent_id=f.id
		WHERE f.workspace_id=$1 AND f.deleted_at IS NULL AND a.depth<64
	)
	SELECT s.client_id,coalesce(s.contact_id,''),coalesce(k.name || ' · ' || c.name,c.name),s.folder_id,s.created_at
	FROM folder_shares s JOIN ancestors a ON a.id=s.folder_id JOIN clients c ON c.id=s.client_id
	LEFT JOIN client_contacts k ON k.id=s.contact_id
	JOIN documents d ON d.workspace_id=$1 AND d.id=$2
	WHERE s.workspace_id=$1 AND (s.expires_at IS NULL OR s.expires_at>now())
	AND d.deleted_at IS NULL AND NOT d.hr_private`+storedAccessSQL("s.denied")+`
	ORDER BY s.folder_id,s.client_id,s.contact_id`, workspace, document)
	if err != nil {
		return nil, err
	}
	return collectAll(rows, pgx.RowToStructByPos[ReceiptFolderRecipient])
}

var receiptFolderLinkSource = `SELECT FROM folder_share_links s JOIN ancestors a ON a.id=s.folder_id
    WHERE s.workspace_id=d.workspace_id
    AND (s.private_grants IS NULL OR s.private_grants -> d.id ->> 'object_key' = d.object_key)` + storedAccessSQL("s.denied")

func (q Q) ReceiptHasPublicFolderLink(ctx context.Context, workspace, document string, now time.Time) (bool, error) {
	var linked bool
	err := q.db.QueryRow(ctx, `WITH RECURSIVE ancestors AS (
		SELECT f.id,f.parent_id,0 AS depth FROM document_folders f JOIN documents d ON d.folder_id=f.id
		WHERE d.workspace_id=$1 AND d.id=$2 AND f.workspace_id=$1 AND f.deleted_at IS NULL
		UNION ALL SELECT f.id,f.parent_id,a.depth+1 FROM document_folders f JOIN ancestors a ON a.parent_id=f.id
		WHERE f.workspace_id=$1 AND f.deleted_at IS NULL AND a.depth<64
	)
	SELECT EXISTS (SELECT FROM documents d WHERE d.workspace_id=$1 AND d.id=$2 AND EXISTS
		(`+receiptFolderLinkSource+` AND (s.expires_at IS NULL OR s.expires_at>$3)))`, workspace, document, now).Scan(&linked)
	return linked, err
}

// The old automatic filing path reused the document ID as its key and wrote the link at the document's creation time.
// Imports may link an older document when they create the matching receipt.
const legacyReceiptOriginSQL = `(SELECT min(r.id) FROM expense_receipts r
	WHERE d.receipt_origin_id IS NULL
		AND (l.created_at=d.created_at OR (l.created_at=r.created_at AND l.created_by=r.uploaded_by
			AND EXISTS (SELECT FROM expenses e WHERE e.id=l.target_id AND e.workspace_id=d.workspace_id AND e.source='import')))
    AND d.object_key=d.workspace_id || '/documents/' || d.id
    AND r.workspace_id=d.workspace_id AND r.expense_id=l.target_id AND r.object_key<>d.object_key
    AND starts_with(r.object_key,'workspaces/' || r.workspace_id || '/expenses/' || r.expense_id || '/' || r.id || '/')
    AND r.uploaded_by=d.uploaded_by AND r.sha256=d.sha256 AND r.size=d.size AND r.content_type=d.content_type
  HAVING count(*)=1)`

// LockReceiptDocumentExpense takes the expense lock first, like receipt upload and booking.
func (q Q) LockReceiptDocumentExpense(ctx context.Context, workspace, document string) (string, error) {
	var expense string
	err := q.db.QueryRow(ctx, `SELECT e.id FROM documents d JOIN document_links l ON l.document_id=d.id
  AND l.workspace_id=$1 AND l.target_type='expense'
  JOIN expenses e ON e.id=l.target_id AND e.workspace_id=d.workspace_id
  JOIN expense_receipts f ON f.id=coalesce(d.receipt_origin_id,`+legacyReceiptOriginSQL+`) AND f.expense_id=e.id
		WHERE d.workspace_id=$1 AND d.id=$2 AND e.status='draft' AND e.deleted_at IS NULL
		AND NOT EXISTS (SELECT FROM import_records i WHERE i.workspace_id=$1 AND i.entity_id=e.id)
  AND NOT EXISTS (SELECT FROM document_links other WHERE other.document_id=d.id AND (other.target_type,other.target_id)<>('expense',e.id))
  FOR UPDATE OF e`, workspace, document).Scan(&expense)
	return expense, err
}

// ReplaceReceiptDocumentObject retains the document row and queues the plaintext object in the same transaction.
// The caller holds the expense and document locks and has checked the source version and stored envelope.
func (q Q) ReplaceReceiptDocumentObject(ctx context.Context, workspace, expense string, source, encrypted Document, receipt []byte, grants []ReceiptDocumentGrant, links []ReceiptDocumentLink, now time.Time) (bool, error) {
	rows, err := q.db.Query(ctx, `SELECT id FROM document_share_links WHERE workspace_id=$1 AND document_id=$2
		AND used_at IS NULL AND (expires_at IS NULL OR expires_at>$3) ORDER BY id FOR UPDATE`, workspace, source.ID, now)
	if err != nil {
		return false, err
	}
	activeLinks, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil || len(activeLinks) != len(links) {
		return false, err
	}
	direct, err := q.db.Query(ctx, `WITH clients AS MATERIALIZED (
		SELECT client_id,'' AS participant FROM document_shares WHERE workspace_id=$1 AND document_id=$2
			AND (expires_at IS NULL OR expires_at>$3) FOR UPDATE
	), participants AS MATERIALIZED (
		SELECT client_id,contact_id FROM document_participant_shares WHERE workspace_id=$1 AND document_id=$2 FOR UPDATE
	)
	SELECT * FROM clients UNION ALL SELECT * FROM participants`, workspace, source.ID, now)
	if err != nil {
		return false, err
	}
	directRecipients, err := pgx.CollectRows(direct, func(row pgx.CollectableRow) ([2]string, error) {
		var key [2]string
		err := row.Scan(&key[0], &key[1])
		return key, err
	})
	if err != nil {
		return false, err
	}
	folders, err := q.ReceiptFolderRecipients(ctx, workspace, source.ID)
	if err != nil {
		return false, err
	}
	valid := make(map[[2]string]bool, len(directRecipients)+len(folders))
	for _, recipient := range directRecipients {
		valid[recipient] = true
	}
	for _, folder := range folders {
		key := [2]string{folder.Client, folder.Participant}
		if _, direct := valid[key]; !direct {
			valid[key] = false
		}
	}
	byRecipient := make(map[[2]string][]byte, len(grants))
	for _, grant := range grants {
		key := [2]string{grant.Client, grant.Participant}
		if _, exists := valid[key]; !exists {
			return false, nil
		}
		byRecipient[key] = grant.Envelope
	}
	if len(valid) != len(byRecipient) {
		return false, nil
	}
	var changed bool
	err = q.db.QueryRow(ctx, `WITH RECURSIVE ancestors AS (
  SELECT id,parent_id,0 AS depth FROM document_folders WHERE workspace_id=$1 AND id=$9 AND deleted_at IS NULL
  UNION ALL SELECT f.id,f.parent_id,a.depth+1 FROM document_folders f JOIN ancestors a ON a.parent_id=f.id
  WHERE f.workspace_id=$1 AND f.deleted_at IS NULL AND a.depth<64
), origin AS MATERIALIZED (
  SELECT f.id FROM documents d JOIN document_links l ON l.document_id=d.id
    AND l.workspace_id=$1 AND l.target_type='expense' AND l.target_id=$10
  JOIN expense_receipts f ON f.id=coalesce(d.receipt_origin_id,`+legacyReceiptOriginSQL+`)
  WHERE d.workspace_id=$1 AND d.id=$2 AND f.workspace_id=$1 AND f.expense_id=$10
    AND f.sha256=d.sha256 AND f.object_key<>d.object_key
    AND starts_with(f.object_key,'workspaces/' || $1 || '/expenses/' || f.expense_id || '/' || f.id || '/')
), moved AS (
  UPDATE documents d SET object_key=$4,name=$5,content_type='application/json',sha256=$6,size=$7,updated_at=$8,receipt_origin_id=origin.id,
    private_envelope=true,
    tags=ARRAY(SELECT t FROM unnest(d.tags) WITH ORDINALITY AS a(t,position)
      WHERE NOT (t=ANY(d.auto_tags) OR t=ANY(d.locked_tags)) ORDER BY position),
    auto_tags='{}',removed_auto_tags='{}',locked_tags='{}',filed_kind=NULL,
    auto_tagged_at=NULL,record_tags_current=false
  FROM origin
  WHERE d.workspace_id=$1 AND d.id=$2 AND d.object_key=$3 AND d.deleted_at IS NULL AND NOT d.hr_private
  AND NOT `+recordFileSQL+`
  AND NOT EXISTS (SELECT FROM document_links l WHERE l.document_id=d.id AND (l.target_type,l.target_id)<>('expense',$10))
		AND NOT EXISTS (SELECT FROM import_files f WHERE f.workspace_id=$1 AND (f.document_id=d.id OR f.object_key=d.object_key))
  AND NOT EXISTS (SELECT FROM private_document_member_grants s WHERE s.document_id=d.id)
  AND NOT EXISTS (`+receiptFolderLinkSource+` AND (s.expires_at IS NULL OR s.expires_at>$8))
  AND NOT EXISTS (SELECT FROM signature_requests s WHERE s.document_id=d.id OR s.signed_document_id=d.id OR s.original_key=d.object_key)
  AND NOT EXISTS (SELECT FROM engagements e WHERE e.document_id=d.id)
  AND NOT EXISTS (SELECT FROM quote_contracts c WHERE c.document_id=d.id)
  AND NOT EXISTS (SELECT FROM templates t WHERE t.document_id=d.id)
  AND NOT EXISTS (SELECT FROM employee_documents h WHERE h.document_id=d.id)
  AND NOT EXISTS (SELECT FROM payroll_entries p WHERE p.document_id=d.id)
  AND NOT EXISTS (SELECT FROM document_filings a WHERE a.document_id=d.id)
  AND NOT EXISTS (SELECT FROM expense_receipts f WHERE f.object_key=d.object_key)
  AND NOT EXISTS (SELECT FROM object_retention r WHERE r.object_key=d.object_key)
  RETURNING 1
), queued AS (
  INSERT INTO private_receipt_purges (object_key,workspace_id,migration_receipt,next_attempt_at)
  SELECT $3,$1,$11,$8 FROM moved RETURNING 1
)
SELECT EXISTS(SELECT FROM queued)`, workspace, source.ID, source.ObjectKey, encrypted.ObjectKey, encrypted.Name,
		encrypted.SHA256, encrypted.Size, now, source.FolderID, expense, receipt).Scan(&changed)
	if err != nil || !changed {
		return changed, err
	}
	for _, link := range links {
		tag, err := q.db.Exec(ctx, `UPDATE document_share_links SET token_hash=$4,private_grant=$5,private_object_key=$6,recoverable=true
			WHERE workspace_id=$1 AND document_id=$2 AND id=$3 AND used_at IS NULL AND private_grant IS NULL
			  AND (expires_at IS NULL OR expires_at>$7) AND token_hash<>$4`,
			workspace, source.ID, link.ID, link.TokenHash, link.Grant, encrypted.ObjectKey, now)
		if err != nil {
			return false, err
		}
		if tag.RowsAffected() != 1 {
			return false, ErrReceiptDocumentSharingChanged
		}
	}
	for _, grant := range grants {
		if !valid[[2]string{grant.Client, grant.Participant}] {
			continue
		}
		query := `UPDATE document_shares SET private_grant=$4,private_object_key=$6 WHERE workspace_id=$1 AND document_id=$2 AND client_id=$3
			AND (expires_at IS NULL OR expires_at>$5)`
		args := []any{workspace, source.ID, grant.Client, grant.Envelope, now, encrypted.ObjectKey}
		if grant.Participant != "" {
			query = `UPDATE document_participant_shares SET private_grant=$4,private_object_key=$6
				WHERE workspace_id=$1 AND document_id=$2 AND client_id=$3 AND contact_id=$5`
			args[4] = grant.Participant
		}
		tag, err := q.db.Exec(ctx, query, args...)
		if err != nil {
			return false, err
		}
		if tag.RowsAffected() != 1 {
			return false, ErrReceiptDocumentSharingChanged
		}
	}
	for _, folder := range folders {
		tag, err := q.db.Exec(ctx, `INSERT INTO private_folder_document_grants
			(workspace_id,document_id,folder_id,client_id,participant_id,share_created_at,envelope,object_key)
			SELECT $1,$2,s.folder_id,s.client_id,s.contact_id,s.created_at,$7,$8 FROM folder_shares s
			WHERE s.workspace_id=$1 AND s.folder_id=$3 AND s.client_id=$4
				AND s.contact_id IS NOT DISTINCT FROM nullif($5,'') AND s.created_at=$6 FOR SHARE`,
			workspace, source.ID, folder.Folder, folder.Client, folder.Participant, folder.CreatedAt,
			byRecipient[[2]string{folder.Client, folder.Participant}], encrypted.ObjectKey)
		if err != nil {
			return false, err
		}
		if tag.RowsAffected() != 1 {
			return false, ErrReceiptDocumentSharingChanged
		}
	}
	return true, nil
}

// ErrReceiptDocumentSharingChanged rolls back the object swap when the supplied shares are stale.
var ErrReceiptDocumentSharingChanged = errors.New("receipt document sharing changed")
