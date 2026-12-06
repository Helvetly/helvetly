package expenses

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/uploads"
)

// FileImportedReceipts gives every imported expense's receipt kept without a Document (an import's ZIP entry before
// the fix) its Document in the expense's folder, as an upload does (fileCopy); each one is audited as
// documents.folder_repaired. Once at start, again after a minute until it succeeds or ctx ends; idempotent.
func (s *Service) FileImportedReceipts(ctx context.Context) {
	for {
		err := s.fileImportedReceipts(ctx)
		if err == nil {
			return
		}
		s.log.ErrorContext(ctx, "file imported receipts", "error", err, "retry_in", time.Minute)
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Minute):
		}
	}
}

func (s *Service) fileImportedReceipts(ctx context.Context) error {
	const batch = 100
	for after := ""; ; {
		list, err := s.db.UnfiledImportedReceipts(ctx, after, batch)
		if err != nil {
			return err
		}
		for _, r := range list {
			after = r.Receipt.ID
			if err := s.fileImportedReceipt(ctx, r); err != nil {
				return err
			}
		}
		if len(list) < batch {
			return nil
		}
	}
}

func (s *Service) fileImportedReceipt(ctx context.Context, r store.UnfiledReceipt) error {
	ws, now := r.WorkspaceID, s.now()
	u := upload{receipt: r.Receipt, docID: auth.NewID("doc")}
	key := u.docKey(ws)
	user := ""
	if r.Receipt.UploadedBy != nil {
		user = r.Receipt.UploadedBy.ID
	}
	sess := store.Session{Workspace: store.Workspace{ID: ws}, User: store.User{ID: user}}

	var uploaded bool
	var unused string
	err := s.db.Tx(ctx, func(q store.Q) error {
		private, err := q.LockPrivateDocumentUploadsPolicy(ctx, ws)
		if err != nil || private {
			return err
		}
		b, err := s.files.Get(ctx, r.Receipt.ObjectKey)
		if err != nil { // An unreadable receipt must not stop repairs in other workspaces.
			s.log.WarnContext(ctx, "expenses: unreadable imported receipt left without a Document", "receipt", r.Receipt.ID, "error", err)
			return nil
		}
		sum := sha256.Sum256(b)
		u.receipt.SHA256 = hex.EncodeToString(sum[:])
		if err := q.LockUploadHashes(ctx, ws, []string{u.receipt.SHA256}); err != nil {
			return err
		}
		e, err := q.Expense(ctx, ws, r.ExpenseID, s.today(sess.Workspace), true)
		if err != nil {
			return err
		}
		if docs, err := q.ExpenseDocuments(ctx, ws, e.ID); err != nil || len(docs) > 0 {
			return err
		}
		switch _, _, _, err := q.LiveDocumentBySum(ctx, ws, u.receipt.SHA256); {
		case err == nil:
			u.linkOnly = true
		case errors.Is(err, store.ErrNotFound):
			// Commit the reservation separately so a crash after PUT leaves the object tracked.
			if err := s.db.ReserveObject(ctx, ws, key, int64(len(b)), false, now); err != nil {
				return err
			}
			uploaded = true
			if err := s.files.Put(ctx, key, bytes.NewReader(b), int64(len(b)), r.Receipt.ContentType, r.Receipt.Name); err != nil {
				return err
			}
		default:
			return err
		}
		if unused, err = s.fileCopy(ctx, q, sess, e, u); err != nil {
			return err
		}
		raw, err := json.Marshal(map[string]string{"repair": "imported_receipt", "expense": e.ID, "receipt": r.Receipt.ID})
		if err != nil {
			return err
		}
		return q.LogEvent(ctx, store.FinancialEvent{WorkspaceID: ws, Kind: "documents.folder_repaired",
			SubjectType: "expense", SubjectID: e.ID, At: now, Payload: raw})
	})
	if uploaded && (err != nil || unused != "") {
		cleanup, cancel := uploads.CleanupContext(ctx)
		defer cancel()
		if derr := s.files.Delete(cleanup, key); derr != nil {
			s.log.WarnContext(cleanup, "orphaned receipt copy", "key", key, "error", derr)
		}
	}
	if errors.Is(err, store.ErrNotFound) { // the expense went meanwhile
		return nil
	}
	return err
}
