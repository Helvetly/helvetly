package documents

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"io"
	"net/http"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/permissions"
	"helvetly.com/api/internal/store"
)

const maxShareSeconds = int64((1<<63 - 1) / time.Second)

func shareExpiry(now time.Time, seconds *int64) (*time.Time, error) {
	if seconds == nil {
		return nil, nil
	}
	if *seconds < 1 || *seconds > maxShareSeconds {
		return nil, validationFailed(map[string]string{"expires_in_seconds": "Enter a valid positive duration."})
	}
	return new(now.Add(time.Duration(*seconds) * time.Second)), nil
}

func (s *Service) registerShareLinks(mux *http.ServeMux, handle func(string, handler)) {
	handle("GET /api/v1/documents/{id}/share-links", s.listShareLinks)
	handle("POST /api/v1/documents/{id}/share-links", s.createShareLink)
	handle("DELETE /api/v1/documents/{id}/share-links", s.deleteShareLink)
	limit := auth.NewRateLimiter(120, time.Minute)
	mux.HandleFunc("POST /api/v1/public/document-share/download", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-store")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("X-Robots-Tag", "noindex")
		if !limit.Allow(r) {
			w.Header().Set("Retry-After", "60")
			http.Error(w, "Too many requests. Try again in a minute.", http.StatusTooManyRequests)
			return
		}
		switch err := s.downloadShareLink(w, r); {
		case errors.Is(err, store.ErrNotFound):
			http.Error(w, "This link is invalid, expired, revoked, or already used.", http.StatusNotFound)
		case err != nil:
			s.log.ErrorContext(r.Context(), "document share download failed", "error", err)
			http.Error(w, "The file could not be downloaded. Try again.", http.StatusServiceUnavailable)
		}
	})
}

func (s *Service) listShareLinks(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	ctx, ws, id := r.Context(), sess.Workspace.ID, r.PathValue("id")
	if _, err := s.db.Document(ctx, ws, id); err != nil {
		return err
	}
	links, err := s.db.DocumentShareLinks(ctx, ws, id)
	if err != nil {
		return err
	}
	auth.WriteJSON(w, http.StatusOK, data(links))
	return nil
}

func (s *Service) createShareLink(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	ctx, ws, id := r.Context(), sess.Workspace.ID, r.PathValue("id")
	doc, err := s.db.Document(ctx, ws, id)
	if err != nil {
		return err
	}
	if doc.DeletedAt != nil {
		return store.ErrNotFound
	}
	var body struct {
		SingleUse        bool   `json:"single_use"`
		ExpiresInSeconds *int64 `json:"expires_in_seconds"`
		PrivateGrant     []byte `json:"private_grant"`
		ObjectDigest     string `json:"object_digest"`
	}
	if !s.auth.Decode(w, r, &body) {
		return nil
	}
	private, err := s.hasPrivateFileEnvelope(ctx, doc.ObjectKey)
	if err != nil {
		return err
	}
	if !private && (body.PrivateGrant != nil || body.ObjectDigest != "") ||
		private && (len(body.PrivateGrant) != 60 || doc.SHA256 == nil || body.ObjectDigest != *doc.SHA256) {
		w.WriteHeader(http.StatusConflict)
		return nil
	}
	if private {
		if r.Header.Get("X-Helvetly-User") != sess.User.ID || r.Header.Get("X-Helvetly-Workspace") != ws {
			w.WriteHeader(http.StatusForbidden)
			return nil
		}
		if !auth.PrivateReadScope(w, r, sess) {
			return nil
		}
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
	link := store.DocumentShareLink{ID: auth.NewID("dsl"), CreatedAt: now, ExpiresAt: expiry, SingleUse: body.SingleUse}
	if err := s.db.Tx(ctx, func(q store.Q) error {
		if err := q.LockLiveDocument(ctx, ws, id); err != nil {
			return err
		}
		return q.CreateDocumentShareLink(ctx, ws, id, link, hash, body.PrivateGrant, doc.ObjectKey)
	}); err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "private, no-store")
	auth.WriteJSON(w, http.StatusCreated, data(struct {
		store.DocumentShareLink
		Token string `json:"token"`
	}{DocumentShareLink: link, Token: token}))
	return nil
}

// newShareToken: a random link token for the URL fragment and the hash of it the server keeps.
func newShareToken() (string, []byte, error) {
	var secret [32]byte
	if _, err := rand.Read(secret[:]); err != nil {
		return "", nil, err
	}
	hash := sha256.Sum256(secret[:])
	return base64.RawURLEncoding.EncodeToString(secret[:]), hash[:], nil
}

func (s *Service) deleteShareLink(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	if err := s.db.CheckDocumentAccess(r.Context(), sess.Workspace.ID, r.PathValue("id")); err != nil {
		return err
	}
	if err := s.db.DeleteDocumentShareLink(r.Context(), sess.Workspace.ID, r.PathValue("id"), r.URL.Query().Get("id")); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (s *Service) downloadShareLink(w http.ResponseWriter, r *http.Request) error {
	r.Body = http.MaxBytesReader(w, r.Body, 256)
	if err := r.ParseForm(); err != nil {
		return store.ErrNotFound
	}
	token := r.PostForm.Get("token")
	secret, err := base64.RawURLEncoding.Strict().DecodeString(token)
	if err != nil || len(secret) != 32 {
		return store.ErrNotFound
	}
	ctx := r.Context()
	hash := sha256.Sum256(secret)
	d, err := s.db.DocumentShareDownload(ctx, hash[:], s.now())
	if err != nil {
		return err
	}
	if (len(d.PrivateGrant) > 0) != (r.PostForm.Get("private") == "1") {
		return store.ErrNotFound
	}
	if err := s.checkMemberShare(r, d); err != nil {
		return err
	}
	file, err := s.files.Open(ctx, d.ObjectKey)
	if err != nil {
		return err
	}
	defer file.Close()
	if err := s.db.ClaimDocumentShareDownload(ctx, hash[:], s.now(), d.ObjectKey); err != nil {
		return err
	}
	writeShareDownload(w, d)
	writePrivateShareHeaders(w, d)
	if _, err := io.Copy(w, file); err != nil {
		s.log.WarnContext(ctx, "document share stream interrupted", "error", err)
	}
	return nil
}

func (s *Service) checkMemberShare(r *http.Request, d store.DocumentShareDownload) error {
	r, err := s.memberShareRequest(r, d.WorkspaceID)
	if err != nil {
		return err
	}
	return s.db.CheckDocumentAccess(r.Context(), d.WorkspaceID, d.ID)
}

// memberShareRequest: r with the reader's access to workspaceID's files. A public link still serves an external
// recipient. A live member of the workspace must use the same access rights as anywhere else in Documents.
func (s *Service) memberShareRequest(r *http.Request, workspaceID string) (*http.Request, error) {
	ctx := r.Context()
	bearer := r.Header.Get("Authorization") != ""
	var sess store.Session
	var err error
	if bearer {
		r, sess, err = auth.PublicTokenSession(r, s.db.Q, s.now())
		ctx = r.Context()
	} else {
		sess, err = auth.CookieSession(ctx, s.db.Q, r, s.now())
	}
	if status, _, _, ok := auth.Describe(err); ok && status == http.StatusUnauthorized {
		if bearer {
			return r, store.ErrNotFound
		}
		return r, nil
	}
	if err != nil {
		return r, err
	}
	if sess.Workspace.ID != workspaceID {
		sess, err = s.db.DocumentMember(ctx, workspaceID, sess.User.ID)
		if errors.Is(err, store.ErrNotFound) {
			return r, nil
		}
		if err != nil {
			return r, err
		}
		if bearer {
			return r, store.ErrNotFound
		}
	}
	if !permissions.Allows(sess.Role, sess.Scopes, "read:documents") ||
		bearer && (!permissions.MayUseAPI(sess) || !auth.TokenAllows(r, "documents", false)) {
		return r, store.ErrNotFound
	}
	return r.WithContext(permissions.DocumentContext(ctx, r, sess)), nil
}

func writePrivateShareHeaders(w http.ResponseWriter, d store.DocumentShareDownload) {
	if len(d.PrivateGrant) > 0 {
		w.Header().Set("X-Helvetly-Private-Grant", base64.RawURLEncoding.EncodeToString(d.PrivateGrant))
		w.Header().Set("X-Helvetly-Workspace", d.WorkspaceID)
		w.Header().Set("X-Helvetly-Document", d.ID)
	}
}
