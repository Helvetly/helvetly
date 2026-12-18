// Package calsync syncs each member's sessions with their own Google Calendar or Microsoft 365 calendar and serves
// their private iCal feed. Helvetly is the source of truth: occurrences are pushed (one external event each, no
// attendees, so providers never invite the client), the member's other events come back as busy times with their
// details sealed (shown to the member, to others only for a calendar they share: details.go), a pushed event moved outside is the host's own reschedule (Mover), and one deleted outside is detached,
// never a cancelled session. Tokens are sealed; jobs claim due rows, so any number of instances may run them.
package calsync

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"golang.org/x/oauth2"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/config"
	"helvetly.com/api/internal/schedpolicy"
	"helvetly.com/api/internal/store"
)

type Auth interface {
	SignedIn(func(http.ResponseWriter, *http.Request, store.Session)) http.HandlerFunc
	WriteError(http.ResponseWriter, *http.Request, error)
	Decode(http.ResponseWriter, *http.Request, any) bool
}

// Mover applies a pushed session its host moved in their own calendar as the host's "this" reschedule: the client
// is emailed and the change audited with source google or microsoft (internal/scheduling).
type Mover interface {
	MoveFromCalendar(ctx context.Context, workspaceID, occurrenceID string, startsAt, endsAt time.Time, source string) error
	// MoveSeriesFromCalendar moves an adopted series' sessions (by id, to their new start, all of one length) as one
	// series edit; splitSeries, when set, is the provider's new series that carries them on and that their event adopts.
	MoveSeriesFromCalendar(ctx context.Context, workspaceID, connectionID, splitSeries string, starts map[string]time.Time,
		minutes int, source string) error
}

type Service struct {
	db           *store.Store
	auth         Auth
	providers    map[string]provider // configured ones only
	seal         sealer
	publicURL    string
	uidHost      string // PUBLIC_URL's host: the domain of the iCalendar UIDs of the invitations Scheduling emails
	cookieSecure bool
	mover        Mover
	fake         *Fake // HELVETLY_E2E_FAKE_CALENDARS: the fake providers (and Zoom) this binary serves
	zoom         *zoom // nil when Zoom is not offered
	// zoomHookSecret verifies Zoom's deauthorization notices; empty = that endpoint answers 404.
	zoomHookSecret string
	log            *slog.Logger
	now            func() time.Time
	// async runs work that outlives a request (removing a disconnected calendar's events); tests run it inline.
	async     func(func())
	syncLimit *auth.RateLimiter
	// checkLimit: the page-load check asks the provider about a connection at most once a minute.
	checkLimit *auth.RateLimiter
	feedLimit  *auth.RateLimiter
	hookLimit  *auth.RateLimiter
}

const (
	// horizon: how far ahead busy times are imported and the feed lists sessions.
	horizon = 400 * 24 * time.Hour
	// meetingTimeout bounds making a Meet or Teams link while the request that asked for it waits.
	meetingTimeout = 10 * time.Second
	stateCookie    = "helvetly_calendar_oauth"
	statePath      = "/api/v1/scheduling/calendars"
	stateTTL       = 10 * time.Minute
)

// New wires calendar sync; a provider without its client settings is not offered (and its routes answer 404).
func New(db *store.Store, a Auth, cfg config.Config, log *slog.Logger) *Service {
	s := &Service{db: db, auth: a, providers: map[string]provider{}, seal: newSealer(cfg.SecretKey), publicURL: cfg.PublicURL,
		cookieSecure: cfg.CookieSecure, log: log, now: func() time.Time { return time.Now().UTC() }, async: func(f func()) { go f() },
		syncLimit: auth.NewRateLimiter(1, 10*time.Second), checkLimit: auth.NewRateLimiter(1, time.Minute), feedLimit: auth.NewRateLimiter(60, time.Minute),
		hookLimit: auth.NewRateLimiter(600, time.Minute)}
	s.uidHost = "helvetly" // as Scheduling names its UIDs
	if u, err := url.Parse(cfg.PublicURL); err == nil && u.Hostname() != "" {
		s.uidHost = u.Hostname()
	}
	c := cfg.Calendars
	if c.Fake {
		s.fake = NewFake()
		root := cfg.PublicURL + fakePath
		c.GoogleClientID, c.GoogleClientSecret, c.GoogleAPIURL = cmpOr(c.GoogleClientID, "fake-google"), cmpOr(c.GoogleClientSecret, "x"), root+"/google"
		c.MicrosoftClientID, c.MicrosoftSecret, c.MicrosoftGraphURL = cmpOr(c.MicrosoftClientID, "fake-microsoft"), cmpOr(c.MicrosoftSecret, "x"), root+"/microsoft"
		cfg.Zoom.ClientID, cfg.Zoom.ClientSecret = cmpOr(cfg.Zoom.ClientID, "fake-zoom"), cmpOr(cfg.Zoom.ClientSecret, "x")
		cfg.Zoom.OAuthURL, cfg.Zoom.APIURL = root+"/zoom/oauth", root+"/zoom/v2"
	}
	if cfg.Zoom.Enabled() {
		s.zoomHookSecret = cfg.Zoom.WebhookSecret
		s.zoom = newZoom(cfg.Zoom.ClientID, cfg.Zoom.ClientSecret, cfg.PublicURL+zoomPath+"/callback", cfg.Zoom.OAuthURL, cfg.Zoom.APIURL)
	}
	webhook := ""
	if u, err := url.Parse(cfg.PublicURL); err == nil && u.Scheme == "https" && !local(u.Hostname()) {
		webhook = cfg.PublicURL + "/api/webhooks"
	}
	callback := cfg.PublicURL + "/api/v1/scheduling/calendars/%s/callback"
	if c.Google() {
		s.providers["google"] = newGoogle(c.GoogleClientID, c.GoogleClientSecret, fmt.Sprintf(callback, "google"), c.GoogleAPIURL, webhook)
	}
	if c.Microsoft() {
		s.providers["microsoft"] = newMicrosoft(c.MicrosoftClientID, c.MicrosoftSecret, c.MicrosoftTenant, fmt.Sprintf(callback, "microsoft"),
			c.MicrosoftGraphURL, webhook)
	}
	return s
}

// SetMover connects external moves to the scheduling service.
func (s *Service) SetMover(m Mover) { s.mover = m }

func local(host string) bool {
	return host == "localhost" || host == "127.0.0.1" || host == "::1" || strings.HasSuffix(host, ".localhost") || strings.HasSuffix(host, ".test")
}

func (s *Service) Register(mux *http.ServeMux) {
	handle := func(pattern string, h func(http.ResponseWriter, *http.Request, store.Session) error) {
		mux.HandleFunc(pattern, s.auth.SignedIn(func(w http.ResponseWriter, r *http.Request, sess store.Session) {
			if err := h(w, r, sess); err != nil {
				if errors.Is(err, store.ErrNotFound) {
					err = auth.ErrNotFound
				}
				s.auth.WriteError(w, r, err)
			}
		}))
	}
	handle("GET /api/v1/scheduling/calendars", s.list)
	handle("GET /api/v1/scheduling/calendars/{provider}/connect", s.connect)
	handle("GET /api/v1/scheduling/calendars/{provider}/callback", s.callback)
	handle("PATCH /api/v1/scheduling/calendars/{id}", s.patch)
	handle("POST /api/v1/scheduling/calendars/check", s.check)
	handle("POST /api/v1/scheduling/calendars/{id}/sync", s.syncNow)
	handle("DELETE /api/v1/scheduling/calendars/{id}", s.disconnect)
	handle("GET "+zoomPath+"/connect", s.zoomConnect)
	handle("GET "+zoomPath+"/callback", s.zoomCallback)
	handle("DELETE "+zoomPath, s.zoomDisconnect)
	handle("GET /api/v1/scheduling/feed", s.feedGet)
	handle("POST /api/v1/scheduling/feed", s.feedRotate)
	handle("DELETE /api/v1/scheduling/feed", s.feedDelete)
	mux.HandleFunc("GET /api/v1/public/calendar/{file}", s.feed)
	mux.HandleFunc("POST "+zoomPath+"/deauthorize", s.zoomDeauthorize)
	mux.HandleFunc("POST /api/webhooks/google-calendar", s.googleHook)
	mux.HandleFunc("POST /api/webhooks/microsoft-graph", s.graphHook)
	mux.HandleFunc("POST /api/webhooks/microsoft-graph/lifecycle", s.graphLifecycle)
	if s.fake != nil {
		mux.Handle(fakePath+"/", http.StripPrefix(fakePath, s.fake.Handler()))
	}
}

// Calendar is what internal/scheduling uses: pushes queued in its transactions, meeting links and busy times.

// Enqueue records pushes of the occurrences in the caller's transaction (coalesced per connection and occurrence).
func (s *Service) Enqueue(ctx context.Context, q store.Q, workspaceID string, occurrenceIDs []string) error {
	return q.EnqueueCalendarPush(ctx, workspaceID, occurrenceIDs, s.now())
}

// Busy is the hosts' imported busy blocks overlapping [from, to).
func (s *Service) Busy(ctx context.Context, q store.Q, workspaceID string, hostIDs []string, from, to time.Time) ([]schedpolicy.Block, error) {
	list, err := q.CalendarBusy(ctx, workspaceID, hostIDs, from, to)
	if err != nil {
		return nil, err
	}
	out := make([]schedpolicy.Block, len(list))
	for i, b := range list {
		out[i] = schedpolicy.Block{Start: b.StartsAt, End: b.EndsAt}
	}
	return out, nil
}

var (
	errNoProvider = auth.Error(http.StatusNotFound, "not_found", "Not found.", nil)
	errSyncSoon   = auth.Error(http.StatusTooManyRequests, "rate_limited", "This calendar was synced a moment ago. Try again in a few seconds.", nil)
)

type calendarView struct {
	ID      string  `json:"id"`
	Name    string  `json:"name"`
	Primary bool    `json:"primary"`
	Color   *string `json:"color"`
}

type connectionView struct {
	ID              string   `json:"id"`
	Provider        string   `json:"provider"`
	AccountEmail    string   `json:"account_email"`
	Status          string   `json:"status"`
	PushCalendarID  *string  `json:"push_calendar_id"`
	BusyCalendarIDs []string `json:"busy_calendar_ids"`
	// SharedCalendarIDs: calendars whose events' details the workspace's other members see.
	SharedCalendarIDs []string       `json:"shared_calendar_ids"`
	Calendars         []calendarView `json:"calendars"`
	LastSyncedAt      *time.Time     `json:"last_synced_at"`
	Error             *string        `json:"error"`
}

func (s *Service) view(ctx context.Context, c store.CalendarConnection) (connectionView, error) {
	sources, err := s.db.CalendarSources(ctx, c.ID)
	if err != nil {
		return connectionView{}, err
	}
	v := connectionView{ID: c.ID, Provider: c.Provider, AccountEmail: c.AccountEmail, Status: c.Status, PushCalendarID: c.PushCalendarID,
		BusyCalendarIDs: []string{}, SharedCalendarIDs: []string{}, Calendars: []calendarView{}, LastSyncedAt: c.LastSyncedAt, Error: c.Error}
	for _, src := range sources {
		view := calendarView{ID: src.CalendarID, Name: src.Name, Primary: src.Primary}
		if src.Color != "" {
			view.Color = &src.Color
		}
		v.Calendars = append(v.Calendars, view)
		if src.Busy {
			v.BusyCalendarIDs = append(v.BusyCalendarIDs, src.CalendarID)
		}
		if src.Shared {
			v.SharedCalendarIDs = append(v.SharedCalendarIDs, src.CalendarID)
		}
	}
	return v, nil
}

func (s *Service) configured() []string {
	out := []string{}
	for _, p := range []string{"google", "microsoft"} {
		if s.providers[p] != nil {
			out = append(out, p)
		}
	}
	return out
}

// list answers the person's own connections in the workspace, of providers this installation offers.
func (s *Service) list(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	conns, err := s.db.CalendarConnections(r.Context(), sess.Workspace.ID, sess.User.ID)
	if err != nil {
		return err
	}
	out := []connectionView{}
	for _, c := range conns {
		if s.providers[c.Provider] == nil {
			continue
		}
		v, err := s.view(r.Context(), c)
		if err != nil {
			return err
		}
		out = append(out, v)
	}
	zoom, err := s.zoomState(r.Context(), sess)
	if err != nil {
		return err
	}
	auth.WriteJSON(w, http.StatusOK, map[string]any{"providers": s.configured(), "data": out, "zoom": zoom})
	return nil
}

// own is the person's connection id of the workspace; another person's or another workspace's is 404.
func (s *Service) own(ctx context.Context, sess store.Session, id string) (store.CalendarConnection, error) {
	c, err := s.db.CalendarConnection(ctx, sess.Workspace.ID, id)
	if err == nil && (c.UserID != sess.User.ID || s.providers[c.Provider] == nil) {
		err = store.ErrNotFound
	}
	return c, err
}

// requireFeature: Google and Microsoft calendars and the iCal feed are a paid feature.
func (s *Service) requireFeature(ctx context.Context, workspaceID string) error {
	return s.db.RequireFeature(ctx, workspaceID, store.FeatureCalendarSync)
}

func (s *Service) patch(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	c, err := s.own(r.Context(), sess, r.PathValue("id"))
	if err != nil {
		return err
	}
	if err := s.requireFeature(r.Context(), sess.Workspace.ID); err != nil {
		return err
	}
	var in struct {
		PushCalendarID    *string   `json:"push_calendar_id"`
		BusyCalendarIDs   *[]string `json:"busy_calendar_ids"`
		SharedCalendarIDs *[]string `json:"shared_calendar_ids"`
	}
	if !s.auth.Decode(w, r, &in) {
		return nil
	}
	sources, err := s.db.CalendarSources(r.Context(), c.ID)
	if err != nil {
		return err
	}
	known := func(id string) bool {
		return slices.ContainsFunc(sources, func(src store.CalendarSource) bool { return src.CalendarID == id })
	}
	fields := map[string]string{}
	if in.PushCalendarID != nil && !known(*in.PushCalendarID) {
		fields["push_calendar_id"] = "unknown"
	}
	if in.BusyCalendarIDs != nil && (len(*in.BusyCalendarIDs) > 50 || slices.ContainsFunc(*in.BusyCalendarIDs, func(id string) bool { return !known(id) })) {
		fields["busy_calendar_ids"] = "unknown"
	}
	if in.SharedCalendarIDs != nil && (len(*in.SharedCalendarIDs) > 50 || slices.ContainsFunc(*in.SharedCalendarIDs, func(id string) bool { return !known(id) })) {
		fields["shared_calendar_ids"] = "unknown"
	}
	if len(fields) > 0 {
		return auth.Error(http.StatusUnprocessableEntity, "validation_failed", "Choose calendars of this account.", map[string]any{"fields": fields})
	}
	now := s.now()
	err = s.db.Tx(r.Context(), func(q store.Q) error {
		if in.BusyCalendarIDs != nil {
			if err := q.SetBusyCalendars(r.Context(), c.ID, *in.BusyCalendarIDs, now); err != nil {
				return err
			}
		}
		if in.SharedCalendarIDs != nil {
			if err := s.setShared(r.Context(), q, sess, c, sources, *in.SharedCalendarIDs); err != nil {
				return err
			}
		}
		if in.PushCalendarID == nil || (c.PushCalendarID != nil && *c.PushCalendarID == *in.PushCalendarID) {
			return nil
		}
		if err := q.SetPushCalendar(r.Context(), sess.Workspace.ID, c.ID, in.PushCalendarID, now); err != nil {
			return err
		}
		return s.enqueueAll(r.Context(), q, c) // each push moves its event to the new calendar
	})
	if err != nil {
		return err
	}
	c, err = s.db.CalendarConnection(r.Context(), sess.Workspace.ID, c.ID)
	if err != nil {
		return err
	}
	v, err := s.view(r.Context(), c)
	if err != nil {
		return err
	}
	auth.WriteJSON(w, http.StatusOK, map[string]any{"data": v})
	return nil
}

// setShared lets other members see the details of exactly ids' events; a change is audited with the number of
// calendars shared before and after (never their names).
func (s *Service) setShared(ctx context.Context, q store.Q, sess store.Session, c store.CalendarConnection, sources []store.CalendarSource,
	ids []string) error {
	before := 0
	changed := false
	for _, src := range sources {
		if src.Shared {
			before++
		}
		changed = changed || src.Shared != slices.Contains(ids, src.CalendarID)
	}
	if !changed {
		return nil
	}
	if err := q.SetSharedCalendars(ctx, c.ID, ids); err != nil {
		return err
	}
	after := 0
	for _, src := range sources {
		if slices.Contains(ids, src.CalendarID) {
			after++
		}
	}
	change := "hidden"
	if after > 0 {
		change = "shared"
	}
	return s.audit(ctx, q, c.WorkspaceID, &sess.User.ID, c.ID, "scheduling.calendar_sharing_changed",
		map[string]any{"provider": c.Provider, "change": change, "shared_before": before, "shared_after": after})
}

// enqueueAll queues a push of the host's open sessions from now on and of every event the connection pushed.
func (s *Service) enqueueAll(ctx context.Context, q store.Q, c store.CalendarConnection) error {
	now := s.now()
	open, err := q.SchedOccurrences(ctx, c.WorkspaceID, store.SchedOccurrenceFilter{From: &now, HostIDs: []string{c.UserID},
		Statuses: openStatuses})
	if err != nil {
		return err
	}
	links, err := q.CalendarLinksOfConnection(ctx, c.ID)
	if err != nil {
		return err
	}
	ids := make([]string, 0, len(open)+len(links))
	for _, o := range open {
		ids = append(ids, o.ID)
	}
	for _, l := range links {
		ids = append(ids, l.OccurrenceID)
	}
	if len(ids) == 0 {
		return nil
	}
	return q.EnqueueCalendarPush(ctx, c.WorkspaceID, ids, now)
}

var openStatuses = []string{"requested", "scheduled", "rescheduled"}

func isOpen(status string) bool { return slices.Contains(openStatuses, status) }

// syncNow refreshes the account's calendar list and imports every busy calendar before it answers (what the time
// budget leaves is due at once for the import job).
func (s *Service) syncNow(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	c, err := s.own(r.Context(), sess, r.PathValue("id"))
	if err != nil {
		return err
	}
	if err := s.requireFeature(r.Context(), sess.Workspace.ID); err != nil {
		return err
	}
	if !s.syncLimit.AllowKey(c.ID) {
		return errSyncSoon
	}
	if c.Status == "active" {
		ctx, cancel := context.WithTimeout(r.Context(), meetingTimeout)
		err := s.refreshCalendars(ctx, c)
		cancel()
		if err != nil {
			s.log.WarnContext(r.Context(), "calendar list refresh failed", "connection", c.ID, "error", err)
		}
		if !errors.Is(err, errAuth) {
			if err := s.importNow(r.Context(), c.ID); err != nil {
				return err
			}
		}
	}
	w.WriteHeader(http.StatusAccepted)
	return nil
}

// importNowBudget bounds an import a person waits for (Sync now, connecting).
const importNowBudget = 15 * time.Second

// importNow imports the connection's busy calendars at once, within importNowBudget; a calendar not reached in time
// stays due now for the import job. A refused grant marks the connection revoked (importSource).
func (s *Service) importNow(ctx context.Context, connectionID string) error {
	sources, err := s.db.CalendarSources(ctx, connectionID)
	if err != nil {
		return err
	}
	ictx, cancel := context.WithTimeout(ctx, importNowBudget)
	defer cancel()
	for _, src := range sources {
		if !src.Busy {
			continue
		}
		if ictx.Err() == nil {
			err := s.importSource(ictx, src)
			if err == nil {
				continue
			}
			s.log.WarnContext(ctx, "calendar import failed", "connection", connectionID, "error", err)
			if ictx.Err() == nil {
				continue // importSource already set its retry
			}
		}
		if err := s.db.MarkSourceDue(context.WithoutCancel(ctx), connectionID, src.CalendarID, false, s.now()); err != nil {
			return err
		}
	}
	return nil
}

// check asks the provider about each of the person's active connections (each at most once a minute), so a grant
// revoked outside is found as soon as Scheduling or its settings open: such a connection is marked revoked, its busy
// times go and its member is told. revoked counts those found now.
func (s *Service) check(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	conns, err := s.db.CalendarConnections(r.Context(), sess.Workspace.ID, sess.User.ID)
	if err != nil {
		return err
	}
	revoked := 0
	for _, c := range conns {
		if c.Status != "active" || s.providers[c.Provider] == nil || !s.checkLimit.AllowKey(c.ID) {
			continue
		}
		ctx, cancel := context.WithTimeout(r.Context(), meetingTimeout)
		err := s.refreshCalendars(ctx, c)
		cancel()
		switch {
		case errors.Is(err, errAuth):
			revoked++
		case err != nil:
			s.log.WarnContext(r.Context(), "calendar check failed", "connection", c.ID, "error", err)
		}
	}
	auth.WriteJSON(w, http.StatusOK, map[string]any{"revoked": revoked})
	return nil
}

func (s *Service) refreshCalendars(ctx context.Context, c store.CalendarConnection) error {
	p := s.providers[c.Provider]
	sess, err := s.session(ctx, c, true)
	if err != nil {
		return s.failed(ctx, c, err)
	}
	cals, err := p.calendars(ctx, sess)
	if err != nil {
		return s.failed(ctx, c, err)
	}
	return s.db.SaveCalendarSources(ctx, c.ID, sourcesOf(c.ID, cals, nil), s.now())
}

// sourcesOf makes calendars sources; busy ticks those ids (existing sources keep their own choice).
func sourcesOf(connectionID string, cals []calendar, busy []string) []store.CalendarSource {
	out := make([]store.CalendarSource, len(cals))
	for i, c := range cals {
		out[i] = store.CalendarSource{ConnectionID: connectionID, CalendarID: c.ID, Name: c.Name, Primary: c.Primary, Color: c.Color, Busy: slices.Contains(busy, c.ID)}
	}
	return out
}

// disconnect removes the connection at once; its pushed events (unless keep_events=true), watches and the grant are
// removed at the provider afterwards.
func (s *Service) disconnect(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	c, err := s.db.CalendarConnection(r.Context(), sess.Workspace.ID, r.PathValue("id"))
	if err != nil {
		return err
	}
	if c.UserID != sess.User.ID && sess.Role != "owner" && sess.Role != "admin" {
		return store.ErrNotFound
	}
	keep := r.URL.Query().Get("keep_events") == "true"
	var links []store.CalendarLink
	if !keep {
		if links, err = s.db.CalendarLinksOfConnection(r.Context(), c.ID); err != nil {
			return err
		}
	}
	watches, err := s.db.CalendarWatches(r.Context(), c.ID)
	if err != nil {
		return err
	}
	err = s.db.Tx(r.Context(), func(q store.Q) error {
		if err := q.DeleteCalendarConnection(r.Context(), sess.Workspace.ID, c.ID); err != nil {
			return err
		}
		return s.audit(r.Context(), q, c.WorkspaceID, &sess.User.ID, c.ID, "scheduling.calendar_disconnected", map[string]any{"provider": c.Provider})
	})
	if err != nil {
		return err
	}
	if p := s.providers[c.Provider]; p != nil && c.Status != "revoked" {
		ctx := context.WithoutCancel(r.Context())
		s.async(func() { s.cleanUp(ctx, p, c, links, watches) })
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// cleanUp removes a disconnected connection's events and watches, then revokes its grant (Google). shortcut: in
// memory; an instance stopping meanwhile leaves the rest in the member's calendar. Queue it if that matters.
func (s *Service) cleanUp(ctx context.Context, p provider, c store.CalendarConnection, links []store.CalendarLink, watches []store.CalendarWatch) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()
	sess, err := s.session(ctx, c, false)
	if err != nil {
		s.log.WarnContext(ctx, "calendar clean-up: no access", "connection", c.ID, "error", err)
		return
	}
	for _, l := range links {
		if l.Adopted { // the member's own event before it was linked: it stays theirs
			continue
		}
		cal, id := splitExternal(l.ExternalID)
		if err := p.remove(ctx, sess, cal, id); err != nil {
			s.log.WarnContext(ctx, "calendar clean-up: event not removed", "connection", c.ID, "error", err)
		}
	}
	for _, wt := range watches {
		if err := p.unwatch(ctx, sess, wt); err != nil {
			s.log.WarnContext(ctx, "calendar clean-up: watch not stopped", "connection", c.ID, "error", err)
		}
	}
	if refresh, err := s.seal.open(c.WorkspaceID, c.ID, "refresh", c.RefreshToken); err == nil {
		if err := p.revoke(ctx, refresh); err != nil {
			s.log.WarnContext(ctx, "calendar clean-up: grant not revoked", "connection", c.ID, "error", err)
		}
	}
}

// session opens the connection's access token, refreshing it when it expires within a minute; save stores the new
// one (false for a connection already deleted). A refused refresh is errAuth.
func (s *Service) session(ctx context.Context, c store.CalendarConnection, save bool) (session, error) {
	if c.AccessExpiresAt != nil && c.AccessExpiresAt.After(s.now().Add(time.Minute)) && c.AccessToken != nil {
		access, err := s.seal.open(c.WorkspaceID, c.ID, "access", c.AccessToken)
		if err == nil {
			return session{id: c.ID, access: access}, nil
		}
	}
	p := s.providers[c.Provider]
	if p == nil || c.RefreshToken == nil {
		return session{}, errAuth
	}
	refresh, err := s.seal.open(c.WorkspaceID, c.ID, "refresh", c.RefreshToken)
	if err != nil {
		return session{}, fmt.Errorf("open refresh token: %w", err)
	}
	tok, err := p.oauth().TokenSource(s.httpContext(ctx, p), &oauth2.Token{RefreshToken: refresh, Expiry: time.Unix(1, 0)}).Token()
	if re, ok := errors.AsType[*oauth2.RetrieveError](err); ok && (re.ErrorCode == "invalid_grant" || (re.Response != nil && re.Response.StatusCode == http.StatusUnauthorized)) {
		return session{}, errAuth
	}
	if err != nil {
		return session{}, fmt.Errorf("refresh %s token: %w", c.Provider, err)
	}
	if save {
		sealedAccess, err := s.seal.seal(c.WorkspaceID, c.ID, "access", tok.AccessToken)
		if err != nil {
			return session{}, err
		}
		var sealedRefresh []byte
		if tok.RefreshToken != "" && tok.RefreshToken != refresh { // Microsoft rotates it
			if sealedRefresh, err = s.seal.seal(c.WorkspaceID, c.ID, "refresh", tok.RefreshToken); err != nil {
				return session{}, err
			}
		}
		expiry := tok.Expiry.UTC()
		if err := s.db.SaveCalendarTokens(ctx, c.ID, sealedAccess, sealedRefresh, &expiry, s.now()); err != nil {
			return session{}, err
		}
	}
	return session{id: c.ID, access: tok.AccessToken}, nil
}

// httpContext makes the oauth2 package use the provider's client (its timeout).
func (s *Service) httpContext(ctx context.Context, p provider) context.Context {
	var hc *http.Client
	switch v := p.(type) {
	case *google:
		hc = v.http
	case *microsoft:
		hc = v.http
	}
	return context.WithValue(ctx, oauth2.HTTPClient, hc)
}

// failed turns a refused token into a revoked connection (the member is told) and hands err back.
func (s *Service) failed(ctx context.Context, c store.CalendarConnection, err error) error {
	if errors.Is(err, errAuth) {
		if rerr := s.markRevoked(ctx, c); rerr != nil {
			return errors.Join(err, rerr)
		}
	}
	return err
}

// markRevoked stops a connection whose grant the provider refused, drops its tokens and imported busy times and tells
// its member, once however many paths find it.
func (s *Service) markRevoked(ctx context.Context, c store.CalendarConnection) error {
	return s.db.Tx(ctx, func(q store.Q) error {
		if revoked, err := q.RevokeCalendarConnection(ctx, c.ID, s.now()); err != nil || !revoked {
			return err
		}
		return s.notify(ctx, q, c, "scheduling.calendar_disconnected", map[string]any{"provider": c.Provider, "account_email": c.AccountEmail}, true)
	})
}

// notify tells the connection's member (scheduling notifications contract); email only for what needs them to act.
func (s *Service) notify(ctx context.Context, q store.Q, c store.CalendarConnection, event string, data map[string]any, email bool) error {
	return q.Notify(ctx, c.WorkspaceID, event, data, store.EventDefaults{Bell: true, Email: email, EmailOffered: true},
		store.NotifyTo{UserIDs: []string{c.UserID}}, s.now())
}

func (s *Service) audit(ctx context.Context, q store.Q, workspaceID string, actor *string, subject, kind string, payload map[string]any) error {
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	return q.LogEvent(ctx, store.FinancialEvent{WorkspaceID: workspaceID, Kind: kind, SubjectType: "calendar", SubjectID: subject,
		ActorID: actor, At: s.now(), Payload: raw})
}

// Enabled reports whether any calendar provider is offered (the sync jobs have nothing to do otherwise; Zoom has none).
func (s *Service) Enabled() bool { return len(s.providers) > 0 }
