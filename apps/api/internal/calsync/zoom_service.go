package calsync

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"time"

	"golang.org/x/oauth2"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

// Zoom connections and meetings. The OAuth round trip is the calendars' (sealed state, nonce and PKCE in an HttpOnly
// cookie bound to the signed-in session), on its own cookie and path. Tokens are sealed like calendar tokens.

const (
	zoomCookie = "helvetly_zoom_oauth"
	zoomPath   = "/api/v1/scheduling/zoom"
)

var errZoomUnavailable = auth.Error(http.StatusUnprocessableEntity, "meeting_provider",
	"Connect your Zoom account first: the meeting is made through it.", nil)

type zoomView struct {
	AccountEmail string `json:"account_email"`
	Status       string `json:"status"`
}

// zoomState is the list's zoom part: null when this installation does not offer Zoom.
func (s *Service) zoomState(ctx context.Context, sess store.Session) (any, error) {
	if s.zoom == nil {
		return nil, nil
	}
	c, err := s.db.ZoomConnection(ctx, sess.Workspace.ID, sess.User.ID)
	if errors.Is(err, store.ErrNotFound) {
		return map[string]any{"connection": nil}, nil
	}
	if err != nil {
		return nil, err
	}
	return map[string]any{"connection": zoomView{AccountEmail: c.AccountEmail, Status: c.Status}}, nil
}

func (s *Service) setZoomCookie(w http.ResponseWriter, value string, maxAge int) {
	http.SetCookie(w, &http.Cookie{Name: zoomCookie, Value: value, Path: zoomPath, MaxAge: maxAge, HttpOnly: true,
		Secure: s.cookieSecure, SameSite: http.SameSiteLaxMode})
}

func (s *Service) zoomConnect(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	if s.zoom == nil {
		return errNoProvider
	}
	if err := s.requireFeature(r.Context(), sess.Workspace.ID); err != nil {
		return err
	}
	st := oauthState{State: rand.Text(), Verifier: oauth2.GenerateVerifier(), Provider: "zoom", UserID: sess.User.ID,
		Workspace: sess.Workspace.ID, SessionID: sess.ID, Expires: s.now().Add(stateTTL).Unix(), Popup: r.URL.Query().Get("popup") == "1"}
	sealed, err := s.seal.cookie(st)
	if err != nil {
		return err
	}
	s.setZoomCookie(w, sealed, int(stateTTL.Seconds()))
	http.Redirect(w, r, s.zoom.cfg.AuthCodeURL(st.State, oauth2.S256ChallengeOption(st.Verifier)), http.StatusFound)
	return nil
}

// zoomCallback lands on /settings/scheduling?zoom=connected or ?zoom_error=<code> (with popup=1 when the session
// drawer opened it in a window of its own, which then closes).
func (s *Service) zoomCallback(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	if s.zoom == nil {
		return errNoProvider
	}
	var sealed string
	if c, err := r.Cookie(zoomCookie); err == nil {
		sealed = c.Value
	}
	s.setZoomCookie(w, "", -1)
	var st oauthState
	code := s.zoomComplete(r.Context(), sess, sealed, &st, r.URL.Query())
	q := url.Values{}
	if code == "" {
		q.Set("zoom", "connected")
	} else {
		q.Set("zoom_error", code)
	}
	if st.Popup {
		q.Set("popup", "1")
	}
	http.Redirect(w, r, "/settings/scheduling?"+q.Encode(), http.StatusFound)
	return nil
}

func (s *Service) zoomComplete(ctx context.Context, sess store.Session, sealed string, st *oauthState, query url.Values) string {
	if sealed == "" || s.seal.uncookie(sealed, st) != nil || s.now().Unix() > st.Expires || st.Provider != "zoom" ||
		subtle.ConstantTimeCompare([]byte(query.Get("state")), []byte(st.State)) != 1 ||
		st.UserID != sess.User.ID || st.Workspace != sess.Workspace.ID || st.SessionID != sess.ID {
		*st = oauthState{Popup: st.Popup}
		return errExpired
	}
	if query.Get("error") != "" {
		return errCancelled
	}
	if s.requireFeature(ctx, sess.Workspace.ID) != nil {
		return errFailed
	}
	failed := func(msg string, err error) string {
		s.log.WarnContext(ctx, "zoom connect failed: "+msg, "error", err)
		return errFailed
	}
	xctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	tok, err := s.zoom.cfg.Exchange(context.WithValue(xctx, oauth2.HTTPClient, s.zoom.http), query.Get("code"),
		oauth2.VerifierOption(st.Verifier))
	if err != nil {
		return failed("code exchange", err)
	}
	scopes := grantedScopes(tok)
	if !zoomScopesOK(scopes) || tok.RefreshToken == "" {
		return errScopes
	}
	acct, err := s.zoom.me(xctx, session{id: "zoom-connect", access: tok.AccessToken})
	if err != nil {
		return failed("account", err)
	}
	c := store.ZoomConnection{ID: auth.NewID("zom"), WorkspaceID: sess.Workspace.ID, UserID: sess.User.ID, AccountEmail: acct.Email,
		ExternalAccountID: acct.Subject, Scopes: scopes, CreatedAt: s.now()}
	if old, err := s.db.ZoomConnection(ctx, sess.Workspace.ID, sess.User.ID); err == nil {
		if old.Status == "active" && old.ExternalAccountID != acct.Subject {
			return errConnected
		}
		c.ID = old.ID // tokens are sealed to the row they are stored in
	} else if !errors.Is(err, store.ErrNotFound) {
		return failed("read", err)
	}
	access, err1 := s.seal.seal(c.WorkspaceID, c.ID, "access", tok.AccessToken)
	refresh, err2 := s.seal.seal(c.WorkspaceID, c.ID, "refresh", tok.RefreshToken)
	if err := errors.Join(err1, err2); err != nil {
		return failed("seal", err)
	}
	expiry := tok.Expiry.UTC()
	c.AccessToken, c.RefreshToken, c.AccessExpiresAt = access, refresh, &expiry
	err = s.db.Tx(ctx, func(q store.Q) error {
		saved, err := q.SaveZoomConnection(ctx, c)
		if err != nil {
			return err
		}
		return s.audit(ctx, q, c.WorkspaceID, &sess.User.ID, saved.ID, "scheduling.zoom_connected", map[string]any{"provider": "zoom"})
	})
	switch {
	case errors.Is(err, store.ErrZoomConnected):
		return errConnected
	case err != nil:
		return failed("store", err)
	}
	return ""
}

// zoomDisconnect removes the member's own connection at once and revokes the grant afterwards. Meetings already made
// stay in their Zoom account, so the links clients have keep working.
func (s *Service) zoomDisconnect(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	if s.zoom == nil {
		return errNoProvider
	}
	c, err := s.db.ZoomConnection(r.Context(), sess.Workspace.ID, sess.User.ID)
	if err != nil {
		return err
	}
	err = s.db.Tx(r.Context(), func(q store.Q) error {
		if err := q.DeleteZoomConnection(r.Context(), c.WorkspaceID, c.ID); err != nil {
			return err
		}
		return s.audit(r.Context(), q, c.WorkspaceID, &sess.User.ID, c.ID, "scheduling.zoom_disconnected", map[string]any{"provider": "zoom"})
	})
	if err != nil {
		return err
	}
	ctx := context.WithoutCancel(r.Context())
	s.async(func() { s.revokeZoom(ctx, c) })
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (s *Service) revokeZoom(ctx context.Context, c store.ZoomConnection) {
	if c.Status == "revoked" || c.RefreshToken == nil {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	refresh, err := s.seal.open(c.WorkspaceID, c.ID, "refresh", c.RefreshToken)
	if err == nil {
		err = s.zoom.revokeToken(ctx, refresh)
	}
	if err != nil {
		s.log.WarnContext(ctx, "zoom grant not revoked", "connection", c.ID, "error", err)
	}
}

// zoomLeaving reads the Zoom connections of a member leaving (or of every member, userID "") before their rows go.
func (s *Service) zoomLeaving(ctx context.Context, workspaceID, userID string) ([]store.ZoomConnection, error) {
	if s.zoom == nil {
		return nil, nil
	}
	if userID == "" {
		return s.db.WorkspaceZoomConnections(ctx, workspaceID)
	}
	c, err := s.db.ZoomConnection(ctx, workspaceID, userID)
	if errors.Is(err, store.ErrNotFound) {
		return nil, nil
	}
	return []store.ZoomConnection{c}, err
}

// zoomSession opens the access token, refreshing it (Zoom rotates the refresh token) when it expires within a minute.
// A refused refresh revokes the connection: the member connects again.
func (s *Service) zoomSession(ctx context.Context, c store.ZoomConnection) (session, error) {
	if c.Status != "active" || c.RefreshToken == nil {
		return session{}, errAuth
	}
	if c.AccessExpiresAt != nil && c.AccessExpiresAt.After(s.now().Add(time.Minute)) && c.AccessToken != nil {
		if access, err := s.seal.open(c.WorkspaceID, c.ID, "access", c.AccessToken); err == nil {
			return session{id: c.ID, access: access}, nil
		}
	}
	refresh, err := s.seal.open(c.WorkspaceID, c.ID, "refresh", c.RefreshToken)
	if err != nil {
		return session{}, fmt.Errorf("open zoom refresh token: %w", err)
	}
	tok, err := s.zoom.cfg.TokenSource(context.WithValue(ctx, oauth2.HTTPClient, s.zoom.http),
		&oauth2.Token{RefreshToken: refresh, Expiry: time.Unix(1, 0)}).Token()
	if re, ok := errors.AsType[*oauth2.RetrieveError](err); ok && (re.ErrorCode == "invalid_grant" || re.ErrorCode == "invalid_request" ||
		(re.Response != nil && re.Response.StatusCode == http.StatusUnauthorized)) {
		if rerr := s.db.RevokeZoom(ctx, c.ID, s.now()); rerr != nil {
			return session{}, errors.Join(errAuth, rerr)
		}
		return session{}, errAuth
	}
	if err != nil {
		return session{}, fmt.Errorf("refresh zoom token: %w", err)
	}
	sealedAccess, err := s.seal.seal(c.WorkspaceID, c.ID, "access", tok.AccessToken)
	if err != nil {
		return session{}, err
	}
	var sealedRefresh []byte
	if tok.RefreshToken != "" && tok.RefreshToken != refresh {
		if sealedRefresh, err = s.seal.seal(c.WorkspaceID, c.ID, "refresh", tok.RefreshToken); err != nil {
			return session{}, err
		}
	}
	expiry := tok.Expiry.UTC()
	if err := s.db.SaveZoomTokens(ctx, c.ID, sealedAccess, sealedRefresh, &expiry, s.now()); err != nil {
		return session{}, err
	}
	return session{id: c.ID, access: tok.AccessToken}, nil
}

// createZoomMeeting makes the event's meeting through the host's Zoom: a scheduled one for a one-off, a recurring one
// without a fixed time for a series.
func (s *Service) createZoomMeeting(ctx context.Context, e store.SchedEvent, first store.SchedOccurrence) (string, string, error) {
	if s.zoom == nil {
		return "", "", errZoomUnavailable
	}
	workspaceID := e.WorkspaceID
	c, err := s.db.ZoomConnection(ctx, workspaceID, deref(e.HostUserID))
	if errors.Is(err, store.ErrNotFound) {
		return "", "", errZoomUnavailable
	}
	if err != nil {
		return "", "", err
	}
	ctx, cancel := context.WithTimeout(ctx, meetingTimeout)
	defer cancel()
	sess, err := s.zoomSession(ctx, c)
	if err != nil {
		s.log.WarnContext(ctx, "zoom meeting: no access", "connection", c.ID, "error", err)
		return "", "", errZoomUnavailable
	}
	m := zoomMeeting{Topic: s.zoomTopic(ctx, workspaceID, cmpOr(deref(first.Title), e.Title, "Session"), e.ClientID)}
	recurring := e.RRule != nil
	if !recurring {
		m.Start, m.Minutes, m.TimeZone = first.StartsAt, int(first.EndsAt.Sub(first.StartsAt).Minutes()), e.TimeZone
	}
	id, join, err := s.zoom.create(ctx, sess, m)
	if err != nil {
		s.log.WarnContext(ctx, "zoom meeting failed", "connection", c.ID, "error", err)
		return "", "", ErrMeetingUnavailable
	}
	// Stored and queued at once, outside the caller's transaction: if that rolls back, the check finds no session
	// holding the meeting and deletes it; if it commits, the check gives it the client's name when the same write made
	// the client.
	dctx := context.WithoutCancel(ctx)
	if err := s.db.CreateZoomMeeting(dctx, store.ZoomMeeting{WorkspaceID: workspaceID, MeetingID: id,
		ConnectionID: c.ID, EventID: first.EventID, Recurring: recurring, CreatedAt: s.now()}); err != nil {
		return "", "", err
	}
	if err := s.db.EnqueueZoomMeeting(dctx, workspaceID, id, s.now().Add(zoomOrphanCheck), s.now()); err != nil {
		return "", "", err
	}
	return join, id, nil
}

// zoomTopic names the meeting as the pushed calendar events are named: the title and the client (when it can be read;
// a client made in the same write cannot yet).
func (s *Service) zoomTopic(ctx context.Context, workspaceID, title, clientID string) string {
	if name, err := (*lookups)(nil).client(ctx, s.db, workspaceID, clientID); err == nil && name != "" {
		return title + " · " + name
	}
	return title
}

const (
	zoomEvery = 5 * time.Second
	zoomLease = 2 * time.Minute
	zoomBatch = 50
	// zoomOrphanCheck: a meeting just made is checked once this much later, when the write that made it has long
	// committed or rolled back; with no session holding it then, it is deleted.
	zoomOrphanCheck = 10 * time.Minute
)

// ZoomEnabled reports whether Zoom is offered (its job has nothing to do otherwise).
func (s *Service) ZoomEnabled() bool { return s.zoom != nil }

// RunZoom works the Zoom meeting queue every 5 s.
func (s *Service) RunZoom(ctx context.Context) { every(ctx, zoomEvery, s.ZoomTick) }

// ZoomTick claims due meetings (leased, so other instances skip them) and brings each up to date. A failure is retried
// with backoff for a day; a meeting already gone at Zoom, or a connection gone or refused, is done.
func (s *Service) ZoomTick(ctx context.Context) {
	now := s.now()
	due, err := s.db.ClaimZoomQueue(ctx, now, now.Add(zoomLease), zoomBatch)
	if err != nil {
		s.log.ErrorContext(ctx, "zoom queue claim failed", "error", err)
		return
	}
	for _, r := range due {
		err := s.syncQueued(ctx, r)
		switch {
		case err == nil || errors.Is(err, errAuth) || errors.Is(err, store.ErrNotFound):
			if errors.Is(err, errAuth) {
				s.log.WarnContext(ctx, "zoom meeting left as it is: no access", "meeting", r.MeetingID)
			}
			err = s.db.FinishZoomQueue(ctx, r)
		case s.now().Sub(r.QueuedAt) > giveUpAfter:
			s.log.ErrorContext(ctx, "zoom meeting given up", "meeting", r.MeetingID, "error", err)
			err = s.db.FinishZoomQueue(ctx, r)
		default:
			s.log.WarnContext(ctx, "zoom meeting update failed", "meeting", r.MeetingID, "error", err)
			err = s.db.RetryZoomQueue(ctx, r, s.now().Add(backoff(r.Attempts)), err.Error())
		}
		if err != nil {
			s.log.ErrorContext(ctx, "zoom queue not updated", "meeting", r.MeetingID, "error", err)
		}
	}
}

func (s *Service) syncQueued(ctx context.Context, r store.QueuedZoomMeeting) error {
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	m, err := s.db.ZoomMeeting(ctx, r.WorkspaceID, r.MeetingID)
	if err != nil {
		return err
	}
	return s.syncZoomMeeting(ctx, m)
}

// syncZoomMeeting deletes a meeting no open session holds and otherwise gives it its sessions' title and client (and a
// one-off's time). A meeting gone at Zoom is forgotten.
func (s *Service) syncZoomMeeting(ctx context.Context, m store.ZoomMeeting) error {
	use, err := s.db.ZoomMeetingUse(ctx, m.WorkspaceID, m.MeetingID, s.now())
	if err != nil {
		return err
	}
	c, err := s.db.ZoomConnectionByID(ctx, m.ConnectionID)
	if err != nil {
		return err
	}
	sess, err := s.zoomSession(ctx, c)
	if err != nil {
		return err
	}
	if use.Live {
		want := zoomMeeting{Topic: s.zoomTopic(ctx, m.WorkspaceID, use.Title, use.ClientID)}
		if !m.Recurring { // a series' meeting has no fixed time: one link for every session
			want.Start, want.Minutes, want.TimeZone = use.StartsAt, int(use.EndsAt.Sub(use.StartsAt).Minutes()), use.TimeZone
		}
		err := s.zoom.update(ctx, sess, m.MeetingID, want)
		if !errors.Is(err, errGone) {
			return err // updated, or failed
		}
	} else if err := s.zoom.remove(ctx, sess, m.MeetingID); err != nil {
		return err
	}
	return s.db.DeleteZoomMeeting(ctx, m.WorkspaceID, m.MeetingID)
}
