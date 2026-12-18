package scheduling

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/permissions"
	"helvetly.com/api/internal/recur"
	"helvetly.com/api/internal/store"
)

// Linking calendar events: a member's own imported events (busy blocks with their sealed details) that look like a
// client's sessions are suggested, and linking one makes it a Helvetly session that adopts the provider's event (a
// series adopts every instance): no second event, no email to the client, its busy block gone. Session-only, and only
// ever the member's own calendars.

// linkKey names an event ("e:<connection>:<calendar>|<event>") or a provider series ("s:<connection>:<calendar>|<series>").
type linkKey struct {
	series   bool
	conn, id string
}

func parseLinkKey(k string) (linkKey, bool) {
	kind, rest, ok := strings.Cut(k, ":")
	conn, id, ok2 := strings.Cut(rest, ":")
	if !ok || !ok2 || conn == "" || id == "" || kind != "e" && kind != "s" {
		return linkKey{}, false
	}
	return linkKey{series: kind == "s", conn: conn, id: id}, true
}

func (k linkKey) String() string { return k.kind() + ":" + k.conn + ":" + k.id }

func (k linkKey) kind() string {
	if k.series {
		return "s"
	}
	return "e"
}

// dismissal is how a dismissed suggestion is stored and looked up (store.CalendarDismissals).
func (k linkKey) dismissal() string { return k.conn + " " + k.kind() + ":" + k.id }

func eventKey(b store.BusyBlock) linkKey { return linkKey{conn: b.ConnectionID, id: b.ExternalID} }

// groupKey is the block's series, else the block itself.
func groupKey(b store.BusyBlock) linkKey {
	if b.SeriesID != "" {
		return linkKey{series: true, conn: b.ConnectionID, id: b.SeriesID}
	}
	return eventKey(b)
}

// ownEvents are the member's own upcoming imported events with their details, by start; all-day ones are no session.
func (s *Service) ownEvents(ctx context.Context, q store.Q, sess store.Session) ([]store.BusyBlock, error) {
	now := s.now()
	list, err := s.cal.BusyFor(ctx, q, sess.Workspace.ID, sess.User.ID, []string{sess.User.ID}, now, s.horizon(), true)
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(list, func(b store.BusyBlock) bool {
		return b.UserID != sess.User.ID || b.Details == nil || b.Details.AllDay || !b.StartsAt.After(now)
	}), nil
}

type eventGroup struct {
	key    linkKey
	blocks []store.BusyBlock // by start
}

func groupEvents(blocks []store.BusyBlock) []eventGroup {
	var out []eventGroup
	at := map[linkKey]int{}
	for _, b := range blocks {
		k := groupKey(b)
		i, ok := at[k]
		if !ok {
			i, at[k] = len(out), len(out)
			out = append(out, eventGroup{key: k})
		}
		out[i].blocks = append(out[i].blocks, b)
	}
	return out
}

// clientMatch is the client (and participant) an event looks like a session of.
type clientMatch struct {
	ClientID, ClientName           string
	ParticipantID, ParticipantName string
	By                             string // email | name
}

// matcher guesses an event's client: a guest's address that is exactly one client's (its own or a person's), else
// the title naming a client or participant in full, else the title carrying a person's first or last name that no
// other client or participant has ("DDC online Fatima" → Fatima Umer). Two clients equally likely: none.
type matcher struct {
	emails map[string]store.GuestClient
	names  []nameOf
	owners map[string]int // a person's name token → how many candidates carry it
}

type nameOf struct {
	c      store.NameCandidate
	tokens []string
	person bool
}

func newMatcher(cands []store.NameCandidate, emails map[string]store.GuestClient) matcher {
	m := matcher{emails: emails, owners: map[string]int{}}
	for _, c := range cands {
		n := nameOf{c: c, person: c.ParticipantID != "" || !c.IsCompany}
		name := c.ClientName
		if c.ParticipantID != "" {
			name = c.ParticipantName
		}
		n.tokens = slices.DeleteFunc(tokens(name), func(t string) bool { return len([]rune(t)) < 2 })
		if len(n.tokens) == 0 {
			continue
		}
		if n.person {
			for _, t := range slices.Compact(slices.Sorted(slices.Values(n.tokens))) {
				m.owners[t]++
			}
		}
		m.names = append(m.names, n)
	}
	return m
}

func (m matcher) match(d store.BusyDetails) (clientMatch, bool) {
	var byEmail []clientMatch
	for _, g := range d.Guests {
		if c, ok := m.emails[g.Email]; ok && !g.Self && !c.Archived {
			byEmail = append(byEmail, clientMatch{c.ClientID, c.ClientName, c.ParticipantID, c.ParticipantName, "email"})
		}
	}
	if best, ok := only(byEmail); ok {
		return best, true
	}
	title := tokens(d.Title)
	var full, partial []clientMatch
	for _, n := range m.names {
		cm := clientMatch{n.c.ClientID, n.c.ClientName, n.c.ParticipantID, n.c.ParticipantName, "name"}
		switch {
		case containsAll(title, n.tokens):
			full = append(full, cm)
		case n.person && slices.ContainsFunc(n.tokens, func(t string) bool {
			return len([]rune(t)) >= 3 && m.owners[t] == 1 && slices.Contains(title, t)
		}):
			partial = append(partial, cm)
		}
	}
	if len(full) > 0 {
		return only(full)
	}
	return only(partial)
}

// only is the one client the matches name; a participant's match names its client too.
func only(ms []clientMatch) (clientMatch, bool) {
	if len(ms) == 0 {
		return clientMatch{}, false
	}
	best := ms[0]
	for _, m := range ms[1:] {
		if m.ClientID != best.ClientID {
			return clientMatch{}, false
		}
		if m.ParticipantID != best.ParticipantID {
			best.ParticipantID, best.ParticipantName = "", ""
		}
	}
	return best, true
}

func containsAll(have, want []string) bool {
	for _, w := range want {
		if !slices.Contains(have, w) {
			return false
		}
	}
	return true
}

var folds = strings.NewReplacer("ß", "ss", "æ", "ae", "ø", "o", "œ", "oe", "ł", "l", "đ", "d")

// tokens are a text's words, lower case and without accents.
func tokens(s string) []string {
	var b strings.Builder
	for _, r := range folds.Replace(strings.ToLower(s)) {
		if base, ok := unaccent[r]; ok {
			r = base
		}
		b.WriteRune(r)
	}
	return strings.FieldsFunc(b.String(), func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) })
}

// unaccent maps the accented letters of the app's languages (and common names) to their base letter.
var unaccent = func() map[rune]rune {
	m := map[rune]rune{}
	for base, all := range map[rune]string{'a': "àáâãäåāăą", 'c': "çćčĉ", 'e': "èéêëēėęě", 'i': "ìíîïīį", 'n': "ñńň",
		'o': "òóôõöō", 'u': "ùúûüūůű", 'y': "ýÿ", 's': "śšş", 'z': "źżž", 'r': "ř", 'd': "ď", 't': "ť", 'g': "ğ"} {
		for _, r := range all {
			m[r] = base
		}
	}
	return m
}()

// weeklyRule is the series the starts make in zone when they are one weekly rule (every 1 to 12 weeks, same weekday,
// time and length); nil otherwise, and the events become one session each. A series whose next instance would fall
// past the import horizon goes on open-ended; else it ends on its last date. shortcut: only one weekday per series;
// providers' multi-day or monthly series become one session per event.
func weeklyRule(blocks []store.BusyBlock, zone *time.Location, horizon time.Time) *recur.Rule {
	if len(blocks) < 2 {
		return nil
	}
	first := blocks[0].StartsAt.In(zone)
	length := blocks[0].EndsAt.Sub(blocks[0].StartsAt)
	gap := daysBetween(recur.DateOf(first), recur.DateOf(blocks[1].StartsAt.In(zone)))
	if gap <= 0 || gap%7 != 0 || gap/7 > 12 {
		return nil
	}
	for i, b := range blocks {
		t := b.StartsAt.In(zone)
		if b.EndsAt.Sub(b.StartsAt) != length || t.Hour() != first.Hour() || t.Minute() != first.Minute() || t.Second() != 0 ||
			i > 0 && daysBetween(recur.DateOf(blocks[i-1].StartsAt.In(zone)), recur.DateOf(t)) != gap {
			return nil
		}
	}
	r := &recur.Rule{Freq: recur.Weekly, Interval: gap / 7, ByDay: []time.Weekday{first.Weekday()}}
	last := blocks[len(blocks)-1].StartsAt
	if last.AddDate(0, 0, gap).Before(horizon) {
		end := recur.DateOf(last.In(zone))
		r.Until = &end
	}
	return r
}

// CalendarMatch is a group of the member's own imported events, as linking offers it.
type CalendarMatch struct {
	Key            string      `json:"key"`
	Provider       string      `json:"provider"`
	Calendar       string      `json:"calendar"`
	Title          string      `json:"title"`
	Location       *string     `json:"location"`
	Recurring      bool        `json:"recurring"`
	Repeats        *Repeats    `json:"repeats"`
	Count          int         `json:"count"`
	FirstStartsAt  time.Time   `json:"first_starts_at"`
	LastStartsAt   time.Time   `json:"last_starts_at"`
	Duration       int         `json:"duration_minutes"`
	Starts         []time.Time `json:"starts"`
	Client         *Ref        `json:"client"`
	Participant    *Ref        `json:"participant"`
	MatchedBy      *string     `json:"matched_by"`
	recurringFirst bool
}

// Repeats is the weekly series a recurring group becomes.
type Repeats struct {
	Freq     string   `json:"freq"`
	Interval int      `json:"interval"`
	ByDay    []string `json:"by_day"`
	Until    *string  `json:"until"`
}

func (s *Service) matchView(g eventGroup, zone *time.Location, m *clientMatch) CalendarMatch {
	first, last := g.blocks[0], g.blocks[len(g.blocks)-1]
	v := CalendarMatch{Key: g.key.String(), Provider: first.Provider, Calendar: first.CalendarName, Title: first.Details.Title,
		Recurring: len(g.blocks) > 1, Count: len(g.blocks), FirstStartsAt: first.StartsAt, LastStartsAt: last.StartsAt,
		Duration: int(first.EndsAt.Sub(first.StartsAt) / time.Minute), Starts: []time.Time{}}
	if first.Details.Location != "" {
		v.Location = &first.Details.Location
	}
	for _, b := range g.blocks[:min(5, len(g.blocks))] {
		v.Starts = append(v.Starts, b.StartsAt)
	}
	if r := weeklyRule(g.blocks, zone, s.horizon()); r != nil {
		v.Repeats = &Repeats{Freq: string(r.Freq), Interval: r.Interval, ByDay: []string{codeOf(r.ByDay[0])}}
		if r.Until != nil {
			u := r.Until.String()
			v.Repeats.Until = &u
		}
	}
	if m != nil {
		v.Client, v.MatchedBy = &Ref{ID: m.ClientID, Name: m.ClientName}, &m.By
		if m.ParticipantID != "" {
			v.Participant = &Ref{ID: m.ParticipantID, Name: m.ParticipantName}
		}
	}
	return v
}

// matcherFor reads the workspace's clients and the guests' clients once for the blocks.
func matcherFor(ctx context.Context, q store.Q, workspaceID string, blocks []store.BusyBlock) (matcher, error) {
	cands, err := q.SchedNameCandidates(ctx, workspaceID)
	if err != nil {
		return matcher{}, err
	}
	emails, err := q.SchedClientsByEmail(ctx, workspaceID, guestEmails(blocks))
	return newMatcher(cands, emails), err
}

// listCalendarMatches answers the member's own event groups that look like a client's sessions (client_id: that
// client's), skipping dismissed ones, recurring first; key answers that one group, matched or not.
func (s *Service) listCalendarMatches(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	if !auth.PersonalSession(r) || !permissions.Allows(sess.Role, sess.Scopes, "read:clients") {
		return store.ErrNotFound
	}
	clientID, rawKey := r.URL.Query().Get("client_id"), r.URL.Query().Get("key")
	ctx := r.Context()
	zone := loadZone(sess.Workspace.Timezone)
	out := []CalendarMatch{}
	err := s.db.Tx(ctx, func(q store.Q) error {
		blocks, err := s.ownEvents(ctx, q, sess)
		if err != nil {
			return err
		}
		groups := groupEvents(blocks)
		if rawKey != "" {
			groups = slices.DeleteFunc(groups, func(g eventGroup) bool { return !g.has(rawKey) })
			if len(groups) == 0 {
				return store.ErrNotFound
			}
			if k, _ := parseLinkKey(rawKey); !k.series { // one event of a series
				groups = []eventGroup{{key: k, blocks: slices.DeleteFunc(groups[0].blocks, func(b store.BusyBlock) bool { return eventKey(b) != k })}}
			}
		}
		dismissed, err := q.CalendarDismissals(ctx, sess.Workspace.ID, sess.User.ID)
		if err != nil {
			return err
		}
		m, err := matcherFor(ctx, q, sess.Workspace.ID, blocks)
		if err != nil {
			return err
		}
		for _, g := range groups {
			cm, ok := m.match(*g.blocks[0].Details)
			if rawKey == "" && (!ok || dismissed[g.key.dismissal()] || clientID != "" && cm.ClientID != clientID) {
				continue
			}
			var mp *clientMatch
			if ok {
				mp = &cm
			}
			out = append(out, s.matchView(g, zone, mp))
		}
		return nil
	})
	if err != nil {
		return err
	}
	slices.SortStableFunc(out, func(a, b CalendarMatch) int {
		if a.Recurring != b.Recurring {
			if a.Recurring {
				return -1
			}
			return 1
		}
		return a.FirstStartsAt.Compare(b.FirstStartsAt)
	})
	auth.WriteJSON(w, http.StatusOK, data(out))
	return nil
}

// has tells whether key names the group or one of its events.
func (g eventGroup) has(key string) bool {
	return g.key.String() == key || slices.ContainsFunc(g.blocks, func(b store.BusyBlock) bool { return eventKey(b).String() == key })
}

func (s *Service) dismissCalendarMatch(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	if !auth.PersonalSession(r) {
		return store.ErrNotFound
	}
	var body struct {
		Key string `json:"key"`
	}
	if !s.auth.Decode(w, r, &body) {
		return nil
	}
	k, ok := parseLinkKey(body.Key)
	if !ok {
		return validationFailed(map[string]string{"key": "Choose an event of your calendar."})
	}
	ctx := r.Context()
	err := s.db.Tx(ctx, func(q store.Q) error {
		if err := s.requireOwnConnection(ctx, q, sess, k.conn); err != nil {
			return err
		}
		return q.DismissCalendarMatch(ctx, k.conn, k.kind()+":"+k.id, s.now())
	})
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (s *Service) requireOwnConnection(ctx context.Context, q store.Q, sess store.Session, id string) error {
	c, err := q.CalendarConnectionByID(ctx, id)
	if err != nil || c.WorkspaceID != sess.Workspace.ID || c.UserID != sess.User.ID {
		return store.ErrNotFound
	}
	return nil
}

// busyLinks are the blocks' link offers (nil on others' events and without details), with the client each looks like
// for a viewer who may read clients, unless dismissed.
func (s *Service) busyLinks(ctx context.Context, q store.Q, sess store.Session, blocks []store.BusyBlock, r *http.Request) ([]*BusyLink, error) {
	out := make([]*BusyLink, len(blocks))
	var own []store.BusyBlock
	var series []string
	for _, b := range blocks {
		if b.UserID == sess.User.ID && b.Details != nil && !b.Details.AllDay && auth.PersonalSession(r) {
			own = append(own, b)
			if b.SeriesID != "" {
				series = append(series, b.SeriesID)
			}
		}
	}
	if len(own) == 0 {
		return out, nil
	}
	counts, err := q.CalendarSeriesCounts(ctx, sess.Workspace.ID, sess.User.ID, series, s.now())
	if err != nil {
		return nil, err
	}
	dismissed, err := q.CalendarDismissals(ctx, sess.Workspace.ID, sess.User.ID)
	if err != nil {
		return nil, err
	}
	var m *matcher
	if permissions.Allows(sess.Role, sess.Scopes, "read:clients") {
		mt, err := matcherFor(ctx, q, sess.Workspace.ID, own)
		if err != nil {
			return nil, err
		}
		m = &mt
	}
	for i, b := range blocks {
		if b.UserID != sess.User.ID || b.Details == nil || b.Details.AllDay || !auth.PersonalSession(r) {
			continue
		}
		l := &BusyLink{EventKey: eventKey(b).String(), SeriesCount: 1}
		g := groupKey(b)
		if g.series {
			k := g.String()
			l.SeriesKey, l.SeriesCount = &k, max(1, counts[b.ConnectionID+" "+b.SeriesID])
		}
		if m != nil && !dismissed[g.dismissal()] && !dismissed[eventKey(b).dismissal()] {
			if cm, ok := m.match(*b.Details); ok {
				l.SuggestedClient = &SuggestedClient{Ref: Ref{ID: cm.ClientID, Name: cm.ClientName}}
				if cm.ParticipantID != "" {
					l.SuggestedClient.Participant = &Ref{ID: cm.ParticipantID, Name: cm.ParticipantName}
				}
			}
		}
		out[i] = l
	}
	return out, nil
}

// LinkResult is what linking made.
type LinkResult struct {
	EventID  string `json:"event_id"`
	Sessions int    `json:"sessions"`
	AsSeries bool   `json:"as_series"`
}

// linkCalendarEvent makes the member's own event (or provider series) a session (or series) of the client, adopting
// the provider's events: each session is linked to its event as if pushed, the busy blocks go, nothing is pushed or
// emailed now. A recurring group that is no weekly rule becomes one session per event, each counted like a new one.
func (s *Service) linkCalendarEvent(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	if !auth.PersonalSession(r) {
		return store.ErrNotFound
	}
	var body map[string]json.RawMessage
	if !s.auth.Decode(w, r, &body) {
		return nil
	}
	if err := decode(body, "key", "client_id", "engagement_id", "participant_contact_id"); err != nil {
		return err
	}
	var rawKey string
	_ = json.Unmarshal(body["key"], &rawKey)
	k, ok := parseLinkKey(rawKey)
	if !ok {
		return validationFailed(map[string]string{"key": "Choose an event of your calendar."})
	}
	ctx := r.Context()
	zone := loadZone(sess.Workspace.Timezone)
	var res LinkResult
	err := s.db.Tx(ctx, func(q store.Q) error {
		all, err := s.ownEvents(ctx, q, sess)
		if err != nil {
			return err
		}
		blocks := slices.DeleteFunc(all, func(b store.BusyBlock) bool {
			return b.ConnectionID != k.conn || (k.series && b.SeriesID != k.id) || (!k.series && b.ExternalID != k.id)
		})
		if len(blocks) == 0 {
			return store.ErrNotFound
		}
		rule := weeklyRule(blocks, zone, s.horizon())
		res.AsSeries = rule != nil
		runs := [][]store.BusyBlock{blocks}
		if rule == nil {
			runs = runs[:0]
			for _, b := range blocks {
				runs = append(runs, []store.BusyBlock{b})
			}
		}
		var linked []string
		for _, run := range runs {
			in := linkBody(body, run[0], zone, rule)
			e, occs, err := s.newEvent(ctx, q, sess, in, true)
			if err != nil {
				return err
			}
			if res.EventID == "" {
				res.EventID = e.ID
			}
			for _, o := range occs {
				i := slices.IndexFunc(run, func(b store.BusyBlock) bool { return b.StartsAt.Equal(o.StartsAt) })
				if i < 0 {
					continue // past the imported instances: linked when the import sees its instance (calsync adoptInstance)
				}
				if err := q.SaveCalendarLink(ctx, store.CalendarLink{ConnectionID: k.conn, OccurrenceID: o.ID,
					ExternalID: run[i].ExternalID, PushedSequence: o.Sequence, Adopted: true}); err != nil {
					return err
				}
				linked = append(linked, run[i].ExternalID)
				res.Sessions++
			}
			if rule != nil && k.series {
				if err := q.SaveAdoptedSeries(ctx, k.conn, k.id, e.ID); err != nil {
					return err
				}
			}
		}
		if err := q.SaveCalendarBusy(ctx, k.conn, nil, linked); err != nil {
			return err
		}
		return s.audit(ctx, q, sess.Workspace.ID, &sess.User.ID, "scheduling.calendar_event_linked", res.EventID,
			map[string]any{"provider": blocks[0].Provider, "sessions": res.Sessions, "series": res.AsSeries, "events": len(runs)})
	})
	if err != nil {
		return err
	}
	auth.WriteJSON(w, http.StatusCreated, data(res))
	return nil
}

// linkBody is the new event of a run of the member's events: the client fields as sent, the title, place, time and
// length the calendar has, and the weekly rule (holidays kept: the calendar has those sessions too).
func linkBody(in map[string]json.RawMessage, first store.BusyBlock, zone *time.Location, rule *recur.Rule) map[string]json.RawMessage {
	out := map[string]json.RawMessage{}
	for _, f := range []string{"client_id", "engagement_id", "participant_contact_id"} {
		if v, ok := in[f]; ok {
			out[f] = v
		}
	}
	d := first.Details
	title := strings.TrimSpace(d.Title)
	if title == "" {
		title = "Session"
	}
	start := first.StartsAt.In(zone)
	set := func(k string, v any) {
		raw, _ := json.Marshal(v)
		out[k] = raw
	}
	set("title", string([]rune(title)[:min(len([]rune(title)), 200)]))
	set("time_zone", zone.String())
	set("starts_local", start.Format("2006-01-02T15:04"))
	set("duration_minutes", int(first.EndsAt.Sub(first.StartsAt)/time.Minute))
	set("skip_holidays", false)
	if link := meetingLink(*d); link != "" {
		set("mode", "online")
		set("meeting", map[string]string{"provider": "manual", "url": link})
	} else if loc := strings.TrimSpace(d.Location); loc != "" && !strings.Contains(loc, "://") {
		set("mode", "live")
		set("location", loc)
	} else {
		set("mode", "online")
	}
	if rule != nil {
		r := map[string]any{"freq": string(rule.Freq), "interval": rule.Interval, "by_day": []string{codeOf(rule.ByDay[0])}}
		if rule.Until != nil {
			r["until"] = rule.Until.String()
		}
		set("recurrence", r)
	}
	return out
}

var (
	linkRe = regexp.MustCompile(`https?://[^\s<>"'()\[\]]+`)
	// meetingHosts are video meeting services whose links in an event's description make it an online session.
	meetingHosts = []string{"zoom.us", "zoom.com", "meet.google.com", "teams.microsoft.com", "teams.live.com", "webex.com",
		"whereby.com", "meet.jit.si", "gotomeeting.com", "goto.com", "skype.com", "chime.aws", "around.co", "meet.ringcentral.com"}
)

// meetingLink is an imported event's video meeting: the provider's own (Meet, Teams), else a link in its location,
// else a meeting service's link in its description. An event with one is online, even when its location names an
// office (a member's own address is no place to meet the client).
func meetingLink(d store.BusyDetails) string {
	if d.Meeting != "" {
		return d.Meeting
	}
	if l := validLink(linkRe.FindString(d.Location)); l != "" {
		return l
	}
	for _, l := range linkRe.FindAllString(d.Description, -1) {
		u, err := url.Parse(validLink(l))
		if err != nil || u.Host == "" {
			continue
		}
		host := strings.ToLower(u.Hostname())
		if slices.ContainsFunc(meetingHosts, func(h string) bool { return host == h || strings.HasSuffix(host, "."+h) }) {
			return u.String()
		}
	}
	return ""
}

// validLink is l without trailing punctuation when it is a link the event input accepts, else empty.
func validLink(l string) string {
	l = strings.TrimRight(l, ".,;:!?")
	if u, err := url.Parse(l); err != nil || u.Host == "" || len(l) > 2000 {
		return ""
	}
	return l
}
