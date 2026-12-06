package expenses

import (
	"context"
	"errors"
	"time"

	"helvetly.com/api/internal/store"
)

func (s *Service) RunPrivateReceiptPurges(ctx context.Context, purge func(context.Context, string) error) {
	tick := time.NewTicker(time.Minute)
	defer tick.Stop()
	for {
		for range 10 {
			if ctx.Err() != nil || !s.purgePrivateReceipt(ctx, purge) {
				break
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

func (s *Service) purgePrivateReceipt(ctx context.Context, purge func(context.Context, string) error) bool {
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	now := s.now()
	key, lease, err := s.db.ClaimPrivateReceiptPurge(ctx, now, now.Add(10*time.Minute))
	if errors.Is(err, store.ErrNotFound) {
		return false
	}
	if err != nil {
		s.log.ErrorContext(ctx, "claim private receipt cleanup")
		return false
	}
	if err := purge(ctx, key); err != nil {
		// The lease schedules a retry. Storage errors can contain the original filename.
		s.log.WarnContext(ctx, "private receipt cleanup pending")
		return true
	}
	if err := s.db.FinishPrivateReceiptPurge(ctx, key, lease, s.now()); err != nil {
		s.log.ErrorContext(ctx, "confirm private receipt cleanup")
	}
	return true
}
