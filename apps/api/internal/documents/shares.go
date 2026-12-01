package documents

import (
	"errors"
	"net/http"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

// Sharing a document with a client makes it visible in the client portal (docs/portal-contract.md "Staff side").
func (s *Service) registerShares(handle func(string, handler)) {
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
	if err := s.db.CheckDocumentAccess(r.Context(), sess.Workspace.ID, r.PathValue("id")); err != nil {
		return err
	}
	var body struct {
		ClientID         string `json:"client_id"`
		ExpiresInSeconds *int64 `json:"expires_in_seconds"`
		// ParticipantID shares with one participant of the client only (their portal session sees it), never expiring.
		ParticipantID string `json:"participant_id"`
	}
	if !s.auth.Decode(w, r, &body) {
		return nil
	}
	if body.ClientID == "" {
		return validationFailed(map[string]string{"client_id": "Choose a client."})
	}
	now := s.now()
	if body.ParticipantID != "" {
		err := s.db.ShareDocumentWithParticipant(r.Context(), sess.Workspace.ID, r.PathValue("id"), body.ClientID, body.ParticipantID, sess.User.ID, now)
		if errors.Is(err, store.ErrNotFound) {
			return validationFailed(map[string]string{"participant_id": "Choose a participant of this client."})
		}
		if err != nil {
			return err
		}
		return s.listShares(w, r, sess)
	}
	expiry, err := shareExpiry(now, body.ExpiresInSeconds)
	if err != nil {
		return err
	}
	if err := s.db.ShareDocument(r.Context(), sess.Workspace.ID, r.PathValue("id"), body.ClientID, sess.User.ID, now, expiry); err != nil {
		return err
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
