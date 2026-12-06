package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// WorkspaceObjectPrefixes includes the namespaces used by current and earlier workspace uploads.
func WorkspaceObjectPrefixes(workspaceID string) []string {
	return []string{"workspaces/" + workspaceID + "/", workspaceID + "/", "quotes/" + workspaceID + "/"}
}

// WorkspacesDueForPurge returns workspaces whose restoration window has ended.
func (q Q) WorkspacesDueForPurge(ctx context.Context, cutoff time.Time) ([]string, error) {
	rows, err := q.db.Query(ctx, `SELECT id FROM workspaces WHERE deleted_at <= $1 ORDER BY deleted_at, id`, cutoff)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// PurgeWorkspace deletes only an expired workspace, in the transaction that queues external cleanup.
func (q Q) PurgeWorkspace(ctx context.Context, workspaceID string, cutoff, now time.Time) error {
	return q.writeTx(ctx, func(q Q) error {
		return q.purgeWorkspace(ctx, workspaceID, cutoff, now)
	})
}

func (q Q) purgeWorkspace(ctx context.Context, workspaceID string, cutoff, now time.Time) error {
	if err := q.db.QueryRow(ctx, `SELECT id FROM workspaces WHERE id = $1 AND deleted_at <= $2 FOR UPDATE SKIP LOCKED`,
		workspaceID, cutoff).Scan(&workspaceID); err != nil {
		return err
	}
	prefixes := WorkspaceObjectPrefixes(workspaceID)
	if _, err := q.db.Exec(ctx, `INSERT INTO workspace_purges (workspace_id, object_keys, cloudflare_ids, next_attempt_at)
		VALUES ($1, ARRAY(
			SELECT key FROM (
				SELECT object_key AS key FROM stored_objects WHERE workspace_id = $1
				UNION SELECT object_key FROM object_retention WHERE workspace_id = $1
				UNION SELECT object_key FROM private_receipt_purges WHERE workspace_id = $1
			) objects
			WHERE NOT EXISTS (SELECT FROM unnest($2::text[]) AS prefix WHERE starts_with(objects.key, prefix))
		), ARRAY(
			SELECT DISTINCT cf_hostname_id FROM workspace_domains d WHERE workspace_id = $1 AND cf_hostname_id IS NOT NULL
			AND NOT EXISTS (SELECT FROM workspace_domains active WHERE active.workspace_id <> $1
				AND active.cf_hostname_id = d.cf_hostname_id AND active.status <> 'removed')
		), $3)`, workspaceID, prefixes, now); err != nil {
		return err
	}

	if _, err := q.db.Exec(ctx, `SET LOCAL helvetly.purge = 'on'`); err != nil {
		return err
	}

	// These tables have no workspace cascade or hold references to an invoice being removed.
	// The trial digests keep enforcing one trial after the workspace identifier is removed.
	for _, query := range []string{
		`DELETE FROM einvoice_transmissions WHERE workspace_id = $1`,
		`DELETE FROM transmission_credentials WHERE workspace_id = $1`,
		`DELETE FROM import_batches WHERE workspace_id = $1`,
		`DELETE FROM product_feedback WHERE workspace_id = $1`,
		`DELETE FROM templates WHERE workspace_id = $1`,
		`DELETE FROM workspace_ai_consents WHERE workspace_id = $1`,
		`DELETE FROM stored_objects WHERE workspace_id = $1`,
		// The workspace purge now owns these objects and retries their removal.
		`DELETE FROM private_receipt_purges WHERE workspace_id = $1`,
		`DELETE FROM object_retention WHERE workspace_id = $1`,
		`DELETE FROM offer_audit WHERE "before"->>'workspace_id' = $1 OR "after"->>'workspace_id' = $1
			OR (action IN ('limit.override.set','limit.override.clear') AND starts_with(target, $1 || '/'))`,
		`UPDATE trial_claims SET workspace_id = '' WHERE workspace_id = $1`,
	} {
		if _, err := q.db.Exec(ctx, query, workspaceID); err != nil {
			return err
		}
	}
	if err := q.purgeWorkspaceObjectVersions(ctx, workspaceID); err != nil {
		return err
	}
	_, err := q.db.Exec(ctx, `DELETE FROM workspaces WHERE id = $1`, workspaceID)
	return err
}

// WorkspacePurge is the information required to clean external resources after a workspace is erased.
type WorkspacePurge struct {
	ID            string
	ObjectKeys    []string
	CloudflareIDs []string
}

// ClaimWorkspacePurge locks a due job until its transaction updates or removes it.
func (q Q) ClaimWorkspacePurge(ctx context.Context, now time.Time) (WorkspacePurge, error) {
	var job WorkspacePurge
	err := q.db.QueryRow(ctx, `SELECT workspace_id, object_keys, cloudflare_ids FROM workspace_purges
		WHERE next_attempt_at <= $1 ORDER BY next_attempt_at, workspace_id LIMIT 1 FOR UPDATE SKIP LOCKED`, now).
		Scan(&job.ID, &job.ObjectKeys, &job.CloudflareIDs)
	return job, err
}

func (q Q) FinishWorkspacePurge(ctx context.Context, workspaceID string) error {
	if err := q.purgeWorkspaceObjectVersions(ctx, workspaceID); err != nil {
		return err
	}
	_, err := q.db.Exec(ctx, `DELETE FROM workspace_purges WHERE workspace_id = $1`, workspaceID)
	return err
}

func (q Q) RetryWorkspacePurge(ctx context.Context, workspaceID string, at time.Time) error {
	_, err := q.db.Exec(ctx, `UPDATE workspace_purges SET next_attempt_at = $2 WHERE workspace_id = $1`, workspaceID, at)
	return err
}

func (q Q) purgeWorkspaceObjectVersions(ctx context.Context, workspaceID string) error {
	_, err := q.db.Exec(ctx, `DELETE FROM object_versions v WHERE
		EXISTS (SELECT FROM unnest($2::text[]) AS prefix WHERE starts_with(v.object_key, prefix))
		OR v.object_key = ANY((SELECT object_keys FROM workspace_purges WHERE workspace_id = $1)::text[])`,
		workspaceID, WorkspaceObjectPrefixes(workspaceID))
	return err
}
