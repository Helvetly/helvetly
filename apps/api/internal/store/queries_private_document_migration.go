package store

import (
	"context"
	"time"
)

// LockReceiptDocumentExpense takes the expense lock first, like receipt upload and booking.
func (q Q) LockReceiptDocumentExpense(ctx context.Context, workspace, document string) (string, error) {
	var expense string
	err := q.db.QueryRow(ctx, `SELECT e.id FROM documents d JOIN expense_receipts f ON f.id=d.receipt_origin_id
  JOIN expenses e ON e.id=f.expense_id AND e.workspace_id=d.workspace_id
  WHERE d.workspace_id=$1 AND d.id=$2 AND e.status='draft' AND e.deleted_at IS NULL
  FOR UPDATE OF e`, workspace, document).Scan(&expense)
	return expense, err
}

// ReplaceReceiptDocumentObject retains the document row and queues the plaintext object in the same transaction.
// The caller holds the expense and document locks and has checked the source version and stored envelope.
func (q Q) ReplaceReceiptDocumentObject(ctx context.Context, workspace, expense string, source, encrypted Document, receipt []byte, now time.Time) (bool, error) {
	var changed bool
	err := q.db.QueryRow(ctx, `WITH RECURSIVE ancestors AS (
  SELECT id,parent_id FROM document_folders WHERE workspace_id=$1 AND id=$9
  UNION SELECT f.id,f.parent_id FROM document_folders f JOIN ancestors a ON a.parent_id=f.id WHERE f.workspace_id=$1
), moved AS (
  UPDATE documents d SET object_key=$4,name=$5,content_type='application/json',sha256=$6,size=$7,updated_at=$8
  WHERE d.workspace_id=$1 AND d.id=$2 AND d.object_key=$3 AND d.deleted_at IS NULL AND NOT d.hr_private
  AND NOT `+recordFileSQL+`
  AND EXISTS (SELECT FROM expense_receipts f JOIN document_links l ON l.document_id=d.id
     AND l.target_type='expense' AND l.target_id=f.expense_id WHERE f.id=d.receipt_origin_id
     AND f.workspace_id=$1 AND f.expense_id=$10 AND f.sha256=d.sha256 AND f.object_key<>d.object_key)
  AND NOT EXISTS (SELECT FROM document_links l WHERE l.document_id=d.id AND (l.target_type,l.target_id)<>('expense',$10))
  AND NOT EXISTS (SELECT FROM document_shares s WHERE s.document_id=d.id)
  AND NOT EXISTS (SELECT FROM document_participant_shares s WHERE s.document_id=d.id)
  AND NOT EXISTS (SELECT FROM document_share_links s WHERE s.document_id=d.id)
  AND NOT EXISTS (SELECT FROM private_document_member_grants s WHERE s.document_id=d.id)
  AND NOT EXISTS (SELECT FROM folder_shares s JOIN ancestors a ON a.id=s.folder_id WHERE s.workspace_id=$1)
  AND NOT EXISTS (SELECT FROM folder_share_links s JOIN ancestors a ON a.id=s.folder_id WHERE s.workspace_id=$1)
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
	return changed, err
}
