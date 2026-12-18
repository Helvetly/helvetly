package scheduling

import (
	"context"
	"testing"
	"time"

	"helvetly.com/api/internal/recur"
	"helvetly.com/api/internal/store"
)

func TestMatchClient(t *testing.T) {
	cands := []store.NameCandidate{
		{ClientID: "fatima", ClientName: "Fatima Umer"},
		{ClientID: "kim", ClientName: "Kim Lee"},
		{ClientID: "meier", ClientName: "Anna Meier"},
		{ClientID: "keller", ClientName: "Anna Keller"},
		{ClientID: "euro", ClientName: "Eurochem SA", IsCompany: true},
		{ClientID: "euro", ClientName: "Eurochem SA", ParticipantID: "lorenzo", ParticipantName: "Lorenzo Rossi", IsCompany: true},
		{ClientID: "online", ClientName: "Online Solutions GmbH", IsCompany: true},
	}
	emails := map[string]store.GuestClient{
		"kim@lee.test": {ClientID: "kim", ClientName: "Kim Lee"},
		"old@x.test":   {ClientID: "meier", ClientName: "Anna Meier", Archived: true},
	}
	m := newMatcher(cands, emails)
	tests := []struct {
		name, title      string
		guests           []store.BusyGuest
		client, particip string
		by               string
	}{
		{"first name only, unique", "DDC online Fatima", nil, "fatima", "", "name"},
		{"full name with accents and case", "Fátima UMER – Deutsch B1", nil, "fatima", "", "name"},
		{"a first name two clients share", "Anna B1 lesson", nil, "", "", ""},
		{"the full name settles it", "Anna Keller B1", nil, "keller", "", "name"},
		{"a company in full", "Online Solutions GmbH weekly", nil, "online", "", "name"},
		{"a word of a company's name is no match", "online call", nil, "", "", ""},
		{"a participant's first name names the company", "Lorenzo Italian", nil, "euro", "lorenzo", "name"},
		{"a guest's address wins over the title", "Yoga", []store.BusyGuest{{Email: "kim@lee.test"}}, "kim", "", "email"},
		{"the calendar's own address is no guest", "Yoga", []store.BusyGuest{{Email: "kim@lee.test", Self: true}}, "", "", ""},
		{"an archived client's address is no match", "Yoga", []store.BusyGuest{{Email: "old@x.test"}}, "", "", ""},
		{"nothing", "Team meeting", nil, "", "", ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, ok := m.match(store.BusyDetails{Title: tc.title, Guests: tc.guests})
			if tc.client == "" {
				if ok {
					t.Fatalf("matched %+v", got)
				}
				return
			}
			if !ok || got.ClientID != tc.client || got.ParticipantID != tc.particip || got.By != tc.by {
				t.Fatalf("got %+v %v, want %s/%s by %s", got, ok, tc.client, tc.particip, tc.by)
			}
		})
	}
}

func TestWeeklyRule(t *testing.T) {
	zone, _ := time.LoadLocation("Europe/Zurich")
	horizon := fixedNow.AddDate(0, 0, horizonDays)
	at := func(days ...int) []store.BusyBlock {
		var out []store.BusyBlock
		for _, d := range days {
			s := time.Date(2026, 11, 17+d, 10, 0, 0, 0, zone) // Tuesdays from 17 November, across no DST change
			out = append(out, store.BusyBlock{StartsAt: s.UTC(), EndsAt: s.Add(50 * time.Minute).UTC()})
		}
		return out
	}
	weekly := func(n int) []int {
		var out []int
		for i := range n {
			out = append(out, 7*i)
		}
		return out
	}
	last := func(days ...int) []store.BusyBlock {
		b := at(days...)
		b[len(b)-1].EndsAt = b[len(b)-1].EndsAt.Add(10 * time.Minute)
		return b
	}
	open := at(weekly(57)...) // into the last weeks of the horizon: goes on
	tests := []struct {
		name     string
		blocks   []store.BusyBlock
		interval int
		until    string
	}{
		{"weekly, ending", at(0, 7, 14, 21), 1, "2026-12-08"},
		{"every two weeks", at(0, 14, 28), 2, "2026-12-15"},
		{"weekly, past the horizon", open, 1, ""},
		{"a skipped week", at(0, 7, 21), 0, ""},
		{"another weekday", at(0, 7, 15), 0, ""},
		{"another length", last(0, 7, 14), 0, ""},
		{"one event", at(0), 0, ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			r := weeklyRule(tc.blocks, zone, horizon)
			switch {
			case tc.interval == 0 && r != nil:
				t.Fatalf("rule %+v", r)
			case tc.interval == 0:
			case r == nil || r.Freq != recur.Weekly || r.Interval != tc.interval || r.ByDay[0] != time.Tuesday:
				t.Fatalf("rule %+v", r)
			case tc.until == "" && r.Until != nil, tc.until != "" && (r.Until == nil || r.Until.String() != tc.until):
				t.Fatalf("until %+v, want %q", r.Until, tc.until)
			}
		})
	}
}

// linkCalendar answers the stored busy blocks with details from a map, the viewer's own only, as calsync opens them.
type linkCalendar struct {
	zoomCalendar
	details map[string]store.BusyDetails
}

func (c *linkCalendar) BusyFor(ctx context.Context, q store.Q, ws, viewer string, hosts []string, from, to time.Time,
	details bool) ([]store.BusyBlock, error) {
	list, err := q.CalendarBusy(ctx, ws, hosts, from, to)
	for i, b := range list {
		if d, ok := c.details[b.ExternalID]; ok && details && b.UserID == viewer {
			list[i].Details = &d
		}
	}
	return list, err
}

// TestLinkCalendarEvents: the member's own imported events that look like a client's sessions are suggested; linking
// a weekly provider series makes one Helvetly series adopting each instance (no push, no email, counted once), an
// irregular one a session per event, a single event one session; dismissed ones are not suggested again; nobody else
// sees or links them.
func TestLinkCalendarEvents(t *testing.T) {
	e := newEnv(t)
	h := &heard{}
	e.svc.SetNotifier(h)
	b := e.workspace()
	ctx := context.Background()
	fatima, kim := namedClient(e, b, "Fatima Umer", "fatima@umer.test"), namedClient(e, b, "Kim Lee", "kim@lee.test")
	e.exec(`INSERT INTO calendar_connections (id, workspace_id, user_id, provider, account_email, external_account_id, created_at,
		updated_at) VALUES ('cco_1', $1, $2, 'google', 'anna@gmail.test', 'sub1', now(), now())`, b.workspace, b.user)
	cal := &linkCalendar{details: map[string]store.BusyDetails{}}
	e.svc.SetCalendar(cal)
	zone, _ := time.LoadLocation("Europe/Zurich")
	add := func(id, series, title string, start time.Time, guests ...store.BusyGuest) {
		t.Helper()
		var s any
		if series != "" {
			s = "primary|" + series
		}
		e.exec(`INSERT INTO calendar_busy (connection_id, external_id, workspace_id, user_id, starts_at, ends_at, series_id)
			VALUES ('cco_1', $1, $2, $3, $4, $5, $6)`, "primary|"+id, b.workspace, b.user, start, start.Add(50*time.Minute), s)
		cal.details["primary|"+id] = store.BusyDetails{Title: title, Guests: guests}
	}
	place := func(id, location, description string) {
		d := cal.details["primary|"+id]
		d.Location, d.Description = location, description
		cal.details["primary|"+id] = d
	}
	for i := range 4 { // Tuesdays 10:00
		add("ddc"+string(rune('0'+i)), "ddc", "DDC online Fatima", time.Date(2026, 11, 17+7*i, 10, 0, 0, 0, zone))
	}
	for i, d := range []int{18, 20, 27} { // irregular
		add("yoga"+string(rune('0'+i)), "yoga", "Yoga", time.Date(2026, 11, d, 8, 0, 0, 0, zone), store.BusyGuest{Email: "kim@lee.test"})
	}
	add("coffee", "", "Coffee", time.Date(2026, 11, 19, 15, 0, 0, 0, zone))
	for i := range 4 { // the member's own office as the location, the client meets on Zoom
		place("ddc"+string(rune('0'+i)), "Lüssiweg 2B, 6300 Zug", "Join Zoom Meeting\nhttps://us02web.zoom.us/j/8123?pwd=abc.")
	}
	place("coffee", "Café Nord, Zürich", "")

	type matches struct{ Data []CalendarMatch }
	var got matches
	e.do(b, "GET", "/api/v1/scheduling/calendar-matches", nil, 200, &got)
	if len(got.Data) != 2 || got.Data[0].Client.ID != fatima || !got.Data[0].Recurring || got.Data[0].Count != 4 ||
		got.Data[0].Repeats == nil || got.Data[0].Repeats.ByDay[0] != "TU" || got.Data[1].Client.ID != kim || got.Data[1].Repeats != nil {
		t.Fatalf("matches %+v", got.Data)
	}
	e.do(b, "GET", "/api/v1/scheduling/calendar-matches?client_id="+kim, nil, 200, &got)
	if len(got.Data) != 1 || got.Data[0].Key != "s:cco_1:primary|yoga" {
		t.Fatalf("kim's %+v", got.Data)
	}

	// the busy view offers each own event, with the client it looks like
	var busy struct{ Data []BusyBlock }
	e.do(b, "GET", "/api/v1/scheduling/busy?from=2026-11-17T00:00:00Z&to=2026-11-18T00:00:00Z&host="+b.user, nil, 200, &busy)
	if len(busy.Data) != 1 || busy.Data[0].Link == nil || busy.Data[0].Link.SeriesKey == nil || busy.Data[0].Link.SeriesCount != 4 ||
		busy.Data[0].Link.SuggestedClient == nil || busy.Data[0].Link.SuggestedClient.ID != fatima {
		t.Fatalf("busy %+v", busy.Data)
	}

	// nobody else: another member, or one who may not read clients
	other := e.join(b.workspace, "member", nil)
	e.do(other, "POST", "/api/v1/scheduling/calendar-links", map[string]any{"key": "s:cco_1:primary|ddc", "client_id": fatima}, 404, nil)
	e.do(other, "POST", "/api/v1/scheduling/calendar-matches/dismiss", map[string]any{"key": "s:cco_1:primary|ddc"}, 404, nil)
	e.do(other, "GET", "/api/v1/scheduling/calendar-matches", nil, 200, &got)
	if len(got.Data) != 0 {
		t.Fatalf("another member sees %+v", got.Data)
	}
	e.do(e.join(b.workspace, "member", []string{"read:scheduling", "write:scheduling"}), "GET", "/api/v1/scheduling/calendar-matches", nil, 404, nil)

	// the weekly series: one series adopting the four events
	var res struct{ Data LinkResult }
	e.do(b, "POST", "/api/v1/scheduling/calendar-links", map[string]any{"key": "s:cco_1:primary|ddc", "client_id": fatima}, 201, &res)
	if !res.Data.AsSeries || res.Data.Sessions != 4 {
		t.Fatalf("linked %+v", res.Data)
	}
	var ev struct{ Data Event }
	e.do(b, "GET", "/api/v1/scheduling/events/"+res.Data.EventID, nil, 200, &ev)
	if ev.Data.Title != "DDC online Fatima" || ev.Data.Recurrence == nil || ev.Data.Mode != "online" || ev.Data.Location != nil ||
		ev.Data.Meeting == nil || ev.Data.Meeting.Provider != "manual" || ev.Data.Meeting.URL == nil ||
		*ev.Data.Meeting.URL != "https://us02web.zoom.us/j/8123?pwd=abc" {
		t.Fatalf("event %+v", ev.Data)
	}
	count := func(sql string, args ...any) int {
		t.Helper()
		var n int
		if err := e.db.QueryRow(ctx, sql, args...).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if n := count(`SELECT count(*) FROM calendar_event_links l JOIN scheduling_occurrences o ON o.id = l.occurrence_id
		WHERE o.event_id = $1 AND l.adopted AND l.pushed_sequence = o.sequence AND l.external_id LIKE 'primary|ddc%'`, res.Data.EventID); n != 4 {
		t.Fatalf("%d adopted links", n)
	}
	if n := count(`SELECT count(*) FROM calendar_busy WHERE external_id LIKE 'primary|ddc%'`); n != 0 {
		t.Fatalf("%d busy blocks left", n)
	}
	if n := count(`SELECT count(*) FROM calendar_adopted_series WHERE series_id = 'primary|ddc' AND event_id = $1`, res.Data.EventID); n != 1 {
		t.Fatal("series not adopted")
	}
	if n := count(`SELECT count(*) FROM usage_events WHERE workspace_id = $1 AND operation = $2`, b.workspace,
		"event.create:"+res.Data.EventID); n != 1 {
		t.Fatalf("counted %d", n)
	}
	if n := count(`SELECT count(*) FROM financial_events WHERE workspace_id = $1 AND kind = 'scheduling.calendar_event_linked'`,
		b.workspace); n != 1 {
		t.Fatalf("audited %d", n)
	}
	if len(cal.queued) != 0 || len(h.cs) != 0 {
		t.Fatalf("pushed %v or told %+v", cal.queued, h.cs)
	}
	e.do(b, "POST", "/api/v1/scheduling/calendar-links", map[string]any{"key": "s:cco_1:primary|ddc", "client_id": fatima}, 404, nil)

	// the irregular one: a session per event
	e.do(b, "POST", "/api/v1/scheduling/calendar-links", map[string]any{"key": "s:cco_1:primary|yoga", "client_id": kim}, 201, &res)
	if res.Data.AsSeries || res.Data.Sessions != 3 {
		t.Fatalf("irregular %+v", res.Data)
	}
	if n := count(`SELECT count(DISTINCT o.event_id) FROM calendar_event_links l JOIN scheduling_occurrences o ON o.id = l.occurrence_id
		WHERE l.external_id LIKE 'primary|yoga%'`); n != 3 {
		t.Fatalf("%d events", n)
	}

	// a single, unmatched event: answered by its key, dismissed, still linkable
	e.do(b, "GET", "/api/v1/scheduling/calendar-matches?key=e:cco_1:primary|coffee", nil, 200, &got)
	if len(got.Data) != 1 || got.Data[0].Client != nil || got.Data[0].Recurring {
		t.Fatalf("coffee %+v", got.Data)
	}
	e.do(b, "POST", "/api/v1/scheduling/calendar-matches/dismiss", map[string]any{"key": "e:cco_1:primary|coffee"}, 204, nil)
	e.do(b, "POST", "/api/v1/scheduling/calendar-links", map[string]any{"key": "e:cco_1:primary|coffee", "client_id": "cli_nope"}, 422, nil)
	e.do(b, "POST", "/api/v1/scheduling/calendar-links", map[string]any{"key": "e:cco_1:primary|coffee", "client_id": fatima}, 201, &res)
	if res.Data.AsSeries || res.Data.Sessions != 1 {
		t.Fatalf("single %+v", res.Data)
	}
	e.do(b, "GET", "/api/v1/scheduling/events/"+res.Data.EventID, nil, 200, &ev)
	if ev.Data.Mode != "live" || ev.Data.Location == nil || *ev.Data.Location != "Café Nord, Zürich" || ev.Data.Meeting != nil {
		t.Fatalf("coffee event %+v", ev.Data)
	}
}

func TestMeetingLink(t *testing.T) {
	for _, c := range []struct {
		name string
		d    store.BusyDetails
		want string
	}{
		{"provider's own", store.BusyDetails{Meeting: "https://meet.google.com/abc", Location: "Office"}, "https://meet.google.com/abc"},
		{"link as location", store.BusyDetails{Location: "https://example.com/room/1"}, "https://example.com/room/1"},
		{"zoom in description", store.BusyDetails{Location: "Lüssiweg 2B, 6300 Zug", Description: "See https://helvetly.com and join https://zoom.us/j/1, thanks"}, "https://zoom.us/j/1"},
		{"teams in description", store.BusyDetails{Description: "(https://teams.microsoft.com/l/meetup-join/x)"}, "https://teams.microsoft.com/l/meetup-join/x"},
		{"other links only", store.BusyDetails{Location: "Bahnhofstrasse 1", Description: "Agenda: https://docs.example.com/a"}, ""},
		{"look-alike host", store.BusyDetails{Description: "https://notzoom.us/j/1"}, ""},
		{"address only", store.BusyDetails{Location: "Bahnhofstrasse 1"}, ""},
	} {
		if got := meetingLink(c.d); got != c.want {
			t.Errorf("%s: %q, want %q", c.name, got, c.want)
		}
	}
}

func TestDismissedMatches(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	fatima := namedClient(e, b, "Fatima Umer", "")
	e.exec(`INSERT INTO calendar_connections (id, workspace_id, user_id, provider, account_email, external_account_id, created_at,
		updated_at) VALUES ('cco_2', $1, $2, 'microsoft', 'a@outlook.test', 'sub2', now(), now())`, b.workspace, b.user)
	cal := &linkCalendar{details: map[string]store.BusyDetails{"cal|one": {Title: "Fatima"}}}
	e.svc.SetCalendar(cal)
	e.exec(`INSERT INTO calendar_busy (connection_id, external_id, workspace_id, user_id, starts_at, ends_at)
		VALUES ('cco_2', 'cal|one', $1, $2, '2026-11-20T09:00:00Z', '2026-11-20T10:00:00Z')`, b.workspace, b.user)
	var got struct{ Data []CalendarMatch }
	e.do(b, "GET", "/api/v1/scheduling/calendar-matches?client_id="+fatima, nil, 200, &got)
	if len(got.Data) != 1 {
		t.Fatalf("matches %+v", got.Data)
	}
	e.do(b, "POST", "/api/v1/scheduling/calendar-matches/dismiss", map[string]any{"key": got.Data[0].Key}, 204, nil)
	e.do(b, "POST", "/api/v1/scheduling/calendar-matches/dismiss", map[string]any{"key": got.Data[0].Key}, 204, nil) // again: fine
	e.do(b, "GET", "/api/v1/scheduling/calendar-matches?client_id="+fatima, nil, 200, &got)
	if len(got.Data) != 0 {
		t.Fatalf("dismissed one suggested again: %+v", got.Data)
	}
	var busy struct{ Data []BusyBlock }
	e.do(b, "GET", "/api/v1/scheduling/busy?from=2026-11-20T00:00:00Z&to=2026-11-21T00:00:00Z&host="+b.user, nil, 200, &busy)
	if len(busy.Data) != 1 || busy.Data[0].Link == nil || busy.Data[0].Link.SuggestedClient != nil {
		t.Fatalf("busy %+v", busy.Data)
	}
	e.do(b, "POST", "/api/v1/scheduling/calendar-matches/dismiss", map[string]any{"key": "nonsense"}, 422, nil)
}

// namedClient makes a person client with a name and an optional email.
func namedClient(e *env, b *browser, name, email string) string {
	e.t.Helper()
	id := "cli_" + name[:3] + b.workspace[len(b.workspace)-6:]
	fields := map[string]any{"name": name}
	if email != "" {
		fields["email"] = email
	}
	if err := e.st.CreateClient(context.Background(), b.workspace, id, fields, fixedNow); err != nil {
		e.t.Fatal(err)
	}
	return id
}
