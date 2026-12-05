package invoices

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"regexp"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

var privateDraftID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)

func (s *Service) RegisterPrivateMigration(mux *http.ServeMux) {
	s.handle(mux, "POST /api/v1/invoices/{id}/private-migration", s.migrateDraft)
}

func (s *Service) migrateDraft(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	if r.Header.Get("X-Helvetly-Workspace") != sess.Workspace.ID || r.Header.Get("X-Helvetly-User") != sess.User.ID {
		w.WriteHeader(http.StatusForbidden)
		return nil
	}
	if !auth.PrivateReadScope(w, r, sess) {
		return nil
	}
	var snapshot struct {
		Record   string `json:"record"`
		Revision string `json:"revision"`
		Digest   string `json:"digest"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 1024)
	if !s.auth.Decode(w, r, &snapshot) {
		return nil
	}
	expected := r.Header.Get("If-Match")
	digest, err := hex.DecodeString(snapshot.Digest)
	if expected == "" || !privateDraftID.MatchString(snapshot.Record) ||
		!privateDraftID.MatchString(snapshot.Revision) || err != nil || len(digest) != sha256.Size {
		w.WriteHeader(http.StatusBadRequest)
		return nil
	}
	ctx, id := r.Context(), r.PathValue("id")
	receipt := sha256.Sum256([]byte("helvetly/draft-migration/v1\x00" + id + "\x00" + expected + "\x00" + hex.EncodeToString(digest)))
	status := http.StatusConflict
	err = s.db.Tx(ctx, func(q store.Q) error {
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
		replayed, err := q.PrivateDraftMigrationReplayed(ctx, sess.Workspace.ID, sess.User.ID, snapshot.Record, snapshot.Revision, receipt[:])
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
		if expected != version {
			status = http.StatusPreconditionFailed
			return nil
		}
		ready, err := q.PrivateDraftSourceRemovable(ctx, sess.Workspace.ID, sess.User.ID, id, snapshot.Record, snapshot.Revision, digest)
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
		if err := q.SavePrivateDraftMigrationReceipt(ctx, sess.Workspace.ID, snapshot.Record, snapshot.Revision, receipt[:]); err != nil {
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
