// Package dunning sends payment reminders for open invoices in up to ten steps, notes before the due date among them
// (docs/invoices-contract.md "Dunning"): the hourly job, the endpoints of an invoice's dunning, the emails and the digest's "Dunning" section.
// An invoice paid in instalments runs the steps for each open instalment of its schedule from that instalment's due
// date (a plan's partial is an invoice of its own).
// Amounts and dates come from internal/dunningcalc, the letter from internal/invoicepdf.
package dunning

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"reflect"
	"strconv"
	"strings"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/dunningcalc"
	"helvetly.com/api/internal/instalcalc"
	"helvetly.com/api/internal/invoicepdf"
	"helvetly.com/api/internal/invoices"
	"helvetly.com/api/internal/mail"
	"helvetly.com/api/internal/notifications"
	"helvetly.com/api/internal/store"
)

// Auth is what the handlers use of internal/auth.
type Auth interface {
	SignedIn(func(http.ResponseWriter, *http.Request, store.Session)) http.HandlerFunc
	WriteError(http.ResponseWriter, *http.Request, error)
}

// Storage reads the issued invoice PDFs attached to the emails.
type Storage interface {
	Get(ctx context.Context, key string) ([]byte, error)
}

// Mailer sends the notices (internal/mail); nil when no mail server is configured.
type Mailer interface {
	Send(context.Context, mail.Message) error
}

type Service struct {
	db     *store.Store
	auth   Auth
	inv    *invoices.Service
	files  Storage
	mailer Mailer
	log    *slog.Logger
	now    func() time.Time
}

func New(db *store.Store, a Auth, inv *invoices.Service, files Storage, log *slog.Logger) *Service {
	return &Service{db: db, auth: a, inv: inv, files: files, log: log, now: func() time.Time { return time.Now().UTC() }}
}

// SetMailer enables sending.
func (s *Service) SetMailer(m Mailer) { s.mailer = m }

type handler func(http.ResponseWriter, *http.Request, store.Session) error

func (s *Service) Register(mux *http.ServeMux) {
	handle := func(pattern string, h handler) {
		mux.HandleFunc(pattern, s.auth.SignedIn(func(w http.ResponseWriter, r *http.Request, sess store.Session) {
			if err := h(w, r, sess); err != nil {
				if errors.Is(err, store.ErrNotFound) {
					err = auth.ErrNotFound
				}
				s.auth.WriteError(w, r, err)
			}
		}))
	}
	handle("GET /api/v1/invoices/{id}/dunning", s.get)
	handle("POST /api/v1/invoices/{id}/dunning/send", s.sendNow)
	handle("POST /api/v1/invoices/{id}/dunning/pause", s.pause(true))
	handle("POST /api/v1/invoices/{id}/dunning/resume", s.pause(false))
	handle("GET /api/v1/invoices/{id}/dunning/{level}/pdf", s.pdf)
}

// Notice is a sent notice with its title in the invoice's language.
type Notice struct {
	store.DunningNotice
	Title string `json:"title"`
}

// Next is the step that goes out next and the day it is due: of the invoice (Seq 0), or of its most pressing
// instalment, the one whose next step is due first.
type Next struct {
	Seq    int    `json:"seq"`
	Level  int    `json:"level"`
	Levels int    `json:"levels"`
	Title  string `json:"title"`
	DueOn  string `json:"due_on"`
}

// Status is an invoice's dunning (GET /invoices/{id}/dunning).
type Status struct {
	Applies bool `json:"applies"` // issued, open, receivable
	// Enabled: the automatic steps run for this invoice: settings dunning.enabled, or for an invoice paid in
	// instalments (a schedule or a plan's partial) instalments.reminders_enabled.
	Enabled       bool `json:"enabled"`
	ClientEnabled bool `json:"client_enabled"` // the client's dunning_enabled
	Paused        bool `json:"paused"`
	// InvoiceSent: the client has the invoice (emailed, marked as sent, or issued in another system); no reminder
	// goes before.
	InvoiceSent bool  `json:"invoice_sent"`
	Next        *Next `json:"next"` // null when no step is left or nothing is open
	// NextAt: when Next may go, null when it may go now: at most one notice a day per invoice and instalment.
	NextAt  *time.Time `json:"next_at"`
	Notices []Notice   `json:"notices"`
}

// target is what one series of notices is about: the whole invoice (seq 0) or instalment seq of its schedule, with
// the invoice as that series prints it (an instalment's due date, payment reference and part after the number).
type target struct {
	seq     int
	inv     store.Invoice
	open    store.Money
	notices []store.DunningNotice // oldest first
	last    int                   // the last step sent, a reminder from before instalments were dunned counted
	lastOn  string
	lastAt  time.Time // when the last notice or earlier reminder went
}

// minGap: neither "Send now" nor the job sends a series a notice within a day of its last one.
const minGap = 24 * time.Hour

// state is what one invoice's dunning needs, read in one go.
type state struct {
	inv     store.Invoice
	set     invoices.DunningSettings
	notices []store.DunningNotice
	targets []target
	next    *target // the target of Next
	Status
}

func (s *Service) load(ctx context.Context, q store.Q, ws store.Workspace, id string) (state, error) {
	var st state
	var err error
	now := s.now()
	today := ws.Today(now)
	if st.inv, err = q.Invoice(ctx, ws.ID, id, today, false); err != nil {
		return st, err
	}
	if st.set, err = s.inv.DunningSettingsOf(ctx, q, ws.ID); err != nil {
		return st, fmt.Errorf("dunning settings: %w", err)
	}
	flags, err := q.DunningFlags(ctx, ws.ID, id)
	if err != nil {
		return st, err
	}
	st.Applies, st.Paused, st.ClientEnabled, st.Enabled = flags.Applies, flags.Paused, flags.ClientEnabled, st.set.Enabled
	st.InvoiceSent = st.inv.SentAt != nil || st.inv.IssuedElsewhere()
	if flags.Instalments {
		st.Enabled = st.set.Instalments
	}
	if st.notices, err = q.DunningNotices(ctx, ws.ID, id); err != nil {
		return st, err
	}
	legacy, err := q.LegacyReminders(ctx, ws.ID, id)
	if err != nil {
		return st, err
	}
	steps := st.set.CalcSteps()
	st.targets = targets(st.inv)
	for i := range st.targets {
		t := &st.targets[i]
		for _, n := range st.notices {
			if n.Seq == t.seq {
				t.notices = append(t.notices, n)
				t.last, t.lastOn = n.Level, n.SentOn
				t.lastAt = later(t.lastAt, n.SentAt)
			}
		}
		t.carry(legacy, steps, ws)
		if !st.Applies || t.open <= 0 {
			continue
		}
		step := dunningcalc.Next(st.inv.IssueDate, t.inv.DueDate, today, t.last, steps)
		if step == 0 {
			continue
		}
		on := dunningcalc.DueOn(t.inv.DueDate, t.lastOn, steps, step)
		if st.Next == nil || on < st.Next.DueOn {
			_, title := st.set.Words(st.inv.Language, step, steps[step-1].Timing == dunningcalc.BeforeDue)
			st.Next, st.next = &Next{Seq: t.seq, Level: step, Levels: len(steps), Title: title, DueOn: on}, t
		}
	}
	if st.next != nil {
		if at := st.next.lastAt.Add(minGap).UTC(); at.After(now) {
			st.NextAt = &at
		}
	}
	st.Notices = make([]Notice, len(st.notices))
	for i, n := range st.notices {
		_, title := st.words(n)
		st.Notices[i] = Notice{DunningNotice: n, Title: title}
	}
	return st, nil
}

// targets: the invoice as a whole, or each instalment of its schedule with what is open of it.
func targets(inv store.Invoice) []target {
	if inv.Instalments == nil {
		return []target{{inv: inv, open: inv.AmountDue}}
	}
	items := inv.Instalments.Items
	amounts := make([]store.Money, len(items))
	for i, it := range items {
		amounts[i] = it.Amount
	}
	effective, paid := instalcalc.Allocate(amounts, inv.AmountCredited, inv.AmountPaid)
	out := make([]target, len(items))
	for i, it := range items {
		part := inv
		part.Instalments, part.DueDate = nil, it.DueDate
		number := strings.TrimSpace(deref(inv.Number) + " · " + invoicepdf.Instalment(inv.Language, it.Seq, len(items)))
		part.Number = &number
		if it.Reference != nil { // as the instalment's own QR bill on the invoice (invoicepdf.instalmentBills)
			part.Payment.Reference, part.Payment.ReferenceType = it.Reference, "QRR"
			if strings.HasPrefix(*it.Reference, "RF") {
				part.Payment.ReferenceType = "SCOR"
			}
		}
		out[i] = target{seq: it.Seq, inv: part}
		if inv.Status == "open" {
			out[i].open = effective[i] - paid[i]
		}
	}
	return out
}

// carry counts the reminders sent for the target before instalments were dunned (store.LegacyReminders) as the steps
// up to their day, so none goes out twice; a plan's partial's are its own (under its plan seq).
func (t *target) carry(legacy []store.LegacyReminder, steps []dunningcalc.Step, ws store.Workspace) {
	for _, l := range legacy {
		if t.seq != 0 && l.Seq != t.seq {
			continue
		}
		t.lastAt = later(t.lastAt, l.SentAt)
		day := l.Days
		if l.Kind == "before" {
			day = -l.Days
		}
		if level := dunningcalc.Reached(steps, day); level > t.last {
			t.last, t.lastOn = level, ws.Today(l.SentAt)
		}
	}
}

func later(a, b time.Time) time.Time {
	if b.After(a) {
		return b
	}
	return a
}

const tooSoonCode = "reminder_too_soon"

// tooSoon refuses a notice within minGap of its series' last one.
func tooSoon(at time.Time) error {
	return auth.Error(http.StatusConflict, tooSoonCode, "A reminder for this invoice was sent less than 24 hours ago.",
		map[string]any{"next_at": at})
}

func isTooSoon(err error) bool {
	_, code, _, ok := auth.Describe(err)
	return ok && code == tooSoonCode
}

// target: the series of notices with seq; the invoice as a whole when it has no such instalment.
func (st state) target(seq int) target {
	for _, t := range st.targets {
		if t.seq == seq {
			return t
		}
	}
	return target{seq: seq, inv: st.inv}
}

// words: the wording and title of sent notice n. One sent before titles were stored is named as it was then, by its
// level of the three levels; the step's current text replaces the sentence either way.
func (st state) words(n store.DunningNotice) (invoicepdf.Words, string) {
	if n.StoredTitle == nil {
		w := invoicepdf.LegacyReminderWords(st.inv.Language, n.Level, n.Levels)
		return w, w.Title
	}
	w, _ := st.set.Words(st.inv.Language, n.Level, beforeDue(st.target(n.Seq).inv, n.SentOn))
	return w, *n.StoredTitle
}

// beforeDue: a notice sent on or before the due date is a friendly note: no fee, no interest, no overdue wording.
func beforeDue(inv store.Invoice, on string) bool { return on <= inv.DueDate }

// notice: the next notice of st, sent on the civil date on to email, for what is open of its target (the invoice or
// the instalment); its interest runs from the day after the target's due date or after its first notice after it
// (settings), at the rate configured now. A note before the due date charges no fee.
func (st state) notice(on, email string, at time.Time) store.DunningNotice {
	step, t := st.set.Steps[st.Next.Level-1], st.next
	first := ""
	for _, n := range t.notices {
		if !beforeDue(t.inv, n.SentOn) {
			first = n.SentOn
			break
		}
	}
	rate, from := st.set.Rate(), ""
	if rate > 0 {
		from = dunningcalc.InterestFrom(st.set.InterestFrom == "due_date", t.inv.DueDate, first)
	}
	fee := step.Fee
	if beforeDue(t.inv, on) {
		fee = 0
	}
	_, title := st.set.Words(st.inv.Language, st.Next.Level, beforeDue(t.inv, on))
	a := dunningcalc.Notice(t.open, fee, rate, from, on, st.inv.Currency)
	n := store.DunningNotice{InvoiceID: st.inv.ID, Seq: t.seq, Level: st.Next.Level, Levels: st.Next.Levels, SentAt: at, SentOn: on, Open: a.Open,
		Fee: a.Fee, Interest: a.Interest, Total: a.Total, Email: email, StoredTitle: &title, QRBill: step.QRBill}
	if a.Interest > 0 {
		n.InterestRate, n.InterestFrom = rate, &from
	}
	return n
}

var errChanged = auth.Error(http.StatusConflict, "invalid_state", "The invoice changed while the reminder was prepared: try again.", nil)

var errUncertain = auth.Error(http.StatusBadGateway, "delivery_uncertain",
	"The mail server may have taken the reminder although the connection dropped, so it is not sent again. Check with the client.", nil)

var errNotSent = auth.Error(http.StatusConflict, "invoice_not_sent", "Send the invoice to the client before sending a reminder.", nil)

var errNoMail = auth.Error(http.StatusServiceUnavailable, "mail_unavailable", "Email is not set up on this server.", nil)

// send sends the next notice of invoice id. The notice row (unconfirmed) is committed before the email goes, so a
// concurrent run waits on the row's key, then sends nothing; once the mail server took the email it is confirmed
// and announced. A refused email removes the row (the next run sends it again); one with an unknown outcome (the
// connection dropped after the message) or a process that stopped keeps it unconfirmed: never sent twice.
// by is who pressed "Send now" (the next step goes whether or not it is due, paused or opted out), nil for the
// hourly job. It reports whether a notice went out.
func (s *Service) send(ctx context.Context, ws store.Workspace, id string, by *store.User) (bool, error) {
	if s.mailer == nil {
		return false, errNoMail
	}
	// Reminders wait while the plan lacks them: the job sends nothing and resumes on a plan with them.
	if err := s.db.RequireFeature(ctx, ws.ID, store.FeatureInvoiceReminders); err != nil {
		if by == nil && errors.Is(err, store.ErrFeatureDenied) {
			return false, nil
		}
		return false, err
	}
	// The job leaves a notice refused for a used-up limit until the month or the cap changes, before rendering it.
	if by == nil {
		if wait, err := s.db.AutomationWaits(ctx, ws.ID, store.AutomationActions, store.EmailRecipients); err != nil || wait {
			return false, err
		}
	}
	st, err := s.load(ctx, s.db.Q, ws, id)
	if err != nil {
		return false, err
	}
	now := s.now()
	if by == nil && (st.Next == nil || !st.Enabled || st.Paused || !st.ClientEnabled || ws.Today(now) < st.Next.DueOn) {
		return false, nil // changed since the job listed it
	}
	if st.Next == nil {
		return false, auth.Error(http.StatusConflict, "invalid_state", "No reminder is left to send for this invoice.", nil)
	}
	if !st.InvoiceSent {
		if by == nil {
			return false, nil
		}
		return false, errNotSent
	}
	if st.NextAt != nil {
		if by == nil {
			return false, nil // a later run sends it
		}
		return false, tooSoon(*st.NextAt)
	}
	email, err := s.db.DunningRecipient(ctx, ws.ID, id)
	if err != nil {
		return false, err
	}
	if email == "" {
		return false, auth.Error(http.StatusConflict, "invalid_state", "The client has no email address.", nil)
	}
	n := st.notice(ws.Today(now), email, now)
	letter, err := s.letter(ctx, ws, st, n)
	if err != nil {
		return false, err
	}
	invoicePDF, err := s.invoicePDF(ctx, st.inv)
	if err != nil {
		return false, err
	}
	// One automatic action per notice, whoever pressed "Send now" (running an automation now is still one).
	action := "dunning:" + id + ":" + strconv.Itoa(n.Level)
	if n.Seq > 0 {
		action = "dunning:" + id + ":" + strconv.Itoa(n.Seq) + ":" + strconv.Itoa(n.Level)
	}
	if err := s.db.ReserveAutomation(ctx, ws.ID, action, now); err != nil {
		if by == nil && errors.Is(err, store.ErrAdmissionDenied) {
			return false, nil // paused: the notice waits for a plan with room, a new month or more seats
		}
		return false, err
	}
	var sentBy *string
	data := map[string]any{"invoice_id": st.inv.ID, "number": deref(st.inv.Number), "client": st.inv.Client.Name,
		"level": n.Level, "title": *n.StoredTitle, "amount": n.Total.String(), "currency": st.inv.Currency}
	if n.Seq > 0 {
		data["seq"] = n.Seq
	}
	to := store.NotifyTo{Roles: notifications.Managers}
	if by != nil {
		sentBy, to.Except, data["actor"] = &by.ID, by.ID, notifications.Actor(*by)
	}
	recorded := false
	err = s.db.Tx(ctx, func(q store.Q) error {
		if err := q.LockInvoiceSettings(ctx, ws.ID); err != nil {
			return err
		}
		// The notice was computed outside this transaction: under the invoice's lock (a payment, credit or void takes
		// it too) it goes out only if the invoice is still what it was computed from.
		cur, err := q.Invoice(ctx, ws.ID, id, ws.Today(now), true)
		if err != nil {
			return err
		}
		if cur.Status != st.inv.Status || cur.AmountDue != st.inv.AmountDue {
			return errChanged
		}
		if live, err := q.LockClient(ctx, ws.ID, cur.ClientID); err != nil {
			return err
		} else if !live {
			return errChanged
		}
		current, err := s.load(ctx, q, ws, id)
		if err != nil {
			return err
		}
		if current.Next == nil || *current.Next != *st.Next || !reflect.DeepEqual(current.set, st.set) ||
			by == nil && (!current.Enabled || current.Paused || !current.ClientEnabled || ws.Today(now) < current.Next.DueOn) {
			return errChanged
		}
		// Again under the lock, so two clicks at once send one notice.
		if !current.InvoiceSent {
			return errChanged
		}
		if current.NextAt != nil {
			return tooSoon(*current.NextAt)
		}
		recipient, err := q.DunningRecipient(ctx, ws.ID, id)
		if err != nil {
			return err
		}
		if recipient != email {
			return errChanged
		}
		won, err := q.LogDunningNotice(ctx, ws.ID, n, sentBy)
		recorded = won
		return err
	})
	if err == nil && !recorded || errors.Is(err, errChanged) || isTooSoon(err) { // nothing went: what is due is computed again next time
		if rerr := s.db.ReleaseAutomation(context.WithoutCancel(ctx), ws.ID, action); rerr != nil {
			return false, errors.Join(err, rerr)
		}
	}
	if (errors.Is(err, errChanged) || isTooSoon(err)) && by == nil {
		return false, nil // the next run computes it again
	}
	if err != nil || !recorded {
		return false, err
	}

	m := st.message(n, letter, invoicePDF)
	m.Workspace = ws.ID
	sendErr := s.mailer.Send(ctx, m)
	done := context.WithoutCancel(ctx) // the outcome is recorded even when the request ends meanwhile
	if sendErr != nil && !errors.Is(sendErr, mail.ErrUncertain) {
		// refused: the next run sends it again, under the reservation kept for it
		err := s.db.DropUnsentDunningNotice(done, ws.ID, id, n.Seq, n.Level)
		return false, errors.Join(fmt.Errorf("send: %w", sendErr), err)
	}
	err = s.db.Tx(done, func(q store.Q) error {
		if err := q.SettleAutomation(done, ws.ID, action, now); err != nil || sendErr != nil {
			return err // an unknown outcome stays unconfirmed: it may have gone
		}
		if err := q.ConfirmDunningNotice(done, ws.ID, id, n.Seq, n.Level); err != nil {
			return err
		}
		return notifications.Notify(done, q, ws.ID, "dunning.sent", data, to, now)
	})
	if sendErr != nil {
		s.log.WarnContext(ctx, "dunning notice may have been sent", "invoice", id, "seq", n.Seq, "level", n.Level, "error", sendErr)
		return false, errors.Join(errUncertain, err)
	}
	if err != nil {
		s.log.ErrorContext(ctx, "confirm dunning notice", "invoice", id, "seq", n.Seq, "level", n.Level, "error", err)
	}
	return true, nil // it went: a confirmation that failed leaves it unconfirmed, never sent twice
}

// letter renders the PDF of notice n.
func (s *Service) letter(ctx context.Context, ws store.Workspace, st state, n store.DunningNotice) ([]byte, error) {
	from := ""
	if n.InterestFrom != nil {
		from = *n.InterestFrom
	}
	w, title := st.words(n)
	out, err := s.inv.ReminderPDF(ctx, ws, st.target(n.Seq).inv, invoicepdf.Notice{Words: w, Title: title, SentOn: n.SentOn, Rate: n.InterestRate,
		InterestFrom: from, Amounts: dunningcalc.Amounts{Open: n.Open, Fee: n.Fee, Interest: n.Interest, Total: n.Total,
			Days: dunningcalc.Days(from, n.SentOn)}}, n.QRBill)
	if err != nil {
		return nil, fmt.Errorf("reminder pdf: %w", err)
	}
	return out, nil
}

func (s *Service) invoicePDF(ctx context.Context, inv store.Invoice) ([]byte, error) {
	if inv.PDFKey == nil {
		return nil, nil
	}
	out, err := s.files.Get(ctx, *inv.PDFKey)
	if err != nil {
		return nil, fmt.Errorf("load invoice pdf: %w", err)
	}
	return out, nil
}

// ---- handlers ----

func (s *Service) get(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	return s.respond(w, r, sess)
}

func (s *Service) respond(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	st, err := s.load(r.Context(), s.db.Q, sess.Workspace, r.PathValue("id"))
	if err != nil {
		return err
	}
	auth.WriteJSON(w, http.StatusOK, map[string]any{"data": st.Status})
	return nil
}

func (s *Service) sendNow(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	sent, err := s.send(r.Context(), sess.Workspace, r.PathValue("id"), &sess.User)
	if err != nil {
		return err
	}
	if !sent {
		return auth.Error(http.StatusConflict, "invalid_state", "This reminder was just sent.", nil)
	}
	return s.respond(w, r, sess)
}

func (s *Service) pause(paused bool) handler {
	return func(w http.ResponseWriter, r *http.Request, sess store.Session) error {
		if err := s.db.SetDunningPaused(r.Context(), sess.Workspace.ID, r.PathValue("id"), paused); err != nil {
			return err
		}
		return s.respond(w, r, sess)
	}
}

func (s *Service) pdf(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	ctx := r.Context()
	level, err := strconv.Atoi(r.PathValue("level"))
	if err != nil {
		return auth.ErrNotFound
	}
	seq := 0
	if v := r.URL.Query().Get("seq"); v != "" {
		if seq, err = strconv.Atoi(v); err != nil {
			return auth.ErrNotFound
		}
	}
	st, err := s.load(ctx, s.db.Q, sess.Workspace, r.PathValue("id"))
	if err != nil {
		return err
	}
	for _, n := range st.notices {
		if n.Seq != seq || n.Level != level {
			continue
		}
		out, err := s.letter(ctx, sess.Workspace, st, n)
		if err != nil {
			return err
		}
		w.Header().Set("Content-Type", "application/pdf")
		w.Header().Set("Content-Disposition", `inline; filename="`+st.letterName(n)+`"`)
		w.Header().Set("Cache-Control", "private, no-store")
		_, _ = w.Write(out)
		return nil
	}
	return auth.ErrNotFound
}
