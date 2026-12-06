package store

import (
	"context"
	"errors"
	"strings"
	"time"
)

// folderDocumentGrant matches both the current folder path and the original share generation.
func folderDocumentGrant(client, participant string) string {
	return `(SELECT g.envelope FROM private_folder_document_grants g
		JOIN folder_files f ON f.id=g.document_id AND f.root=g.folder_id AND f.share_created_at=g.share_created_at
		WHERE g.workspace_id=$1 AND g.document_id=d.id AND g.object_key=d.object_key AND g.client_id=` + client + `
		AND g.participant_id IS NOT DISTINCT FROM ` + participant + ` LIMIT 1)`
}

// Converted receipt objects are only visible to a recipient with a matching encrypted grant.
const portalReceiptVisibility = " WHERE private_grant OR NOT private_receipt"

type DocumentShare struct {
	ClientID   string     `json:"client_id"`
	ClientName string     `json:"client_name"`
	SharedAt   time.Time  `json:"shared_at"`
	ExpiresAt  *time.Time `json:"expires_at,omitempty"`
}

type SharedDocument struct {
	PrivateGrant bool      `json:"has_private_grant,omitempty"`
	ID           string    `json:"id"`
	Name         string    `json:"name"`
	Size         int64     `json:"size"`
	ContentType  string    `json:"content_type"`
	SharedAt     time.Time `json:"shared_at"`
	// Quote names the quote revision whose PDF this is; nil for a file shared by hand.
	Quote *SharedQuote `json:"quote"`
}

type SharedQuote struct {
	Number   string `json:"number"`
	Revision int    `json:"revision"`
}

type ChangeRequest struct {
	ID          string         `json:"id"`
	ClientID    string         `json:"client_id"`
	ContactID   *string        `json:"contact_id"`
	ContactName string         `json:"contact_name"`
	Fields      map[string]any `json:"fields"`
	Status      string         `json:"status"`
	CreatedAt   time.Time      `json:"created_at"`
	DecidedAt   *time.Time     `json:"decided_at"`
	Applied     []string       `json:"applied_fields"` // approved: the fields applied, the others were discarded
	Reason      *string        `json:"reason"`         // rejected: why, when the decider said
}

// ShareDocument preserves an active share's original settings when repeated; an expired share can be renewed.
func (q Q) ShareDocument(ctx context.Context, workspaceID, documentID, clientID, userID string, now time.Time, expiresAt ...*time.Time) error {
	var expiry *time.Time
	if len(expiresAt) > 0 {
		expiry = expiresAt[0]
	}
	tag, err := q.db.Exec(ctx, `INSERT INTO document_shares (document_id, client_id, workspace_id, shared_by, created_at, expires_at)
		SELECT d.id, c.id, $1, nullif($4, ''), $5, $6 FROM documents d, clients c
		WHERE d.workspace_id = $1 AND d.id = $2 AND d.deleted_at IS NULL AND NOT d.hr_private
		  AND c.workspace_id = $1 AND c.id = $3 AND c.deleted_at IS NULL
		ON CONFLICT (document_id, client_id) DO UPDATE
		SET expires_at = EXCLUDED.expires_at, created_at = EXCLUDED.created_at, shared_by = EXCLUDED.shared_by, auto = false, private_grant = NULL, private_object_key = NULL
		WHERE document_shares.expires_at <= EXCLUDED.created_at`, workspaceID, documentID, clientID, userID, now, expiry)
	if err != nil || tag.RowsAffected() > 0 {
		return err
	}
	var one int
	return q.db.QueryRow(ctx, `SELECT 1 FROM document_shares s JOIN documents d ON d.id = s.document_id JOIN clients c ON c.id = s.client_id
		WHERE s.workspace_id = $1 AND s.document_id = $2 AND s.client_id = $3 AND d.deleted_at IS NULL AND NOT d.hr_private AND c.deleted_at IS NULL`,
		workspaceID, documentID, clientID).Scan(&one)
}

// SetDocumentShareExpiry changes an active share's expiry (nil: never); ErrNotFound when there is no active share. An
// automatic share becomes the person's: it stays when the file leaves the folder that shared it.
func (q Q) SetDocumentShareExpiry(ctx context.Context, workspaceID, documentID, clientID string, now time.Time, expiresAt *time.Time) error {
	tag, err := q.db.Exec(ctx, `UPDATE document_shares SET expires_at = $4, auto = false
		WHERE workspace_id = $1 AND document_id = $2 AND client_id = $3 AND (expires_at IS NULL OR expires_at > $5)`,
		workspaceID, documentID, clientID, expiresAt, now)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (q Q) UnshareDocument(ctx context.Context, workspaceID, documentID, clientID string) error {
	_, err := q.db.Exec(ctx, `DELETE FROM document_shares WHERE workspace_id = $1 AND document_id = $2 AND client_id = $3`,
		workspaceID, documentID, clientID)
	return err
}

func (q Q) DocumentShares(ctx context.Context, workspaceID, documentID string) ([]DocumentShare, error) {
	rows, err := q.db.Query(ctx, `SELECT c.id, c.name, s.created_at, s.expires_at FROM document_shares s JOIN clients c ON c.id = s.client_id
		WHERE s.workspace_id = $1 AND s.document_id = $2 AND c.deleted_at IS NULL AND (s.expires_at IS NULL OR s.expires_at > now()) ORDER BY s.created_at DESC, c.id`, workspaceID, documentID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []DocumentShare{}
	for rows.Next() {
		var s DocumentShare
		if err := rows.Scan(&s.ClientID, &s.ClientName, &s.SharedAt, &s.ExpiresAt); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// RecordShare: a client who sees the document in the portal with its record (the invoice on the Invoices page, the
// sent quote's PDF among the documents, the signature request), not as a file shared by hand. The portal shows it
// there whatever its shares say, so it is never shared as well: the client would see it twice.
type RecordShare struct {
	ClientID   string `json:"client_id"`
	ClientName string `json:"client_name"`
	Via        string `json:"via"` // invoice, quote or signature
}

// DocumentRecordShares: the clients who see the document with its record, as the portal decides it: a non-draft
// invoice whose PDF or imported original it is, a sent quote revision's PDF (to the client it went to), a signature
// request's original or completed signed copy (its quote's client, else the original's linked client; shortcut: a
// request owned only by the Clients/<client> folder it was sent from is not named, the portal's own query is).
func (q Q) DocumentRecordShares(ctx context.Context, workspaceID, documentID string) ([]RecordShare, error) {
	rows, err := q.db.Query(ctx, `SELECT DISTINCT ON (c.id) c.id, c.name, x.via FROM documents d
		CROSS JOIN LATERAL (
			SELECT i.client_id AS client, 'invoice' AS via, 1 AS rank FROM invoices i
			WHERE i.workspace_id = d.workspace_id AND i.status <> 'draft' AND (i.source_document_id = d.id OR i.pdf_key = d.object_key)
			UNION ALL
			SELECT coalesce(qr.snapshot->>'client_id', t.client_id), 'quote', 2 FROM quote_revisions qr JOIN quotes t ON t.id = qr.quote_id
			WHERE qr.workspace_id = d.workspace_id AND qr.pdf_key = d.object_key
			UNION ALL
			SELECT coalesce((SELECT t.client_id FROM quote_contracts qc JOIN quotes t ON t.id = qc.quote_id
					WHERE qc.workspace_id = r.workspace_id AND qc.document_id = r.document_id ORDER BY qc.created_at DESC LIMIT 1),
				(SELECT min(l.target_id) FROM document_links l WHERE l.document_id = r.document_id AND l.target_type = 'client')), 'signature', 3
			FROM signature_requests r WHERE r.workspace_id = d.workspace_id AND r.status <> 'revoked'
				AND (r.document_id = d.id OR (r.status = 'completed' AND r.signed_document_id = d.id))) x
		JOIN clients c ON c.workspace_id = d.workspace_id AND c.id = x.client AND c.deleted_at IS NULL
		WHERE d.workspace_id = $1 AND d.id = $2 AND d.deleted_at IS NULL AND NOT d.hr_private
		ORDER BY c.id, x.rank`, workspaceID, documentID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []RecordShare{}
	for rows.Next() {
		var s RecordShare
		if err := rows.Scan(&s.ClientID, &s.ClientName, &s.Via); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// sentQuotePDFs: the documents holding the PDF of a quote revision as sent to client $2 of workspace $1. A revision
// keeps the client it went to in its snapshot (a later revision may go to another).
const sentQuotePDFs = `SELECT d.id, coalesce(qr.sent_at, qr.created_at) AS at, t.number, qr.revision
	FROM quote_revisions qr JOIN quotes t ON t.id = qr.quote_id
	JOIN documents d ON d.workspace_id = qr.workspace_id AND d.object_key = qr.pdf_key
	WHERE qr.workspace_id = $1 AND coalesce(qr.snapshot->>'client_id', t.client_id) = $2`

// SharedDocuments: the documents shared with the client, those in the folders shared with it and the PDFs of the
// quotes sent to it, not in the Trash, newest first.
func (q Q) SharedDocuments(ctx context.Context, workspaceID, clientID string) ([]SharedDocument, error) {
	rows, err := q.db.Query(ctx, `WITH RECURSIVE `+folderTreeCTE(clientFolderRoots)+folderFilesCTE+`
	SELECT id,name,size,content_type,at,number,revision,private_grant FROM (
		SELECT DISTINCT ON (d.id) d.id, d.name, d.size, d.content_type, x.at, x.number, x.revision,
		EXISTS (SELECT 1 FROM document_shares s WHERE s.workspace_id=$1 AND s.client_id=$2 AND s.document_id=d.id AND s.private_grant IS NOT NULL AND s.private_object_key=d.object_key AND (s.expires_at IS NULL OR s.expires_at > now()))
			OR `+folderDocumentGrant("$2", "NULL")+` IS NOT NULL AS private_grant,
		starts_with(d.object_key,d.workspace_id || '/private-documents/' || d.id || '/') AS private_receipt
		FROM (SELECT s.document_id AS id, s.created_at AS at, NULL AS number, NULL::integer AS revision
			FROM document_shares s JOIN documents d ON d.id=s.document_id
		WHERE s.workspace_id = $1 AND s.client_id = $2 AND (s.expires_at IS NULL OR s.expires_at > now())
		AND (s.private_grant IS NULL OR s.private_object_key=d.object_key)
			UNION ALL `+sentQuotePDFs+`
			UNION ALL SELECT id, at, NULL, NULL FROM folder_files) x
		JOIN documents d ON d.id = x.id
		WHERE d.workspace_id = $1 AND d.deleted_at IS NULL AND NOT d.hr_private`+documentAccessSQL(ctx, workspaceID)+`
	ORDER BY d.id, x.revision IS NULL, x.at DESC) o`+portalReceiptVisibility+`
	ORDER BY at DESC, id`, workspaceID, clientID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SharedDocument{}
	for rows.Next() {
		var d SharedDocument
		var number *string
		var revision *int
		if err := rows.Scan(&d.ID, &d.Name, &d.Size, &d.ContentType, &d.SharedAt, &number, &revision, &d.PrivateGrant); err != nil {
			return nil, err
		}
		if number != nil && revision != nil {
			d.Quote = &SharedQuote{*number, *revision}
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

type PortalDocumentDownload struct {
	PrivateGrant bool
	ID           string
	ObjectKey    string
	Name         string
	ContentType  string
	ExpiresAt    *time.Time
}

func (d PortalDocumentDownload) hasUnsharedPrivateReceipt(workspace string) bool {
	return !d.PrivateGrant && strings.HasPrefix(d.ObjectKey, workspace+"/private-documents/"+d.ID+"/")
}

// SharedDocument authorizes an active portal share, a file in a folder shared with the client or a sent quote PDF. The
// quote grants its own permanent access; otherwise the grant that lasts longest decides the expiry.
func (q Q) SharedDocument(ctx context.Context, workspaceID, clientID, documentID string) (PortalDocumentDownload, error) {
	var d PortalDocumentDownload
	err := q.db.QueryRow(ctx, `WITH RECURSIVE `+folderTreeCTE(clientFolderRoots)+folderFilesCTE+`,
		grants AS (SELECT NULL::timestamptz AS exp FROM (`+sentQuotePDFs+`) p WHERE id = $3
			UNION ALL SELECT s.expires_at FROM document_shares s JOIN documents d ON d.id=s.document_id
			WHERE s.workspace_id = $1 AND s.client_id = $2 AND s.document_id = $3
			AND (s.expires_at IS NULL OR s.expires_at > now()) AND (s.private_grant IS NULL OR s.private_object_key=d.object_key)
			UNION ALL SELECT exp FROM folder_files WHERE id = $3)
		SELECT d.id, d.object_key, d.name, d.content_type,
               EXISTS (SELECT 1 FROM document_shares WHERE workspace_id=$1 AND client_id=$2 AND document_id=$3 AND private_grant IS NOT NULL AND private_object_key=d.object_key AND (expires_at IS NULL OR expires_at > now()))
                 OR `+folderDocumentGrant("$2", "NULL")+` IS NOT NULL,
		       (SELECT CASE WHEN bool_or(exp IS NULL) THEN NULL ELSE max(exp) END FROM grants)
		FROM documents d
		WHERE d.workspace_id = $1 AND d.id = $3 AND d.deleted_at IS NULL AND NOT d.hr_private
		  AND EXISTS (SELECT 1 FROM grants)`+documentAccessSQL(ctx, workspaceID), workspaceID, clientID, documentID).
		Scan(&d.ID, &d.ObjectKey, &d.Name, &d.ContentType, &d.PrivateGrant, &d.ExpiresAt)
	if err == nil && d.hasUnsharedPrivateReceipt(workspaceID) {
		return PortalDocumentDownload{}, ErrNotFound
	}
	return d, err
}

// DocumentSharer: who shared the document with the client, "" when unknown (they left, it predates the column, or
// it is a sent quote's PDF, which nobody shared).
func (q Q) DocumentSharer(ctx context.Context, workspace, documentID, clientID, participant string) (string, error) {
	var by *string
	var err error
	if participant == "" {
		err = q.db.QueryRow(ctx, `SELECT (SELECT shared_by FROM document_shares WHERE workspace_id=$1 AND document_id=$2 AND client_id=$3)`, workspace, documentID, clientID).Scan(&by)
	} else {
		err = q.db.QueryRow(ctx, `SELECT (SELECT shared_by FROM document_participant_shares WHERE workspace_id=$1 AND document_id=$2 AND client_id=$3 AND contact_id=$4)`, workspace, documentID, clientID, participant).Scan(&by)
	}
	if by == nil {
		return "", err
	}
	return *by, err
}

const changeRequestSelect = `SELECT r.id, r.client_id, r.contact_id, coalesce(ct.name, ''), r.fields, r.status, r.created_at,
	r.decided_at, r.applied_fields, r.reject_reason
	FROM client_change_requests r LEFT JOIN client_contacts ct ON ct.id = r.contact_id `

func scanChangeRequest(row interface{ Scan(...any) error }) (ChangeRequest, error) {
	var r ChangeRequest
	err := row.Scan(&r.ID, &r.ClientID, &r.ContactID, &r.ContactName, &r.Fields, &r.Status, &r.CreatedAt, &r.DecidedAt, &r.Applied, &r.Reason)
	return r, err
}

// UpsertChangeRequest keeps one pending request per client: a new one replaces the fields of the pending one (same ID).
func (q Q) UpsertChangeRequest(ctx context.Context, id, workspaceID, clientID, contactID string, fields map[string]any, now time.Time) (ChangeRequest, error) {
	var got string
	err := q.db.QueryRow(ctx, `INSERT INTO client_change_requests (id, workspace_id, client_id, contact_id, fields, created_at)
		VALUES ($1, $2, $3, nullif($4, ''), $5, $6)
		ON CONFLICT (client_id) WHERE status = 'pending'
		DO UPDATE SET fields = EXCLUDED.fields, contact_id = EXCLUDED.contact_id, created_at = greatest(EXCLUDED.created_at, client_change_requests.created_at + interval '1 microsecond')
		WHERE client_change_requests.workspace_id = EXCLUDED.workspace_id
		RETURNING id`, id, workspaceID, clientID, contactID, fields, now).Scan(&got)
	if err != nil {
		return ChangeRequest{}, err
	}
	return scanChangeRequest(q.db.QueryRow(ctx, changeRequestSelect+`WHERE r.id = $1`, got))
}

func (q Q) PendingChangeRequest(ctx context.Context, workspaceID, clientID string) (ChangeRequest, error) {
	return scanChangeRequest(q.db.QueryRow(ctx, changeRequestSelect+
		`WHERE r.workspace_id = $1 AND r.client_id = $2 AND r.status = 'pending'`, workspaceID, clientID))
}

// LockPendingChangeRequest holds the reviewed revision until both the client edit and decision commit.
func (q Q) LockPendingChangeRequest(ctx context.Context, workspaceID, clientID string) (ChangeRequest, error) {
	return scanChangeRequest(q.db.QueryRow(ctx, changeRequestSelect+
		`WHERE r.workspace_id = $1 AND r.client_id = $2 AND r.status = 'pending' FOR UPDATE OF r`, workspaceID, clientID))
}

// DecideChangeRequest marks the pending request approved (with the fields applied) or rejected (with an optional
// reason); ErrNotFound when none is pending.
func (q Q) DecideChangeRequest(ctx context.Context, workspaceID, clientID, status, userID string, applied []string, reason string, now time.Time) (ChangeRequest, error) {
	var id string
	err := q.db.QueryRow(ctx, `UPDATE client_change_requests SET status = $3, decided_at = $5, decided_by = nullif($4, ''),
		applied_fields = $6, reject_reason = nullif($7, '')
		WHERE workspace_id = $1 AND client_id = $2 AND status = 'pending' RETURNING id`,
		workspaceID, clientID, status, userID, now, applied, reason).Scan(&id)
	if err != nil {
		return ChangeRequest{}, err
	}
	return scanChangeRequest(q.db.QueryRow(ctx, changeRequestSelect+`WHERE r.id = $1`, id))
}

// LastDecidedChangeRequest: the client's most recently decided request; ErrNotFound when none was decided.
func (q Q) LastDecidedChangeRequest(ctx context.Context, workspaceID, clientID string) (ChangeRequest, error) {
	return scanChangeRequest(q.db.QueryRow(ctx, changeRequestSelect+
		`WHERE r.workspace_id = $1 AND r.client_id = $2 AND r.status <> 'pending' ORDER BY r.decided_at DESC, r.id LIMIT 1`,
		workspaceID, clientID))
}

// ShareDocumentWithParticipant shares the document with one participant of the client (repeating keeps the share).
func (q Q) ShareDocumentWithParticipant(ctx context.Context, workspaceID, documentID, clientID, contactID, userID string, now time.Time) error {
	tag, err := q.db.Exec(ctx, `INSERT INTO document_participant_shares (document_id, contact_id, client_id, workspace_id, shared_by, created_at)
		SELECT d.id, k.id, c.id, $1, nullif($5, ''), $6 FROM documents d, clients c, client_contacts k
		WHERE d.workspace_id = $1 AND d.id = $2 AND d.deleted_at IS NULL AND NOT d.hr_private
			AND c.workspace_id = $1 AND c.id = $3 AND c.deleted_at IS NULL
			AND k.id = $4 AND k.client_id = c.id AND 'participant' = ANY (k.roles)
		ON CONFLICT (document_id, contact_id) DO NOTHING`, workspaceID, documentID, clientID, contactID, userID, now)
	if err != nil || tag.RowsAffected() > 0 {
		return err
	}
	var one int
	return q.db.QueryRow(ctx, `SELECT 1 FROM document_participant_shares WHERE workspace_id = $1 AND document_id = $2 AND contact_id = $3`,
		workspaceID, documentID, contactID).Scan(&one)
}

func (q Q) UnshareDocumentWithParticipant(ctx context.Context, workspaceID, documentID, contactID string) error {
	_, err := q.db.Exec(ctx, `DELETE FROM document_participant_shares WHERE workspace_id = $1 AND document_id = $2 AND contact_id = $3`,
		workspaceID, documentID, contactID)
	return err
}

// ParticipantShare is a document's share with one participant of a client.
type ParticipantShare struct {
	ClientID        string    `json:"client_id"`
	ClientName      string    `json:"client_name"`
	ParticipantID   string    `json:"participant_id"`
	ParticipantName string    `json:"participant_name"`
	SharedAt        time.Time `json:"shared_at"`
}

func (q Q) DocumentParticipantShares(ctx context.Context, workspaceID, documentID string) ([]ParticipantShare, error) {
	rows, err := q.db.Query(ctx, `SELECT c.id, c.name, k.id, k.name, s.created_at FROM document_participant_shares s
		JOIN clients c ON c.id = s.client_id JOIN client_contacts k ON k.id = s.contact_id
		WHERE s.workspace_id = $1 AND s.document_id = $2 AND c.deleted_at IS NULL ORDER BY s.created_at DESC, k.id`, workspaceID, documentID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ParticipantShare{}
	for rows.Next() {
		var s ParticipantShare
		if err := rows.Scan(&s.ClientID, &s.ClientName, &s.ParticipantID, &s.ParticipantName, &s.SharedAt); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// ParticipantSharedDocuments: the documents shared with the participant of the client and those in the folders shared
// with them, not in the Trash, newest first.
func (q Q) ParticipantSharedDocuments(ctx context.Context, workspaceID, clientID, contactID string) ([]SharedDocument, error) {
	rows, err := q.db.Query(ctx, `WITH RECURSIVE `+folderTreeCTE(participantFolderRoots)+folderFilesCTE+`
	SELECT id,name,size,content_type,at,private_grant FROM (
		SELECT DISTINCT ON (d.id) d.id, d.name, d.size, d.content_type, x.at,
		EXISTS (SELECT 1 FROM document_participant_shares s WHERE s.workspace_id=$1 AND s.client_id=$2 AND s.document_id=d.id AND s.private_grant IS NOT NULL AND s.private_object_key=d.object_key AND s.contact_id = $3)
		OR `+folderDocumentGrant("$2", "$3")+` IS NOT NULL AS private_grant,
		starts_with(d.object_key,d.workspace_id || '/private-documents/' || d.id || '/') AS private_receipt
		FROM (SELECT s.document_id AS id, s.created_at AS at FROM document_participant_shares s JOIN documents d ON d.id=s.document_id
		WHERE s.workspace_id = $1 AND s.client_id = $2 AND s.contact_id = $3
		AND (s.private_grant IS NULL OR s.private_object_key=d.object_key)
			UNION ALL SELECT id, at FROM folder_files) x
		JOIN documents d ON d.id = x.id
		WHERE d.workspace_id = $1 AND d.deleted_at IS NULL AND NOT d.hr_private`+documentAccessSQL(ctx, workspaceID)+`
	ORDER BY d.id, x.at DESC) o`+portalReceiptVisibility+`
	ORDER BY at DESC, id`, workspaceID, clientID, contactID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SharedDocument{}
	for rows.Next() {
		var d SharedDocument
		if err := rows.Scan(&d.ID, &d.Name, &d.Size, &d.ContentType, &d.SharedAt, &d.PrivateGrant); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

// ParticipantSharedDocument authorizes a download of a document shared with the participant of the client, also
// through a folder (a participant's shares never expire).
func (q Q) ParticipantSharedDocument(ctx context.Context, workspaceID, clientID, contactID, documentID string) (PortalDocumentDownload, error) {
	var d PortalDocumentDownload
	err := q.db.QueryRow(ctx, `WITH RECURSIVE `+folderTreeCTE(participantFolderRoots)+folderFilesCTE+`
		SELECT d.id, d.object_key, d.name, d.content_type,
               EXISTS (SELECT 1 FROM document_participant_shares WHERE workspace_id=$1 AND client_id=$2 AND contact_id=$3 AND document_id=$4 AND private_grant IS NOT NULL AND private_object_key=d.object_key)
                 OR `+folderDocumentGrant("$2", "$3")+` IS NOT NULL FROM documents d
		WHERE d.workspace_id = $1 AND d.id = $4 AND d.deleted_at IS NULL AND NOT d.hr_private
			AND (EXISTS (SELECT 1 FROM document_participant_shares s WHERE s.workspace_id = $1 AND s.client_id = $2
					AND s.contact_id = $3 AND s.document_id = $4 AND (s.private_grant IS NULL OR s.private_object_key=d.object_key))
				OR EXISTS (SELECT 1 FROM folder_files WHERE id = $4))`+documentAccessSQL(ctx, workspaceID), workspaceID, clientID, contactID, documentID).
		Scan(&d.ID, &d.ObjectKey, &d.Name, &d.ContentType, &d.PrivateGrant)
	if err == nil && d.hasUnsharedPrivateReceipt(workspaceID) {
		return PortalDocumentDownload{}, ErrNotFound
	}
	return d, err
}

// PortalPrivateGrant reads an active direct grant for the recipient and the object selected for delivery.
func (q Q) PortalPrivateGrant(ctx context.Context, workspace, document, client, participant, objectKey string, now time.Time) ([]byte, error) {
	var grant []byte
	const object = ` AND EXISTS (SELECT FROM documents d WHERE d.workspace_id=$1 AND d.id=$2
    AND d.deleted_at IS NULL AND NOT d.hr_private AND d.object_key=$5 AND private_object_key=$5)`
	query := `SELECT private_grant FROM document_shares WHERE workspace_id=$1 AND document_id=$2 AND client_id=$3 AND private_grant IS NOT NULL AND (expires_at IS NULL OR expires_at>$4)`
	args := []any{workspace, document, client, now, objectKey}
	if participant != "" {
		query = `SELECT private_grant FROM document_participant_shares WHERE workspace_id=$1 AND document_id=$2 AND client_id=$3 AND contact_id=$4 AND private_grant IS NOT NULL`
		args[3] = participant
	}
	err := q.db.QueryRow(ctx, query+object, args...).Scan(&grant)
	if errors.Is(err, ErrNotFound) {
		roots := `SELECT folder_id,created_at AS at,expires_at AS exp,denied FROM folder_shares
			WHERE workspace_id=$1 AND client_id=$3 AND contact_id IS NOT DISTINCT FROM nullif($4,'')
			AND (expires_at IS NULL OR expires_at>$6)`
		err = q.db.QueryRow(ctx, `WITH RECURSIVE `+folderTreeCTE(roots)+folderFilesCTE+`
			SELECT access.envelope FROM documents d
			CROSS JOIN LATERAL (SELECT `+folderDocumentGrant("$3", "nullif($4,'')")+` AS envelope) access
			WHERE d.workspace_id=$1 AND d.id=$2 AND d.object_key=$5 AND access.envelope IS NOT NULL`,
			workspace, document, client, participant, objectKey, now).Scan(&grant)
	}
	return grant, err
}

func (q Q) SetPrivateDocumentGrant(ctx context.Context, workspace, document, client, participant, objectKey string, grant []byte) error {
	query := `UPDATE document_shares SET private_grant=$4, private_object_key=$5 WHERE workspace_id=$1 AND document_id=$2 AND client_id=$3`
	args := []any{workspace, document, client, grant, objectKey}
	if participant != "" {
		query = `UPDATE document_participant_shares SET private_grant=$4, private_object_key=$5 WHERE workspace_id=$1 AND document_id=$2 AND client_id=$3 AND contact_id=$6`
		args = append(args, participant)
	}
	tag, err := q.db.Exec(ctx, query, args...)
	if err == nil && tag.RowsAffected() != 1 {
		return ErrNotFound
	}
	return err
}
