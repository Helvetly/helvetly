package calsync

import (
	"context"
	"errors"
	"strings"
	"time"

	"helvetly.com/api/internal/store"
)

// Importing: each due calendar is read incrementally (Google's syncToken, Microsoft's delta link; an expired one
// starts a full sync). Other events become busy blocks (start, end, id, and their details, colour and guests sealed: details.go); our
// own pushed events are watched for the host moving or deleting them.

const (
	importEvery = 30 * time.Second
	importLease = 2 * time.Minute
	importBatch = 50
	// pollEvery: the fallback when no change notification comes (lost, or no public webhook).
	pollEvery = 15 * time.Minute
	// retryImport: a failed sync is tried again after this.
	retryImport = 5 * time.Minute
)

// RunImport syncs due calendars every 30 s.
func (s *Service) RunImport(ctx context.Context) { every(ctx, importEvery, s.ImportTick) }

func (s *Service) ImportTick(ctx context.Context) {
	now := s.now()
	due, err := s.db.ClaimDueSources(ctx, now, now.Add(importLease), importBatch)
	if err != nil {
		s.log.ErrorContext(ctx, "calendar import claim failed", "error", err)
		return
	}
	for _, src := range due {
		if err := s.importSource(ctx, src); err != nil {
			s.log.WarnContext(ctx, "calendar import failed", "connection", src.ConnectionID, "error", err)
		}
	}
}

func (s *Service) importSource(ctx context.Context, src store.CalendarSource) error {
	c, err := s.db.CalendarConnectionByID(ctx, src.ConnectionID)
	if err != nil {
		return err
	}
	p := s.providers[c.Provider]
	retry := func(after time.Duration) error {
		return s.db.SaveSourceSync(ctx, c.ID, src.CalendarID, src.SyncToken, src.FullResync, s.now().Add(after))
	}
	if p == nil {
		return retry(pollEvery)
	}
	if ok, err := s.db.FeatureAllowed(ctx, c.WorkspaceID, store.FeatureCalendarSync); err != nil || !ok {
		return errors.Join(err, retry(pollEvery)) // paused while the plan lacks Scheduling
	}
	sess, err := s.session(ctx, c, true)
	if err != nil {
		if errors.Is(err, errAuth) {
			return s.markRevoked(ctx, c)
		}
		return errors.Join(err, retry(retryImport))
	}
	token := ""
	if src.SyncToken != nil && !src.FullResync {
		token = *src.SyncToken
	}
	got, err := p.changes(ctx, sess, src.CalendarID, token, s.now())
	if errors.Is(err, errSyncExpired) {
		token = ""
		got, err = p.changes(ctx, sess, src.CalendarID, "", s.now())
	}
	switch {
	case errors.Is(err, errAuth):
		return s.markRevoked(ctx, c)
	case errors.Is(err, errRateLimited):
		return retry(defaultPause)
	case err != nil:
		return errors.Join(err, retry(retryImport))
	}
	if err := s.apply(ctx, p, c, src.CalendarID, token == "", got.Items); err != nil {
		return errors.Join(err, retry(retryImport))
	}
	var next *string
	if got.Token != "" {
		next = &got.Token
	}
	if err := s.db.SaveSourceSync(ctx, c.ID, src.CalendarID, next, next == nil, s.now().Add(pollEvery)); err != nil {
		return err
	}
	return s.db.TouchCalendarSynced(ctx, c.ID, s.now())
}

// apply stores the busy blocks of one calendar's changes (all of them on a full sync, which replaces the calendar's
// blocks) and hands our moved or deleted events to their handlers.
func (s *Service) apply(ctx context.Context, p provider, c store.CalendarConnection, cal string, full bool, items []change) error {
	prefix := externalID(cal, "")
	var gone []string
	if full {
		var err error
		if gone, err = s.db.CalendarBusyIDs(ctx, c.ID, prefix); err != nil {
			return err
		}
	}
	now := s.now()
	var blocks []store.BusyBlock
	adopted := map[string]string{} // series → the Helvetly event that adopted it, "" for none: read once per sync
	for _, it := range items {
		key := prefix + it.ID
		link, err := s.db.CalendarLinkByExternal(ctx, c.ID, key)
		switch {
		case err == nil:
			if err := s.ours(ctx, p, c, link, it); err != nil {
				return err
			}
			continue
		case !errors.Is(err, store.ErrNotFound):
			return err
		}
		if it.Workspace == c.WorkspaceID && it.Occurrence != "" {
			continue // ours, pushed a moment ago and not linked yet
		}
		invited, err := s.invitation(ctx, c.WorkspaceID, it.ICalUID)
		if err != nil {
			return err
		}
		if invited { // the session shows in Helvetly already, never also as busy time
			gone = append(gone, key)
			continue
		}
		series := ""
		if it.Series != "" {
			series = externalID(cal, it.Series)
			linked, err := s.adoptInstance(ctx, c, adopted, series, key, it)
			if err != nil {
				return err
			}
			if linked {
				gone = append(gone, key) // its busy block, imported before the series was adopted
				continue
			}
		}
		if it.Removed || !it.Busy || it.End.Before(now.Add(-24*time.Hour)) || it.Start.After(now.Add(horizon)) {
			gone = append(gone, key)
			continue
		}
		sealed, err := s.seal.sealDetails(c.WorkspaceID, c.ID, key, cleanDetails(it.Details, c.AccountEmail))
		if err != nil {
			return err
		}
		blocks = append(blocks, store.BusyBlock{ExternalID: key, SeriesID: series, StartsAt: it.Start, EndsAt: it.End, Sealed: sealed})
	}
	return s.db.SaveCalendarBusy(ctx, c.ID, blocks, gone)
}

// invitation tells whether an event is the invitation we emailed for a session or series of this workspace, which
// the calendar added beside the event we pushed because the client's address reaches the member's own mailbox.
func (s *Service) invitation(ctx context.Context, workspaceID, uid string) (bool, error) {
	id, ok := strings.CutSuffix(uid, "@"+s.uidHost)
	var err error
	switch {
	case !ok:
		return false, nil
	case strings.HasPrefix(id, "soc_"):
		_, err = s.db.SchedOccurrence(ctx, workspaceID, id, false)
	case strings.HasPrefix(id, "sev_"):
		_, err = s.db.SchedEvent(ctx, workspaceID, id, false)
	default:
		return false, nil
	}
	if errors.Is(err, store.ErrNotFound) { // another business's session with the member as its client: busy time
		return false, nil
	}
	return err == nil, err
}

// adoptInstance links a new instance of a provider series that a Helvetly series adopted to that series' open session
// at the same time, for which no push made an event; false when there is none (the instance stays a busy block).
func (s *Service) adoptInstance(ctx context.Context, c store.CalendarConnection, adopted map[string]string, series, key string,
	it change) (bool, error) {
	eventID, known := adopted[series]
	if !known {
		var err error
		eventID, err = s.db.AdoptedSeriesEvent(ctx, c.ID, series)
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			return false, err
		}
		adopted[series] = eventID
	}
	if eventID == "" || it.Removed || it.Start.IsZero() {
		return false, nil
	}
	occs, err := s.db.SchedOccurrences(ctx, c.WorkspaceID, store.SchedOccurrenceFilter{EventID: eventID})
	if err != nil {
		return false, err
	}
	for _, o := range occs {
		if !isOpen(o.Status) || !o.StartsAt.Equal(it.Start) {
			continue
		}
		if _, err := s.db.CalendarLink(ctx, c.ID, o.ID); !errors.Is(err, store.ErrNotFound) {
			if err != nil {
				return false, err
			}
			continue
		}
		return true, s.db.SaveCalendarLink(ctx, store.CalendarLink{ConnectionID: c.ID, OccurrenceID: o.ID, ExternalID: key,
			PushedSequence: o.Sequence, Adopted: true})
	}
	return false, nil
}

// ours handles a change to an event we pushed: deleted outside → detached (the session stays); moved → the host's
// own reschedule of the session.
func (s *Service) ours(ctx context.Context, p provider, c store.CalendarConnection, link store.CalendarLink, it change) error {
	occ, err := s.db.SchedOccurrence(ctx, c.WorkspaceID, link.OccurrenceID, false)
	if err != nil {
		return err
	}
	if it.Removed {
		if link.State == "ok" && isOpen(occ.Status) {
			return s.detach(ctx, c, occ)
		}
		return nil
	}
	// A change of ours not pushed yet (sequence ahead of the push) shows the old time outside: the push wins.
	if !isOpen(occ.Status) || link.State != "ok" || link.PushedSequence != occ.Sequence || it.Start.IsZero() ||
		(it.Start.Equal(occ.StartsAt.Truncate(time.Second)) && it.End.Equal(occ.EndsAt.Truncate(time.Second))) {
		return nil
	}
	if s.mover == nil {
		s.log.WarnContext(ctx, "calendar move not applied: no scheduling service", "occurrence", occ.ID)
		return nil
	}
	if err := s.mover.MoveFromCalendar(ctx, c.WorkspaceID, occ.ID, it.Start, it.End, p.name()); err != nil {
		// a move Scheduling refuses (too long, closed meanwhile) is pushed back over by the next push
		s.log.WarnContext(ctx, "calendar move refused", "occurrence", occ.ID, "error", err)
		return s.db.EnqueueCalendarPush(ctx, c.WorkspaceID, []string{occ.ID}, s.now())
	}
	return nil
}
