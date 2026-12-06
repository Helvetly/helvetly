package employees

import (
	"encoding/json"
	"mime/multipart"
	"net/http"
	"strings"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/employment"
	"helvetly.com/api/internal/store"
)

// documentTypes are the research's document types, which its retention rules are keyed by. An ID copy is only for
// where a law requires one (a right-to-work or I-9 check); nothing asks for it otherwise.
var documentTypes = []string{"employment_contract", "contract_amendment", "termination_document", "personnel_file", "payslip",
	"payroll_record", "tax_withholding_record", "social_security_record", "time_record", "work_permit_copy", "id_document_copy", "other"}

// mistakeWindow: a file uploaded by mistake can be removed this long after upload, whatever its retention says.
const mistakeWindow = 24 * time.Hour

// documentView is a document with the rules a person should read before relying on its retention date: partially
// verified ones, and verified ones whose start the module cannot date.
type documentView struct {
	store.EmployeeDocument
	Guidance []employment.Rule `json:"retention_guidance"`
	Due      bool              `json:"retention_due"` // the retention date has passed: review it for deletion
}

func (s *Service) documents(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	id, today := r.PathValue("id"), s.today(sess)
	e, err := s.db.Employee(r.Context(), sess.Workspace.ID, id, today)
	if err != nil {
		return err
	}
	list, err := s.db.EmployeeDocuments(r.Context(), sess.Workspace.ID, id)
	if err != nil {
		return err
	}
	rules := documentRetentionRules(e, today)
	out := make([]documentView, len(list))
	for i, d := range list {
		rule := rules(d)
		d = withMinimumRetention(d, rule)
		out[i] = documentView{EmployeeDocument: d, Guidance: []employment.Rule{},
			Due: d.RetainUntil != nil && *d.RetainUntil < today && !d.LegalHold && !e.LegalHold}
		if rule.Guidance != nil {
			out[i].Guidance = rule.Guidance
		}
	}
	auth.WriteJSON(w, http.StatusOK, data(out))
	return nil
}

func parseDay(v *string) *time.Time {
	if v == nil {
		return nil
	}
	t, err := time.Parse(time.DateOnly, *v)
	if err != nil {
		return nil
	}
	return &t
}

// documentRetentionRules resolves the jurisdiction once for the employee's documents.
func documentRetentionRules(e store.Employee, today string) func(store.EmployeeDocument) employment.Retention {
	on, _ := time.Parse(time.DateOnly, today)
	res := resolve(e, on)
	end := parseDay(e.EmploymentEnd)
	return func(d store.EmployeeDocument) employment.Retention {
		if res.Status != employment.RegisterOnly {
			return employment.Retention{}
		}
		return employment.RetainUntil(res.Applicable, d.Type, parseDay(d.DocumentDate), end, on)
	}
}

// withMinimumRetention also protects stored documents whose manual date predates a corrected rule minimum.
func withMinimumRetention(d store.EmployeeDocument, r employment.Retention) store.EmployeeDocument {
	if r.Until == nil {
		return d
	}
	day := r.Until.Format(time.DateOnly)
	if d.RetainUntil != nil && *d.RetainUntil >= day {
		return d
	}
	ids := make([]string, len(r.Rules))
	for i, rule := range r.Rules {
		ids[i] = rule.ID
	}
	joined := strings.Join(ids, ",")
	d.RetainUntil, d.RetentionRule = &day, &joined
	return d
}

// On a change to the document or employee, recalculate rule-set dates and preserve longer manual dates.
func recalculatedRetention(d store.EmployeeDocument, r employment.Retention) store.EmployeeDocument {
	d.RetainUntil, d.RetentionRule = d.ManualRetainUntil, nil
	return withMinimumRetention(d, r)
}

func setManualRetention(d *store.EmployeeDocument, manual *string, rule employment.Retention) error {
	if manual != nil && rule.Until != nil {
		minimum := rule.Until.Format(time.DateOnly)
		if *manual < minimum {
			return validationFailed(map[string]string{"retain_until": "Keep it at least until " + minimum + ", as its retention rule says."})
		}
	}
	d.ManualRetainUntil = manual
	return nil
}

func (s *Service) recomputeRetention(r *http.Request, q store.Q, sess store.Session, e store.Employee) error {
	docs, err := q.EmployeeDocuments(r.Context(), sess.Workspace.ID, e.ID)
	if err != nil {
		return err
	}
	rules := documentRetentionRules(e, s.today(sess))
	for _, d := range docs {
		updated := recalculatedRetention(d, rules(d))
		if same(updated.RetainUntil, d.RetainUntil) && same(updated.RetentionRule, d.RetentionRule) {
			continue
		}
		if err := q.SaveEmployeeDocument(r.Context(), sess.Workspace.ID, e.ID, updated); err != nil {
			return err
		}
	}
	return nil
}

func (s *Service) upload(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	if !auth.PrivateReadScope(w, r, sess) {
		return nil
	}
	employeeID := r.PathValue("id")
	e, err := s.db.Employee(r.Context(), sess.Workspace.ID, employeeID, s.today(sess))
	if err != nil {
		return err
	}
	if err := writable(e); err != nil {
		return err
	}
	id, err := s.files.UploadEmployeeFile(w, r, sess, employeeID, func(q store.Q, doc store.Document, form *multipart.Form) error {
		locked, err := q.EmployeeForUpdate(r.Context(), sess.Workspace.ID, employeeID, s.today(sess))
		if err != nil {
			return err
		}
		if err := writable(locked); err != nil { // checked again under the lock: a restriction may have just been set
			return err
		}
		f := fields{}
		d := store.EmployeeDocument{ID: doc.ID}
		if v := f.text("type", jsonString(formValue(form, "type")), 20, oneOf(documentTypes...)); v != nil {
			d.Type = *v
		} else {
			f.fail("type", "Choose the kind of document.")
		}
		d.DocumentDate = f.text("document_date", jsonString(formValue(form, "document_date")), 10, date)
		manual := f.text("retain_until", jsonString(formValue(form, "retain_until")), 10, date)
		if len(f) > 0 {
			return validationFailed(f)
		}
		rules := documentRetentionRules(locked, s.today(sess))
		rule := rules(d)
		if err := setManualRetention(&d, manual, rule); err != nil {
			return err
		}
		d = recalculatedRetention(d, rule)
		if err := q.SaveEmployeeDocument(r.Context(), sess.Workspace.ID, employeeID, d); err != nil {
			return err
		}
		return s.audit(r, q, sess, "employee.document_added", "employee", employeeID)
	})
	if err != nil {
		return err
	}
	d, err := s.db.EmployeeDocument(r.Context(), sess.Workspace.ID, employeeID, id)
	if err != nil {
		return err
	}
	auth.WriteJSON(w, http.StatusCreated, data(d))
	return nil
}

func jsonString(v string) json.RawMessage {
	b, _ := json.Marshal(strings.TrimSpace(v))
	return b
}

// updateDocument changes a document's type, date, retention date or legal hold. A rule's retention can be extended,
// never shortened; null returns to the rule's date. Only an owner sets or lifts a legal hold.
func (s *Service) updateDocument(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	var body map[string]json.RawMessage
	if !s.auth.Decode(w, r, &body) {
		return nil
	}
	if err := known(body, []string{"type", "document_date", "retain_until", "legal_hold"}); err != nil {
		return err
	}
	if _, ok := body["legal_hold"]; ok && sess.Role != "owner" {
		return errOwnerOnly
	}
	employeeID, id := r.PathValue("id"), r.PathValue("doc")
	err := s.db.Tx(r.Context(), func(q store.Q) error {
		e, err := q.EmployeeForUpdate(r.Context(), sess.Workspace.ID, employeeID, s.today(sess))
		if err != nil {
			return err
		}
		if err := writable(e); err != nil && !onlyKeys(body, "legal_hold") {
			return err
		}
		d, err := q.EmployeeDocument(r.Context(), sess.Workspace.ID, employeeID, id)
		if err != nil {
			return err
		}
		f := fields{}
		if raw, ok := body["type"]; ok {
			if v := f.text("type", raw, 20, oneOf(documentTypes...)); v != nil {
				d.Type = *v
			} else {
				f.fail("type", "Choose the kind of document.")
			}
		}
		if raw, ok := body["document_date"]; ok {
			d.DocumentDate = f.text("document_date", raw, 10, date)
		}
		if raw, ok := body["legal_hold"]; ok {
			d.LegalHold = f.flag("legal_hold", raw)
		}
		var manual *string
		raw, setsRetention := body["retain_until"]
		if setsRetention {
			manual = f.text("retain_until", raw, 10, date)
		}
		if len(f) > 0 {
			return validationFailed(f)
		}
		rules := documentRetentionRules(e, s.today(sess))
		rule := rules(d)
		if setsRetention {
			if err := setManualRetention(&d, manual, rule); err != nil {
				return err
			}
		}
		d = recalculatedRetention(d, rule)
		if err := q.SaveEmployeeDocument(r.Context(), sess.Workspace.ID, employeeID, d); err != nil {
			return err
		}
		if _, ok := body["legal_hold"]; ok {
			return s.audit(r, q, sess, map[bool]string{true: "employee.document_hold_set", false: "employee.document_hold_lifted"}[d.LegalHold], "employee", employeeID)
		}
		return nil
	})
	if err != nil {
		return err
	}
	d, err := s.db.EmployeeDocument(r.Context(), sess.Workspace.ID, employeeID, id)
	if err != nil {
		return err
	}
	auth.WriteJSON(w, http.StatusOK, data(d))
	return nil
}

// deleteDocument removes a document whose retention has passed, or one uploaded by mistake in the last 24 hours;
// never one under a legal hold (its own or the employee's).
func (s *Service) deleteDocument(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	employeeID, id, today := r.PathValue("id"), r.PathValue("doc"), s.today(sess)
	var key string
	err := s.db.Tx(r.Context(), func(q store.Q) error {
		e, err := q.EmployeeForUpdate(r.Context(), sess.Workspace.ID, employeeID, today)
		if err != nil {
			return err
		}
		if e.Restricted {
			return errRestricted
		}
		d, err := q.EmployeeDocument(r.Context(), sess.Workspace.ID, employeeID, id)
		if err != nil {
			return err
		}
		rules := documentRetentionRules(e, today)
		d = withMinimumRetention(d, rules(d))
		switch {
		case d.LegalHold || e.LegalHold:
			return conflict("legal_hold", "This document is under a legal hold.")
		case s.now().Sub(d.CreatedAt) < mistakeWindow:
		case d.RetainUntil == nil:
			return conflict("retention_unknown", "Set how long this document must be kept before deleting it.")
		case *d.RetainUntil >= today:
			return conflict("retained", "This document must be kept until "+*d.RetainUntil+".")
		}
		if key, err = q.DeleteHRFile(r.Context(), sess.Workspace.ID, id); err != nil {
			return err
		}
		return s.audit(r, q, sess, "employee.document_deleted", "employee", employeeID)
	})
	if err != nil {
		return err
	}
	s.files.RemoveObject(r.Context(), key)
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (s *Service) download(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	employeeID, id := r.PathValue("id"), r.PathValue("doc")
	record, err := s.db.EmployeeDocument(r.Context(), sess.Workspace.ID, employeeID, id)
	if err != nil {
		return err
	}
	if record.Sealed && r.Header.Get("X-Helvetly-User") == "" {
		return store.ErrNotFound
	}
	if !auth.PrivateReadScope(w, r, sess) {
		return nil
	}
	d, err := s.db.HRFile(r.Context(), sess.Workspace.ID, id)
	if err != nil {
		return err
	}
	return s.files.ServeHRFile(w, r, record.Sealed, d)
}
