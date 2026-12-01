package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// SaveAdoptedSeries records that the Helvetly event adopted the connection's provider series.
func (q Q) SaveAdoptedSeries(ctx context.Context, connectionID, seriesID, eventID string) error {
	_, err := q.db.Exec(ctx, `INSERT INTO calendar_adopted_series (connection_id, series_id, event_id) VALUES ($1, $2, $3)
		ON CONFLICT (connection_id, series_id) DO UPDATE SET event_id = $3`, connectionID, seriesID, eventID)
	return err
}

// AdoptedSeriesEvent is the Helvetly event that adopted the provider series; ErrNotFound for none.
func (q Q) AdoptedSeriesEvent(ctx context.Context, connectionID, seriesID string) (string, error) {
	var id string
	err := q.db.QueryRow(ctx, `SELECT event_id FROM calendar_adopted_series WHERE connection_id = $1 AND series_id = $2`,
		connectionID, seriesID).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	return id, err
}

// EventAdoptsSeries tells whether the Helvetly event adopted a provider series on the connection: its sessions get
// their external events from the provider's instances, never from a push.
func (q Q) EventAdoptsSeries(ctx context.Context, connectionID, eventID string) (bool, error) {
	var ok bool
	err := q.db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM calendar_adopted_series WHERE connection_id = $1 AND event_id = $2)`,
		connectionID, eventID).Scan(&ok)
	return ok, err
}

// DismissCalendarMatch remembers that the member turned the suggestion down.
func (q Q) DismissCalendarMatch(ctx context.Context, connectionID, key string, now time.Time) error {
	_, err := q.db.Exec(ctx, `INSERT INTO calendar_link_dismissals (connection_id, key, created_at) VALUES ($1, $2, $3)
		ON CONFLICT DO NOTHING`, connectionID, key, now)
	return err
}

// CalendarDismissals are the member's dismissed suggestions, as "<connection> <key>".
func (q Q) CalendarDismissals(ctx context.Context, workspaceID, userID string) (map[string]bool, error) {
	rows, err := q.db.Query(ctx, `SELECT d.connection_id || ' ' || d.key FROM calendar_link_dismissals d
		JOIN calendar_connections c ON c.id = d.connection_id WHERE c.workspace_id = $1 AND c.user_id = $2`, workspaceID, userID)
	if err != nil {
		return nil, err
	}
	out := map[string]bool{}
	keys, err := pgx.CollectRows(rows, pgx.RowTo[string])
	for _, k := range keys {
		out[k] = true
	}
	return out, err
}

// NameCandidate is a live client, or a participant of a company client, whose name an event's title may carry.
type NameCandidate struct {
	ClientID, ClientName           string
	ParticipantID, ParticipantName string // empty for the client itself
	IsCompany                      bool   // the client is a company (its name is no person's)
}

// SchedNameCandidates lists the workspace's live, unarchived clients and their companies' participants.
func (q Q) SchedNameCandidates(ctx context.Context, workspaceID string) ([]NameCandidate, error) {
	rows, err := q.db.Query(ctx, `SELECT c.id, c.name, '', '', c.is_company FROM clients c
			WHERE c.workspace_id = $1 AND c.deleted_at IS NULL AND c.archived_at IS NULL
		UNION ALL
		SELECT c.id, c.name, p.id, p.name, c.is_company FROM client_contacts p JOIN clients c ON c.id = p.client_id
			WHERE p.workspace_id = $1 AND 'participant' = ANY (p.roles) AND c.deleted_at IS NULL AND c.archived_at IS NULL
		ORDER BY 1, 3`, workspaceID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (NameCandidate, error) {
		var n NameCandidate
		return n, r.Scan(&n.ClientID, &n.ClientName, &n.ParticipantID, &n.ParticipantName, &n.IsCompany)
	})
}

// CalendarSeriesCounts counts the member's imported instances of each provider series starting after from, by
// "<connection> <series>".
func (q Q) CalendarSeriesCounts(ctx context.Context, workspaceID, userID string, seriesIDs []string, from time.Time) (map[string]int, error) {
	out := map[string]int{}
	if len(seriesIDs) == 0 {
		return out, nil
	}
	rows, err := q.db.Query(ctx, `SELECT connection_id || ' ' || series_id, count(*) FROM calendar_busy
		WHERE workspace_id = $1 AND user_id = $2 AND series_id = ANY ($3) AND starts_at > $4 GROUP BY 1`,
		workspaceID, userID, seriesIDs, from)
	if err != nil {
		return nil, err
	}
	var key string
	var n int
	_, err = pgx.ForEachRow(rows, []any{&key, &n}, func() error {
		out[key] = n
		return nil
	})
	return out, err
}
