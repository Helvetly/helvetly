package documents

import (
	"errors"
	"net/http"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

// Sharing a document with a client makes it visible in the client portal (docs/portal-contract.md "Staff side").
func (s *Service) registerShares(handle func(string, handler)) {
	handle("GET /api/v1/documents/{id}/member-grant", s.memberGrant)
	handle("PUT /api/v1/documents/{id}/member-grant", s.memberGrant)
	handle("DELETE /api/v1/documents/{id}/member-grant", s.memberGrant)
	handle("GET /api/v1/documents/{id}/shares", s.listShares)
	handle("POST /api/v1/documents/{id}/shares", s.share)
	// A query, not a path segment: "{id}/shares/{client_id}" overlaps "folders/{id}/star" in ServeMux.
	handle("DELETE /api/v1/documents/{id}/shares", s.unshare)
	// PUT, not PATCH: "PATCH {id}/shares" overlaps "PATCH folders/{id}" in ServeMux.
	handle("PUT /api/v1/documents/{id}/shares", s.changeShareExpiry)
}

// changeShareExpiry sets an active share's expiry in place (sharing again keeps the old one); null means never.
func (s *Service) changeShareExpiry(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	if err := s.db.CheckDocumentAccess(r.Context(), sess.Workspace.ID, r.PathValue("id")); err != nil {
		return err
	}
	clientID := r.URL.Query().Get("client_id")
	if clientID == "" {
		return auth.Error(http.StatusBadRequest, "invalid_request", "Give the client_id of the share to change.", nil)
	}
	var body struct {
		ExpiresInSeconds *int64 `json:"expires_in_seconds"`
	}
	if !s.auth.Decode(w, r, &body) {
		return nil
	}
	now := s.now()
	expiry, err := shareExpiry(now, body.ExpiresInSeconds)
	if err != nil {
		return err
	}
	if err := s.db.SetDocumentShareExpiry(r.Context(), sess.Workspace.ID, r.PathValue("id"), clientID, now, expiry); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (s *Service) listShares(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	if _, err := s.db.Document(r.Context(), sess.Workspace.ID, r.PathValue("id")); err != nil {
		return err
	}
	shares, err := s.db.DocumentShares(r.Context(), sess.Workspace.ID, r.PathValue("id"))
	if err != nil {
		return err
	}
	participants, err := s.db.DocumentParticipantShares(r.Context(), sess.Workspace.ID, r.PathValue("id"))
	if err != nil {
		return err
	}
	// owners: the clients the file belongs to, so sharing with another one can be confirmed first.
	owners, err := s.db.DocumentOwners(r.Context(), sess.Workspace.ID, r.PathValue("id"))
	if err != nil {
		return err
	}
	records, err := s.db.DocumentRecordShares(r.Context(), sess.Workspace.ID, r.PathValue("id"))
	if err != nil {
		return err
	}
	auth.WriteJSON(w, http.StatusOK, map[string]any{"data": shares, "participants": participants, "owners": owners, "records": records})
	return nil
}

func (s *Service) share(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	doc, err := s.db.Document(r.Context(), sess.Workspace.ID, r.PathValue("id"))
	if err != nil {
		return err
	}
	var body struct {
		ClientID         string `json:"client_id"`
		ExpiresInSeconds *int64 `json:"expires_in_seconds"`
		// ParticipantID shares with one participant of the client only (their portal session sees it), never expiring.
		ParticipantID       string `json:"participant_id"`
		PrivateGrant        []byte `json:"private_grant"`
		PrivateGrantSender  string `json:"private_grant_sender"`
		PrivateObjectDigest string `json:"private_object_digest"`
	}
	if !s.auth.Decode(w, r, &body) {
		return nil
	}
	if body.ClientID == "" {
		return validationFailed(map[string]string{"client_id": "Choose a client."})
	}
	private, err := s.hasPrivateFileEnvelope(r.Context(), doc.ObjectKey)
	if err != nil {
		return err
	}
	if private != (body.PrivateGrant != nil) || private && (len(body.PrivateGrant) != 6432 || body.PrivateGrant[0] != 2) {
		return auth.Error(http.StatusBadRequest, "invalid_request", "Invalid encrypted file grant.", nil)
	}
	if private && body.PrivateGrantSender != sess.User.ID {
		w.WriteHeader(http.StatusForbidden)
		return nil
	}
	now := s.now()
	id := doc.ID
	var expiry *time.Time
	if body.ParticipantID == "" {
		expiry, err = shareExpiry(now, body.ExpiresInSeconds)
		if err != nil {
			return err
		}
	}
	err = s.db.Tx(r.Context(), func(q store.Q) error {
		ctx := r.Context()
		if err := q.LockLiveDocument(ctx, sess.Workspace.ID, id); err != nil {
			return err
		}
		current, err := q.Document(ctx, sess.Workspace.ID, id)
		if err != nil {
			return err
		}
		if current.ObjectKey != doc.ObjectKey || private && (current.SHA256 == nil || *current.SHA256 != body.PrivateObjectDigest) {
			return auth.Error(http.StatusConflict, "document_changed", http.StatusText(http.StatusConflict), nil)
		}
		if body.ParticipantID != "" {
			err := q.ShareDocumentWithParticipant(ctx, sess.Workspace.ID, id, body.ClientID, body.ParticipantID, sess.User.ID, now)
			if errors.Is(err, store.ErrNotFound) {
				return validationFailed(map[string]string{"participant_id": "Choose a participant of this client."})
			}
			if err != nil {
				return err
			}
		} else if err := q.ShareDocument(ctx, sess.Workspace.ID, id, body.ClientID, sess.User.ID, now, expiry); err != nil {
			return err
		}
		if body.PrivateGrant != nil {
			return q.SetPrivateDocumentGrant(ctx, sess.Workspace.ID, id, body.ClientID, body.ParticipantID, current.ObjectKey, body.PrivateGrant)
		}
		return nil
	})
	if err != nil {
		return err
	}
	if body.ParticipantID != "" {
		return s.listShares(w, r, sess)
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (s *Service) unshare(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	if err := s.db.CheckDocumentAccess(r.Context(), sess.Workspace.ID, r.PathValue("id")); err != nil {
		return err
	}
	if participant := r.URL.Query().Get("participant_id"); participant != "" {
		if err := s.db.UnshareDocumentWithParticipant(r.Context(), sess.Workspace.ID, r.PathValue("id"), participant); err != nil {
			return err
		}
		w.WriteHeader(http.StatusNoContent)
		return nil
	}
	clientID := r.URL.Query().Get("client_id")
	if clientID == "" {
		return auth.Error(http.StatusBadRequest, "invalid_request", "Give the client_id to stop sharing with.", nil)
	}
	if err := s.db.UnshareDocument(r.Context(), sess.Workspace.ID, r.PathValue("id"), clientID); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}
