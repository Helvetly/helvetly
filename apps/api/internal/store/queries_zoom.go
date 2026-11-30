package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// Zoom meetings (00116_zoom_meetings.sql): each member's Zoom account per workspace and the meetings made through it.
// Tokens arrive sealed (internal/calsync); nothing here is exported.

// ZoomConnection is a member's Zoom account in one workspace.
type ZoomConnection struct {
	ID                string
	WorkspaceID       string
	UserID            string
	AccountEmail      string
	ExternalAccountID string
	Scopes            []string
	RefreshToken      []byte // sealed
	AccessToken       []byte // sealed
	AccessExpiresAt   *time.Time
	Status            string // active | revoked
	CreatedAt         time.Time
	UpdatedAt         time.Time
}

// ErrZoomConnected: the member already has another Zoom account connected in the workspace.
var ErrZoomConnected = errors.New("zoom already connected")

const zoomColumns = `id, workspace_id, user_id, account_email, external_account_id, scopes, refresh_token, access_token,
	access_expires_at, status, created_at, updated_at`

func scanZoom(r interface{ Scan(...any) error }) (ZoomConnection, error) {
	var c ZoomConnection
	err := r.Scan(&c.ID, &c.WorkspaceID, &c.UserID, &c.AccountEmail, &c.ExternalAccountID, &c.Scopes, &c.RefreshToken, &c.AccessToken,
		&c.AccessExpiresAt, &c.Status, &c.CreatedAt, &c.UpdatedAt)
	return c, err
}

// SaveZoomConnection stores a new connection, or new tokens (active again) for the member's same Zoom account; another
// account while one is connected is ErrZoomConnected.
func (q Q) SaveZoomConnection(ctx context.Context, c ZoomConnection) (ZoomConnection, error) {
	saved, err := scanZoom(q.db.QueryRow(ctx, `INSERT INTO zoom_connections (id, workspace_id, user_id, account_email,
		external_account_id, scopes, refresh_token, access_token, access_expires_at, status, created_at, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'active', $10, $10)
		ON CONFLICT (workspace_id, user_id) DO UPDATE SET account_email = $4, scopes = $6, refresh_token = $7, access_token = $8,
			access_expires_at = $9, status = 'active', updated_at = $10
			WHERE zoom_connections.external_account_id = $5 OR zoom_connections.status = 'revoked'
		RETURNING `+zoomColumns, c.ID, c.WorkspaceID, c.UserID, c.AccountEmail, c.ExternalAccountID, nonNil(c.Scopes), c.RefreshToken,
		c.AccessToken, c.AccessExpiresAt, c.CreatedAt))
	if errors.Is(err, pgx.ErrNoRows) {
		return ZoomConnection{}, ErrZoomConnected
	}
	if pg, ok := errors.AsType[*pgconn.PgError](err); ok && pg.Code == "23505" {
		return ZoomConnection{}, ErrZoomConnected
	}
	return saved, err
}

// ZoomConnection reads the member's connection in the workspace (ErrNotFound without one).
func (q Q) ZoomConnection(ctx context.Context, workspaceID, userID string) (ZoomConnection, error) {
	return scanZoom(q.db.QueryRow(ctx, `SELECT `+zoomColumns+` FROM zoom_connections WHERE workspace_id = $1 AND user_id = $2`,
		workspaceID, userID))
}

func (q Q) ZoomConnectionByID(ctx context.Context, id string) (ZoomConnection, error) {
	return scanZoom(q.db.QueryRow(ctx, `SELECT `+zoomColumns+` FROM zoom_connections WHERE id = $1`, id))
}

// ZoomConnectionsOfAccount lists the connections of one Zoom user, in every workspace (Zoom's deauthorization).
func (q Q) ZoomConnectionsOfAccount(ctx context.Context, externalAccountID string) ([]ZoomConnection, error) {
	rows, err := q.db.Query(ctx, `SELECT `+zoomColumns+` FROM zoom_connections WHERE external_account_id = $1 ORDER BY id`, externalAccountID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (ZoomConnection, error) { return scanZoom(r) })
}

// WorkspaceZoomConnections lists every member's connection (a workspace being deleted).
func (q Q) WorkspaceZoomConnections(ctx context.Context, workspaceID string) ([]ZoomConnection, error) {
	rows, err := q.db.Query(ctx, `SELECT `+zoomColumns+` FROM zoom_connections WHERE workspace_id = $1 ORDER BY id`, workspaceID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (ZoomConnection, error) { return scanZoom(r) })
}

// SaveZoomTokens stores refreshed sealed tokens; a nil refresh token keeps the one stored.
func (q Q) SaveZoomTokens(ctx context.Context, id string, access, refresh []byte, expires *time.Time, now time.Time) error {
	tag, err := q.db.Exec(ctx, `UPDATE zoom_connections SET access_token = $2, refresh_token = coalesce($3, refresh_token),
		access_expires_at = $4, updated_at = $5 WHERE id = $1`, id, access, refresh, expires, now)
	return affected(tag, err)
}

// RevokeZoom marks a connection whose grant Zoom refused and drops its tokens.
func (q Q) RevokeZoom(ctx context.Context, id string, now time.Time) error {
	tag, err := q.db.Exec(ctx, `UPDATE zoom_connections SET status = 'revoked', refresh_token = NULL, access_token = NULL,
		updated_at = $2 WHERE id = $1`, id, now)
	return affected(tag, err)
}

// DeleteZoomConnection removes the member's connection and its meeting records (the meetings stay in their Zoom).
func (q Q) DeleteZoomConnection(ctx context.Context, workspaceID, id string) error {
	tag, err := q.db.Exec(ctx, `DELETE FROM zoom_connections WHERE workspace_id = $1 AND id = $2`, workspaceID, id)
	return affected(tag, err)
}

// ZoomMeeting is a meeting the app made for an event: a scheduled one for a one-off, one without a fixed time for a
// series.
type ZoomMeeting struct {
	WorkspaceID  string
	MeetingID    string
	ConnectionID string
	EventID      string
	Recurring    bool
	CreatedAt    time.Time
}

func (q Q) CreateZoomMeeting(ctx context.Context, m ZoomMeeting) error {
	_, err := q.db.Exec(ctx, `INSERT INTO zoom_meetings (workspace_id, meeting_id, connection_id, event_id, recurring, created_at)
		VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`, m.WorkspaceID, m.MeetingID, m.ConnectionID, m.EventID, m.Recurring, m.CreatedAt)
	return err
}

// ZoomMeetingsOf lists the meetings made for these events or named by them (an event's meeting_ref).
func (q Q) ZoomMeetingsOf(ctx context.Context, workspaceID string, eventIDs []string) ([]ZoomMeeting, error) {
	rows, err := q.db.Query(ctx, `SELECT m.workspace_id, m.meeting_id, m.connection_id, m.event_id, m.recurring, m.created_at
		FROM zoom_meetings m WHERE m.workspace_id = $1 AND (m.event_id = ANY ($2) OR m.meeting_id IN (
			SELECT e.meeting_ref FROM scheduling_events e WHERE e.workspace_id = $1 AND e.id = ANY ($2) AND e.meeting_provider = 'zoom'))
		ORDER BY m.meeting_id`, workspaceID, nonNil(eventIDs))
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[ZoomMeeting])
}

// ZoomMeetingUse is what still holds a meeting: the earliest start and its length among the sessions of online
// Zoom events naming it that are not cancelled or declined and have not ended (Live false when none).
type ZoomMeetingUse struct {
	Live     bool
	Title    string
	ClientID string
	StartsAt time.Time
	EndsAt   time.Time
	TimeZone string
}

func (q Q) ZoomMeetingUse(ctx context.Context, workspaceID, meetingID string, now time.Time) (ZoomMeetingUse, error) {
	var u ZoomMeetingUse
	err := q.db.QueryRow(ctx, `SELECT coalesce(o.title, e.title), e.client_id, o.starts_at, o.ends_at, e.time_zone
		FROM scheduling_occurrences o JOIN scheduling_events e ON e.id = o.event_id
		WHERE e.workspace_id = $1 AND e.meeting_ref = $2 AND e.meeting_provider = 'zoom' AND e.mode = 'online'
			AND o.status NOT IN ('cancelled_on_time', 'cancelled_late', 'declined') AND o.ends_at > $3
		ORDER BY o.starts_at LIMIT 1`, workspaceID, meetingID, now).Scan(&u.Title, &u.ClientID, &u.StartsAt, &u.EndsAt, &u.TimeZone)
	if errors.Is(err, pgx.ErrNoRows) {
		return u, nil
	}
	u.Live = err == nil
	return u, err
}

func (q Q) DeleteZoomMeeting(ctx context.Context, workspaceID, meetingID string) error {
	_, err := q.db.Exec(ctx, `DELETE FROM zoom_meetings WHERE workspace_id = $1 AND meeting_id = $2`, workspaceID, meetingID)
	return err
}

// EventsOfOccurrences names the events of these occurrences.
func (q Q) EventsOfOccurrences(ctx context.Context, workspaceID string, occurrenceIDs []string) ([]string, error) {
	rows, err := q.db.Query(ctx, `SELECT DISTINCT event_id FROM scheduling_occurrences WHERE workspace_id = $1 AND id = ANY ($2)`,
		workspaceID, nonNil(occurrenceIDs))
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}
