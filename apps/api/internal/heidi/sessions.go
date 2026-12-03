package heidi

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/scheduling"
	"helvetly.com/api/internal/store"
)

// Sessions is what Heidi reads of internal/scheduling: occurrences resolved as the API answers them.
type Sessions interface {
	Sessions(ctx context.Context, q store.Q, workspaceID string, f store.SchedOccurrenceFilter) ([]scheduling.Occurrence, error)
}

// SetSessions is startup wiring (Scheduling).
func (s *Service) SetSessions(x Sessions) { s.sessions = x }

// The Scheduling questions Heidi answers itself (scheduling-contract.md, "Public API, MCP, Heidi").
const (
	askToday = "today" // what's on my schedule today
	askNext  = "next"  // when is the next session with <client>
	askLate  = "late"  // who cancelled late this month
	askLeft  = "left"  // sessions left in <client>'s package
)

var openSessions = []string{store.SchedRequested, store.SchedScheduled, store.SchedRescheduled}

// clientsNamed is up to five live clients matching the name.
func (s *Service) clientsNamed(ctx context.Context, q store.Q, sess store.Session, name string) ([]store.Client, error) {
	list, _, err := q.ListClients(ctx, sess.Workspace.ID, store.ClientFilter{Search: name, Sort: "-created_at"}, 5, 0)
	return list, err
}

func (s *Service) sessionTurn(lead, status string, list []scheduling.Occurrence, zone *time.Location) turn {
	out := turn{memoryTopic: "list_sessions", Text: lead, Statuses: []string{status}}
	for i, o := range list {
		if i == maxRecords {
			out.Text += fmt.Sprintf(" Here are the first %d; open Scheduling for the rest.", maxRecords)
			break
		}
		out.Records = append(out.Records, sessionRecord(o, zone))
	}
	if len(list) == 1 {
		out.Actions = []Action{{ID: "open_session", OccurrenceID: list[0].ID, Label: "Open session"}}
	}
	return out
}

// when is "Tue 1 Dec 2026, 09:00" in the zone.
func when(t time.Time, zone *time.Location) string { return t.In(zone).Format("Mon 2 Jan 2006, 15:04") }

func sessionRecord(o scheduling.Occurrence, zone *time.Location) Record {
	host := ""
	if o.Host != nil {
		host = o.Host.Name
	}
	return Record{Kind: "session", ID: o.ID, Title: o.Title, Status: o.Status,
		Detail: joinDetail(when(o.StartsAt, zone), o.Client.Name, host)}
}
