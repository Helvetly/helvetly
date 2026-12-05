package expenses

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/privaterecords"
	"helvetly.com/api/internal/store"
)

func expenseDraftETag(ctx context.Context, q store.Q, workspace string, expense store.Expense) (string, error) {
	receipts, err := q.Receipts(ctx, expense.ID)
	if err != nil {
		return "", err
	}
	type receiptVersion struct {
		store.Receipt
		Digest string
		Key    string
	}
	versions := make([]receiptVersion, 0, len(receipts))
	for _, file := range receipts {
		versions = append(versions, receiptVersion{Receipt: file, Digest: file.SHA256, Key: file.ObjectKey})
	}
	documents, err := q.ExpenseDocuments(ctx, workspace, expense.ID)
	if err != nil {
		return "", err
	}
	encoded, err := json.Marshal(struct {
		Expense   store.Expense
		Receipts  []receiptVersion
		Documents []store.ExpenseDocument
	}{expense, versions, documents})
	if err != nil {
		return "", err
	}
	return fmt.Sprintf(`"%x"`, sha256.Sum256(encoded)), nil
}

func (s *Service) RegisterPrivateMigration(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/v1/expenses/{id}/private-migration", s.auth.SignedIn(func(w http.ResponseWriter, r *http.Request, sess store.Session) {
		if err := s.migrateDraft(w, r, sess); err != nil {
			if errors.Is(err, store.ErrNotFound) {
				err = auth.ErrNotFound
			}
			s.auth.WriteError(w, r, err)
		}
	}))
}

func (s *Service) migrateDraft(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	snapshot, ok := privaterecords.ReadDraftMigration(w, r, sess, s.auth.Decode)
	if !ok {
		return nil
	}
	ctx, workspace, id := r.Context(), sess.Workspace.ID, r.PathValue("id")
	status := http.StatusConflict
	err := s.db.Tx(ctx, func(q store.Q) error {
		role, _, err := q.LockMemberAccess(ctx, workspace, sess.User.ID)
		if err != nil {
			return err
		}
		if role != "owner" {
			status = http.StatusForbidden
			return nil
		}
		expense, err := q.Expense(ctx, workspace, id, s.today(sess.Workspace), true)
		if errors.Is(err, store.ErrNotFound) {
			replay, err := q.PrivateDraftMigrationReplayed(ctx, workspace, sess.User.ID, snapshot.Record, snapshot.Revision, snapshot.Receipt[:])
			if err != nil {
				return err
			}
			if !replay {
				return store.ErrNotFound
			}
			status = http.StatusNoContent
			pending, err := q.PrivateReceiptPurgePending(ctx, workspace, snapshot.Receipt[:])
			if pending {
				status = http.StatusAccepted
			}
			return err
		}
		if err != nil {
			return err
		}
		if expense.Status != "draft" {
			return nil
		}
		if expense.DuplicateOf, err = q.DuplicateOf(ctx, workspace, expense); err != nil {
			return err
		}
		localize(language(r), expense.Category)
		version, err := expenseDraftETag(ctx, q, workspace, expense)
		if err != nil {
			return err
		}
		if version != snapshot.Version {
			status = http.StatusPreconditionFailed
			return nil
		}
		ready, err := q.PrivateMigrationSnapshotReady(ctx, workspace, sess.User.ID, snapshot.Record, snapshot.Revision, "expenses", snapshot.Digest)
		if err != nil || !ready {
			return err
		}
		deleted, pending, err := q.DeleteMigratedExpenseDraft(ctx, workspace, sess.User.ID, id, snapshot.Receipt[:], s.now())
		if err != nil || !deleted {
			return err
		}
		if err := s.approvals.Forget(ctx, q, workspace, id); err != nil {
			return err
		}
		if err := q.SavePrivateDraftMigrationReceipt(ctx, workspace, snapshot.Record, snapshot.Revision, snapshot.Receipt[:]); err != nil {
			return err
		}
		status = http.StatusNoContent
		if pending {
			status = http.StatusAccepted
		}
		return nil
	})
	if err != nil {
		return err
	}
	w.WriteHeader(status)
	return nil
}
