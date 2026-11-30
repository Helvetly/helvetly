package calsync

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

// Zoom's deauthorization notice: a member who removes the app in Zoom is disconnected here too (the meetings stay in
// their Zoom, so the links clients have keep working). Every request, the URL validation included, is signed with the
// app's Secret Token (ZOOM_WEBHOOK_SECRET): answering an unsigned challenge would sign any text for anyone.

const zoomHookTolerance = 5 * time.Minute

func (s *Service) zoomDeauthorize(w http.ResponseWriter, r *http.Request) {
	if s.zoom == nil || s.zoomHookSecret == "" {
		http.NotFound(w, r)
		return
	}
	if !s.hookLimit.Allow(r) {
		http.Error(w, "rate limited", http.StatusTooManyRequests)
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, 64<<10))
	if err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	if !s.zoomSigned(r.Header, raw) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	var in struct {
		Event   string `json:"event"`
		Payload struct {
			PlainToken string `json:"plainToken"`
			UserID     string `json:"user_id"`
			ClientID   string `json:"client_id"`
		} `json:"payload"`
	}
	if json.Unmarshal(raw, &in) != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	switch in.Event {
	case "endpoint.url_validation":
		if in.Payload.PlainToken == "" {
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		auth.WriteJSON(w, http.StatusOK, map[string]string{"plainToken": in.Payload.PlainToken,
			"encryptedToken": s.zoomHMAC(in.Payload.PlainToken)})
		return
	case "app_deauthorized":
		if in.Payload.UserID != "" && (in.Payload.ClientID == "" || in.Payload.ClientID == s.zoom.cfg.ClientID) {
			if err := s.forgetZoomUser(r.Context(), in.Payload.UserID); err != nil {
				s.log.ErrorContext(r.Context(), "zoom deauthorization not applied", "error", err)
				http.Error(w, "try again", http.StatusInternalServerError) // Zoom retries
				return
			}
		}
	}
	w.WriteHeader(http.StatusOK)
}

func (s *Service) zoomHMAC(message string) string {
	mac := hmac.New(sha256.New, []byte(s.zoomHookSecret))
	mac.Write([]byte(message))
	return hex.EncodeToString(mac.Sum(nil))
}

// zoomSigned checks x-zm-signature (v0=HMAC-SHA256 of "v0:{timestamp}:{body}") and a timestamp within 5 minutes.
func (s *Service) zoomSigned(h http.Header, body []byte) bool {
	ts := h.Get("x-zm-request-timestamp")
	sec, err := strconv.ParseInt(ts, 10, 64)
	if err != nil || s.now().Sub(time.Unix(sec, 0)).Abs() > zoomHookTolerance {
		return false
	}
	want := "v0=" + s.zoomHMAC("v0:"+ts+":"+string(body))
	return hmac.Equal([]byte(want), []byte(h.Get("x-zm-signature")))
}

// forgetZoomUser deletes every connection of this Zoom user, in any workspace; again, or for a user unknown here,
// it does nothing.
func (s *Service) forgetZoomUser(ctx context.Context, zoomUserID string) error {
	conns, err := s.db.ZoomConnectionsOfAccount(ctx, zoomUserID)
	if err != nil {
		return err
	}
	for _, c := range conns {
		err := s.db.Tx(ctx, func(q store.Q) error {
			if err := q.DeleteZoomConnection(ctx, c.WorkspaceID, c.ID); err != nil {
				return err
			}
			if err := s.audit(ctx, q, c.WorkspaceID, nil, c.ID, "scheduling.zoom_deauthorized", map[string]any{"provider": "zoom"}); err != nil {
				return err
			}
			// the member's own sessions now need Zoom connected again: told in the bell and by email
			return q.Notify(ctx, c.WorkspaceID, "scheduling.calendar_disconnected", map[string]any{"provider": "zoom",
				"account_email": c.AccountEmail, "reason": "app_removed"}, store.EventDefaults{Bell: true, Email: true, EmailOffered: true},
				store.NotifyTo{UserIDs: []string{c.UserID}}, s.now())
		})
		if err != nil {
			return err
		}
	}
	return nil
}
