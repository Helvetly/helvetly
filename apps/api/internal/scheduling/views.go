package scheduling

import (
	"cmp"
	"context"
	"slices"
	"strconv"
	"time"

	"helvetly.com/api/internal/schedpolicy"
	"helvetly.com/api/internal/store"
)

// The answers' shapes (scheduling-contract.md, "Model"); openapi.json documents them and its drift test compares.

type Ref struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// Host is the member who holds a session, with their photo (null without one).
type Host struct {
	ID        string  `json:"id"`
	Name      string  `json:"name"`
	AvatarURL *string `json:"avatar_url"`
}

type EngagementRef struct {
	ID     string  `json:"id"`
	Number int64   `json:"number"`
	Title  string  `json:"title"`
	Unit   *string `json:"unit"`
}

type Meeting struct {
	Provider string  `json:"provider"`
	URL      *string `json:"url"`
}

// Event is a one-off session or a series.
type Event struct {
	ID              string          `json:"id"`
	Client          Ref             `json:"client"`
	Engagement      *EngagementRef  `json:"engagement"`
	Participant     *Ref            `json:"participant"`
	EventTypeID     *string         `json:"event_type_id"`
	Host            *Host           `json:"host"`
	Title           string          `json:"title"`
	Description     *string         `json:"description"`
	ClientNote      *string         `json:"client_note"`
	Mode            string          `json:"mode"`
	Meeting         *Meeting        `json:"meeting"`
	Location        *string         `json:"location"`
	TimeZone        string          `json:"time_zone"`
	StartsLocal     string          `json:"starts_local"`
	DurationMinutes int             `json:"duration_minutes"`
	Recurrence      *RecurrenceJSON `json:"recurrence"`
	SkipHolidays    bool            `json:"skip_holidays"`
	// MakeUp: "on" or "off" for this series, null to follow the workspace's cancel_policy.
	MakeUp *string `json:"make_up"`
	// CancelDeadline is the series' own free-cancellation policy, null to follow its event type's, else the workspace's.
	CancelDeadline  *schedpolicy.Policy `json:"cancel_deadline"`
	Attendees       []string            `json:"attendees"`
	UnitsPerSession *store.Quantity     `json:"units_per_session"`
	UnitPrice       *store.Money        `json:"unit_price"`
	Currency        *string             `json:"currency"`
	Sequence        int                 `json:"sequence"`
	CreatedAt       time.Time           `json:"created_at"`
	UpdatedAt       time.Time           `json:"updated_at"`
}

type Waived struct {
	By     Ref       `json:"by"`
	At     time.Time `json:"at"`
	Reason *string   `json:"reason"`
}

type InvoiceRef struct {
	ID     string  `json:"id"`
	Number *string `json:"number"`
	Status string  `json:"status"`
}

// Occurrence is one session, with the event's values where it has none of its own.
type Occurrence struct {
	ID            string         `json:"id"`
	EventID       string         `json:"event_id"`
	OriginalStart time.Time      `json:"original_start"`
	StartsAt      time.Time      `json:"starts_at"`
	EndsAt        time.Time      `json:"ends_at"`
	Status        string         `json:"status"`
	Late          bool           `json:"late"`
	Counts        bool           `json:"counts"`
	Waived        *Waived        `json:"waived"`
	Title         string         `json:"title"`
	Location      *string        `json:"location"`
	Meeting       *Meeting       `json:"meeting"`
	Host          *Host          `json:"host"`
	Client        Ref            `json:"client"`
	Engagement    *EngagementRef `json:"engagement"`
	Participant   *Ref           `json:"participant"`
	IsException   bool           `json:"is_exception"`
	Sequence      int            `json:"sequence"`
	Request       *Request       `json:"request"`
	ClientReply   *ClientReply   `json:"client_reply"`
	EntryIDs      []string       `json:"entry_ids"`
	Invoice       *InvoiceRef    `json:"invoice"`
	Conflicts     []Conflict     `json:"conflicts,omitempty"` // only on the single read and on writes
	UpdatedAt     time.Time      `json:"updated_at"`
}

// ClientReply is the client's latest answer to the session's calendar invitation, from their calendar.
type ClientReply struct {
	Status string    `json:"status"` // accepted, declined or tentative
	At     time.Time `json:"at"`
}

// Conflict is a warning about a session's time; a busy time has no title (none is stored).
type Conflict struct {
	Kind         string    `json:"kind"`
	StartsAt     time.Time `json:"starts_at"`
	EndsAt       time.Time `json:"ends_at"`
	OccurrenceID string    `json:"occurrence_id,omitempty"`
	Title        string    `json:"title,omitempty"`
}

// Request is a client's cancel, reschedule or booking request.
type Request struct {
	ID            string      `json:"id"`
	OccurrenceID  string      `json:"occurrence_id"`
	Kind          string      `json:"kind"`
	Status        string      `json:"status"`
	Late          bool        `json:"late"`
	ProposedTimes []time.Time `json:"proposed_times"`
	StaffProposal *time.Time  `json:"staff_proposal"`
	Note          *string     `json:"note"`
	Reason        *string     `json:"reason"`
	CreatedAt     time.Time   `json:"created_at"`
	DecidedAt     *time.Time  `json:"decided_at"`
	// MakeUp: a cancel request whose client asked for a session at the series' end in its place.
	MakeUp bool `json:"make_up"`
}

// OccurrenceSummary is what a request list says about its session.
type OccurrenceSummary struct {
	ID       string    `json:"id"`
	Title    string    `json:"title"`
	StartsAt time.Time `json:"starts_at"`
	EndsAt   time.Time `json:"ends_at"`
	Status   string    `json:"status"`
	Client   Ref       `json:"client"`
	Host     *Host     `json:"host"`
}

// RequestItem is a request in the staff's list.
type RequestItem struct {
	Request
	Occurrence OccurrenceSummary `json:"occurrence"`
}

// BusyBlock is a host's imported busy time with its calendar's colour; Details only for a viewer who may see them.
type BusyBlock struct {
	HostID   string       `json:"host_id"`
	StartsAt time.Time    `json:"starts_at"`
	EndsAt   time.Time    `json:"ends_at"`
	Color    *string      `json:"color"`
	Details  *BusyDetails `json:"details"`
	Link     *BusyLink    `json:"link,omitempty"` // the viewer's own event: how to make it a session (calendar_link.go)
}

// BusyLink offers the viewer's own event for linking: just it, or its whole series, and the client it looks like.
type BusyLink struct {
	EventKey        string           `json:"event_key"`
	SeriesKey       *string          `json:"series_key"`
	SeriesCount     int              `json:"series_count"`
	SuggestedClient *SuggestedClient `json:"suggested_client"`
}

// SuggestedClient is the client (and participant) an event looks like a session of.
type SuggestedClient struct {
	Ref
	Participant *Ref `json:"participant"`
}

// BusyDetails is the imported event as its calendar shows it, and which calendar that is.
type BusyDetails struct {
	store.BusyDetails
	Guests   []BusyGuest `json:"guests"`
	Calendar string      `json:"calendar"`
	Provider string      `json:"provider"`
}

// BusyGuest is an invited person of the event, with the client their address belongs to for a viewer who may read
// clients.
type BusyGuest struct {
	store.BusyGuest
	Client *GuestClient `json:"client"`
}

// GuestClient is a guest's client: archived ones are still found, and the participant when found through one.
type GuestClient struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Archived    bool   `json:"archived"`
	Participant *Ref   `json:"participant"`
}

// guestEmails is the addresses of the blocks' guests that may be a client's: not the calendar's own account.
func guestEmails(blocks []store.BusyBlock) []string {
	var out []string
	for _, b := range blocks {
		if b.Details == nil {
			continue
		}
		for _, g := range b.Details.Guests {
			if !g.Self && !slices.Contains(out, g.Email) {
				out = append(out, g.Email)
			}
		}
	}
	return out
}

// busyView is the block as the API answers it; clients are the guests' clients by address (none to link).
func busyView(b store.BusyBlock, clients map[string]store.GuestClient) BusyBlock {
	v := BusyBlock{HostID: b.UserID, StartsAt: b.StartsAt, EndsAt: b.EndsAt}
	if b.Color != "" {
		v.Color = &b.Color
	}
	if b.Details == nil {
		return v
	}
	v.Details = &BusyDetails{BusyDetails: *b.Details, Guests: []BusyGuest{}, Calendar: b.CalendarName, Provider: b.Provider}
	for _, g := range b.Details.Guests {
		guest := BusyGuest{BusyGuest: g}
		if c, ok := clients[g.Email]; ok && !g.Self {
			guest.Client = &GuestClient{ID: c.ClientID, Name: c.ClientName, Archived: c.Archived}
			if c.ParticipantID != "" {
				guest.Client.Participant = &Ref{ID: c.ParticipantID, Name: c.ParticipantName}
			}
		}
		v.Details.Guests = append(v.Details.Guests, guest)
	}
	return v
}

func requestView(r store.SchedRequest) Request {
	times := r.ProposedTimes
	if times == nil {
		times = []time.Time{}
	}
	return Request{ID: r.ID, OccurrenceID: r.OccurrenceID, Kind: r.Kind, Status: r.Status, Late: r.Late, ProposedTimes: times,
		StaffProposal: r.StaffProposal, Note: r.Note, Reason: r.Reason, CreatedAt: r.CreatedAt, DecidedAt: r.DecidedAt, MakeUp: r.MakeUp}
}

func conflictViews(cs []schedpolicy.Conflict) []Conflict {
	out := make([]Conflict, len(cs))
	for i, c := range cs {
		out[i] = Conflict{Kind: string(c.Kind), StartsAt: c.Start, EndsAt: c.End, OccurrenceID: c.OccurrenceID, Title: c.Title}
	}
	return out
}

// counts: the session uses a session of its package (or is billable): attended, or a no-show or late cancellation
// the settings count and nobody waived.
func counts(o store.SchedOccurrence, set store.SchedSettings) bool {
	switch o.Status {
	case store.SchedAttended:
		return true
	case store.SchedNoShow:
		return set.NoShowCounts && o.WaivedAt == nil
	case store.SchedCancelledLate:
		return set.LateCancelCounts && o.WaivedAt == nil
	}
	return false
}

func isOpen(status string) bool {
	return status == store.SchedRequested || status == store.SchedScheduled || status == store.SchedRescheduled
}

// timeLocked reports whether a session has started (or taken place) and is still on the books: its time stays.
func (s *Service) timeLocked(o store.SchedOccurrence) bool {
	return (o.Status == store.SchedScheduled || o.Status == store.SchedRescheduled) && !o.StartsAt.After(s.now())
}

// resolver names what occurrences point at, with one query per kind of record.
type resolver struct {
	events      map[string]store.SchedEvent
	clients     map[string]store.SchedRef
	engagements map[string]store.SchedRef
	people      map[string]store.SchedRef
	members     map[string]store.SchedRef
	invoices    map[string]store.SchedRef
	requests    map[string]store.SchedRequest
	entries     map[string][]store.SchedEntryLink
	settings    store.SchedSettings
}

func (s *Service) resolve(ctx context.Context, q store.Q, workspaceID string, events []store.SchedEvent, occs []store.SchedOccurrence) (*resolver, error) {
	r := &resolver{events: map[string]store.SchedEvent{}, requests: map[string]store.SchedRequest{}}
	var eventIDs, clientIDs, engIDs, invIDs, occIDs []string
	for _, e := range events {
		r.events[e.ID] = e
		clientIDs = append(clientIDs, e.ClientID)
		if e.EngagementID != nil {
			engIDs = append(engIDs, *e.EngagementID)
		}
	}
	for _, o := range occs {
		if _, ok := r.events[o.EventID]; !ok {
			eventIDs = append(eventIDs, o.EventID)
		}
		clientIDs, occIDs = append(clientIDs, o.ClientID), append(occIDs, o.ID)
		if o.EngagementID != nil {
			engIDs = append(engIDs, *o.EngagementID)
		}
		if o.InvoiceID != nil {
			invIDs = append(invIDs, *o.InvoiceID)
		}
	}
	var err error
	if len(eventIDs) > 0 {
		more, err := q.SchedEventsByID(ctx, workspaceID, eventIDs)
		if err != nil {
			return nil, err
		}
		for id, e := range more {
			r.events[id] = e
		}
	}
	if r.clients, err = q.SchedClients(ctx, workspaceID, clientIDs); err != nil {
		return nil, err
	}
	if r.engagements, err = q.SchedEngagements(ctx, workspaceID, engIDs); err != nil {
		return nil, err
	}
	var people []string
	for _, e := range r.events {
		if e.ParticipantContactID != nil {
			people = append(people, *e.ParticipantContactID)
		}
	}
	if r.people, err = q.SchedParticipants(ctx, workspaceID, people); err != nil {
		return nil, err
	}
	if r.members, err = q.SchedMembers(ctx, workspaceID); err != nil {
		return nil, err
	}
	if r.invoices, err = q.SchedInvoices(ctx, workspaceID, invIDs); err != nil {
		return nil, err
	}
	if r.entries, err = q.SchedEntryLinksOf(ctx, occIDs); err != nil {
		return nil, err
	}
	if len(occs) > 0 {
		open, err := q.SchedRequests(ctx, workspaceID, []string{"pending", "proposed"}, nil)
		if err != nil {
			return nil, err
		}
		for _, x := range open {
			r.requests[x.OccurrenceID] = x
		}
	}
	r.settings, err = q.SchedulingSettings(ctx, workspaceID)
	return r, err
}

func (r *resolver) host(id *string) *Host {
	if id == nil {
		return nil
	}
	m, ok := r.members[*id]
	if !ok {
		return nil // left the workspace
	}
	return &Host{ID: m.ID, Name: m.Name, AvatarURL: m.Avatar}
}

func (r *resolver) client(id string) Ref { return Ref{ID: id, Name: r.clients[id].Name} }

func (r *resolver) participant(id *string) *Ref {
	if id == nil {
		return nil
	}
	return &Ref{ID: *id, Name: r.people[*id].Name}
}

func (r *resolver) engagement(id *string) *EngagementRef {
	if id == nil {
		return nil
	}
	m := r.engagements[*id]
	n := int64(0)
	if m.Number != nil {
		n, _ = strconv.ParseInt(*m.Number, 10, 64)
	}
	return &EngagementRef{ID: *id, Number: n, Title: m.Name, Unit: m.Unit}
}

func meeting(provider, url *string) *Meeting {
	if provider == nil {
		return nil
	}
	return &Meeting{Provider: *provider, URL: url}
}

func (r *resolver) event(e store.SchedEvent) Event {
	attendees := e.Attendees
	if attendees == nil {
		attendees = []string{}
	}
	return Event{ID: e.ID, Client: r.client(e.ClientID), Engagement: r.engagement(e.EngagementID), Participant: r.participant(e.ParticipantContactID), EventTypeID: e.EventTypeID,
		Host: r.host(e.HostUserID), Title: e.Title, Description: e.Description, ClientNote: e.ClientNote, Mode: e.Mode,
		Meeting: meeting(e.MeetingProvider, e.MeetingURL), Location: livePlace(e.Mode, e.Location), TimeZone: e.TimeZone,
		StartsLocal: e.StartsLocal.Format("2006-01-02T15:04"), DurationMinutes: e.DurationMinutes, Recurrence: recurrenceOut(e),
		SkipHolidays: e.SkipHolidays, MakeUp: e.MakeUp, CancelDeadline: e.CancelDeadline, Attendees: attendees, UnitsPerSession: e.UnitsPerSession, UnitPrice: e.UnitPrice,
		Currency: e.Currency, Sequence: e.Sequence, CreatedAt: e.CreatedAt, UpdatedAt: e.UpdatedAt}
}

func (r *resolver) occurrence(o store.SchedOccurrence) Occurrence {
	e := r.events[o.EventID]
	v := Occurrence{ID: o.ID, EventID: o.EventID, OriginalStart: o.OriginalStart, StartsAt: o.StartsAt, EndsAt: o.EndsAt,
		Status: o.Status, Late: o.Late, Counts: counts(o, r.settings), Title: cmp.Or(deref(o.Title), e.Title),
		Location: livePlace(e.Mode, cmp.Or(o.Location, e.Location)), Host: r.host(o.HostUserID), Client: r.client(o.ClientID),
		Engagement: r.engagement(o.EngagementID), Participant: r.participant(e.ParticipantContactID), IsException: o.IsException, Sequence: o.Sequence, EntryIDs: []string{},
		UpdatedAt: o.UpdatedAt}
	if e.Mode == "online" {
		v.Meeting = meeting(e.MeetingProvider, cmp.Or(o.MeetingURL, e.MeetingURL))
	}
	if o.WaivedAt != nil {
		by := Ref{}
		if o.WaivedBy != nil {
			by = Ref{ID: *o.WaivedBy, Name: r.members[*o.WaivedBy].Name}
		}
		v.Waived = &Waived{By: by, At: *o.WaivedAt, Reason: o.WaiveReason}
	}
	if o.ClientReply != nil && o.ClientReplyAt != nil {
		v.ClientReply = &ClientReply{Status: *o.ClientReply, At: *o.ClientReplyAt}
	}
	if x, ok := r.requests[o.ID]; ok {
		rv := requestView(x)
		v.Request = &rv
	}
	for _, l := range r.entries[o.ID] {
		v.EntryIDs = append(v.EntryIDs, l.EntryID)
	}
	if o.InvoiceID != nil {
		inv := r.invoices[*o.InvoiceID]
		v.Invoice = &InvoiceRef{ID: *o.InvoiceID, Number: inv.Number, Status: inv.Status}
	}
	return v
}

func deref(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

// occurrenceViews answers occurrences as the API shows them.
func (s *Service) occurrenceViews(ctx context.Context, q store.Q, workspaceID string, occs []store.SchedOccurrence) ([]Occurrence, error) {
	r, err := s.resolve(ctx, q, workspaceID, nil, occs)
	if err != nil {
		return nil, err
	}
	out := make([]Occurrence, len(occs))
	for i, o := range occs {
		out[i] = r.occurrence(o)
	}
	return out, nil
}

func (s *Service) occurrenceView(ctx context.Context, q store.Q, workspaceID, id string) (Occurrence, error) {
	o, err := q.SchedOccurrence(ctx, workspaceID, id, false)
	if err != nil {
		return Occurrence{}, err
	}
	list, err := s.occurrenceViews(ctx, q, workspaceID, []store.SchedOccurrence{o})
	if err != nil {
		return Occurrence{}, err
	}
	return list[0], nil
}

// Sessions lists occurrences as the API answers them, in the caller's transaction (Heidi's read answers).
func (s *Service) Sessions(ctx context.Context, q store.Q, workspaceID string, f store.SchedOccurrenceFilter) ([]Occurrence, error) {
	occs, err := q.SchedOccurrences(ctx, workspaceID, f)
	if err != nil {
		return nil, err
	}
	return s.occurrenceViews(ctx, q, workspaceID, occs)
}

// livePlace is a session's address: an online session has none, whatever an older save kept.
func livePlace(mode string, location *string) *string {
	if mode == "online" {
		return nil
	}
	return location
}
