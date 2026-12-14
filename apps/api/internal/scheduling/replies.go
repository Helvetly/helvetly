package scheduling

import (
	"context"
	"crypto/hkdf"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"slices"
	"strings"

	"helvetly.com/api/internal/ical"
	"helvetly.com/api/internal/store"
)

// Clients answer an invitation in their calendar (accept, decline, maybe): its ORGANIZER is reply+<token>@<inbound
// domain>, the token naming the workspace unguessably, and the answer comes back by email (internal/inbound).

const replyTag = 16 // hex characters of the token's HMAC

// SetReplies is startup wiring: invitations ask for an answer, sent to reply addresses on domain ("" = off).
func (s *Service) SetReplies(domain string) { s.replyDomain = strings.ToLower(domain) }

// ReplyAddress is the workspace's calendar-reply address, "" when replies are off.
func (s *Service) ReplyAddress(workspaceID string) string {
	if s.replyDomain == "" || len(s.replyKey) == 0 {
		return ""
	}
	return "reply+" + workspaceID + "." + s.replyMAC(workspaceID) + "@" + s.replyDomain
}

// ReplyWorkspace is the workspace a reply address names; false for anything not one of ours or with a wrong tag.
func (s *Service) ReplyWorkspace(addr string) (string, bool) {
	local, domain, ok := strings.Cut(strings.ToLower(strings.TrimSpace(addr)), "@")
	if !ok || s.replyDomain == "" || len(s.replyKey) == 0 || domain != s.replyDomain {
		return "", false
	}
	token, ok := strings.CutPrefix(local, "reply+")
	if !ok {
		return "", false
	}
	id, tag, ok := strings.Cut(token, ".")
	if !ok || id == "" || !hmac.Equal([]byte(tag), []byte(s.replyMAC(id))) {
		return "", false
	}
	return id, true
}

func (s *Service) replyMAC(workspaceID string) string {
	m := hmac.New(sha256.New, s.replyKey)
	m.Write([]byte(workspaceID))
	return hex.EncodeToString(m.Sum(nil))[:replyTag]
}

func replyKey(secret []byte) []byte {
	if len(secret) < 32 {
		return nil
	}
	key, err := hkdf.Key(sha256.New, secret, nil, "helvetly scheduling calendar replies", 32)
	if err != nil {
		return nil
	}
	return key
}

// ApplyReply records a client's answer from their calendar on the sessions it names in the workspace: a one-off's,
// a series' occurrence (RECURRENCE-ID) or, without one, the series' open future sessions. It counts only from the
// client's own address or their participant's, on open sessions that have not started. A decline asks to cancel as
// the portal does (lateness from the policy, the host approves unless an on-time cancel is approved by itself), a
// maybe tells the host, an accept is only recorded. applied is false for an answer that names nothing of ours.
func (s *Service) ApplyReply(ctx context.Context, workspaceID string, r ical.Reply) (applied bool, err error) {
	id, ok := strings.CutSuffix(strings.ToLower(r.UID), "@"+s.uidHost)
	if !ok || id == "" {
		return false, nil
	}
	answer := strings.ToLower(string(r.PartStat))
	var cs changes
	err = s.db.Tx(ctx, func(q store.Q) error {
		cs = nil
		ws, err := q.AdmissionWorkspace(ctx, workspaceID)
		if err != nil {
			return ignoreNotFound(err)
		}
		if q.RequireFeature(ctx, ws.ID, store.FeatureScheduling) != nil {
			return nil
		}
		e, targets, err := s.replyTargets(ctx, q, ws.ID, id, r)
		if err != nil || len(targets) == 0 {
			return ignoreNotFound(err)
		}
		client, err := q.Client(ctx, ws.ID, e.ClientID)
		if err != nil {
			return ignoreNotFound(err)
		}
		if !clientAddress(client, e, r.Attendee) {
			return nil
		}
		ids := make([]string, len(targets))
		for i, o := range targets {
			ids[i] = o.ID
		}
		if err := q.SetSchedClientReply(ctx, ws.ID, ids, answer, strings.ToLower(r.Attendee), s.now()); err != nil {
			return err
		}
		applied = true
		var asked []string
		switch r.PartStat {
		case ical.Declined:
			if asked, err = s.declineFromCalendar(ctx, q, ws, e, targets, r, &cs); err != nil {
				return err
			}
		case ical.Tentative:
			asked = ids
		}
		if len(asked) > 0 {
			cs.add(Change{Kind: ChangeClientReplied, WorkspaceID: ws.ID, EventID: e.ID, OccurrenceIDs: asked, Reply: answer,
				CancelReason: r.Comment})
		}
		return s.audit(ctx, q, ws.ID, nil, "scheduling.calendar_replied", e.ID, map[string]any{"occurrence_ids": ids,
			"sessions": len(ids), "answer": answer, "by": "client", "via": "calendar_reply"})
	})
	if err != nil {
		return false, err
	}
	s.tell(ctx, cs)
	return applied, nil
}

// replyTargets locks the sessions a reply names: open, not started, in a stable order.
func (s *Service) replyTargets(ctx context.Context, q store.Q, workspaceID, id string, r ical.Reply) (store.SchedEvent, []store.SchedOccurrence, error) {
	var e store.SchedEvent
	var occs []store.SchedOccurrence
	switch {
	case strings.HasPrefix(id, "soc_"):
		ev, o, err := lockOccurrence(ctx, q, workspaceID, id)
		if err != nil || ev.RRule != nil {
			return ev, nil, err
		}
		e, occs = ev, []store.SchedOccurrence{o}
	case strings.HasPrefix(id, "sev_"):
		ev, err := q.SchedEvent(ctx, workspaceID, id, false)
		if err != nil || ev.RRule == nil {
			return ev, nil, err
		}
		all, err := q.SchedOccurrences(ctx, workspaceID, store.SchedOccurrenceFilter{EventID: id})
		if err != nil {
			return ev, nil, err
		}
		at, one := r.RecurrenceAt(loadZone(ev.TimeZone))
		for _, o := range all {
			if one && !o.OriginalStart.Equal(at) || !isOpen(o.Status) {
				continue
			}
			if _, o, err = lockOccurrence(ctx, q, workspaceID, o.ID); err != nil {
				return ev, nil, err
			}
			occs = append(occs, o)
		}
		e = ev
	default:
		return e, nil, nil
	}
	out := slices.DeleteFunc(occs, func(o store.SchedOccurrence) bool { return !isOpen(o.Status) || !o.StartsAt.After(s.now()) })
	return e, out, nil
}

// clientAddress: the answer is the client's own (its email or billing email) or the session's participant's.
func clientAddress(c store.Client, e store.SchedEvent, addr string) bool {
	addr = strings.TrimSpace(addr)
	own := []*string{c.Email, c.BillingEmail}
	if p := c.Participant(e.ParticipantContactID); p != nil {
		own = append(own, p.Email)
	}
	return addr != "" && slices.ContainsFunc(own, func(a *string) bool { return a != nil && strings.EqualFold(strings.TrimSpace(*a), addr) })
}

// declineFromCalendar asks to cancel each session as the portal's cancel does (askCancel), unless it already has an
// open request; asked are the sessions asked about (cancelled at once or waiting for the host).
func (s *Service) declineFromCalendar(ctx context.Context, q store.Q, ws store.Workspace, e store.SchedEvent,
	targets []store.SchedOccurrence, r ical.Reply, cs *changes) ([]string, error) {
	set, err := q.SchedulingSettings(ctx, ws.ID)
	if err != nil {
		return nil, err
	}
	var asked, cancelled []string
	for i := range targets {
		o := &targets[i]
		if _, err := q.OpenSchedRequest(ctx, ws.ID, o.ID); err == nil {
			continue
		} else if !isNotFound(err) {
			return nil, err
		}
		req, err := s.askCancel(ctx, q, ws, set, e, o, e.ClientID, r.Attendee, nonEmpty(r.Comment), false)
		if err != nil {
			return nil, err
		}
		asked = append(asked, o.ID)
		if req.Status == "approved" {
			cancelled = append(cancelled, o.ID)
		}
	}
	if len(cancelled) > 0 {
		holidays, err := holidaySet(ctx, q, ws.ID)
		if err != nil {
			return nil, err
		}
		if err := s.endIfEmpty(ctx, q, e, holidays); err != nil {
			return nil, err
		}
		// The client hears that the sessions are cancelled; the host hears of the answer (ChangeClientReplied).
		cs.add(Change{Kind: ChangeCancelled, WorkspaceID: ws.ID, EventID: e.ID, OccurrenceIDs: cancelled, Notify: true, HostTold: true})
	}
	return asked, nil
}

func ignoreNotFound(err error) error {
	if isNotFound(err) {
		return nil
	}
	return err
}
