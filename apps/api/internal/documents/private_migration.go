package documents

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/uploads"
)

func (s *Service) RegisterPrivateMigration(mux *http.ServeMux) {
	register := func(pattern string, migrate handler) {
		mux.HandleFunc(pattern, s.auth.SignedIn(func(w http.ResponseWriter, r *http.Request, sess store.Session) {
			if err := migrate(w, r, sess); err != nil {
				if errors.Is(err, store.ErrNotFound) {
					err = auth.ErrNotFound
				}
				s.auth.WriteError(w, r, err)
			}
		}))
	}
	for _, method := range []string{http.MethodGet, http.MethodPost} {
		register(method+" /api/v1/documents/{id}/private-migration", s.migrateReceiptDocument)
	}
	register("GET /api/v1/employees/{id}/documents/{doc}/private-migration", s.migrateEmployeeDocument)
	register("POST /api/v1/employees/{id}/documents/{doc}/private-migration", s.migrateEmployeeDocument)
}

func receiptDocumentVersion(d store.Document) string {
	return fmt.Sprintf(`"%x"`, sha256.Sum256(fmt.Appendf(nil, "%q %q %q %q %q %q %d %s", d.ID, d.ObjectKey,
		d.Name, d.ContentType, nullableString(d.SHA256), nullableString(d.FolderID), d.Size, d.UpdatedAt.UTC().Format(time.RFC3339Nano))))
}

func nullableString(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func (s *Service) migrateReceiptDocument(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	workspace, id, ctx := sess.Workspace.ID, r.PathValue("id"), r.Context()
	if r.Header.Get("X-Helvetly-Workspace") != workspace || r.Header.Get("X-Helvetly-User") != sess.User.ID || sess.Role != "owner" {
		w.WriteHeader(http.StatusForbidden)
		return nil
	}
	if !auth.PrivateReadScope(w, r, sess) {
		return nil
	}
	source, err := s.db.Document(ctx, workspace, id)
	if err != nil {
		return err
	}
	if source.DeletedAt != nil || source.UploadedBy == nil || source.UploadedBy.ID != sess.User.ID {
		return store.ErrNotFound
	}
	version := receiptDocumentVersion(source)
	if r.Method == http.MethodGet {
		w.Header().Set("ETag", version)
		w.WriteHeader(http.StatusNoContent)
		return nil
	}
	form, file, err := s.parseUpload(w, r)
	if form != nil {
		defer func() { _ = form.RemoveAll() }()
	}
	if err != nil {
		return err
	}
	if err := uploads.CheckPrivateUpload(file); err != nil {
		return err
	}
	grantJSON := formValue(form, "grants")
	var grants []store.ReceiptDocumentGrant
	if grantJSON != "" {
		if len(grantJSON) > 1<<20 || json.Unmarshal([]byte(grantJSON), &grants) != nil {
			w.WriteHeader(http.StatusBadRequest)
			return nil
		}
		seen := make(map[[2]string]bool, len(grants))
		for _, grant := range grants {
			recipient := [2]string{grant.Client, grant.Participant}
			if grant.Client == "" || len(grant.Envelope) != 6432 || grant.Envelope[0] != 2 || seen[recipient] {
				w.WriteHeader(http.StatusBadRequest)
				return nil
			}
			seen[recipient] = true
		}
	}
	linkJSON := formValue(form, "links")
	var links []store.ReceiptDocumentLink
	if linkJSON != "" {
		if len(linkJSON) > 64<<10 || json.Unmarshal([]byte(linkJSON), &links) != nil {
			w.WriteHeader(http.StatusBadRequest)
			return nil
		}
		seen := make(map[string]bool, len(links))
		for _, link := range links {
			if !strings.HasPrefix(link.ID, "dsl_") || len(link.ID) > 64 ||
				len(link.TokenHash) != sha256.Size || len(link.Grant) != 60 || seen[link.ID] {
				w.WriteHeader(http.StatusBadRequest)
				return nil
			}
			seen[link.ID] = true
		}
	}
	sum, err := uploads.Hash(file)
	if err != nil {
		return err
	}
	match := r.Header.Get("If-Match")
	base := workspace + "/documents/" + id
	proof := "helvetly/receipt-document-migration/v1\x00" + workspace + "\x00" + id + "\x00" + match + "\x00" + sum
	if grantJSON != "" {
		proof += "\x00" + grantJSON
	}
	if linkJSON != "" {
		proof += "\x00links\x00" + linkJSON
	}
	receipt := sha256.Sum256([]byte(proof))
	prefix := fmt.Sprintf("%s/private-documents/%s/%x/", workspace, id, receipt)
	if match != "" && strings.HasPrefix(source.ObjectKey, prefix) && source.Name == file.Filename && nullableString(source.SHA256) == sum {
		pending, err := s.db.PrivateReceiptPurgePending(ctx, workspace, receipt[:])
		if err != nil {
			return err
		}
		if pending {
			w.WriteHeader(http.StatusAccepted)
		} else {
			w.WriteHeader(http.StatusNoContent)
		}
		return nil
	}
	if match != version {
		w.WriteHeader(http.StatusPreconditionFailed)
		return nil
	}
	if source.ObjectKey != base || source.SHA256 == nil {
		w.WriteHeader(http.StatusConflict)
		return nil
	}
	key := prefix + auth.NewID("obj") + "/" + file.Filename
	if err := s.db.ReserveObject(ctx, workspace, key, file.Size, true, s.now()); err != nil {
		return err
	}
	keep := false
	defer func() {
		if keep {
			return
		}
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		defer cancel()
		current, err := s.db.Document(cleanup, workspace, id)
		if errors.Is(err, store.ErrNotFound) || err == nil && current.ObjectKey != key {
			s.removeObjects(cleanup, key)
		}
	}()
	if err := s.put(r, file, key, "application/json", file.Filename); err != nil {
		return err
	}
	obj, err := s.files.Open(ctx, key)
	if err != nil {
		return err
	}
	cipher := sha256.New()
	n, err := io.Copy(cipher, io.LimitReader(obj, file.Size+1))
	_ = obj.Close()
	if err != nil || n != file.Size || fmt.Sprintf("%x", cipher.Sum(nil)) != sum {
		return errors.New("stored private document failed integrity verification")
	}
	status := http.StatusConflict
	err = s.db.Tx(ctx, func(q store.Q) error {
		role, _, err := q.LockMemberAccess(ctx, workspace, sess.User.ID)
		if err != nil {
			return err
		}
		if role != "owner" {
			status = http.StatusForbidden
			return nil
		}
		expense, err := q.LockReceiptDocumentExpense(ctx, workspace, id)
		if errors.Is(err, store.ErrNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		if err := q.LockLiveDocument(ctx, workspace, id); err != nil {
			return err
		}
		current, err := q.Document(ctx, workspace, id)
		if err != nil {
			return err
		}
		if receiptDocumentVersion(current) != version {
			status = http.StatusPreconditionFailed
			return nil
		}
		changed, err := q.ReplaceReceiptDocumentObject(ctx, workspace, expense, current,
			store.Document{ObjectKey: key, Name: file.Filename, SHA256: &sum, Size: file.Size}, receipt[:], grants, links, s.now())
		if changed {
			status = http.StatusAccepted
		}
		return err
	})
	if errors.Is(err, store.ErrReceiptDocumentSharingChanged) {
		w.WriteHeader(http.StatusConflict)
		return nil
	}
	if err != nil {
		return err
	}
	keep = status == http.StatusAccepted
	w.WriteHeader(status)
	return nil
}
