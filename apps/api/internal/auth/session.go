package auth

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"net"
	"net/http"
	"time"

	"helvetly.com/api/internal/store"
)

// Sessions: the cookie carries a random token, the database only its SHA-256. Every sign-in makes a new
// session (no fixation). A cookie-authenticated request that changes something must carry the session's
// CSRF token in X-CSRF-Token.

const (
	sessionCookie = "helvetly_session"
	csrfHeader    = "X-CSRF-Token"
)

// Revision dates of apps/web/content/legal/{terms,privacy-policy}.md.
const onboardingTermsVersion = "terms:2026-11-29,privacy:2026-11-29"

type newSession struct {
	createdAccount bool
	token, csrf    string
	challenge      string
	linked         bool
	expires        time.Time
}

func (s *Service) createSession(ctx context.Context, q store.Q, userID, workspaceID string) (newSession, error) {
	now := s.now()
	ns := newSession{token: rand.Text(), csrf: rand.Text(), expires: now.Add(s.cfg.SessionTTL)}
	id := NewID("ses")
	if err := q.CreateSession(ctx, id, hashSecret(ns.token), ns.csrf, userID, workspaceID, now, ns.expires); err != nil {
		return newSession{}, err
	}
	if client, ok := ctx.Value(sessionClientKey{}).(sessionClient); ok {
		if err := q.SetSessionMetadata(ctx, id, client.agent, client.ip); err != nil {
			return newSession{}, err
		}
	}
	return ns, nil
}

type sessionClientKey struct{}
type sessionClient struct{ agent, ip string }

func withSessionClient(r *http.Request) context.Context {
	ip, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		ip = r.RemoteAddr
	}
	return context.WithValue(r.Context(), sessionClientKey{}, sessionClient{truncateRunes(r.UserAgent(), 512), ip})
}

func (s *Service) setSessionCookie(w http.ResponseWriter, ns newSession) {
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: ns.token, Path: "/", Expires: ns.expires,
		HttpOnly: true, Secure: s.cfg.CookieSecure, SameSite: http.SameSiteLaxMode})
}

// SignedIn lets the request through with its session, or answers 401; unsafe methods also need the CSRF token.
// A request with an Authorization header is an API token instead (tokens.go): no cookie, no CSRF.
func (s *Service) SignedIn(next func(http.ResponseWriter, *http.Request, store.Session)) http.HandlerFunc {
	return s.signedIn(next, true)
}

// SignedInMCP authenticates the RPC envelope. Its handler counts the request once it has decoded the tool.
func (s *Service) SignedInMCP(next func(http.ResponseWriter, *http.Request, store.Session)) http.HandlerFunc {
	return s.signedIn(next, false)
}

// CookieSession resolves the live membership for an ongoing session-only operation.
func (s *Service) CookieSession(ctx context.Context, q store.Q, r *http.Request) (store.Session, error) {
	return CookieSession(ctx, q, r, s.now())
}

// CookieSession resolves a browser session for handlers that also serve signed-out recipients.
func CookieSession(ctx context.Context, q store.Q, r *http.Request, now time.Time) (store.Session, error) {
	c, err := r.Cookie(sessionCookie)
	if err != nil {
		return store.Session{}, errUnauthenticated
	}
	sess, err := q.SessionByToken(ctx, hashSecret(c.Value), now)
	if errors.Is(err, store.ErrNotFound) {
		return store.Session{}, errUnauthenticated
	}
	return sess, err
}
func (s *Service) signedIn(next func(http.ResponseWriter, *http.Request, store.Session), countToken bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if h := r.Header.Get("Authorization"); h != "" {
			if s.db.PrivateOnly() {
				s.WriteError(w, r, errTokenNotAllowed)
				return
			}
			sess, r, err := s.bearerSession(r, h, countToken)
			if err != nil {
				s.WriteError(w, r, err)
				return
			}
			next(w, r, sess)
			return
		}
		sess, err := s.CookieSession(r.Context(), s.db.Q, r)
		if err != nil {
			s.WriteError(w, r, err)
			return
		}
		safe := r.Method == http.MethodGet || r.Method == http.MethodHead || r.Method == http.MethodOptions
		if !safe && subtle.ConstantTimeCompare([]byte(r.Header.Get(csrfHeader)), []byte(sess.CSRFToken)) != 1 {
			s.WriteError(w, r, &apiError{status: http.StatusForbidden, code: "csrf_failed", message: "Missing or invalid X-CSRF-Token header."})
			return
		}
		if s.now().Sub(sess.LastActiveAt) >= 5*time.Minute {
			if err := s.db.TouchSession(r.Context(), sess.ID, s.now()); err != nil {
				s.WriteError(w, r, err)
				return
			}
		}
		next(w, r, sess)
	}
}

func (s *Service) getSession(w http.ResponseWriter, r *http.Request, sess store.Session) {
	u := sess.User
	// The business's country for every member, so Swiss-only modules can say so without reading invoice settings.
	var country string
	if !s.db.PrivateOnly() {
		var err error
		country, err = s.db.SellerCountry(r.Context(), sess.Workspace.ID)
		if err != nil {
			s.WriteError(w, r, err)
			return
		}
	}
	// effective: owners and admins have every scope a "*" reaches, plus the HR areas they hold (permissions.EffectiveHR)
	scopes := sess.Scopes
	switch sess.Role {
	case "owner":
		scopes = []string{"*:*", "write:employees", "write:payroll"}
	case "admin":
		hr := sess.Scopes
		if hr == nil {
			hr = store.AdminHR
		}
		scopes = append([]string{"*:*"}, hr...)
	}
	var language *string
	if u.Language != "" {
		language = &u.Language
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		// language: the one saved for notification emails (PUT /account/language), null before the platform saved one.
		"user": map[string]any{"id": u.ID, "email": u.Email, "name": u.Name, "avatar_url": u.AvatarURL, "language": language},
		"workspace": map[string]any{"id": sess.Workspace.ID, "name": sess.Workspace.Name, "timezone": sess.Workspace.Timezone,
			"logo_url": store.WorkspaceLogoURL(sess.Workspace.ID, sess.Workspace.LogoFileID), "country": country,
			"number_format": sess.Workspace.NumberFormat, "require_private_document_uploads": sess.Workspace.RequirePrivateDocumentUploads},
		"role":   sess.Role,
		"scopes": scopes,
		// false shows the welcome: only to the owner of a workspace that isn't set up yet.
		"onboarded":                sess.Workspace.Onboarded || sess.Role != "owner",
		"onboarding_terms_version": onboardingTermsVersion,
		"private_preview":          s.db.PrivateOnly(),
		"plan_choice_required":     s.cfg.BillingEnabled() && sess.Workspace.PlanChoiceRequired && (sess.Workspace.Onboarded || sess.Role == "owner"),
		"csrf_token":               sess.CSRFToken,
		// Pseudonyms for the platform's Google Analytics: Google never gets our ids, and they cannot be reversed.
		"analytics": map[string]string{"user_id": s.analyticsID("user", u.ID), "workspace_id": s.analyticsID("workspace", sess.Workspace.ID)},
	})
}

// analyticsID: a stable keyed hash of an id, the same for every session of it and unlinkable without SECRET_KEY.
func (s *Service) analyticsID(kind, id string) string {
	mac := hmac.New(sha256.New, s.cfg.SecretKey)
	mac.Write([]byte("analytics-" + kind + ":" + id))
	return hex.EncodeToString(mac.Sum(nil)[:12])
}

// finishOnboarding records the owner or admin's acceptance after checking the stored company details.
func (s *Service) finishOnboarding(w http.ResponseWriter, r *http.Request, sess store.Session) {
	if sess.Role != "owner" && sess.Role != "admin" {
		s.WriteError(w, r, &apiError{status: http.StatusForbidden, code: "forbidden", message: "Only an owner or admin can set up the workspace."})
		return
	}
	if sess.Workspace.Onboarded { // finished before: nothing to check again, nothing reset
		w.WriteHeader(http.StatusNoContent)
		return
	}
	var input struct {
		AcceptedTermsVersion string `json:"accepted_terms_version"`
	}
	if r.ContentLength != 0 && !s.Decode(w, r, &input) {
		return
	}
	if input.AcceptedTermsVersion == "" {
		s.WriteError(w, r, Error(http.StatusUnprocessableEntity, "onboarding_terms_required", "Accept the Terms of Service and Privacy Policy to finish setup.", nil))
		return
	}
	if input.AcceptedTermsVersion != onboardingTermsVersion {
		s.WriteError(w, r, Error(http.StatusUnprocessableEntity, "onboarding_terms_changed", "The legal documents have changed. Reload the page and accept the current versions.", nil))
		return
	}
	complete := s.CompleteOnboarding
	if s.db.PrivateOnly() {
		complete = func(ctx context.Context, _ string, mark func(store.Q) error) error {
			return s.db.Tx(ctx, mark)
		}
	}
	if complete == nil {
		s.WriteError(w, r, Error(http.StatusServiceUnavailable, "onboarding_unavailable", "The workspace cannot be set up right now. Try again later.", nil))
		return
	}
	err := complete(r.Context(), sess.Workspace.ID, func(q store.Q) error {
		ctx, ws, now := r.Context(), sess.Workspace, s.now()
		if err := q.SetWorkspaceOnboarded(ctx, ws.ID, sess.User.ID, onboardingTermsVersion, now); err != nil {
			return err
		}
		if !q.AdminAlertsEnabled() {
			return nil
		}
		who, err := q.AlertWorkspace(ctx, ws.ID)
		if err != nil {
			return err
		}
		country, signedUp, err := q.AlertSetup(ctx, ws.ID)
		if err != nil {
			return err
		}
		return q.QueueAdminAlert(ctx, setupAlert(who, country, ws.Timezone, sess.User.Language, signedUp, now))
	})
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) deleteSession(w http.ResponseWriter, r *http.Request, sess store.Session) {
	if err := s.db.DeleteSession(r.Context(), sess.ID); err != nil {
		s.WriteError(w, r, err)
		return
	}
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Path: "/", MaxAge: -1, HttpOnly: true, Secure: s.cfg.CookieSecure,
		SameSite: http.SameSiteLaxMode})
	w.WriteHeader(http.StatusNoContent)
}

// signedInResponse: the answer to a sign-in by email code or passkey.
func (s *Service) signedInResponse(w http.ResponseWriter, ns newSession, next string) {
	if ns.challenge != "" {
		WriteJSON(w, http.StatusOK, map[string]any{"two_factor_required": true, "challenge_id": ns.challenge})
		return
	}
	s.setSessionCookie(w, ns)
	WriteJSON(w, http.StatusCreated, map[string]string{"csrf_token": ns.csrf, "next": next})
}
