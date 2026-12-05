package invoices

import (
	"net/http"

	"helvetly.com/api/internal/privaterecords"
	"helvetly.com/api/internal/store"
)

func (s *Service) RegisterPrivateMigration(mux *http.ServeMux) {
	s.handle(mux, "POST /api/v1/invoices/{id}/private-migration", s.migrateDraft)
}

func (s *Service) migrateDraft(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	snapshot, ok := privaterecords.ReadDraftMigration(w, r, sess, s.auth.Decode)
	if !ok {
		return nil
	}
	ctx, id := r.Context(), r.PathValue("id")
	status := http.StatusConflict
	err := s.db.Tx(ctx, func(q store.Q) error {
		if err := q.LockInvoiceSettings(ctx, sess.Workspace.ID); err != nil {
			return err
		}
		role, _, err := q.LockMemberAccess(ctx, sess.Workspace.ID, sess.User.ID)
		if err != nil {
			return err
		}
		if role != "owner" {
			status = http.StatusForbidden
			return nil
		}
		replayed, err := q.PrivateDraftMigrationReplayed(ctx, sess.Workspace.ID, sess.User.ID, snapshot.Record, snapshot.Revision, snapshot.Receipt[:])
		if err != nil {
			return err
		}
		if replayed {
			status = http.StatusNoContent
			return nil
		}
		inv, err := s.load(ctx, q, sess, id, true)
		if err != nil {
			return err
		}
		if inv.Status != "draft" || inv.Quote != nil || inv.Plan != nil || inv.CreditedInvoice != nil ||
			inv.ContractDocument != nil || inv.SourceDocumentID != nil || inv.PDFKey != nil || inv.Instalments != nil ||
			len(inv.Prepayments) != 0 || len(inv.Payments) != 0 || len(inv.Refunds) != 0 {
			return nil
		}
		version, err := draftETag(inv)
		if err != nil {
			return err
		}
		if snapshot.Version != version {
			status = http.StatusPreconditionFailed
			return nil
		}
		ready, err := q.PrivateDraftSourceRemovable(ctx, sess.Workspace.ID, sess.User.ID, id, snapshot.Record, snapshot.Revision, snapshot.Digest)
		if err != nil || !ready {
			return err
		}
		deleted, err := q.DeleteDraft(ctx, sess.Workspace.ID, id)
		if err != nil || !deleted {
			return err
		}
		if err := s.approvals.Forget(ctx, q, sess.Workspace.ID, id); err != nil {
			return err
		}
		if err := q.SavePrivateDraftMigrationReceipt(ctx, sess.Workspace.ID, snapshot.Record, snapshot.Revision, snapshot.Receipt[:]); err != nil {
			return err
		}
		status = http.StatusNoContent
		return nil
	})
	if err != nil {
		return err
	}
	w.WriteHeader(status)
	return nil
}
