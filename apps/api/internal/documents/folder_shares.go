package documents

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	stdmaps "maps"
	"mime"
	"net/http"
	"slices"
	"strconv"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/uploads"
)

// Sharing a whole folder (store/queries_folder_shares.go): with a client's portal, one participant of it, or by a
// public link. It opens every file in the folder and its subfolders as they are when read, held to the sharing
// member's source-record restrictions of the moment it was shared. A folder link is never one-time. Session-only.
func (s *Service) registerFolderShares(mux *http.ServeMux, handle func(string, handler)) {
	handle("GET /api/v1/documents/folders/{id}/shares", s.listFolderShares)
	handle("POST /api/v1/documents/folders/{id}/shares", s.shareFolder)
	handle("PUT /api/v1/documents/folders/{id}/shares", s.changeFolderShareExpiry)
	handle("DELETE /api/v1/documents/folders/{id}/shares", s.unshareFolder)
	handle("GET /api/v1/documents/folders/{id}/share-links", s.listFolderShareLinks)
	handle("POST /api/v1/documents/folders/{id}/share-links", s.createFolderShareLink)
	handle("GET /api/v1/documents/folders/{id}/private-link-files", s.privateFolderLinkFiles)
	handle("DELETE /api/v1/documents/folders/{id}/share-links", s.deleteFolderShareLink)
	limit := auth.NewRateLimiter(120, time.Minute)
	public := func(pattern string, h func(http.ResponseWriter, *http.Request) error) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "private, no-store")
			w.Header().Set("Referrer-Policy", "no-referrer")
			w.Header().Set("X-Robots-Tag", "noindex")
			if !limit.Allow(r) {
				w.Header().Set("Retry-After", "60")
				http.Error(w, "Too many requests. Try again in a minute.", http.StatusTooManyRequests)
				return
			}
			switch err := h(w, r); {
			case errors.Is(err, store.ErrNotFound):
				http.Error(w, "This link is invalid, expired, or revoked.", http.StatusNotFound)
			case err != nil:
				s.log.ErrorContext(r.Context(), "folder share failed", "error", err)
				http.Error(w, "The folder could not be opened. Try again.", http.StatusServiceUnavailable)
			}
		})
	}
	public("POST /api/v1/public/folder-share", s.openFolderShareLink)
	public("POST /api/v1/public/folder-share/download", s.downloadFolderShareLink)
}

func (s *Service) listFolderShares(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	ctx, ws, id := r.Context(), sess.Workspace.ID, r.PathValue("id")
	if _, err := s.db.DocumentFolder(ctx, ws, id); err != nil {
		return err
	}
	shares, err := s.db.FolderShares(ctx, ws, id)
	if err != nil {
		return err
	}
	participants, err := s.db.FolderParticipantShares(ctx, ws, id)
	if err != nil {
		return err
	}
	owners, err := s.db.FolderOwners(ctx, ws, id)
	if err != nil {
		return err
	}
	auth.WriteJSON(w, http.StatusOK, map[string]any{"data": shares, "participants": participants, "owners": owners})
	return nil
}

func (s *Service) shareFolder(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	var body struct {
		ClientID         string `json:"client_id"`
		ExpiresInSeconds *int64 `json:"expires_in_seconds"`
		ParticipantID    string `json:"participant_id"` // one participant of the client only, never expiring
	}
	if !s.auth.Decode(w, r, &body) {
		return nil
	}
	if body.ClientID == "" {
		return validationFailed(map[string]string{"client_id": "Choose a client."})
	}
	now := s.now()
	expiry, err := shareExpiry(now, body.ExpiresInSeconds)
	if err != nil {
		return err
	}
	if body.ParticipantID != "" {
		expiry = nil
	}
	ctx, ws, id := r.Context(), sess.Workspace.ID, r.PathValue("id")
	denied := store.DocumentRestrictionsOf(ctx, ws)
	err = s.db.Tx(ctx, func(q store.Q) error {
		changed, err := q.ShareFolder(ctx, ws, id, body.ClientID, body.ParticipantID, sess.User.ID, denied, now, expiry)
		if errors.Is(err, store.ErrNotFound) && body.ParticipantID != "" {
			return validationFailed(map[string]string{"participant_id": "Choose a participant of this client."})
		}
		if err != nil || !changed {
			return err
		}
		return s.logFolderShare(ctx, q, sess, "documents.folder_shared", id, body.ClientID, body.ParticipantID, "")
	})
	if err != nil {
		return err
	}
	return s.listFolderShares(w, r, sess)
}

func (s *Service) changeFolderShareExpiry(w http.ResponseWriter, r *http.Request, sess store.Session) error {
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
	if err := s.db.SetFolderShareExpiry(r.Context(), sess.Workspace.ID, r.PathValue("id"), clientID, now, expiry); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (s *Service) unshareFolder(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	clientID, participant := r.URL.Query().Get("client_id"), r.URL.Query().Get("participant_id")
	if clientID == "" && participant == "" {
		return auth.Error(http.StatusBadRequest, "invalid_request", "Give the client_id to stop sharing with.", nil)
	}
	ctx, ws, id := r.Context(), sess.Workspace.ID, r.PathValue("id")
	err := s.db.Tx(ctx, func(q store.Q) error {
		if _, err := q.DocumentFolder(ctx, ws, id); err != nil {
			return err
		}
		removed, err := q.UnshareFolder(ctx, ws, id, clientID, participant)
		if err != nil || !removed {
			return err
		}
		return s.logFolderShare(ctx, q, sess, "documents.folder_unshared", id, clientID, participant, "")
	})
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (s *Service) listFolderShareLinks(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	ctx, ws, id := r.Context(), sess.Workspace.ID, r.PathValue("id")
	if _, err := s.db.DocumentFolder(ctx, ws, id); err != nil {
		return err
	}
	links, err := s.db.FolderShareLinks(ctx, ws, id)
	if err != nil {
		return err
	}
	auth.WriteJSON(w, http.StatusOK, data(links))
	return nil
}

func (s *Service) privateFolderLinkFiles(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	ctx, ws, folderID := r.Context(), sess.Workspace.ID, r.PathValue("id")
	if r.Header.Get("X-Helvetly-Workspace") != ws || r.Header.Get("X-Helvetly-User") != sess.User.ID {
		w.WriteHeader(http.StatusForbidden)
		return nil
	}
	if !auth.PrivateReadScope(w, r, sess) {
		return nil
	}
	if _, err := s.db.DocumentFolder(ctx, ws, folderID); err != nil {
		return err
	}
	files, err := s.db.FolderPrivateLinkCandidates(ctx, ws, folderID, uploads.PrivateFileObjectNamePattern)
	if err != nil {
		return err
	}
	if len(files) > 100 {
		w.WriteHeader(http.StatusConflict)
		return nil
	}
	ids := make([]string, 0, len(files))
	for _, file := range files {
		private, err := s.hasPrivateFileEnvelope(ctx, file.ObjectKey)
		if err != nil {
			return err
		}
		if private {
			ids = append(ids, file.ID)
		}
	}
	auth.WriteJSON(w, http.StatusOK, data(ids))
	return nil
}

var errInvalidFolderGrant = errors.New("invalid private folder grant")

func (s *Service) createFolderShareLink(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	var body struct {
		ExpiresInSeconds *int64 `json:"expires_in_seconds"`
		PrivateFiles     map[string]struct {
			Digest string `json:"object_digest"`
			Grant  []byte `json:"private_grant"`
		} `json:"private_files"`
	}
	if !s.auth.Decode(w, r, &body) {
		return nil
	}
	now := s.now()
	expiry, err := shareExpiry(now, body.ExpiresInSeconds)
	if err != nil {
		return err
	}
	token, hash, err := newShareToken()
	if err != nil {
		return err
	}
	link := store.DocumentShareLink{ID: auth.NewID("fsl"), CreatedAt: now, ExpiresAt: expiry}
	ctx, ws, id := r.Context(), sess.Workspace.ID, r.PathValue("id")
	if body.PrivateFiles != nil {
		if len(body.PrivateFiles) == 0 || len(body.PrivateFiles) > 100 {
			w.WriteHeader(http.StatusConflict)
			return nil
		}
		if r.Header.Get("X-Helvetly-User") != sess.User.ID || r.Header.Get("X-Helvetly-Workspace") != ws {
			w.WriteHeader(http.StatusForbidden)
			return nil
		}
		if !auth.PrivateReadScope(w, r, sess) {
			return nil
		}
	}
	err = s.db.Tx(ctx, func(q store.Q) error {
		if err := q.CreateFolderShareLink(ctx, ws, id, link, hash, store.DocumentRestrictionsOf(ctx, ws)); err != nil {
			return err
		}
		if body.PrivateFiles != nil {
			grants := make(map[string]store.FolderLinkGrant, len(body.PrivateFiles))
			for _, documentID := range slices.Sorted(stdmaps.Keys(body.PrivateFiles)) {
				input := body.PrivateFiles[documentID]
				if len(input.Grant) != 60 {
					return errInvalidFolderGrant
				}
				if err := q.LockLiveDocument(ctx, ws, documentID); err != nil {
					return err
				}
				file, err := q.FolderShareFile(ctx, ws, link.ID, documentID)
				if err != nil {
					return err
				}
				doc, err := q.Document(ctx, ws, documentID)
				if err != nil {
					return err
				}
				if doc.SHA256 == nil || *doc.SHA256 != input.Digest || file.ObjectKey != doc.ObjectKey {
					return errInvalidFolderGrant
				}
				private, err := s.hasPrivateFileEnvelope(ctx, file.ObjectKey)
				if err != nil {
					return err
				}
				if !private {
					return errInvalidFolderGrant
				}
				grants[documentID] = store.FolderLinkGrant{ObjectKey: file.ObjectKey, Envelope: input.Grant}
			}
			if err := q.SetFolderLinkGrants(ctx, ws, link.ID, grants); err != nil {
				return err
			}
		}
		return s.logFolderShare(ctx, q, sess, "documents.folder_shared", id, "", "", link.ID)
	})
	if errors.Is(err, errInvalidFolderGrant) {
		w.WriteHeader(http.StatusConflict)
		return nil
	}
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "private, no-store")
	auth.WriteJSON(w, http.StatusCreated, data(struct {
		store.DocumentShareLink
		Token string `json:"token"`
	}{DocumentShareLink: link, Token: token}))
	return nil
}

func (s *Service) deleteFolderShareLink(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	ctx, ws, id, linkID := r.Context(), sess.Workspace.ID, r.PathValue("id"), r.URL.Query().Get("id")
	err := s.db.Tx(ctx, func(q store.Q) error {
		if err := q.DeleteFolderShareLink(ctx, ws, id, linkID); err != nil {
			return err
		}
		return s.logFolderShare(ctx, q, sess, "documents.folder_unshared", id, "", "", linkID)
	})
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// logFolderShare audits a share's start or end: with a client (or one participant of it), or a link.
func (s *Service) logFolderShare(ctx context.Context, q store.Q, sess store.Session, kind, folderID, clientID, participantID, linkID string) error {
	folder, err := q.DocumentFolder(ctx, sess.Workspace.ID, folderID)
	if err != nil {
		return err
	}
	payload := map[string]any{"folder_id": folderID, "folder": folder.Name}
	if linkID != "" {
		payload["link_id"] = linkID
	}
	if participantID != "" {
		payload["participant_id"] = participantID
	}
	if clientID != "" {
		client, err := q.Client(ctx, sess.Workspace.ID, clientID)
		if err != nil {
			return err
		}
		payload["client_id"], payload["client"] = clientID, client.Name
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	actor := sess.User.ID
	return q.LogEvent(ctx, store.FinancialEvent{WorkspaceID: sess.Workspace.ID, Kind: kind, SubjectType: "documents",
		SubjectID: folderID, ActorID: &actor, At: s.now(), Payload: raw})
}

// folderShareLink: the live link of the form's token, with the context of a member's own restrictions when the
// reader is one (as checkMemberShare); ErrNotFound for anything else.
func (s *Service) folderShareLink(w http.ResponseWriter, r *http.Request) (*http.Request, string, string, error) {
	r.Body = http.MaxBytesReader(w, r.Body, 512)
	if err := r.ParseForm(); err != nil {
		return r, "", "", store.ErrNotFound
	}
	secret, err := base64.RawURLEncoding.Strict().DecodeString(r.PostForm.Get("token"))
	if err != nil || len(secret) != 32 {
		return r, "", "", store.ErrNotFound
	}
	hash := sha256.Sum256(secret)
	ws, linkID, err := s.db.FolderShareLink(r.Context(), hash[:], s.now())
	if err != nil {
		return r, "", "", err
	}
	r, err = s.memberShareRequest(r, ws)
	return r, ws, linkID, err
}

// openFolderShareLink answers the folders and files a folder link opens, for its download page to show.
func (s *Service) openFolderShareLink(w http.ResponseWriter, r *http.Request) error {
	r, ws, linkID, err := s.folderShareLink(w, r)
	if err != nil {
		return err
	}
	folders, files, err := s.db.FolderShareTree(r.Context(), ws, linkID)
	if err != nil {
		return err
	}
	auth.WriteJSON(w, http.StatusOK, map[string]any{"folders": folders, "files": files})
	return nil
}

// downloadFolderShareLink streams one file of the link's folder, as a file link streams its file.
func (s *Service) downloadFolderShareLink(w http.ResponseWriter, r *http.Request) error {
	r, ws, linkID, err := s.folderShareLink(w, r)
	if err != nil {
		return err
	}
	d, err := s.db.FolderShareFile(r.Context(), ws, linkID, r.PostForm.Get("document_id"))
	if err != nil {
		return err
	}
	if (len(d.PrivateGrant) > 0) != (r.PostForm.Get("private") == "1") {
		return store.ErrNotFound
	}
	file, err := s.files.Open(r.Context(), d.ObjectKey)
	if err != nil {
		return err
	}
	defer file.Close()
	writeShareDownload(w, d)
	writePrivateShareHeaders(w, d)
	if _, err := io.Copy(w, file); err != nil {
		s.log.WarnContext(r.Context(), "folder share stream interrupted", "error", err)
	}
	return nil
}

func writeShareDownload(w http.ResponseWriter, d store.DocumentShareDownload) {
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Length", strconv.FormatInt(d.Size, 10))
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": d.Name}))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
}
