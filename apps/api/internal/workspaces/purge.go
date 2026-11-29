package workspaces

import (
	"context"
	"errors"
	"time"

	"helvetly.com/api/internal/store"
)

const purgeRetry = 10 * time.Minute

type WorkspaceObjects interface {
	PurgeWorkspace(ctx context.Context, workspaceID string, keys []string) error
}

type WorkspaceDomains interface {
	PurgeHostnames(ctx context.Context, q store.Q, ids []string) error
}

// RunPurge deletes expired database records and retries storage cleanup until all versions are gone.
func (s *Service) RunPurge(ctx context.Context, files WorkspaceObjects, domains WorkspaceDomains) {
	tick := time.NewTicker(time.Minute)
	defer tick.Stop()
	for {
		s.PurgeTick(ctx, files, domains)
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

func (s *Service) PurgeTick(ctx context.Context, files WorkspaceObjects, domains WorkspaceDomains) {
	now := s.now()
	ids, err := s.db.WorkspacesDueForPurge(ctx, now.Add(-restoreWindow))
	if err != nil {
		s.log.ErrorContext(ctx, "list expired workspace deletions", "error", err)
	}
	for _, id := range ids {
		if err := s.db.PurgeWorkspace(ctx, id, now.Add(-restoreWindow), now); err != nil && !errors.Is(err, store.ErrNotFound) {
			s.log.ErrorContext(ctx, "erase expired workspace records", "workspace", id, "error", err)
		}
	}
	for range 10 {
		if ctx.Err() != nil {
			return
		}
		purgeCtx, cancel := context.WithTimeout(ctx, 5*time.Minute)
		err := s.db.Tx(purgeCtx, func(q store.Q) error {
			job, err := q.ClaimWorkspacePurge(purgeCtx, now)
			if err != nil {
				return err
			}
			err = files.PurgeWorkspace(purgeCtx, job.ID, job.ObjectKeys)
			if len(job.CloudflareIDs) > 0 {
				err = errors.Join(err, domains.PurgeHostnames(purgeCtx, q, job.CloudflareIDs))
			}
			if err != nil {
				s.log.ErrorContext(ctx, "erase expired workspace objects, will retry", "workspace", job.ID, "error", err)
				return q.RetryWorkspacePurge(purgeCtx, job.ID, s.now().Add(purgeRetry))
			}
			return q.FinishWorkspacePurge(purgeCtx, job.ID)
		})
		cancel()
		if err != nil {
			if !errors.Is(err, store.ErrNotFound) && ctx.Err() == nil {
				s.log.ErrorContext(ctx, "process workspace purge", "error", err)
			}
			return
		}
	}
}
