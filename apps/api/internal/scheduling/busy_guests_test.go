package scheduling

import (
	"context"
	"slices"
	"testing"
	"time"

	"helvetly.com/api/internal/store"
)

// guestCalendar answers one imported event per host, its details (colour and guests) only when details is asked for,
// as calsync does for a viewer who may see them.
type guestCalendar struct {
	zoomCalendar
	guests []store.BusyGuest
}

func (c *guestCalendar) BusyFor(_ context.Context, _ store.Q, _, _ string, hosts []string, from, _ time.Time,
	details bool) ([]store.BusyBlock, error) {
	var out []store.BusyBlock
	for _, h := range hosts {
		b := store.BusyBlock{UserID: h, StartsAt: from.Add(time.Hour), EndsAt: from.Add(2 * time.Hour), Color: "#9fe1e7",
			CalendarName: "anna@gmail.test", Provider: "google"}
		if details {
			b.Details = &store.BusyDetails{Title: "DDC online Tarun", Color: "#f4511e", Guests: c.guests}
		}
		out = append(out, b)
	}
	return out, nil
}

// TestBusyGuestClients: an imported event's guests link to the workspace's clients by address (any case): a client's
// own email, a contact's or a participant's (named), archived ones marked; never the calendar's own account, a member's
// address, another workspace's client, or for a viewer who may not read clients.
func TestBusyGuestClients(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	tarun := e.client(b, "Tarun.Buxani@Example.test")
	company, lorenzo, _, _ := e.company(b)
	archived := e.client(b, "old@example.test")
	e.exec(`UPDATE clients SET archived_at = now() WHERE id = $1`, archived)
	e.client(b, "anna@gmail.test")               // the calendar's own account, also a client's address
	member := e.join(b.workspace, "member", nil) // a member's own address, also a client's
	var memberEmail string
	if err := e.db.QueryRow(context.Background(), `SELECT email FROM users WHERE id = $1`, member.user).Scan(&memberEmail); err != nil {
		t.Fatal(err)
	}
	e.client(b, memberEmail)
	foreign := e.workspace()
	e.client(foreign, "stranger@example.test")
	cal := &guestCalendar{guests: []store.BusyGuest{
		{Email: "renata@example.test", Name: "Renata Giannini", Response: "accepted", Organizer: true},
		{Email: "tarun.buxani@example.test", Name: "Tarun Buxani", Response: "accepted"},
		{Email: "lorenzo@eurochem.example", Response: "tentative"},
		{Email: "oliver@eurochem.example", Response: "needs_action"},
		{Email: "old@example.test", Response: "declined"},
		{Email: "anna@gmail.test", Response: "accepted", Self: true},
		{Email: memberEmail, Response: "accepted"},
		{Email: "stranger@example.test", Response: "accepted"},
	}}
	e.svc.SetCalendar(cal)

	busy := func(viewer *browser) BusyBlock {
		t.Helper()
		var out struct{ Data []BusyBlock }
		e.do(viewer, "GET", "/api/v1/scheduling/busy?from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z&host="+b.user, nil, 200, &out)
		if len(out.Data) != 1 || out.Data[0].Details == nil {
			t.Fatalf("busy %+v", out.Data)
		}
		return out.Data[0]
	}
	got := busy(b)
	if got.Color == nil || *got.Color != "#9fe1e7" || got.Details.Color != "#f4511e" || len(got.Details.Guests) != len(cal.guests) {
		t.Fatalf("event %+v", got)
	}
	clientOf := map[string]*GuestClient{}
	for _, g := range got.Details.Guests {
		clientOf[g.Email] = g.Client
	}
	for _, c := range []struct {
		email, client string
		archived      bool
		participant   string
	}{
		{"renata@example.test", "", false, ""},
		{"tarun.buxani@example.test", tarun, false, ""},
		{"lorenzo@eurochem.example", company, false, lorenzo},
		{"oliver@eurochem.example", company, false, ""}, // a contact, not a participant
		{"old@example.test", archived, true, ""},
		{"anna@gmail.test", "", false, ""},
		{memberEmail, "", false, ""},
		{"stranger@example.test", "", false, ""},
	} {
		g := clientOf[c.email]
		switch {
		case c.client == "" && g != nil:
			t.Errorf("%s linked to %+v", c.email, g)
		case c.client == "":
		case g == nil || g.ID != c.client || g.Archived != c.archived:
			t.Errorf("%s: %+v, want %s", c.email, g, c.client)
		case c.participant == "" && g.Participant != nil, c.participant != "" && (g.Participant == nil || g.Participant.ID != c.participant):
			t.Errorf("%s participant %+v", c.email, g.Participant)
		}
	}

	// a member who may not read clients sees the guests but no client
	reader := e.join(b.workspace, "member", []string{"read:scheduling"})
	got = busy(reader)
	if len(got.Details.Guests) != len(cal.guests) || slices.ContainsFunc(got.Details.Guests, func(g BusyGuest) bool { return g.Client != nil }) {
		t.Fatalf("a member without clients sees %+v", got.Details.Guests)
	}
}
