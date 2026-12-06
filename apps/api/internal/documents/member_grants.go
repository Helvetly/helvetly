package documents

import (
	"io"
	"net/http"
	"strings"

	"helvetly.com/api/internal/permissions"
	"helvetly.com/api/internal/store"
)

func (s *Service) memberGrant(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	return s.fileMemberGrant(w, r, sess, r.PathValue("id"), "")
}

func (s *Service) EmployeeMemberGrant(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	return s.fileMemberGrant(w, r, sess, r.PathValue("doc"), r.PathValue("id"))
}

func (s *Service) fileMemberGrant(w http.ResponseWriter, r *http.Request, sess store.Session, id, employee string) error {
	w.Header().Set("Cache-Control", "no-store")
	if r.Header.Get("X-Helvetly-Workspace") != sess.Workspace.ID || r.Header.Get("X-Helvetly-User") != sess.User.ID {
		w.WriteHeader(http.StatusForbidden)
		return nil
	}
	ctx := r.Context()
	area := "documents"
	if employee != "" {
		area = "employees"
	}
	var envelope []byte
	if r.Method == http.MethodPut {
		if r.Header.Get("Content-Type") != "application/octet-stream" {
			w.WriteHeader(http.StatusUnsupportedMediaType)
			return nil
		}
		var err error
		envelope, err = io.ReadAll(http.MaxBytesReader(w, r.Body, 6432))
		if err != nil || len(envelope) != 6432 || envelope[0] != 2 {
			w.WriteHeader(http.StatusBadRequest)
			return nil
		}
	}
	status := http.StatusNoContent
	err := s.db.Tx(ctx, func(q store.Q) error {
		var err error
		sess.Role, sess.Scopes, err = q.LockMemberAccess(ctx, sess.Workspace.ID, sess.User.ID)
		if err != nil {
			return err
		}
		need := "write:" + area
		if r.Method == http.MethodGet {
			need = "read:" + area
		}
		if !permissions.Allows(sess.Role, sess.Scopes, need) {
			status = http.StatusForbidden
			return nil
		}
		var doc store.Document
		var privateAuthor *string
		ws := sess.Workspace.ID
		if employee == "" {
			ctx = permissions.DocumentContext(ctx, r, sess)
			if r.Method == http.MethodPut {
				if err := q.LockLiveDocument(ctx, ws, id); err != nil {
					return err
				}
			}
			doc, err = q.Document(ctx, ws, id)
		} else {
			if r.Method == http.MethodPut {
				record, err := q.EmployeeForUpdate(ctx, ws, employee, sess.Workspace.Today(s.now()))
				if err != nil {
					return err
				}
				if record.Restricted || record.ErasedAt != nil {
					status = http.StatusForbidden
					return nil
				}
				if err := q.LockLiveHRFile(ctx, ws, employee, id); err != nil {
					return err
				}
			}
			record, lookup := q.EmployeeDocument(ctx, ws, employee, id)
			if lookup != nil {
				return lookup
			}
			privateAuthor = record.PrivateAuthor
			doc, err = q.HRFile(ctx, ws, id)
		}
		if err != nil {
			return err
		}
		if employee != "" && !strings.HasPrefix(doc.ObjectKey, store.PrivateHRFilePrefix(ws, employee, id)) {
			return store.ErrNotFound
		}
		if doc.DeletedAt != nil {
			return store.ErrNotFound
		}
		if r.Method == http.MethodGet {
			status = http.StatusOK
			envelope, err = q.PrivateDocumentMemberGrant(ctx, id, sess.User.ID)
			return err
		}
		if employee == "" && doc.UploadedBy != nil {
			privateAuthor = &doc.UploadedBy.ID
		}
		if privateAuthor == nil || *privateAuthor != sess.User.ID {
			status = http.StatusForbidden
			return nil
		}
		recipient := r.URL.Query().Get("recipient")
		if recipient == "" || recipient == sess.User.ID {
			status = http.StatusBadRequest
			return nil
		}
		if r.Method == http.MethodDelete {
			return q.RevokeDocumentMemberGrant(ctx, id, recipient)
		}
		target := sess
		target.User.ID = recipient
		target.Role, target.Scopes, err = q.LockMemberAccess(ctx, sess.Workspace.ID, recipient)
		if err != nil {
			return err
		}
		if !permissions.Allows(target.Role, target.Scopes, "read:"+area) {
			status = http.StatusForbidden
			return nil
		}
		if employee == "" {
			if err := q.CheckDocumentAccess(permissions.DocumentContext(ctx, nil, target), ws, id); err != nil {
				return err
			}
		}
		if version := r.Header.Get("If-Match"); version == "" {
			status = http.StatusPreconditionRequired
			return nil
		} else if doc.SHA256 == nil || version != `"`+*doc.SHA256+`"` {
			status = http.StatusPreconditionFailed
			return nil
		}
		private, err := s.hasPrivateFileEnvelope(ctx, doc.ObjectKey)
		if err != nil {
			return err
		}
		if !private {
			status = http.StatusConflict
			return nil
		}
		return q.SetDocumentMemberGrant(ctx, id, recipient, envelope)
	})
	if err != nil {
		return err
	}
	if status == http.StatusOK {
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("X-Content-Type-Options", "nosniff")
	}
	w.WriteHeader(status)
	if status == http.StatusOK {
		_, err = w.Write(envelope)
	}
	return err
}
