package auth

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"helvetly.com/api/internal/store"
)

// Login links: the operator (`helvetly login-link`, shell access to the server only) signs a person in for support or
// a reviewer. Nothing in the app makes one. The token travels in the URL's fragment and is stored only as its hash;
// using it opens a normal session without the two-factor step, since the operator vouched for it.

var errLinkInvalid = &apiError{status: http.StatusGone, code: "link_invalid", message: "This link is invalid, used or expired."}

// CreateLoginLink stores a link for the person in the workspace and returns its token, the secret for the URL.
func CreateLoginLink(ctx context.Context, q store.Q, userID, workspaceID, note string, now, expires time.Time) (string, error) {
	token := rand.Text()
	err := q.CreateLoginLink(ctx, store.LoginLink{ID: NewID("lnk"), UserID: userID, WorkspaceID: workspaceID, Note: note},
		hashSecret(token), now, expires)
	return token, err
}

func (s *Service) useLoginLink(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Token string `json:"token"`
	}
	if !s.Decode(w, r, &in) {
		return
	}
	if !s.linkLimit.allow(clientIP(r)) {
		w.Header().Set("Retry-After", "600")
		s.WriteError(w, r, &apiError{status: http.StatusTooManyRequests, code: "rate_limited", message: "Too many sign-in links from this network: try again later."})
		return
	}
	ctx := withSessionClient(r)
	var ns newSession
	err := s.db.Tx(ctx, func(q store.Q) error {
		link, err := q.ClaimLoginLink(ctx, hashSecret(in.Token), s.now())
		if errors.Is(err, store.ErrNotFound) {
			return errLinkInvalid
		}
		if err != nil {
			return err
		}
		if ns, err = s.createSession(ctx, q, link.UserID, link.WorkspaceID); err != nil {
			return err
		}
		payload, err := json.Marshal(map[string]string{"link_id": link.ID, "note": link.Note})
		if err != nil {
			return err
		}
		return q.LogEvent(ctx, store.FinancialEvent{WorkspaceID: link.WorkspaceID, Kind: "auth.login_link_used",
			SubjectType: "workspace", SubjectID: link.WorkspaceID, ActorID: &link.UserID, At: s.now(), Payload: payload})
	})
	if err != nil {
		s.WriteError(w, r, err)
		return
	}
	s.signedInResponse(w, ns, "/")
}
