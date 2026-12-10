package invoices

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/clients"
	"helvetly.com/api/internal/emailtemplate"
	"helvetly.com/api/internal/mail"
	"helvetly.com/api/internal/permissions"
	"helvetly.com/api/internal/store"
	fileuploads "helvetly.com/api/internal/uploads"
)

// revolutLabel is the label of the Revolut payment link line in each language.
var revolutLabel = map[string]string{"de": "Mit Revolut bezahlen", "fr": "Payer avec Revolut", "it": "Paga con Revolut",
	"en": "Pay with Revolut"}

// resendTooSoon refuses emailing the same document again within mail.ResendWait of its last email.
func resendTooSoon(last time.Time) error {
	return auth.Error(http.StatusTooManyRequests, "resend_too_soon", mail.ResendTooSoon,
		map[string]any{"retry_at": last.Add(mail.ResendWait).UTC().Format(time.RFC3339)})
}

// ErrAlreadySent releases an unused worker reservation after another send won.
var ErrAlreadySent = errors.New("invoice already sent or delivery unconfirmed")

type sendOptions struct {
	ExpectedAmountDue *store.Money    `json:"expected_amount_due"`
	To                []string        `json:"to"`
	Cc                []string        `json:"cc"`
	Bcc               []string        `json:"bcc"`
	Subject           json.RawMessage `json:"subject"`
	Message           json.RawMessage `json:"message"`
	Email             *bool           `json:"email"`
	Sent              *bool           `json:"sent"`
	Skipped           *bool           `json:"skipped"`
	// DocumentIDs: files from Documents (or the client's files) the member adds to the email besides the PDF.
	DocumentIDs []string `json:"document_ids"`
	extra       []mail.Attachment
}

const maxExtraAttachments = 10

// maxExtraAttachmentBytes holds the added files to what mail servers commonly accept in one message even where no plan
// caps it (self-hosted, billing off); a plan's max_email_attachment_bytes is checked on the whole message by mail.Metered.
const maxExtraAttachmentBytes = fileuploads.MaxFileBytes

const attachmentsTooLarge = "The attachments are larger than one email can carry. Send fewer files, or download them to send yourself."

// extraAttachments reads the files the member chose to add: each one a Document they can read (store.Document applies
// their access and never returns HR files or another workspace's), or one of the invoice client's own files when they
// have no Documents access.
func (s *Service) extraAttachments(r *http.Request, sess store.Session, inv store.Invoice, ids []string) ([]mail.Attachment, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	ctx := r.Context()
	p := newParser()
	if len(ids) > maxExtraAttachments {
		p.fail("document_ids", fmt.Sprintf("Attach at most %d files.", maxExtraAttachments))
		return nil, p.err()
	}
	documents := permissions.Allows(sess.Role, sess.Scopes, "read:documents") && auth.TokenAllows(r, "documents", false)
	var docs []store.Document
	var total int64
	for i, id := range ids {
		if slices.ContainsFunc(docs, func(d store.Document) bool { return d.ID == id }) {
			continue
		}
		key := fmt.Sprintf("document_ids.%d", i)
		d, err := s.db.Document(ctx, sess.Workspace.ID, id)
		if err == nil && !documents {
			_, err = s.db.ClientFile(ctx, inv.ClientID, id)
		}
		if errors.Is(err, store.ErrNotFound) || (err == nil && d.DeletedAt != nil) {
			p.fail(key, "Choose a document from Documents.")
			continue
		}
		if err != nil {
			return nil, err
		}
		docs = append(docs, d)
		total += d.Size
	}
	if err := p.err(); err != nil {
		return nil, err
	}
	if total > maxExtraAttachmentBytes {
		return nil, auth.Error(http.StatusUnprocessableEntity, "attachments_too_large", attachmentsTooLarge,
			map[string]any{"max": maxExtraAttachmentBytes})
	}
	out := make([]mail.Attachment, 0, len(docs))
	for _, d := range docs {
		data, err := s.files.Get(ctx, d.ObjectKey)
		if err != nil {
			return nil, fmt.Errorf("read attachment %s: %w", d.ID, err)
		}
		out = append(out, mail.Attachment{Name: d.Name, ContentType: d.ContentType, Data: data})
	}
	return out, nil
}

func (s *Service) send(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	var body sendOptions
	if !s.auth.Decode(w, r, &body) {
		return nil
	}
	ctx, id := r.Context(), r.PathValue("id")
	inv, err := s.db.Invoice(ctx, sess.Workspace.ID, id, s.today(sess.Workspace), false)
	if err != nil {
		return err
	}
	if inv.Status == "draft" || inv.Status == "void" || inv.Status == "replaced" {
		return invalidState("Only a current issued document can be sent.")
	}
	// Marking it sent or skipping the send only records what happened outside Helvetly, so an invoice issued in
	// another system allows them; emailing it from here is refused.
	if body.Email != nil && !*body.Email {
		if body.Skipped != nil {
			return s.skipSend(w, r, sess, inv, *body.Skipped)
		}
		if body.Sent != nil && !*body.Sent {
			return s.unmarkSent(w, r, sess, inv)
		}
		return s.markSent(w, r, sess, inv)
	}
	if inv.IssuedElsewhere() {
		return ErrIssuedElsewhere
	}
	if body.extra, err = s.extraAttachments(r, sess, inv, body.DocumentIDs); err != nil {
		return err
	}
	if err := s.emailInvoice(ctx, sess, inv, body, &sess.User.ID); err != nil {
		if errors.Is(err, mail.ErrUncertain) {
			return auth.Error(http.StatusBadGateway, "delivery_uncertain", "The mail server may have accepted the invoice. Check with the recipient before sending it again.", nil)
		}
		return err
	}
	return s.respond(w, r, sess, http.StatusOK, id)
}

func (s *Service) emailInvoice(ctx context.Context, sess store.Session, inv store.Invoice, body sendOptions, by *string) error {
	if body.ExpectedAmountDue != nil && *body.ExpectedAmountDue != inv.AmountDue {
		return invalidState("The balance changed. Review the invoice before sending.")
	}
	if s.mail == nil {
		return auth.Error(http.StatusServiceUnavailable, "mail_unavailable", "Email is not set up on this server.", nil)
	}
	client, to, err := s.recipients(ctx, sess.Workspace.ID, inv, body.To)
	if err != nil {
		return err
	}
	p := newParser()
	to = addresses(p, "to", to)
	cc, bcc := mail.Copies(to, addresses(p, "cc", body.Cc), addresses(p, "bcc", body.Bcc))
	if len(to) == 0 {
		p.fail("to", "Enter an address: the client has no email address.")
	}
	subject, message, err := s.draft(ctx, s.db.Q, sess.Workspace.ID, inv)
	if err != nil {
		return err
	}
	if body.Subject != nil {
		if v := p.text("subject", body.Subject, limitFor(body.Subject, subject, 200), nil); v != nil {
			subject = *v
		}
	}
	if body.Message != nil {
		if v := p.text("message", body.Message, limitFor(body.Message, message, emailtemplate.MaxMessage), nil); v != nil {
			message = withRevolut(*v, inv)
		}
	}
	if err := p.err(); err != nil {
		return err
	}
	pdf, err := s.files.Get(ctx, deref(inv.PDFKey))
	if err != nil {
		return err
	}
	m := mail.Message{Workspace: sess.Workspace.ID, Language: inv.Language, To: to, Cc: cc, Bcc: bcc, Subject: subject, Text: message,
		Attachments: []mail.Attachment{{Name: fileName(inv), ContentType: "application/pdf", Data: pdf}}}
	if inv.Seller != nil && inv.Seller.Email != nil {
		m.ReplyTo = *inv.Seller.Email
	} else { // without a company email, the member who sends gets the answer
		m.ReplyTo = sess.User.Email
	}
	if client.EInvoiceFormat != "" && client.EInvoiceFormat != "none" {
		// a client that asked for XML gets it or nothing: a PDF alone would not be the invoice it can process
		if err := s.db.RequireFeature(ctx, sess.Workspace.ID, store.FeatureEInvoiceXML); err != nil {
			return err
		}
		if s.einvoice == nil {
			return fmt.Errorf("e-invoice exporter unavailable")
		}
		format := strings.ReplaceAll(client.EInvoiceFormat, "_", "-")
		name, file, err := s.einvoice(ctx, sess, inv, format)
		if err != nil {
			return err
		}
		if format == "factur-x" { // the same pages with the XML inside: one PDF, not two
			m.Attachments[0].Data = file
		} else {
			m.Attachments = append(m.Attachments, mail.Attachment{Name: name, ContentType: "application/xml", Data: file})
		}
	}
	m.Attachments = append(m.Attachments, body.extra...)
	m = withLetter(m, inv)
	at := s.now()
	begun, err := s.db.BeginInvoiceSend(ctx, sess.Workspace.ID, inv, by != nil, at)
	if err != nil {
		return err
	}
	if !begun {
		if by == nil {
			return ErrAlreadySent
		}
		return invalidState("Another send is in progress or the invoice changed. Review it before sending.")
	}
	recordCtx := context.WithoutCancel(ctx)
	var sendErr error
	accepted := false
	err = s.db.Tx(recordCtx, func(q store.Q) error {
		current, err := q.LockInvoiceSend(recordCtx, inv, at)
		if err != nil {
			return err
		}
		last, err := q.LastInvoiceEmail(recordCtx, inv.ID)
		if err != nil {
			return err
		}
		if !current {
			sendErr = invalidState("The invoice changed. Review it before sending.")
		} else if by != nil && last != nil && at.Sub(*last) < s.resendWait { // a person sends it again at most hourly
			sendErr = resendTooSoon(*last)
		} else if err := s.mail.Send(ctx, m); err != nil {
			sendErr = fmt.Errorf("send invoice %s: %w", inv.ID, err)
		} else {
			accepted = true
			now := s.now()
			d := store.Delivery{ID: auth.NewID("dlv"), To: to, Cc: cc, Bcc: bcc, SentAt: now}
			for _, a := range body.extra {
				d.Attachments = append(d.Attachments, a.Name)
			}
			if err := q.CreateDelivery(recordCtx, inv.ID, by, d); err != nil {
				return err
			}
			if err := q.MarkSent(recordCtx, inv.ID, now); err != nil {
				return err
			}
		}
		return q.FinishInvoiceSend(recordCtx, inv.ID, at, errors.Is(sendErr, mail.ErrUncertain))
	})
	if err != nil && (accepted || errors.Is(sendErr, mail.ErrUncertain)) {
		// If recording the receipt failed, the committed intent still prevents an automatic retry.
		return errors.Join(mail.ErrUncertain, sendErr, err, s.db.FinishInvoiceSend(recordCtx, inv.ID, at, true))
	}
	return errors.Join(sendErr, err)
}

// markSent records an issued invoice as sent without an email (its PDF handed over another way): no delivery, since
// deliveries are emails that went out. An invoice sent already keeps its first date, so a repeat changes nothing.
func (s *Service) markSent(w http.ResponseWriter, r *http.Request, sess store.Session, inv store.Invoice) error {
	if inv.Status == "void" || inv.Status == "replaced" {
		return invalidState("A voided or replaced invoice cannot be marked as sent.")
	}
	if inv.SentAt == nil {
		if err := s.db.MarkSent(r.Context(), inv.ID, s.now()); err != nil {
			return fmt.Errorf("mark invoice %s sent: %w", inv.ID, err)
		}
	}
	return s.respond(w, r, sess, http.StatusOK, inv.ID)
}

// unmarkSent takes back a mark as sent (the undo of markSent). An invoice that went out by email stays sent: the
// client has it.
func (s *Service) unmarkSent(w http.ResponseWriter, r *http.Request, sess store.Session, inv store.Invoice) error {
	if inv.Status == "void" || inv.Status == "replaced" {
		return invalidState("A voided or replaced invoice cannot be changed.")
	}
	if inv.SentAt != nil {
		cleared, err := s.db.UnmarkSent(r.Context(), inv.ID, s.now())
		if err != nil {
			return fmt.Errorf("unmark invoice %s sent: %w", inv.ID, err)
		}
		if !cleared {
			return invalidState("This invoice was emailed to the client, so it stays sent.")
		}
	}
	return s.respond(w, r, sess, http.StatusOK, inv.ID)
}

// skipSend records that the invoice will not be sent through Helvetly (the progress moves on to Paid), or takes that
// back. Audited, never a money event; a repeat changes nothing. A sent invoice has nothing to skip.
func (s *Service) skipSend(w http.ResponseWriter, r *http.Request, sess store.Session, inv store.Invoice, skipped bool) error {
	if inv.Status == "void" || inv.Status == "replaced" {
		return invalidState("A voided or replaced invoice cannot be changed.")
	}
	if skipped && inv.SentAt != nil {
		return invalidState("This invoice was sent already.")
	}
	if skipped != (inv.SendSkippedAt != nil) {
		kind := map[bool]string{true: "invoice.send_skipped", false: "invoice.send_unskipped"}[skipped]
		err := s.db.Tx(r.Context(), func(q store.Q) error {
			changed, err := q.SetSendSkipped(r.Context(), inv.ID, skipped, s.now())
			if err != nil || !changed {
				return err
			}
			return s.logEvent(r.Context(), q, sess, kind, inv.ID, map[string]any{"number": deref(inv.Number)})
		})
		if err != nil {
			return fmt.Errorf("skip sending invoice %s: %w", inv.ID, err)
		}
	}
	return s.respond(w, r, sess, http.StatusOK, inv.ID)
}

// addresses validates and lowercases a recipient list (at most mail.AddressLimit, each once).
func addresses(p *parser, key string, in []string) []string {
	out := []string{}
	for _, a := range in {
		v, msg := clients.NormaliseEmail(strings.TrimSpace(a))
		if msg != "" {
			p.fail(key, fmt.Sprintf("%q is not a valid email address.", a))
			continue
		}
		if !slices.Contains(out, v) {
			out = append(out, v)
		}
	}
	if most, msg := mail.AddressLimit(key); len(out) > most { // counted once repeats are dropped
		p.fail(key, msg)
		return []string{}
	}
	return out
}
