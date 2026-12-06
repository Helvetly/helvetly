package documents

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/permissions"
	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/uploads"
)

type hrMigrationRecipient struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

func hrMigrationRecipients(members []store.Member, actor string) []hrMigrationRecipient {
	out := []hrMigrationRecipient{}
	for _, member := range members {
		if member.UserID != actor && permissions.Allows(member.Role, member.Scopes, "read:employees") {
			label := member.Name
			if label == "" {
				label = member.Email
			}
			out = append(out, hrMigrationRecipient{ID: member.UserID, Label: label})
		}
	}
	return out
}

func canSealEmployeeFile(employee store.Employee, doc store.EmployeeDocument) bool {
	return !employee.Restricted && employee.ErasedAt == nil && !employee.LegalHold && !doc.LegalHold
}

func (s *Service) migrateEmployeeDocument(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	workspace, employee, id, ctx := sess.Workspace.ID, r.PathValue("id"), r.PathValue("doc"), r.Context()
	actor := sess.User.ID
	if sess.Role != "owner" || r.Header.Get("X-Helvetly-Workspace") != workspace || r.Header.Get("X-Helvetly-User") != actor {
		w.WriteHeader(http.StatusForbidden)
		return nil
	}
	auth.PrivateReadScope(w, r, sess)
	if r.Method == http.MethodPost {
		if err := s.db.RequireFeature(ctx, workspace, store.FeatureEmployees); err != nil {
			return err
		}
	}
	source, err := s.db.HRFile(ctx, workspace, id)
	if err != nil {
		return err
	}
	record, err := s.db.EmployeeDocument(ctx, workspace, employee, id)
	if err != nil {
		return err
	}
	migratedPrefix := store.PrivateHRFilePrefix(workspace, employee, id) + "migrated/"
	if r.Method == http.MethodGet && strings.HasPrefix(source.ObjectKey, migratedPrefix) {
		encoded, _, _ := strings.Cut(strings.TrimPrefix(source.ObjectKey, migratedPrefix), "/")
		proof, err := hex.DecodeString(encoded)
		if err != nil || len(proof) != sha256.Size {
			return store.ErrNotFound
		}
		pending, err := s.db.PrivateReceiptPurgePending(ctx, workspace, proof)
		if err == nil {
			auth.WriteJSON(w, http.StatusOK, map[string]bool{"sealed": true, "cleanup_pending": pending})
		}
		return err
	}
	version := receiptDocumentVersion(source)
	if r.Method == http.MethodGet {
		staff, err := s.db.Employee(ctx, workspace, employee, sess.Workspace.Today(s.now()))
		if err != nil {
			return err
		}
		if !canSealEmployeeFile(staff, record) || record.Sealed || source.SHA256 == nil ||
			source.Size < 1 || source.Size > uploads.MaxFileBytes {
			w.WriteHeader(http.StatusConflict)
			return nil
		}
		members, err := s.db.ListMembers(ctx, workspace)
		if err == nil {
			w.Header().Set("ETag", version)
			auth.WriteJSON(w, http.StatusOK, map[string]any{
				"name": source.Name, "content_type": source.ContentType, "size": source.Size,
				"sha256": source.SHA256, "recipients": hrMigrationRecipients(members, actor),
			})
		}
		return err
	}

	form, file, err := s.parseEmployeeFile(w, r, true)
	if form != nil {
		defer form.RemoveAll()
	}
	if err != nil {
		return err
	}
	if err := uploads.CheckPrivateUpload(file); err != nil {
		return err
	}
	var grants map[string][]byte
	encodedGrants := formValue(form, "grants")
	if len(form.File) != 1 || len(form.Value) != 1 || len(form.Value["grants"]) != 1 ||
		len(encodedGrants) > 1<<20 || json.Unmarshal([]byte(encodedGrants), &grants) != nil || grants == nil {
		w.WriteHeader(http.StatusBadRequest)
		return nil
	}
	for _, grant := range grants {
		if len(grant) != 6432 || grant[0] != 2 {
			w.WriteHeader(http.StatusBadRequest)
			return nil
		}
	}
	sum, err := uploads.Hash(file)
	if err != nil {
		return err
	}
	match := r.Header.Get("If-Match")
	proof := sha256.Sum256(fmt.Appendf(nil, "helvetly/hr-document-migration/v1 %q %q %q %q %q %q %q", workspace, employee, id, actor, match, sum, encodedGrants))
	prefix := fmt.Sprintf("%s%x/", migratedPrefix, proof)
	if match != "" && strings.HasPrefix(source.ObjectKey, prefix) && source.Name == file.Filename && nullableString(source.SHA256) == sum {
		pending, err := s.db.PrivateReceiptPurgePending(ctx, workspace, proof[:])
		if err == nil {
			if pending {
				w.WriteHeader(http.StatusAccepted)
			} else {
				w.WriteHeader(http.StatusNoContent)
			}
		}
		return err
	}
	if match != version {
		w.WriteHeader(http.StatusPreconditionFailed)
		return nil
	}
	legacyKey := strings.TrimSuffix(store.PrivateHRFilePrefix(workspace, employee, id), "sealed/") + keyName(source.Name)
	if record.Sealed || source.SHA256 == nil || source.ObjectKey != legacyKey {
		w.WriteHeader(http.StatusConflict)
		return nil
	}
	key := prefix + auth.NewID("obj") + "/" + file.Filename
	if err := s.db.ReserveObject(ctx, workspace, key, file.Size, true, s.now()); err != nil {
		return err
	}
	defer func() {
		cleanup, cancel := uploads.CleanupContext(ctx)
		defer cancel()
		current, err := s.db.HRFile(cleanup, workspace, id)
		// Preserve an object that an ambiguous database commit may already reference.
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
	digest := sha256.New()
	n, err := io.Copy(digest, io.LimitReader(obj, file.Size+1))
	closeErr := obj.Close()
	if err != nil || closeErr != nil || n != file.Size || hex.EncodeToString(digest.Sum(nil)) != sum {
		w.WriteHeader(http.StatusConflict)
		return nil
	}

	status := http.StatusConflict
	err = s.db.Tx(ctx, func(q store.Q) error {
		if err := q.LockHRMigrationRoster(ctx, workspace); err != nil {
			return err
		}
		role, _, err := q.LockMemberAccess(ctx, workspace, actor)
		if err != nil {
			return err
		}
		if role != "owner" {
			status = http.StatusForbidden
			return nil
		}
		members, err := q.ListMembers(ctx, workspace)
		if err != nil {
			return err
		}
		recipients := hrMigrationRecipients(members, actor)
		if len(grants) != len(recipients) {
			return nil
		}
		for _, recipient := range recipients {
			if _, ok := grants[recipient.ID]; !ok {
				return nil
			}
		}
		staff, err := q.EmployeeForUpdate(ctx, workspace, employee, sess.Workspace.Today(s.now()))
		if err != nil {
			return err
		}
		if err := q.LockLiveHRFile(ctx, workspace, employee, id); err != nil {
			return err
		}
		locked, err := q.EmployeeDocument(ctx, workspace, employee, id)
		if err != nil {
			return err
		}
		if !canSealEmployeeFile(staff, locked) {
			return nil
		}
		current, err := q.HRFile(ctx, workspace, id)
		if err != nil {
			return err
		}
		if receiptDocumentVersion(current) != version {
			status = http.StatusPreconditionFailed
			return nil
		}
		if err := q.ReplaceEmployeeFile(ctx, workspace, employee, actor, current,
			store.Document{ObjectKey: key, Name: file.Filename, SHA256: &sum, Size: file.Size}, proof[:], grants, s.now()); err != nil {
			return err
		}
		status = http.StatusAccepted
		return q.LogEvent(ctx, store.FinancialEvent{
			WorkspaceID: workspace, Kind: "employee.document_sealed", SubjectType: "employee", SubjectID: employee, ActorID: &actor, At: s.now(),
		})
	})
	if err == nil {
		w.WriteHeader(status)
	}
	return err
}
