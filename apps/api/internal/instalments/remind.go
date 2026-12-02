package instalments

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/clients"
	"helvetly.com/api/internal/invoices"
	"helvetly.com/api/internal/mail"
	"helvetly.com/api/internal/store"
)

// A reminder a member sends by hand for one instalment (GET and POST /invoices/{id}/instalments/{seq}/remind): the
// automatic job's email (reminderMessage, the invoice's language), to the addresses the member confirms, recorded as
// a delivery with the member as its sender and audited. Like dunning's "Send now" it is one automatic action.

var (
	errNoMail       = auth.Error(http.StatusServiceUnavailable, "mail_unavailable", "Email is not set up on this server.", nil)
	errNothingOpen  = auth.Error(http.StatusConflict, "invalid_state", "This instalment has nothing open to remind the client of.", nil)
	errInFlight     = auth.Error(http.StatusConflict, "invalid_state", "A reminder for this instalment is being sent. Check the emails before sending another.", nil)
	errChanged      = auth.Error(http.StatusConflict, "invalid_state", "The invoice changed while the reminder was prepared: try again.", nil)
	errUncertain    = auth.Error(http.StatusBadGateway, "delivery_uncertain", "The mail server may have taken the reminder although the connection dropped, so it is not sent again. Check with the client.", nil)
	errKeyTooLong   = auth.Error(http.StatusBadRequest, "invalid_idempotency_key", "Idempotency-Key may be at most 128 bytes.", nil)
	errFieldsFailed = "Check the highlighted fields."
)

const maxRecipients = 10

// manual is the reminder of instalment seq of the invoice as the member would send it now.
type manual struct {
	inv    store.Invoice
	target store.ReminderTarget
	pdf    []byte
}

// prepare reads the invoice and its instalment seq and refuses what cannot be reminded: no such instalment (404), an
// invoice issued elsewhere, one that is not open, or an instalment with nothing open.
func (s *Service) prepare(ctx context.Context, sess store.Session, id, rawSeq string) (manual, error) {
	var m manual
	seq, err := strconv.Atoi(rawSeq)
	if err != nil || seq < 1 {
		return m, auth.ErrNotFound
	}
	now := s.now()
	ws := sess.Workspace
	if m.inv, err = s.db.Invoice(ctx, ws.ID, id, ws.Today(now), false); err != nil {
		return m, err
	}
	if m.target, err = targetOf(m.inv, ws.ID, seq, ws.Today(now)); err != nil {
		return m, err
	}
	if m.inv.IssuedElsewhere() {
		return m, invoices.ErrIssuedElsewhere
	}
	if m.target.Open <= 0 {
		return m, errNothingOpen
	}
	if m.target.ClientEmail, err = s.db.DunningRecipient(ctx, ws.ID, id); err != nil {
		return m, err
	}
	return m, nil
}

// targetOf: instalment seq of a scheduled invoice, or a plan's partial invoice (its own seq), as the job would remind
// of it today: before the due date or after it.
func targetOf(inv store.Invoice, workspaceID string, seq int, today string) (store.ReminderTarget, error) {
	t := store.ReminderTarget{WorkspaceID: workspaceID, InvoiceID: inv.ID, Seq: seq, Language: inv.Language, Today: today}
	if inv.Number != nil {
		t.Number = *inv.Number
	}
	switch {
	case inv.Instalments != nil:
		i := slices.IndexFunc(inv.Instalments.Items, func(it store.InstalmentItem) bool { return it.Seq == seq })
		if i < 0 {
			return t, auth.ErrNotFound
		}
		t.Count, t.DueDate = len(inv.Instalments.Items), inv.Instalments.Items[i].DueDate
	case inv.Plan != nil && inv.Plan.Seq == seq:
		t.Count, t.DueDate = inv.Plan.Count, inv.DueDate
	default:
		return t, auth.ErrNotFound
	}
	if inv.Status == "draft" {
		return t, auth.ErrNotFound
	}
	t.Kind = "before"
	if today > t.DueDate {
		t.Kind = "after"
	}
	t.Open = openOf(inv, seq)
	return t, nil
}

// message: the reminder's email, the invoice PDF attached, to and cc set.
func (s *Service) message(ctx context.Context, m manual, to, cc, bcc []string) (mail.Message, error) {
	pdf := m.pdf
	if pdf == nil {
		var err error
		if pdf, err = s.files.Get(ctx, deref(m.inv.PDFKey)); err != nil {
			return mail.Message{}, fmt.Errorf("load invoice pdf: %w", err)
		}
	}
	msg := reminderMessage(m.inv, m.target, pdf)
	msg.To, msg.Cc, msg.Bcc = to, cc, bcc
	return msg, nil
}

// remindPreview: GET …/remind, what the dialog shows: the client's address, the subject and the email as the client
// gets it.
func (s *Service) remindPreview(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	ctx := r.Context()
	m, err := s.prepare(ctx, sess, r.PathValue("id"), r.PathValue("seq"))
	if err != nil {
		return err
	}
	m.pdf = []byte{} // the preview attaches nothing
	msg := reminderMessage(m.inv, m.target, m.pdf)
	brand, err := s.inv.MailBrand(ctx, sess.Workspace.ID)
	if err != nil {
		return err
	}
	to := []string{}
	if m.target.ClientEmail != "" {
		to = append(to, m.target.ClientEmail)
	}
	auth.WriteJSON(w, http.StatusOK, data(map[string]any{"to": to, "subject": msg.Subject,
		"html": mail.Preview(msg, brand, s.publicURL), "attachment": msg.Attachments[0].Name,
		"due_date": m.target.DueDate, "today": m.target.Today, "open": m.target.Open, "timing": m.target.Kind}))
	return nil
}

type remindBody struct {
	To  []string `json:"to"`
	Cc  []string `json:"cc"`
	Bcc []string `json:"bcc"`
}

// remindNow: POST …/remind sends the reminder now. The delivery is committed unconfirmed before the mail server is
// asked, so a double click or a second tab finds it in flight; with an Idempotency-Key a retried request answers the
// reminder it made instead of sending again. A refused email removes the row; an unknown outcome keeps it
// unconfirmed (502 delivery_uncertain) and it is never sent again by itself.
func (s *Service) remindNow(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	var body remindBody
	if !s.auth.Decode(w, r, &body) {
		return nil
	}
	ctx, id, ws := r.Context(), r.PathValue("id"), sess.Workspace
	key := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	if len(key) > 128 {
		return errKeyTooLong
	}
	if key != "" {
		if _, err := s.db.Invoice(ctx, ws.ID, id, ws.Today(s.now()), false); err != nil {
			return err
		}
		if done, err := s.db.ManualReminderByKey(ctx, id, key); err != nil {
			return err
		} else if done != "" {
			return s.answer(w, r, sess, id, done, http.StatusOK)
		}
	}
	if err := s.db.RequireFeature(ctx, ws.ID, store.FeatureInvoiceInstalments); err != nil {
		return err
	}
	if s.mailer == nil {
		return errNoMail
	}
	m, err := s.prepare(ctx, sess, id, r.PathValue("seq"))
	if err != nil {
		return err
	}
	to, cc, bcc, err := recipients(body)
	if err != nil {
		return err
	}
	msg, err := s.message(ctx, m, to, cc, bcc)
	if err != nil {
		return err
	}
	if m.inv.Seller == nil || m.inv.Seller.Email == nil { // without a company email, the member who sends gets the answer
		msg.ReplyTo = sess.User.Email
	}
	now := s.now()
	r1 := store.ManualReminder{Delivery: store.Delivery{ID: auth.NewID("dlv"), To: to, Cc: cc, Bcc: bcc, SentAt: now}, Seq: m.target.Seq}
	if key != "" {
		r1.IdempotencyKey = &key
	}
	action := "instalments.remind_manual:" + r1.ID
	if err := s.db.ReserveAutomation(ctx, ws.ID, action, now); err != nil {
		return err
	}
	claimed := false
	err = s.db.Tx(ctx, func(q store.Q) error {
		if err := q.LockInvoiceSettings(ctx, ws.ID); err != nil {
			return err
		}
		cur, err := q.Invoice(ctx, ws.ID, id, ws.Today(now), true)
		if err != nil {
			return err
		}
		// Prepared outside this transaction: under the invoice's lock (a payment, credit or void takes it too) it goes
		// out only if the instalment still has what the email says is open.
		if t, err := targetOf(cur, ws.ID, m.target.Seq, ws.Today(now)); err != nil || t.Open != m.target.Open {
			return errChanged
		}
		if live, err := q.LockClient(ctx, ws.ID, cur.ClientID); err != nil {
			return err
		} else if !live {
			return errChanged
		}
		claimed, err = q.ClaimManualReminder(ctx, id, sess.User.ID, r1)
		return err
	})
	if err != nil || !claimed {
		rerr := s.db.ReleaseAutomation(context.WithoutCancel(ctx), ws.ID, action)
		if err == nil && key != "" {
			if done, kerr := s.db.ManualReminderByKey(ctx, id, key); kerr == nil && done != "" {
				return errors.Join(rerr, s.answer(w, r, sess, id, done, http.StatusOK)) // a concurrent retry made it
			}
		}
		if err == nil {
			err = errInFlight
		}
		return errors.Join(err, rerr)
	}

	sendErr := s.mailer.Send(ctx, msg)
	done := context.WithoutCancel(ctx) // the outcome is recorded even when the request ends meanwhile
	if sendErr != nil && !errors.Is(sendErr, mail.ErrUncertain) {
		return errors.Join(fmt.Errorf("send: %w", sendErr), s.db.Tx(done, func(q store.Q) error {
			if err := q.FinishManualReminder(done, r1.ID, false); err != nil {
				return err
			}
			return q.ReleaseAutomation(done, ws.ID, action)
		}))
	}
	err = s.db.Tx(done, func(q store.Q) error {
		if err := q.SettleAutomation(done, ws.ID, action, now); err != nil {
			return err
		}
		if sendErr == nil {
			if err := q.FinishManualReminder(done, r1.ID, true); err != nil {
				return err
			}
		}
		payload, err := json.Marshal(map[string]any{"number": m.target.Number, "seq": m.target.Seq, "count": m.target.Count,
			"to": to, "confirmed": sendErr == nil})
		if err != nil {
			return err
		}
		return q.LogEvent(done, store.FinancialEvent{WorkspaceID: ws.ID, Kind: "invoice.instalment_reminder_sent", SubjectType: "invoice",
			SubjectID: id, ActorID: &sess.User.ID, At: now, Payload: payload})
	})
	if sendErr != nil {
		s.log.WarnContext(ctx, "instalment reminder may have been sent", "invoice", id, "seq", m.target.Seq, "error", sendErr)
		return errors.Join(errUncertain, err)
	}
	if err != nil {
		s.log.ErrorContext(ctx, "record instalment reminder", "invoice", id, "seq", m.target.Seq, "error", err)
	}
	return s.answer(w, r, sess, id, r1.ID, http.StatusCreated)
}

// answer writes the invoice's email deliveryID, as GET /invoices/{id}/emails lists it.
func (s *Service) answer(w http.ResponseWriter, r *http.Request, sess store.Session, invoiceID, deliveryID string, status int) error {
	list, err := s.db.InvoiceEmails(r.Context(), sess.Workspace.ID, invoiceID)
	if err != nil {
		return err
	}
	i := slices.IndexFunc(list, func(e store.InvoiceEmail) bool { return e.ID == deliveryID })
	if i < 0 {
		return auth.ErrNotFound
	}
	auth.WriteJSON(w, status, data(list[i]))
	return nil
}

// recipients: To (one to ten valid addresses), Cc and Bcc (up to ten each, none twice), lowercased, each once.
func recipients(body remindBody) (to, cc, bcc []string, err error) {
	fields := map[string]string{}
	to, cc, bcc = addresses(fields, "to", body.To), addresses(fields, "cc", body.Cc), addresses(fields, "bcc", body.Bcc)
	if len(to) == 0 && fields["to"] == "" {
		fields["to"] = "Enter an address: the client has no email address."
	}
	if len(fields) > 0 {
		return nil, nil, nil, auth.Error(http.StatusUnprocessableEntity, "validation_failed", errFieldsFailed, map[string]any{"fields": fields})
	}
	cc, bcc = mail.Copies(to, cc, bcc)
	return to, cc, bcc, nil
}

func addresses(fields map[string]string, key string, in []string) []string {
	out := []string{}
	if len(in) > maxRecipients {
		fields[key] = fmt.Sprintf("Use at most %d addresses.", maxRecipients)
		return out
	}
	for _, a := range in {
		v, msg := clients.NormaliseEmail(strings.TrimSpace(a))
		if msg != "" {
			fields[key] = fmt.Sprintf("%q is not a valid email address.", a)
			continue
		}
		if !slices.Contains(out, v) {
			out = append(out, v)
		}
	}
	return out
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}
