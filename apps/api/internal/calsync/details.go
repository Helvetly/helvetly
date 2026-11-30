package calsync

import (
	"context"
	"encoding/json"
	"html"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"helvetly.com/api/internal/store"
)

// An imported event's details (title, location, description, link) are stored sealed per event and shown to the
// calendar's own member, and to the workspace's other members only for a calendar its member shares
// (calendar_sources.share_details). Never in the export, an API token's or Heidi's answer, the audit log or logs.

const (
	maxTitle       = 200
	maxLocation    = 300
	maxDescription = 2000
)

var (
	breakTags  = regexp.MustCompile(`(?i)<br\s*/?>|</p>|</div>|</li>`)
	anyTag     = regexp.MustCompile(`<[^>]*>`)
	blankLines = regexp.MustCompile(`\n{3,}`)
)

// cleanDetails makes a provider's event fields safe to keep and show: plain text (Google's description may be
// HTML), trimmed, capped, and the link only an https URL.
func cleanDetails(d store.BusyDetails) store.BusyDetails {
	d.Title = capped(oneLine(d.Title), maxTitle)
	d.Location = capped(oneLine(d.Location), maxLocation)
	d.Description = capped(plainText(d.Description), maxDescription)
	if !strings.HasPrefix(d.URL, "https://") || len(d.URL) > 2000 {
		d.URL = ""
	}
	return d
}

func oneLine(s string) string { return strings.Join(strings.Fields(s), " ") }

func plainText(s string) string {
	s = html.UnescapeString(anyTag.ReplaceAllString(breakTags.ReplaceAllString(s, "\n"), ""))
	lines := strings.Split(strings.ReplaceAll(s, "\r\n", "\n"), "\n")
	for i, l := range lines {
		lines[i] = strings.TrimSpace(l)
	}
	return strings.TrimSpace(blankLines.ReplaceAllString(strings.Join(lines, "\n"), "\n\n"))
}

func capped(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return strings.TrimSpace(string([]rune(s)[:n-1])) + "…"
}

// detailsField binds sealed details to their event, so a copied value opens for no other row.
func detailsField(externalID string) string { return "event details|" + externalID }

func (s sealer) sealDetails(workspaceID, connectionID, externalID string, d store.BusyDetails) ([]byte, error) {
	if d == (store.BusyDetails{}) {
		return nil, nil
	}
	raw, err := json.Marshal(d)
	if err != nil {
		return nil, err
	}
	return s.seal(workspaceID, connectionID, detailsField(externalID), string(raw))
}

func (s sealer) openDetails(workspaceID string, b store.BusyBlock) (*store.BusyDetails, error) {
	if b.Sealed == nil {
		return nil, nil
	}
	plain, err := s.open(workspaceID, b.ConnectionID, detailsField(b.ExternalID), b.Sealed)
	if err != nil {
		return nil, err
	}
	var d store.BusyDetails
	return &d, json.Unmarshal([]byte(plain), &d)
}

// mayView reports whether viewer may see a block's details: its own member always, others when the calendar is shared.
func mayView(viewerID string, b store.BusyBlock) bool { return b.UserID == viewerID || b.Shared }

// BusyFor is the hosts' busy blocks overlapping [from, to) as viewerID may see them: details opened (and sealed
// bytes dropped) only for a block mayView allows, and only when details is true (a person's own session).
func (s *Service) BusyFor(ctx context.Context, q store.Q, workspaceID, viewerID string, hostIDs []string, from, to time.Time,
	details bool) ([]store.BusyBlock, error) {
	list, err := q.CalendarBusy(ctx, workspaceID, hostIDs, from, to)
	if err != nil {
		return nil, err
	}
	for i, b := range list {
		list[i].Sealed = nil
		if !details || !mayView(viewerID, b) {
			continue
		}
		d, err := s.seal.openDetails(workspaceID, b)
		if err != nil { // a row sealed under another key: busy only
			s.log.WarnContext(ctx, "calendar event details not opened", "connection", b.ConnectionID, "error", err)
			continue
		}
		list[i].Details = d
	}
	return list, nil
}
