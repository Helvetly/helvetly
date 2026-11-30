package calsync

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"golang.org/x/oauth2"
)

// Zoom: a member's own Zoom account (a user-managed OAuth app) makes the meetings of their online sessions. One
// meeting per event: a scheduled meeting for a one-off (it follows the session's time), a recurring meeting without a
// fixed time for a series (one link for every session). Nothing is imported from Zoom.

const zoomGap = 100 * time.Millisecond

// zoomScopes are the granular scopes the app needs, each with the classic scope that covers it.
var zoomScopes = [][2]string{
	{"meeting:write:meeting", "meeting:write"},
	{"meeting:update:meeting", "meeting:write"},
	{"meeting:delete:meeting", "meeting:write"},
	{"user:read:user", "user:read"},
}

type zoom struct {
	*client
	cfg    oauth2.Config
	api    string // …/v2
	revoke string
}

// newZoom: oauthRoot and apiRoot replace https://zoom.us/oauth and https://api.zoom.us/v2 (tests).
func newZoom(clientID, secret, redirect, oauthRoot, apiRoot string) *zoom {
	oauthRoot, apiRoot = cmpOr(oauthRoot, "https://zoom.us/oauth"), cmpOr(apiRoot, "https://api.zoom.us/v2")
	return &zoom{client: newClient(zoomGap, ""), api: apiRoot, revoke: oauthRoot + "/revoke", cfg: oauth2.Config{ClientID: clientID,
		ClientSecret: secret, RedirectURL: redirect, Endpoint: oauth2.Endpoint{AuthURL: oauthRoot + "/authorize",
			TokenURL: oauthRoot + "/token", AuthStyle: oauth2.AuthStyleInHeader}}}
}

// zoomScopesOK: a granted scope may carry a suffix (meeting:write:meeting:user) or be the classic one.
func zoomScopesOK(granted []string) bool {
	granular := func(want string) bool {
		return slices.ContainsFunc(granted, func(s string) bool { return s == want || strings.HasPrefix(s, want+":") })
	}
	for _, s := range zoomScopes {
		if !granular(s[0]) && !slices.Contains(granted, s[1]) {
			return false
		}
	}
	return true
}

func (z *zoom) me(ctx context.Context, s session) (account, error) {
	var res struct {
		ID    string `json:"id"`
		Email string `json:"email"`
	}
	if err := z.call(ctx, s, http.MethodGet, z.api+"/users/me", nil, &res, nil); err != nil {
		return account{}, err
	}
	if res.ID == "" || !strings.Contains(res.Email, "@") {
		return account{}, errors.New("zoom: no account id or email")
	}
	return account{Subject: res.ID, Email: strings.ToLower(res.Email)}, nil
}

// zoomMeeting is what a meeting is made or changed with: Start zero = a recurring meeting without a fixed time.
type zoomMeeting struct {
	Topic    string
	Start    time.Time
	Minutes  int
	TimeZone string
}

func (m zoomMeeting) body() map[string]any {
	// No host video asked; the waiting room and the rest stay as the member's Zoom account has them.
	b := map[string]any{"topic": topic(m.Topic), "type": 3, "settings": map[string]any{"host_video": false}}
	if !m.Start.IsZero() {
		b["type"], b["start_time"], b["duration"] = 2, m.Start.UTC().Format("2006-01-02T15:04:05Z"), m.Minutes
		b["timezone"] = m.TimeZone
	}
	return b
}

func (z *zoom) create(ctx context.Context, s session, m zoomMeeting) (id, joinURL string, err error) {
	var res struct {
		ID      int64  `json:"id"`
		JoinURL string `json:"join_url"`
	}
	if err := z.call(ctx, s, http.MethodPost, z.api+"/users/me/meetings", m.body(), &res, nil); err != nil {
		return "", "", err
	}
	if res.ID == 0 || !strings.HasPrefix(res.JoinURL, "https://") {
		return "", "", errors.New("zoom: meeting without id or join link")
	}
	return strconv.FormatInt(res.ID, 10), res.JoinURL, nil
}

func (z *zoom) update(ctx context.Context, s session, id string, m zoomMeeting) error {
	b := m.body()
	delete(b, "type") // a meeting keeps its kind
	return z.call(ctx, s, http.MethodPatch, z.api+"/meetings/"+url.PathEscape(id), b, nil, nil)
}

func (z *zoom) remove(ctx context.Context, s session, id string) error {
	err := z.call(ctx, s, http.MethodDelete, z.api+"/meetings/"+url.PathEscape(id), nil, nil, nil)
	if errors.Is(err, errGone) {
		return nil
	}
	return err
}

// revokeToken ends the grant (https://zoom.us/oauth/revoke, client credentials as Basic auth).
func (z *zoom) revokeToken(ctx context.Context, token string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, z.revoke+"?token="+url.QueryEscape(token), nil)
	if err != nil {
		return err
	}
	req.SetBasicAuth(z.cfg.ClientID, z.cfg.ClientSecret)
	res, err := z.http.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode >= 300 {
		return fmt.Errorf("zoom revoke: %d", res.StatusCode)
	}
	return nil
}

// topic: Zoom takes at most 200 characters.
func topic(s string) string {
	if r := []rune(s); len(r) > 200 {
		return string(r[:200])
	}
	return s
}
