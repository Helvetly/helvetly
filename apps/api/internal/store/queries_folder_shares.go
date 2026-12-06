package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// Folder shares (00128): a folder shared with a client's portal, one participant of it, or by a public link opens
// every live general file in the folder and its live subfolders when read, held to the restrictions its sharer had
// (folder_shares.denied, storedAccessSQL). Nothing is copied: a file added later is in it, one moved out or trashed is
// not.

// folderTreeCTE: CTE "shared_tree", the live folders roots names (a query of folder_id,
// at, exp and denied per grant) and every live folder below them, each with the grant it comes through; $1 is the
// workspace.
func folderTreeCTE(roots string) string {
	return `shared_tree AS (
		SELECT f.id, r.at, r.exp, r.denied, 0 AS depth, f.id AS root FROM (` + roots + `) r
		JOIN document_folders f ON f.id = r.folder_id AND f.workspace_id = $1 AND f.deleted_at IS NULL
		UNION ALL
		SELECT c.id, t.at, t.exp, t.denied, t.depth + 1, t.root FROM shared_tree t
		JOIN document_folders c ON c.parent_id = t.id AND c.workspace_id = $1 AND c.deleted_at IS NULL
		WHERE t.depth < 64)`
}

// folderFilesCTE follows folderTreeCTE: CTE "folder_files" (id, at, exp), the live general files in shared_tree that
// their grant's restrictions allow; at is when the file became visible (the share, or its upload when later).
var folderFilesCTE = `, folder_files AS (
	SELECT d.id, greatest(t.at, d.created_at) AS at, t.exp, t.root, t.at AS share_created_at FROM shared_tree t
	JOIN documents d ON d.folder_id = t.id AND d.workspace_id = $1
	WHERE d.deleted_at IS NULL AND NOT d.hr_private` + storedAccessSQL("t.denied") + `)`

// The live grants of client $2 (the whole client), of participant $3 of it, and link $2.
const (
	clientFolderRoots = `SELECT folder_id, created_at AS at, expires_at AS exp, denied FROM folder_shares
		WHERE workspace_id = $1 AND client_id = $2 AND contact_id IS NULL AND (expires_at IS NULL OR expires_at > now())`
	participantFolderRoots = `SELECT folder_id, created_at AS at, expires_at AS exp, denied FROM folder_shares
		WHERE workspace_id = $1 AND client_id = $2 AND contact_id = $3 AND (expires_at IS NULL OR expires_at > now())`
	linkFolderRoots = `SELECT folder_id, created_at AS at, expires_at AS exp, denied FROM folder_share_links WHERE workspace_id = $1 AND id = $2`
)

// ShareFolder shares the live folder with the client, or with one participant of it (contactID), keeping an active
// share as it is when repeated (an expired one is renewed); denied are the sharer's restrictions. changed: a share was
// made or renewed.
func (q Q) ShareFolder(ctx context.Context, workspaceID, folderID, clientID, contactID, userID string, denied DocumentRestriction,
	now time.Time, expiresAt *time.Time) (changed bool, err error) {
	tag, err := q.db.Exec(ctx, `INSERT INTO folder_shares (folder_id, client_id, contact_id, workspace_id, shared_by, denied, created_at, expires_at)
		SELECT f.id, c.id, k.id, $1, nullif($5, ''), $6, $7, $8 FROM document_folders f
		JOIN clients c ON c.workspace_id = $1 AND c.id = $3 AND c.deleted_at IS NULL
		LEFT JOIN client_contacts k ON k.id = nullif($4, '') AND k.client_id = c.id AND 'participant' = ANY (k.roles)
		WHERE f.workspace_id = $1 AND f.id = $2 AND f.deleted_at IS NULL AND ($4 = '' OR k.id IS NOT NULL)
		ON CONFLICT (folder_id, client_id, contact_id) DO UPDATE
		SET expires_at = EXCLUDED.expires_at, created_at = EXCLUDED.created_at, shared_by = EXCLUDED.shared_by, denied = EXCLUDED.denied
		WHERE folder_shares.expires_at <= EXCLUDED.created_at`,
		workspaceID, folderID, clientID, contactID, userID, int16(denied), now, expiresAt)
	if err != nil || tag.RowsAffected() > 0 {
		return err == nil, err
	}
	var one int
	return false, q.db.QueryRow(ctx, `SELECT 1 FROM folder_shares s JOIN document_folders f ON f.id = s.folder_id
		JOIN clients c ON c.id = s.client_id
		WHERE s.workspace_id = $1 AND s.folder_id = $2 AND s.client_id = $3 AND s.contact_id IS NOT DISTINCT FROM nullif($4, '')
			AND f.deleted_at IS NULL AND c.deleted_at IS NULL`, workspaceID, folderID, clientID, contactID).Scan(&one)
}

// SetFolderShareExpiry changes the client's active share of the folder (nil: never); ErrNotFound without one.
func (q Q) SetFolderShareExpiry(ctx context.Context, workspaceID, folderID, clientID string, now time.Time, expiresAt *time.Time) error {
	tag, err := q.db.Exec(ctx, `UPDATE folder_shares SET expires_at = $4
		WHERE workspace_id = $1 AND folder_id = $2 AND client_id = $3 AND contact_id IS NULL AND (expires_at IS NULL OR expires_at > $5)`,
		workspaceID, folderID, clientID, expiresAt, now)
	return affected(tag, err)
}

// UnshareFolder stops sharing the folder with the client (contactID "") or the participant; removed: there was a share.
func (q Q) UnshareFolder(ctx context.Context, workspaceID, folderID, clientID, contactID string) (removed bool, err error) {
	tag, err := q.db.Exec(ctx, `DELETE FROM folder_shares WHERE workspace_id = $1 AND folder_id = $2
		AND (($4 = '' AND client_id = $3 AND contact_id IS NULL) OR ($4 <> '' AND contact_id = $4))`, workspaceID, folderID, clientID, contactID)
	return tag.RowsAffected() > 0, err
}

// FolderShares: the clients the folder is shared with, as DocumentShares lists a file's.
func (q Q) FolderShares(ctx context.Context, workspaceID, folderID string) ([]DocumentShare, error) {
	rows, err := q.db.Query(ctx, `SELECT c.id, c.name, s.created_at, s.expires_at FROM folder_shares s JOIN clients c ON c.id = s.client_id
		WHERE s.workspace_id = $1 AND s.folder_id = $2 AND s.contact_id IS NULL AND c.deleted_at IS NULL
			AND (s.expires_at IS NULL OR s.expires_at > now()) ORDER BY s.created_at DESC, c.id`, workspaceID, folderID)
	if err != nil {
		return nil, err
	}
	return collectAll(rows, pgx.RowToStructByPos[DocumentShare])
}

// FolderParticipantShares: the participants the folder is shared with, as DocumentParticipantShares lists a file's.
func (q Q) FolderParticipantShares(ctx context.Context, workspaceID, folderID string) ([]ParticipantShare, error) {
	rows, err := q.db.Query(ctx, `SELECT c.id, c.name, k.id, k.name, s.created_at FROM folder_shares s
		JOIN clients c ON c.id = s.client_id JOIN client_contacts k ON k.id = s.contact_id
		WHERE s.workspace_id = $1 AND s.folder_id = $2 AND c.deleted_at IS NULL ORDER BY s.created_at DESC, k.id`, workspaceID, folderID)
	if err != nil {
		return nil, err
	}
	return collectAll(rows, pgx.RowToStructByPos[ParticipantShare])
}

func collectAll[T any](rows pgx.Rows, scan pgx.RowToFunc[T]) ([]T, error) {
	out, err := pgx.CollectRows(rows, scan)
	if out == nil {
		out = []T{}
	}
	return out, err
}

// CreateFolderShareLink stores a public link to the live folder (only its token's hash); a folder link is never
// single-use, since it opens many files.
func (q Q) CreateFolderShareLink(ctx context.Context, workspaceID, folderID string, link DocumentShareLink, hash []byte, denied DocumentRestriction) error {
	tag, err := q.db.Exec(ctx, `INSERT INTO folder_share_links (id, workspace_id, folder_id, token_hash, denied, created_at, expires_at)
		SELECT $3, f.workspace_id, f.id, $4, $5, $6, $7 FROM document_folders f JOIN workspaces w ON w.id = f.workspace_id
		WHERE f.workspace_id = $1 AND f.id = $2 AND f.deleted_at IS NULL AND w.deleted_at IS NULL`,
		workspaceID, folderID, link.ID, hash, int16(denied), link.CreatedAt, link.ExpiresAt)
	return affected(tag, err)
}

type FolderLinkGrant struct {
	ObjectKey string `json:"object_key"`
	Envelope  []byte `json:"envelope"`
}

func (q Q) SetFolderLinkGrants(ctx context.Context, workspaceID, linkID string, grants map[string]FolderLinkGrant) error {
	tag, err := q.db.Exec(ctx, `UPDATE folder_share_links SET private_grants = $3
		WHERE workspace_id = $1 AND id = $2 AND private_grants IS NULL`, workspaceID, linkID, grants)
	return affected(tag, err)
}

func (q Q) FolderShareLinks(ctx context.Context, workspaceID, folderID string) ([]DocumentShareLink, error) {
	rows, err := q.db.Query(ctx, `SELECT id, created_at, expires_at, false, NULL::timestamptz, false FROM folder_share_links
		WHERE workspace_id = $1 AND folder_id = $2 ORDER BY created_at DESC, id`, workspaceID, folderID)
	if err != nil {
		return nil, err
	}
	return collectAll(rows, pgx.RowToStructByPos[DocumentShareLink])
}

func (q Q) DeleteFolderShareLink(ctx context.Context, workspaceID, folderID, linkID string) error {
	tag, err := q.db.Exec(ctx, `DELETE FROM folder_share_links WHERE workspace_id = $1 AND folder_id = $2 AND id = $3`, workspaceID, folderID, linkID)
	return affected(tag, err)
}

// FolderShareLink: the live link of the token's hash (unexpired, its folder and workspace live); ErrNotFound otherwise.
func (q Q) FolderShareLink(ctx context.Context, hash []byte, now time.Time) (workspaceID, linkID string, err error) {
	err = q.db.QueryRow(ctx, `SELECT l.workspace_id, l.id FROM folder_share_links l
		JOIN workspaces w ON w.id = l.workspace_id AND w.deleted_at IS NULL
		JOIN document_folders f ON f.id = l.folder_id AND f.workspace_id = l.workspace_id AND f.deleted_at IS NULL
		WHERE l.token_hash = $1 AND (l.expires_at IS NULL OR l.expires_at > $2)`, hash, now).Scan(&workspaceID, &linkID)
	return workspaceID, linkID, err
}

// SharedFolder is one folder of a shared folder's tree; the shared folder itself has no parent.
type SharedFolder struct {
	ID         string  `json:"id"`
	Name       string  `json:"name"`
	ParentID   *string `json:"parent_id"`
	SystemKind *string `json:"system_kind"`
}

// SharedFolderFile is one file of a shared folder's tree.
type SharedFolderFile struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	FolderID    string `json:"folder_id"`
	Size        int64  `json:"size"`
	ContentType string `json:"content_type"`
}

// linkTree: folderTreeCTE of link $2 of workspace $1.
var linkTree = `WITH RECURSIVE ` + folderTreeCTE(linkFolderRoots)

// Private folder links cover the file revisions granted by the sender's browser.
const folderLinkFileSQL = ` JOIN folder_share_links l ON l.workspace_id = d.workspace_id AND l.id = $2
	WHERE d.workspace_id = $1 AND (l.private_grants IS NULL OR l.private_grants -> d.id ->> 'object_key' = d.object_key)`

type FolderLinkCandidate struct{ ID, ObjectKey string }

// FolderPrivateLinkCandidates reads up to one more than the maximum grant count.
func (q Q) FolderPrivateLinkCandidates(ctx context.Context, workspaceID, folderID, objectNamePattern string) ([]FolderLinkCandidate, error) {
	roots := `SELECT $2::text AS folder_id, now() AS at, NULL::timestamptz AS exp, $4::smallint AS denied`
	rows, err := q.db.Query(ctx, `WITH RECURSIVE `+folderTreeCTE(roots)+folderFilesCTE+`
		SELECT DISTINCT d.id, d.object_key
		FROM folder_files x JOIN documents d ON d.id = x.id
		WHERE d.workspace_id = $1 AND regexp_replace(d.object_key, '^.*/', '') ~ $3`+
		documentAccessSQL(ctx, workspaceID)+` ORDER BY d.id LIMIT 101`,
		workspaceID, folderID, objectNamePattern, int16(DocumentRestrictionsOf(ctx, workspaceID)))
	if err != nil {
		return nil, err
	}
	return collectAll(rows, pgx.RowToStructByPos[FolderLinkCandidate])
}

// FolderShareTree: the folders and files the link opens (files also held to the reader's restrictions in ctx).
func (q Q) FolderShareTree(ctx context.Context, workspaceID, linkID string) ([]SharedFolder, []SharedFolderFile, error) {
	rows, err := q.db.Query(ctx, linkTree+` SELECT DISTINCT ON (f.id) f.id, f.name, CASE WHEN t.depth > 0 THEN f.parent_id END, f.system_kind
		FROM shared_tree t JOIN document_folders f ON f.id = t.id ORDER BY f.id, t.depth`, workspaceID, linkID)
	if err != nil {
		return nil, nil, err
	}
	folders, err := collectAll(rows, pgx.RowToStructByPos[SharedFolder])
	if err != nil {
		return nil, nil, err
	}
	rows, err = q.db.Query(ctx, linkTree+folderFilesCTE+` SELECT DISTINCT d.id, d.name, d.folder_id, d.size, d.content_type
		FROM folder_files x JOIN documents d ON d.id = x.id`+folderLinkFileSQL+documentAccessSQL(ctx, workspaceID)+`
		ORDER BY d.name, d.id`, workspaceID, linkID)
	if err != nil {
		return nil, nil, err
	}
	files, err := collectAll(rows, pgx.RowToStructByPos[SharedFolderFile])
	return folders, files, err
}

// FolderShareFile: one file the link opens, as FolderShareTree lists it; ErrNotFound for any other.
func (q Q) FolderShareFile(ctx context.Context, workspaceID, linkID, documentID string) (DocumentShareDownload, error) {
	var d DocumentShareDownload
	err := q.db.QueryRow(ctx, linkTree+folderFilesCTE+` SELECT d.id, d.workspace_id, d.object_key, d.name, d.size,
		decode(l.private_grants -> d.id ->> 'envelope', 'base64')
		FROM documents d`+folderLinkFileSQL+` AND d.id = $3 AND EXISTS (SELECT 1 FROM folder_files WHERE id = $3)`+
		documentAccessSQL(ctx, workspaceID), workspaceID, linkID, documentID).
		Scan(&d.ID, &d.WorkspaceID, &d.ObjectKey, &d.Name, &d.Size, &d.PrivateGrant)
	return d, err
}

// ClientRef names a client.
type ClientRef struct {
	ClientID   string `json:"client_id"`
	ClientName string `json:"client_name"`
}

// DocumentOwners: the live clients the file belongs to, the one Documents groups it under first (its record's client,
// else its Clients/<client> folder's, else a linked client), then every other client it is linked to.
func (q Q) DocumentOwners(ctx context.Context, workspaceID, documentID string) ([]ClientRef, error) {
	rows, err := q.db.Query(ctx, classCTE+`, own AS (
			SELECT g.client AS id, 0 AS rank FROM documents d `+classJoins("'UTC'")+` WHERE d.workspace_id = $1 AND d.id = $2
			UNION ALL SELECT l.target_id, 1 FROM document_links l WHERE l.workspace_id = $1 AND l.document_id = $2 AND l.target_type = 'client')
		SELECT c.id, c.name FROM (SELECT id, min(rank) AS rank FROM own GROUP BY id) o
		JOIN clients c ON c.workspace_id = $1 AND c.id = o.id AND c.deleted_at IS NULL ORDER BY o.rank, c.name, c.id`, workspaceID, documentID)
	if err != nil {
		return nil, err
	}
	return collectAll(rows, pgx.RowToStructByPos[ClientRef])
}

// FolderOwners: the live client whose Clients/<client> folder the folder is or is in, if any.
func (q Q) FolderOwners(ctx context.Context, workspaceID, folderID string) ([]ClientRef, error) {
	rows, err := q.db.Query(ctx, classCTE+`SELECT c.id, c.name FROM fctx JOIN clients c ON c.workspace_id = $1 AND c.id = fctx.client
		AND c.deleted_at IS NULL WHERE fctx.id = $2`, workspaceID, folderID)
	if err != nil {
		return nil, err
	}
	return collectAll(rows, pgx.RowToStructByPos[ClientRef])
}
