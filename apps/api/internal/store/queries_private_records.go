package store

import (
	"context"
	"crypto/mldsa"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"time"

	"helvetly.com/api/internal/invoicenumber"
)

// Personal writes may start a record or extend the author's own history. Serialize
// the first revision so concurrent creators cannot claim the same record ID.
func (s *Store) AddPrivateRevision(ctx context.Context, workspace, user, record, revision string, envelope []byte, resource string) (bool, error) {
	var added bool
	err := s.Tx(ctx, func(q Q) error {
		var err error
		added, err = q.AddPrivateRevisionTx(ctx, workspace, user, record, revision, envelope, resource)
		return err
	})
	return added, err
}

func (q Q) AddPrivateRevisionTx(ctx context.Context, workspace, user, record, revision string, envelope []byte, resource string) (bool, error) {
	if err := q.lockPrivateRecord(ctx, workspace, record); err != nil {
		return false, err
	}
	tag, err := q.db.Exec(ctx, `INSERT INTO private_record_revisions (workspace_id,created_by,record_id,revision_id,envelope,read_resource)
 SELECT $1,$2,$3,$4,$5,$6 WHERE NOT EXISTS (
		SELECT 1 FROM private_record_revisions WHERE workspace_id=$1 AND record_id=$3 AND ($6 IN ('invoice-numbering','invoices') OR invoice_number_tag IS NOT NULL OR created_by IS DISTINCT FROM $2 OR (read_resource <> '' AND read_resource <> $6)))
 ON CONFLICT DO NOTHING`, workspace, user, record, revision, envelope, resource)
	return tag.RowsAffected() == 1, err
}

func (q Q) lockPrivateRecord(ctx context.Context, workspace, record string) error {
	_, err := q.db.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, "private-record/"+workspace+"/"+record)
	return err
}

// Legacy writes may have left parallel roots. An invoice must have a single history to advance or review it.
func (q Q) privateInvoiceHasOneRoot(ctx context.Context, workspace, record string) (bool, error) {
	var one bool
	err := q.db.QueryRow(ctx, `SELECT count(*)=1 FROM (
		SELECT 1 FROM private_record_revisions WHERE workspace_id=$1 AND record_id=$2
		AND parent_revision_id IS NULL LIMIT 2
	) roots`, workspace, record).Scan(&one)
	return one, err
}

// ReplayPrivateRevision only acknowledges identical ciphertext under the requested
// scope. An authenticated author can tighten an unclassified legacy revision once.
func (q Q) ReplayPrivateRevision(ctx context.Context, workspace, user, record, revision string, envelope []byte, resource string) (bool, error) {
	var ok bool
	err := q.db.QueryRow(ctx, `WITH tightened AS (
 UPDATE private_record_revisions SET read_resource=$6
 WHERE workspace_id=$1 AND created_by=$2 AND record_id=$3 AND revision_id=$4 AND envelope=$5 AND read_resource='' AND $6 NOT IN ('','invoice-numbering')
 RETURNING 1)
 SELECT EXISTS(SELECT FROM tightened) OR EXISTS(SELECT FROM private_record_revisions
 WHERE workspace_id=$1 AND created_by=$2 AND record_id=$3 AND revision_id=$4 AND envelope=$5 AND read_resource=$6)`, workspace, user, record, revision, envelope, resource).Scan(&ok)
	return ok, err
}

func (q Q) PrivateRevision(ctx context.Context, workspace, user, record, revision string, resources []string) ([]byte, error) {
	var b []byte
	err := q.db.QueryRow(ctx, `SELECT envelope FROM private_record_revisions WHERE workspace_id=$1 AND created_by=$2 AND record_id=$3 AND revision_id=$4 AND (read_resource='' OR read_resource=ANY($5::text[]))`, workspace, user, record, revision, resources).Scan(&b)
	return b, err
}

type PrivateRevisionAddress struct {
	Record   string `json:"record"`
	Revision string `json:"revision"`
}

// Read the ordered addresses from one PostgreSQL snapshot, retaining only the running digest.
func (q Q) PrivateRevisionDigest(ctx context.Context, workspace, user string, resources []string) (string, error) {
	rows, err := q.db.Query(ctx, `SELECT record_id::text,revision_id::text FROM private_record_revisions WHERE workspace_id=$1 AND created_by=$2 AND (read_resource='' OR read_resource=ANY($3::text[])) ORDER BY record_id,revision_id`, workspace, user, resources)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	var digest [sha256.Size]byte
	for rows.Next() {
		var record, revision string
		if err := rows.Scan(&record, &revision); err != nil {
			return "", err
		}
		digest = sha256.Sum256(append(digest[:], record+revision...))
	}
	return hex.EncodeToString(digest[:]), rows.Err()
}

func (q Q) PrivateRevisionAddresses(ctx context.Context, workspace, user, afterRecord, afterRevision, selectedRecord string, resources []string) ([]PrivateRevisionAddress, error) {
	query := `SELECT record_id::text, revision_id::text FROM private_record_revisions
 WHERE workspace_id=$1 AND created_by=$2 AND (record_id,revision_id)>($3::uuid,$4::uuid)
 `
	args := []any{workspace, user, afterRecord, afterRevision, resources}
	// Unclassified legacy records can never contain a numbering root.
	if len(resources) == 1 && resources[0] == "invoice-numbering" {
		query += " AND read_resource=ANY($5::text[])"
	} else {
		query += " AND (read_resource='' OR read_resource=ANY($5::text[]))"
	}
	if selectedRecord != "" {
		query += " AND record_id=$6::uuid"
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

// A numbering successor must still hold their grant while issuing the next one.
func (q Q) GrantPrivateRevision(ctx context.Context, workspace, author, record, revision, recipient, resource string, grant []byte) (bool, error) {
	tag, err := q.db.Exec(ctx, `WITH granted AS (INSERT INTO private_revision_grants (workspace_id,record_id,revision_id,recipient_id,envelope)
 SELECT r.workspace_id,r.record_id,r.revision_id,m.user_id,$6 FROM private_record_revisions r
 JOIN workspace_members m ON m.workspace_id=r.workspace_id AND m.user_id=$5
 WHERE r.workspace_id=$1 AND (r.created_by=$2 OR ($7='invoice-numbering' AND EXISTS (
		SELECT 1 FROM private_revision_grants prior
		JOIN workspace_members actor ON actor.workspace_id=prior.workspace_id AND actor.user_id=prior.recipient_id
		WHERE (prior.workspace_id,prior.record_id,prior.revision_id)=(r.workspace_id,r.record_id,r.revision_id)
		  AND prior.recipient_id=$2 AND actor.role='owner' FOR SHARE OF prior)))
		AND r.record_id=$3 AND r.revision_id=$4 AND (r.read_resource=$7 OR (r.read_resource='' AND $7='invoices'))
 ON CONFLICT (workspace_id,record_id,revision_id,recipient_id) DO UPDATE SET envelope=EXCLUDED.envelope
 WHERE private_revision_grants.envelope=EXCLUDED.envelope RETURNING workspace_id,record_id,revision_id)
 UPDATE private_record_revisions r SET read_resource=$7 FROM granted g WHERE (r.workspace_id,r.record_id,r.revision_id)=(g.workspace_id,g.record_id,g.revision_id)`, workspace, author, record, revision, recipient, grant, resource)
	return tag.RowsAffected() == 1, err
}
func (q Q) GrantedPrivateRevision(ctx context.Context, workspace, recipient, record, revision, resource string) ([]byte, error) {
	var bundle []byte
	err := q.db.QueryRow(ctx, `SELECT g.envelope || r.envelope FROM private_revision_grants g
 JOIN private_record_revisions r USING (workspace_id,record_id,revision_id)
 WHERE g.workspace_id=$1 AND g.recipient_id=$2 AND g.record_id=$3 AND g.revision_id=$4 AND r.read_resource=$5`, workspace, recipient, record, revision, resource).Scan(&bundle)
	return bundle, err
}

// Only the author's expense revisions can be attached. Revoking the parent removes every part grant.
func (q Q) SetPrivateExpenseGrantParts(ctx context.Context, workspace, author, recipient, record, revision string, parts map[string][]byte) (bool, error) {
	tag, err := q.db.Exec(ctx, `UPDATE private_revision_grants g SET part_grants=$6::jsonb
		WHERE workspace_id=$1 AND recipient_id=$3 AND record_id=$4 AND revision_id=$5
		AND (part_grants='{}' OR part_grants=$6::jsonb)
		AND NOT EXISTS (SELECT FROM jsonb_object_keys($6::jsonb) AS p(address) WHERE NOT EXISTS (
			SELECT FROM private_record_revisions r WHERE r.workspace_id=$1 AND r.created_by=$2 AND r.read_resource='expenses'
			AND r.record_id=split_part(p.address,'/',1)::uuid AND r.revision_id=split_part(p.address,'/',2)::uuid))`,
		workspace, author, recipient, record, revision, parts)
	return tag.RowsAffected() == 1, err
}

func (q Q) GrantedPrivateExpensePart(ctx context.Context, workspace, recipient, record, revision, partRecord, partRevision string) ([]byte, error) {
	var bundle []byte
	err := q.db.QueryRow(ctx, `SELECT decode(g.part_grants->>($5::text||'/'||$6::text),'base64') || p.envelope
		FROM private_revision_grants g JOIN private_record_revisions r USING (workspace_id,record_id,revision_id)
		JOIN private_record_revisions p ON p.workspace_id=r.workspace_id AND p.created_by=r.created_by
		WHERE g.workspace_id=$1 AND g.recipient_id=$2 AND g.record_id=$3 AND g.revision_id=$4
		AND r.read_resource='expenses' AND p.read_resource='expenses' AND p.record_id=$5::text::uuid AND p.revision_id=$6::text::uuid
		AND g.part_grants ? ($5::text||'/'||$6::text)`, workspace, recipient, record, revision, partRecord, partRevision).Scan(&bundle)
	return bundle, err
}

func (q Q) RevokePrivateRevisionGrant(ctx context.Context, workspace, actor, record, revision, recipient, resource string) error {
	_, err := q.db.Exec(ctx, `DELETE FROM private_revision_grants g USING private_record_revisions r
 WHERE (r.workspace_id,r.record_id,r.revision_id)=(g.workspace_id,g.record_id,g.revision_id)
 AND r.workspace_id=$1 AND (r.created_by=$2 OR ($6='invoice-numbering' AND EXISTS (
		SELECT 1 FROM workspace_members m WHERE m.workspace_id=r.workspace_id AND m.user_id=$2 AND m.role='owner')))
		AND r.record_id=$3 AND r.revision_id=$4 AND g.recipient_id=$5 AND r.read_resource=$6`, workspace, actor, record, revision, recipient, resource)
	return err
}

// Both reservation paths hold this lock through their transaction so the later
// statement sees any competing historical import or private issue that committed.
func (q Q) lockPrivateNumber(ctx context.Context, workspace string, tag []byte) error {
	_, err := q.db.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, "private-number/"+workspace+"/"+hex.EncodeToString(tag))
	return err
}

func (q Q) ReserveLegacyInvoiceNumber(ctx context.Context, workspace string, tag []byte) (bool, error) {
	if err := q.lockPrivateNumber(ctx, workspace, tag); err != nil {
		return false, err
	}
	var issued bool
	if err := q.db.QueryRow(ctx, `SELECT EXISTS(SELECT FROM private_record_revisions WHERE workspace_id=$1 AND invoice_number_tag=$2)`, workspace, tag).Scan(&issued); err != nil || issued {
		return false, err
	}
	_, err := q.db.Exec(ctx, `INSERT INTO private_legacy_invoice_numbers(workspace_id,number_tag) VALUES ($1,$2) ON CONFLICT DO NOTHING`, workspace, tag)
	return err == nil, err
}

// AppendGrantedInvoiceRevision serializes against revocation and uses the unique
// parent index to resolve competing edits. Exact retries match the original parent.
func (q Q) AppendGrantedInvoiceRevision(ctx context.Context, workspace, user, record, parent, revision string, envelope, numberTag []byte) (bool, error) {
	if err := q.lockPrivateRecord(ctx, workspace, record); err != nil {
		return false, err
	}
	if one, err := q.privateInvoiceHasOneRoot(ctx, workspace, record); err != nil || !one {
		return false, err
	}
	// An author can extend their own signed revision. For any other author,
	// hold the grant lock until the new revision is committed.
	var allowed bool
	err := q.db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM private_record_revisions WHERE workspace_id=$1 AND record_id=$3 AND revision_id=$4 AND created_by=$2 AND read_resource IN ('','invoices'))
 OR EXISTS(SELECT 1 FROM private_revision_grants g
		JOIN private_record_revisions r USING (workspace_id,record_id,revision_id)
		WHERE g.workspace_id=$1 AND g.recipient_id=$2 AND g.record_id=$3 AND g.revision_id=$4
			AND r.read_resource='invoices' FOR SHARE OF g)`, workspace, user, record, parent).Scan(&allowed)
	if err != nil || !allowed {
		return false, err
	}
	if numberTag != nil {
		if err := q.lockPrivateNumber(ctx, workspace, numberTag); err != nil {
			return false, err
		}
	}
	tag, err := q.db.Exec(ctx, `WITH appended AS (INSERT INTO private_record_revisions(workspace_id,created_by,record_id,parent_revision_id,revision_id,envelope,read_resource,invoice_number_tag)
 SELECT $1,$2,$3,$4,$5,$6,'invoices',$7 WHERE NOT EXISTS (SELECT FROM private_legacy_invoice_numbers WHERE workspace_id=$1 AND number_tag=$7) AND NOT EXISTS (
			SELECT 1 FROM private_record_revisions WHERE workspace_id=$1 AND record_id=$3 AND invoice_number_tag IS NOT NULL)
		ON CONFLICT DO NOTHING RETURNING workspace_id,record_id,parent_revision_id)
 UPDATE private_record_revisions r SET read_resource='invoices' FROM appended a WHERE (r.workspace_id,r.record_id,r.revision_id)=(a.workspace_id,a.record_id,a.parent_revision_id)`, workspace, user, record, parent, revision, envelope, numberTag)
	if err != nil || tag.RowsAffected() == 1 {
		return tag.RowsAffected() == 1, err
	}
	var replay bool
	err = q.db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM private_record_revisions r
 WHERE r.workspace_id=$1 AND r.created_by=$2 AND r.record_id=$3 AND r.parent_revision_id=$4 AND r.revision_id=$5 AND r.envelope=$6 AND r.invoice_number_tag IS NOT DISTINCT FROM $7)`, workspace, user, record, parent, revision, envelope, numberTag).Scan(&replay)
	return replay, err
}

func (q Q) PrivateDocumentUploadsRequired(ctx context.Context, workspace string) (bool, error) {
	var required bool
	err := q.db.QueryRow(ctx, "SELECT require_private_document_uploads FROM workspaces WHERE id=$1", workspace).Scan(&required)
	return required, err
}

const privateDocumentUploadLock = "private-document-upload:"

// LockPrivateDocumentUploadsPolicy lets plaintext writers proceed together until policy activation.
func (q Q) LockPrivateDocumentUploadsPolicy(ctx context.Context, workspace string) (bool, error) {
	if _, err := q.db.Exec(ctx, `SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 0))`, privateDocumentUploadLock+workspace); err != nil {
		return false, err
	}
	return q.PrivateDocumentUploadsRequired(ctx, workspace)
}

func (q Q) RequirePrivateDocumentUploads(ctx context.Context, workspace string) error {
	return q.writeTx(ctx, func(q Q) error {
		if _, err := q.db.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, privateDocumentUploadLock+workspace); err != nil {
			return err
		}
		_, err := q.db.Exec(ctx, "UPDATE workspaces SET require_private_document_uploads=true WHERE id=$1 AND NOT require_private_document_uploads", workspace)
		return err
	})
}

func (q Q) SetDocumentMemberGrant(ctx context.Context, document, recipient string, envelope []byte) error {
	_, err := q.db.Exec(ctx, `INSERT INTO private_document_member_grants(document_id,recipient_id,envelope,object_digest)
		SELECT id,$2,$3,sha256 FROM documents WHERE id=$1
		ON CONFLICT (document_id,recipient_id) DO UPDATE
		SET envelope=EXCLUDED.envelope,object_digest=EXCLUDED.object_digest`, document, recipient, envelope)
	return err
}

func (q Q) RevokeDocumentMemberGrant(ctx context.Context, document, recipient string) error {
	_, err := q.db.Exec(ctx, "DELETE FROM private_document_member_grants WHERE document_id=$1 AND recipient_id=$2", document, recipient)
	return err
}

func (q Q) PrivateDocumentMemberGrant(ctx context.Context, document, recipient string) ([]byte, error) {
	var envelope []byte
	err := q.db.QueryRow(ctx, `SELECT g.envelope FROM private_document_member_grants g JOIN documents d ON d.id=g.document_id
		WHERE g.document_id=$1 AND g.recipient_id=$2 AND g.object_digest=d.sha256`, document, recipient).Scan(&envelope)
	return envelope, err
}

// AdvancePrivateCounter compares the revision under the same workspace lock as cutover.
// Call it in the invoice transaction so a losing number claim rolls back the counter.
func (q Q) AdvancePrivateCounter(ctx context.Context, workspace string, parent int64, envelope []byte) (bool, error) {
	tag, err := q.db.Exec(ctx, `UPDATE workspaces SET private_counter_revision=private_counter_revision+1, private_counter_envelope=$3
		WHERE id=$1 AND private_counter_revision=$2`, workspace, parent, envelope)
	if err != nil || tag.RowsAffected() == 1 {
		return tag.RowsAffected() == 1, err
	}
	var replay bool
	err = q.db.QueryRow(ctx, `SELECT EXISTS (SELECT FROM workspaces WHERE id=$1 AND private_counter_revision-1=$2 AND private_counter_envelope=$3)`,
		workspace, parent, envelope).Scan(&replay)
	return replay, err
}

// CommitPrivateInvoiceNumber binds one issued revision to one counter transition.
// A durable receipt recognizes retries even after another issuer advanced the counter.
func (s *Store) CommitPrivateInvoiceNumber(ctx context.Context, workspace, user, record, parent, revision string, envelope, numberTag []byte, counterParent int64, counterEnvelope []byte, closedMonths []string, formatDigest string, reviewedDigest []byte) (bool, error) {
	if len(numberTag) != 32 || len(reviewedDigest) != sha256.Size || counterParent < 1 {
		return false, nil
	}
	h := sha256.New()
	h.Write(binary.BigEndian.AppendUint64(nil, uint64(counterParent)))
	h.Write(counterEnvelope)
	receipt := h.Sum(nil)
	conflict := errors.New("private invoice numbering conflict")
	err := s.Tx(ctx, func(q Q) error {
		if err := q.LockInvoiceSettings(ctx, workspace); err != nil {
			return err
		}
		if _, err := q.db.Exec(ctx, `SELECT pg_advisory_xact_lock_shared(`+periodsLock+`)`, workspace); err != nil {
			return err
		}
		if err := q.LockAdmission(ctx, workspace, "invoices_per_month"); err != nil {
			return err
		}
		// An editor holds the record lock before updating the parent or inserting a revision.
		if err := q.lockPrivateRecord(ctx, workspace, record); err != nil {
			return err
		}
		var current int64
		var enabled bool
		if err := q.db.QueryRow(ctx, `SELECT private_counter_revision,private_numbering_only FROM workspaces WHERE id=$1 FOR UPDATE`, workspace).Scan(&current, &enabled); err != nil {
			return err
		}
		if !enabled {
			return conflict
		}
		var authorized bool
		if err := q.db.QueryRow(ctx, `SELECT EXISTS(SELECT FROM private_record_revisions r JOIN workspace_members m ON m.workspace_id=r.workspace_id AND m.user_id=$2
			WHERE r.workspace_id=$1 AND r.read_resource='invoice-numbering'
			AND (m.role IN ('owner','admin') OR m.scopes && ARRAY['write:invoices','*:invoices','write:*','*:*'])
			AND `+privateNumberingAccess+` FOR SHARE OF m)`, workspace, user).Scan(&authorized); err != nil {
			return err
		}
		if !authorized {
			return conflict
		}
		var reviewed bool
		if err := q.db.QueryRow(ctx, `SELECT EXISTS(SELECT FROM private_record_revisions
			WHERE workspace_id=$1 AND record_id=$2 AND revision_id=$3 AND sha256(envelope)=$4 FOR SHARE)`,
			workspace, record, parent, reviewedDigest).Scan(&reviewed); err != nil {
			return err
		}
		if !reviewed {
			return conflict
		}
		var replay bool
		if err := q.db.QueryRow(ctx, `SELECT EXISTS(SELECT FROM private_record_revisions WHERE workspace_id=$1 AND record_id=$2 AND revision_id=$3 AND counter_receipt=$4)`, workspace, record, revision, receipt).Scan(&replay); err != nil {
			return err
		}
		if !replay && current != counterParent {
			return conflict
		}
		ok, err := q.AppendGrantedInvoiceRevision(ctx, workspace, user, record, parent, revision, envelope, numberTag)
		if err != nil {
			return err
		}
		if !ok {
			return conflict
		}
		if replay {
			return nil
		}
		minimums, err := q.privateInvoiceApprovalMinimums(ctx, workspace)
		if err != nil {
			return err
		}
		// The encrypted draft cannot prove an exemption or a quorum to this transaction yet.
		if len(minimums) != 0 {
			return conflict
		}
		format, codes, err := q.privateInvoiceNumberFormat(ctx, workspace)
		if err != nil {
			return err
		}
		if formatDigest != invoicenumber.FormatDigest(format, codes) {
			return conflict
		}
		var periodsMatch bool
		if err := q.db.QueryRow(ctx, `SELECT ARRAY(SELECT month FROM closed_periods WHERE workspace_id=$1 ORDER BY month DESC)
			IS NOT DISTINCT FROM $2::text[]`, workspace, closedMonths).Scan(&periodsMatch); err != nil {
			return err
		}
		if !periodsMatch {
			return conflict
		}
		// The revision receipt handles retries. Billing needs no reference to the private record.
		if err := q.countInvoiceIssue(ctx, workspace, "private:"+rand.Text(), time.Now().UTC()); err != nil {
			return err
		}
		tag, err := q.db.Exec(ctx, `UPDATE private_record_revisions SET counter_receipt=$4 WHERE workspace_id=$1 AND record_id=$2 AND revision_id=$3 AND counter_receipt IS NULL`, workspace, record, revision, receipt)
		if err != nil {
			return err
		}
		if tag.RowsAffected() != 1 {
			return conflict
		}
		ok, err = q.AdvancePrivateCounter(ctx, workspace, counterParent, counterEnvelope)
		if err != nil {
			return err
		}
		if !ok {
			return conflict
		}
		return nil
	})
	if errors.Is(err, conflict) {
		return false, nil
	}
	return err == nil, err
}

func (q Q) privateInvoiceNumberFormat(ctx context.Context, workspace string) (string, map[string]string, error) {
	settings := struct {
		Format string            `json:"number_format"`
		Codes  map[string]string `json:"type_codes"`
	}{Format: invoicenumber.DefaultFormat}
	_, err := q.InvoiceSettings(ctx, workspace, &settings)
	return settings.Format, settings.Codes, err
}

type PrivateInvoiceCounter struct {
	ApprovalMinimums map[string]Money `json:"approvalMinimums"`
	FormatDigest     string           `json:"formatDigest"`
	Annual           bool             `json:"annual"`
	Revision         string           `json:"revision"`
	Envelope         []byte           `json:"envelope"`
	ClosedMonths     []string         `json:"closedMonths"`
}

const privateNumberingAccess = `(
			(r.created_by=$2 AND EXISTS (SELECT FROM workspace_members WHERE workspace_id=r.workspace_id AND user_id=$2 AND role='owner'))
			OR EXISTS (SELECT FROM private_revision_grants g WHERE (g.workspace_id,g.record_id,g.revision_id)=(r.workspace_id,r.record_id,r.revision_id)
				AND g.recipient_id=$2 FOR SHARE OF g))`

const privateNumberingFrom = ` FROM workspaces w JOIN private_record_revisions r ON r.workspace_id=w.id AND r.read_resource='invoice-numbering'
		WHERE w.id=$1 AND w.private_numbering_only AND w.private_counter_revision>0 AND ` + privateNumberingAccess

// The role is locked by memberRead. Hold the grant lock through the read as well.
func (q Q) PrivateInvoiceCounter(ctx context.Context, workspace, user string) (PrivateInvoiceCounter, error) {
	var state PrivateInvoiceCounter
	err := q.db.QueryRow(ctx, `SELECT w.private_counter_revision::text,w.private_counter_envelope,
		ARRAY(SELECT month FROM closed_periods WHERE workspace_id=w.id ORDER BY month DESC)`+privateNumberingFrom, workspace, user).Scan(&state.Revision, &state.Envelope, &state.ClosedMonths)
	if err != nil {
		return state, err
	}
	format, codes, err := q.privateInvoiceNumberFormat(ctx, workspace)
	state.Annual = invoicenumber.Annual(format)
	state.FormatDigest = invoicenumber.FormatDigest(format, codes)
	if err != nil {
		return state, err
	}
	state.ApprovalMinimums, err = q.privateInvoiceApprovalMinimums(ctx, workspace)
	return state, err
}

func (q Q) privateInvoiceApprovalMinimums(ctx context.Context, workspace string) (map[string]Money, error) {
	minimums := map[string]Money{}
	policies, err := q.ApprovalPolicies(ctx, workspace)
	if err != nil || len(policies) == 0 {
		return minimums, err
	}
	allowed, err := q.FeatureAllowed(ctx, workspace, FeatureDocumentApprovals)
	if err != nil || !allowed {
		return minimums, err
	}
	for _, policy := range policies {
		switch policy.DocType {
		case "invoice", "credit_note", "debit_note", "corrected":
			if policy.Enabled && len(policy.Rules) > 0 {
				var minimum Money
				if policy.MinTotal != nil {
					minimum = *policy.MinTotal
				}
				minimums[policy.DocType] = minimum
			}
		}
	}
	return minimums, err
}

// The final claim repeats this check under the number lock.
func (q Q) PrivateInvoiceNumberUsed(ctx context.Context, workspace, user string, tag []byte) (bool, error) {
	var used bool
	err := q.db.QueryRow(ctx, `SELECT EXISTS(SELECT FROM private_legacy_invoice_numbers WHERE workspace_id=$1 AND number_tag=$3)
		OR EXISTS(SELECT FROM private_record_revisions WHERE workspace_id=$1 AND invoice_number_tag=$3)`+privateNumberingFrom,
		workspace, user, tag).Scan(&used)
	return used, err
}

// Lock the owner and recipient in the same order, including when they are the same member.
func (q Q) PinPrivateReviewer(ctx context.Context, workspace, owner, member string, fingerprint []byte) (bool, error) {
	var authorized, pinned bool
	err := q.db.QueryRow(ctx, `WITH members AS MATERIALIZED (
		SELECT user_id,role FROM workspace_members WHERE workspace_id=$1 AND user_id IN ($2,$3)
		ORDER BY user_id FOR UPDATE
	), permitted AS (
		SELECT count(*) FILTER (WHERE user_id=$2 AND role='owner')=1 AS allowed FROM members
	), updated AS (
		UPDATE workspace_members SET private_review_fingerprint=$4
		WHERE workspace_id=$1 AND user_id=$3 AND (SELECT allowed FROM permitted)
		AND user_id IN (SELECT user_id FROM members)
		AND (private_review_fingerprint IS NULL OR private_review_fingerprint=$4) RETURNING 1
	)
	SELECT allowed, EXISTS(SELECT FROM updated) FROM permitted`, workspace, owner, member, fingerprint).Scan(&authorized, &pinned)
	if err == nil && !authorized {
		return false, ErrNotFound
	}
	return pinned, err
}

// The draft's type is encrypted, so bind the request to every invoice policy.
const privateReviewPolicy = `policies AS MATERIALIZED (
	SELECT doc_type,enabled,min_total,rules,extract(epoch FROM updated_at) AS changed FROM approval_policies
	WHERE workspace_id=$1 AND doc_type IN ('invoice','credit_note','debit_note','corrected')
), review_policy AS (
	SELECT sha256(convert_to(jsonb_build_array(
		(SELECT jsonb_agg(to_jsonb(p) ORDER BY doc_type) FROM policies p),
		(SELECT jsonb_agg(jsonb_build_array(g.id,extract(epoch FROM g.updated_at),
			(SELECT jsonb_agg(m.user_id ORDER BY m.user_id) FROM approval_group_members m WHERE m.group_id=g.id))
			ORDER BY g.id) FROM approval_groups g WHERE g.workspace_id=$1
			AND EXISTS (SELECT FROM policies p CROSS JOIN LATERAL jsonb_array_elements(p.rules) AS rule
				WHERE rule->>'group_id'=g.id))
	)::text,'UTF8')) AS digest
)`

// OpenPrivateInvoiceReview binds a retryable request to the current encrypted draft and approval rules.
func (q Q) OpenPrivateInvoiceReview(ctx context.Context, workspace, user, record, revision string, digest []byte) (string, error) {
	if err := q.lockPrivateRecord(ctx, workspace, record); err != nil {
		return "", err
	}
	if one, err := q.privateInvoiceHasOneRoot(ctx, workspace, record); err != nil {
		return "", err
	} else if !one {
		return "", ErrNotFound
	}
	var request string
	err := q.db.QueryRow(ctx, `WITH `+privateReviewPolicy+`
		UPDATE private_record_revisions r SET review_request_id=CASE
			WHEN r.review_policy_digest=p.digest THEN COALESCE(r.review_request_id,gen_random_uuid())
			ELSE gen_random_uuid() END, review_policy_digest=p.digest
		FROM review_policy p
		WHERE workspace_id=$1 AND created_by=$2 AND record_id=$3 AND revision_id=$4 AND read_resource='invoices'
		AND sha256(envelope)=$5 AND invoice_number_tag IS NULL
		AND NOT EXISTS (SELECT FROM private_record_revisions child WHERE child.workspace_id=r.workspace_id
			AND child.record_id=r.record_id AND child.parent_revision_id=r.revision_id)
		RETURNING review_request_id::text`, workspace, user, record, revision, digest).Scan(&request)
	return request, err
}

type PrivateReviewDecision struct {
	Request         string `json:"requestId"`
	Commitment      []byte `json:"commitment"`
	PublicKey       []byte `json:"publicKey"`
	Signature       []byte `json:"signature"`
	OpeningEnvelope []byte `json:"openingEnvelope,omitempty"`
}

func (q Q) PrivateReviewDecision(ctx context.Context, workspace, author, record, revision, reviewer string) (PrivateReviewDecision, error) {
	var d PrivateReviewDecision
	err := q.db.QueryRow(ctx, `WITH `+privateReviewPolicy+`
		SELECT d.request_id::text,d.commitment,d.public_key,d.signature,d.opening_envelope
		FROM private_invoice_review_decisions d JOIN private_record_revisions r USING (workspace_id,record_id,revision_id)
		CROSS JOIN review_policy p
		WHERE r.workspace_id=$1 AND r.created_by=$2 AND r.record_id=$3 AND r.revision_id=$4
			AND r.read_resource='invoices' AND d.request_id=r.review_request_id AND d.reviewer_id=$5
			AND (r.review_policy_digest IS NULL OR r.review_policy_digest=p.digest)
			AND d.opening_envelope IS NOT NULL`, workspace, author, record, revision, reviewer).
		Scan(&d.Request, &d.Commitment, &d.PublicKey, &d.Signature, &d.OpeningEnvelope)
	return d, err
}

// Record a signed statement; policy eligibility and quorum are evaluated separately.
func (q Q) RecordPrivateReviewDecision(ctx context.Context, workspace, reviewer, record, revision string, d PrivateReviewDecision) (bool, error) {
	if len(d.Commitment) != sha256.Size ||
		(d.OpeningEnvelope != nil && (len(d.OpeningEnvelope) != 1150 || d.OpeningEnvelope[0] != 2)) {
		return false, nil
	}
	parsed, err := x509.ParsePKIXPublicKey(d.PublicKey)
	key, ok := parsed.(*mldsa.PublicKey)
	if err != nil || !ok || key.Parameters() != mldsa.MLDSA65() {
		return false, nil
	}
	if err := q.lockPrivateRecord(ctx, workspace, record); err != nil {
		return false, err
	}
	if one, err := q.privateInvoiceHasOneRoot(ctx, workspace, record); err != nil || !one {
		return false, err
	}
	fingerprint := sha256.Sum256(d.PublicKey)
	var digest string
	err = q.db.QueryRow(ctx, `WITH `+privateReviewPolicy+`
		SELECT encode(sha256(r.envelope),'hex') FROM private_record_revisions r
		JOIN private_revision_grants g USING (workspace_id,record_id,revision_id)
		JOIN workspace_members m ON m.workspace_id=g.workspace_id AND m.user_id=g.recipient_id
		CROSS JOIN review_policy p
		WHERE r.workspace_id=$1 AND r.record_id=$2 AND r.revision_id=$3 AND r.review_request_id=$4 AND r.review_policy_digest=p.digest
		AND g.recipient_id=$5 AND m.private_review_fingerprint=$6
		AND r.read_resource='invoices' AND r.invoice_number_tag IS NULL
		AND NOT EXISTS (SELECT FROM private_record_revisions authored WHERE authored.workspace_id=r.workspace_id
			AND authored.record_id=r.record_id AND authored.created_by=$5)
		AND NOT EXISTS (SELECT FROM private_record_revisions c WHERE c.workspace_id=r.workspace_id
			AND c.record_id=r.record_id AND c.parent_revision_id=r.revision_id) FOR SHARE OF r,g,m`,
		workspace, record, revision, d.Request, reviewer, fingerprint[:]).Scan(&digest)
	if errors.Is(err, ErrNotFound) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	fields := []string{"helvetly/invoice-review/v2", workspace, record, revision, digest, d.Request, reviewer, hex.EncodeToString(d.Commitment)}
	if d.OpeningEnvelope != nil {
		fields[0] = "helvetly/invoice-review/v3"
		hash := sha256.Sum256(d.OpeningEnvelope)
		fields = append(fields, hex.EncodeToString(hash[:]))
	}
	message, err := json.Marshal(fields)
	if err != nil {
		return false, err
	}
	if mldsa.Verify(key, message, d.Signature, nil) != nil {
		return false, nil
	}
	tag, err := q.db.Exec(ctx, `INSERT INTO private_invoice_review_decisions AS stored
		(workspace_id,record_id,revision_id,request_id,reviewer_id,commitment,public_key,signature,opening_envelope)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
		ON CONFLICT (workspace_id,record_id,revision_id,request_id,reviewer_id)
		DO UPDATE SET opening_envelope=EXCLUDED.opening_envelope, signature=EXCLUDED.signature
		WHERE (stored.opening_envelope IS NULL OR get_byte(stored.opening_envelope,0)=1)
			AND EXCLUDED.opening_envelope IS NOT NULL AND stored.commitment=EXCLUDED.commitment AND stored.public_key=EXCLUDED.public_key`,
		workspace, record, revision, d.Request, reviewer, d.Commitment, d.PublicKey, d.Signature, d.OpeningEnvelope)
	if err != nil || tag.RowsAffected() == 1 {
		return err == nil, err
	}
	err = q.db.QueryRow(ctx, `SELECT commitment=$6 AND public_key=$7 FROM private_invoice_review_decisions
		WHERE workspace_id=$1 AND record_id=$2 AND revision_id=$3 AND request_id=$4 AND reviewer_id=$5`,
		workspace, record, revision, d.Request, reviewer, d.Commitment, d.PublicKey).Scan(&ok)
	return ok, err
}

func (q Q) PrivateDraftMigrationReplayed(ctx context.Context, workspace, owner, record, revision string, receipt []byte) (bool, error) {
	var replay bool
	err := q.db.QueryRow(ctx, `SELECT EXISTS(SELECT FROM private_record_revisions
		WHERE workspace_id=$1 AND created_by=$2 AND record_id=$3 AND revision_id=$4 AND draft_migration_receipt=$5)`,
		workspace, owner, record, revision, receipt).Scan(&replay)
	return replay, err
}

func (q Q) SavePrivateDraftMigrationReceipt(ctx context.Context, workspace, record, revision string, receipt []byte) error {
	tag, err := q.db.Exec(ctx, `UPDATE private_record_revisions SET draft_migration_receipt=$4
		WHERE workspace_id=$1 AND record_id=$2 AND revision_id=$3 AND draft_migration_receipt IS NULL`, workspace, record, revision, receipt)
	if err == nil && tag.RowsAffected() != 1 {
		return ErrNotFound
	}
	return err
}

// PrivateMigrationSnapshotReady locks the checked record until the source transaction commits.
func (q Q) PrivateMigrationSnapshotReady(ctx context.Context, workspace, owner, record, revision, resource string, digest []byte) (bool, error) {
	if err := q.lockPrivateRecord(ctx, workspace, record); err != nil {
		return false, err
	}
	var ready bool
	err := q.db.QueryRow(ctx, `SELECT EXISTS (
		SELECT FROM private_record_revisions r WHERE r.workspace_id=$1 AND r.created_by=$2
		AND r.record_id=$3 AND r.revision_id=$4 AND r.read_resource=$5
		AND r.invoice_number_tag IS NULL AND sha256(r.envelope)=$6
		AND NOT EXISTS (SELECT FROM private_record_revisions c WHERE c.workspace_id=r.workspace_id
			AND c.record_id=r.record_id AND c.parent_revision_id=r.revision_id)
		FOR SHARE OF r)
		AND NOT EXISTS (SELECT FROM private_record_revisions migrated
			WHERE migrated.workspace_id=$1 AND migrated.record_id=$3 AND migrated.draft_migration_receipt IS NOT NULL)`,
		workspace, owner, record, revision, resource, digest).Scan(&ready)
	return ready, err
}

// PrivateDraftSourceRemovable checks the encrypted head and the legacy relationships under the caller's draft lock.
func (q Q) PrivateDraftSourceRemovable(ctx context.Context, workspace, owner, invoice, record, revision string, digest []byte) (bool, error) {
	ready, err := q.PrivateMigrationSnapshotReady(ctx, workspace, owner, record, revision, "invoices", digest)
	if err != nil || !ready {
		return ready, err
	}
	err = q.db.QueryRow(ctx, `SELECT NOT EXISTS (SELECT FROM approval_requests WHERE workspace_id=$1 AND doc_id=$3)
		AND NOT EXISTS (SELECT FROM approval_authors WHERE workspace_id=$1 AND doc_id=$3 AND user_id<>$2)
		AND NOT EXISTS (SELECT FROM document_links WHERE workspace_id=$1 AND target_type='invoice' AND target_id=$3)
		AND NOT EXISTS (SELECT FROM financial_events WHERE workspace_id=$1 AND subject_type='invoice' AND subject_id=$3)
		AND NOT EXISTS (SELECT FROM engagement_invoices WHERE invoice_id=$3)
		AND NOT EXISTS (SELECT FROM engagement_entry_allocations WHERE invoice_id=$3)
		AND NOT EXISTS (SELECT FROM engagement_notices WHERE invoice_id=$3)
		AND NOT EXISTS (SELECT FROM instalment_plans WHERE source_invoice_id=$3)
		AND NOT EXISTS (SELECT FROM instalment_plan_items WHERE invoice_id=$3)
		AND NOT EXISTS (SELECT FROM scheduling_occurrences WHERE invoice_id=$3)
		AND NOT EXISTS (SELECT FROM invoice_deliveries WHERE invoice_id=$3)
		AND NOT EXISTS (SELECT FROM invoice_payment_requests WHERE invoice_id=$3)
		AND NOT EXISTS (SELECT FROM payment_confirmations WHERE invoice_id=$3)
		AND NOT EXISTS (SELECT FROM invoice_xml_exports WHERE invoice_id=$3)`,
		workspace, owner, invoice).Scan(&ready)
	return ready, err
}

// DeleteMigratedExpenseDraft queues exclusive receipt objects while removing their draft.
// The caller must hold the expense row lock and commit the migration receipt in the same transaction.
func (q Q) DeleteMigratedExpenseDraft(ctx context.Context, workspace, owner, expense string, receipt []byte, now time.Time) (removed, pending bool, err error) {
	err = q.db.QueryRow(ctx, `WITH originals AS MATERIALIZED (
  SELECT id, workspace_id, object_key, sha256 FROM expense_receipts WHERE expense_id=$3
), converted AS MATERIALIZED (
  SELECT d.id FROM documents d JOIN document_links l ON l.document_id=d.id
    AND l.workspace_id=$1 AND l.target_type='expense' AND l.target_id=$3
  JOIN originals f ON f.id=d.receipt_origin_id
  WHERE d.workspace_id=$1 AND d.deleted_at IS NULL AND NOT d.hr_private AND d.content_type='application/json'
    AND d.sha256<>f.sha256 AND starts_with(d.object_key,$1 || '/private-documents/' || d.id || '/')
), removed AS (
  DELETE FROM expenses e WHERE e.workspace_id=$1 AND e.id=$3
		AND e.status='draft' AND e.deleted_at IS NULL
		AND NOT EXISTS (SELECT FROM import_records i WHERE i.workspace_id=$1 AND i.entity_id=e.id)
		AND NOT EXISTS (SELECT FROM originals f WHERE f.workspace_id<>$1 OR f.sha256 IS NULL
    OR NOT starts_with(f.object_key, 'workspaces/' || $1 || '/expenses/' || e.id || '/' || f.id || '/')
    OR EXISTS (SELECT FROM documents d WHERE (d.receipt_origin_id=f.id AND NOT EXISTS (SELECT FROM converted c WHERE c.id=d.id)) OR d.object_key=f.object_key
       OR (d.workspace_id=$1 AND d.sha256=f.sha256))
    OR EXISTS (SELECT FROM object_retention r WHERE r.object_key=f.object_key
       AND (greatest(r.requested_until,r.locked_until) IS NULL OR greatest(r.requested_until,r.locked_until)>$5)))
  AND NOT EXISTS (SELECT FROM document_links l WHERE l.workspace_id=$1 AND l.target_type='expense' AND l.target_id=e.id
    AND NOT EXISTS (SELECT FROM converted c WHERE c.id=l.document_id))
		AND NOT EXISTS (SELECT FROM approval_requests WHERE workspace_id=$1 AND doc_id=e.id)
		AND NOT EXISTS (SELECT FROM approval_authors WHERE workspace_id=$1 AND doc_id=e.id AND user_id<>$2)
  AND NOT EXISTS (SELECT FROM financial_events WHERE workspace_id=$1 AND subject_type='expense' AND subject_id=e.id)
  RETURNING e.id
), unlinked AS (
  DELETE FROM document_links l USING removed e WHERE l.workspace_id=$1 AND l.target_type='expense' AND l.target_id=e.id
), converted_jobs AS (
  UPDATE private_receipt_purges p SET migration_receipt=$4 FROM converted c CROSS JOIN removed
    WHERE p.workspace_id=$1 AND p.object_key=$1 || '/documents/' || c.id RETURNING 1
), queued AS (
  INSERT INTO private_receipt_purges (object_key,workspace_id,migration_receipt,next_attempt_at)
  SELECT f.object_key,$1,$4,$5 FROM originals f CROSS JOIN removed RETURNING 1
)
SELECT EXISTS(SELECT FROM removed), EXISTS(SELECT FROM queued) OR EXISTS(SELECT FROM converted_jobs)`,
		workspace, owner, expense, receipt, now).Scan(&removed, &pending)
	return removed, pending, err
}
