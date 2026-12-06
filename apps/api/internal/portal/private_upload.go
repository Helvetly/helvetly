package portal

import (
	"encoding/base64"
	"errors"
	"net/http"
	"strings"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/permissions"
	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/uploads"
)

const privateUploadPath = "/api/v1/public/portal/documents/private-upload"

func (s *Service) uploadPrivateDocument(w http.ResponseWriter, r *http.Request, sess store.PortalSession) error {
	if !s.cfg.PrivateUploads || !sess.Workspace.RequirePrivateDocumentUploads {
		return auth.ErrNotFound
	}
	ws, ctx := sess.Workspace.ID, r.Context()
	if !s.privateUploads.AllowKey(ws + "/" + sess.ClientID) {
		return errTooMany
	}
	invalid := auth.Error(http.StatusBadRequest, "invalid_private_upload", http.StatusText(http.StatusBadRequest), nil)
	r.Body = http.MaxBytesReader(w, r.Body, 44<<20)
	err := r.ParseMultipartForm(64 << 10)
	form := r.MultipartForm
	if form != nil {
		defer form.RemoveAll()
	}
	if err != nil || form == nil || len(form.File) != 1 || len(form.File["file"]) != 1 {
		return invalid
	}
	for _, field := range []string{"client", "participant", "recipient", "grant"} {
		if len(form.Value[field]) != 1 {
			return invalid
		}
	}
	if len(form.Value) != 4 || len(form.Value["grant"][0]) != 8576 {
		return invalid
	}
	if form.Value["client"][0] != sess.ClientID || form.Value["participant"][0] != sess.ParticipantID {
		return auth.ErrNotFound
	}
	grant, err := base64.StdEncoding.Strict().DecodeString(form.Value["grant"][0])
	if err != nil || len(grant) != 6432 || grant[0] != 2 {
		return invalid
	}
	file := form.File["file"][0]
	if err := uploads.CheckPrivateUpload(file); err != nil {
		return err
	}
	recipient := form.Value["recipient"][0]
	allowsRecipient := func(q store.Q) error {
		role, scopes, err := q.LockMemberAccess(ctx, ws, recipient)
		if err != nil {
			return err
		}
		if !permissions.Allows(role, scopes, "read:documents") || !permissions.Allows(role, scopes, "read:clients") {
			return store.ErrNotFound
		}
		return nil
	}
	if err := allowsRecipient(s.db.Q); err != nil {
		return err
	}

	record, _, _ := strings.Cut(file.Filename, ".")
	id := "doc_" + record
	conflict := auth.Error(http.StatusConflict, "private_upload_exists", http.StatusText(http.StatusConflict), nil)
	checkUnused := func(q store.Q) error {
		_, err := q.Document(ctx, ws, id)
		if err == nil {
			return conflict
		}
		if errors.Is(err, store.ErrNotFound) {
			return nil
		}
		return err
	}
	if err := checkUnused(s.db.Q); err != nil {
		return err
	}
	sum, err := uploads.Hash(file)
	if err != nil {
		return err
	}
	body, err := file.Open()
	if err != nil {
		return err
	}
	defer body.Close()

	// A portal folder share must require a grant for this ciphertext too.
	key := ws + "/private-documents/" + id + "/" + auth.NewID("por") + "/" + file.Filename
	now := s.now()
	if err := s.db.ReserveObject(ctx, ws, key, file.Size, true, now); err != nil {
		return err
	}
	cleanup := func() {
		clean, cancel := uploads.CleanupContext(ctx)
		defer cancel()
		if err := s.files.Delete(clean, key); err != nil {
			s.log.WarnContext(clean, "orphaned portal upload", "key", key, "error", err)
		}
	}
	const contentType = "application/json"
	if err := s.files.Put(ctx, key, body, file.Size, contentType, file.Filename); err != nil {
		cleanup()
		return err
	}
	cookie, err := r.Cookie(cookieName(r))
	if err != nil {
		cleanup()
		return auth.ErrNotFound
	}
	err = s.db.Tx(ctx, func(q store.Q) error {
		if off, err := q.LockPortalOff(ctx, ws); err != nil {
			return err
		} else if off {
			return store.ErrNotFound
		}
		found, err := q.LockClient(ctx, ws, sess.ClientID)
		if err != nil {
			return err
		}
		if !found {
			return store.ErrNotFound
		}
		live, err := q.PortalSessionByToken(ctx, hashToken(cookie.Value), s.now())
		if err != nil {
			return err
		}
		if live.ID != sess.ID || !live.Workspace.RequirePrivateDocumentUploads {
			return store.ErrNotFound
		}
		if err := allowsRecipient(q); err != nil {
			return err
		}
		if err := checkUnused(q); err != nil {
			return err
		}
		f := store.ClientFile{ID: id, Name: file.Filename, ObjectKey: key, ContentType: contentType,
			SHA256: sum, Size: file.Size, CreatedAt: now, PrivateEnvelope: true}
		if err := q.CreateClientFile(ctx, ws, live.ClientID, "", &f); err != nil {
			return err
		}
		return q.SetDocumentMemberGrant(ctx, id, recipient, grant)
	})
	if err != nil {
		// On an ambiguous commit, preserve objects the database may already reference.
		check, cancel := uploads.CleanupContext(ctx)
		doc, lookup := s.db.Document(check, ws, id)
		cancel()
		if errors.Is(lookup, store.ErrNotFound) || lookup == nil && doc.ObjectKey != key {
			cleanup()
		}
		if lookup != nil || doc.ObjectKey != key {
			return err
		}
	}
	w.Header().Set("Cache-Control", "no-store")
	auth.WriteJSON(w, http.StatusCreated, data(map[string]string{"id": id, "workspace": ws, "client": sess.ClientID, "participant": sess.ParticipantID}))
	return nil
}
