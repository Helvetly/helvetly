package store

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ChainResult is one workspace's audit chain as VerifyChains found it.
type ChainResult struct {
	WorkspaceID string
	Events      int64
	OK          bool
	BrokenAt    int64 // the first seq missing, out of order or changed; 0 when OK
}

// VerifyChains checks the financial_events chain of one workspace, or of every workspace that has events when
// workspaceID is empty. It connects without migrating and reads in a READ ONLY transaction, so an operator can run it
// against a live database without changing anything.
func VerifyChains(ctx context.Context, url, workspaceID string) ([]ChainResult, error) {
	cfg, err := poolConfig(url)
	if err != nil {
		return nil, fmt.Errorf("database: %w", err)
	}
	cfg.MaxConns = 1
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("database: %w", err)
	}
	defer pool.Close()
	var out []ChainResult
	err = pgx.BeginTxFunc(ctx, pool, pgx.TxOptions{AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `SELECT workspace_id, count(*) FROM financial_events
			WHERE $1 = '' OR workspace_id = $1 GROUP BY workspace_id ORDER BY workspace_id`, workspaceID)
		if err != nil {
			return err
		}
		out, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (ChainResult, error) {
			var c ChainResult
			return c, r.Scan(&c.WorkspaceID, &c.Events)
		})
		if err != nil {
			return err
		}
		q := Q{db: tx}
		for i := range out {
			if out[i].OK, out[i].BrokenAt, err = q.VerifyChain(ctx, out[i].WorkspaceID); err != nil {
				return fmt.Errorf("verify %s: %w", out[i].WorkspaceID, err)
			}
		}
		return nil
	})
	return out, err
}
