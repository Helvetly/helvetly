// Package salestax is US sales tax for US sellers (seller.country US) through Stripe Tax: each US workspace connects
// its own Stripe account (Connect), whose head office and state registrations decide the tax; invoices ask it for a
// calculation and record what they were issued with as tax transactions in the company's Stripe Tax reports. Sellers
// elsewhere never reach it.
package salestax

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/members"
	"helvetly.com/api/internal/store"
)

// Auth is what the handlers use of internal/auth.
type Auth interface {
	SignedIn(func(http.ResponseWriter, *http.Request, store.Session)) http.HandlerFunc
	WriteError(http.ResponseWriter, *http.Request, error)
}

type Service struct {
	db             *store.Store
	auth           Auth
	stripe         Stripe // nil without STRIPE_SECRET_KEY
	publicURL      string
	publishableKey string
	log            *slog.Logger
	now            func() time.Time
}

func New(db *store.Store, a Auth, stripe Stripe, publicURL, publishableKey string, log *slog.Logger) *Service {
	return &Service{db: db, auth: a, stripe: stripe, publicURL: publicURL, publishableKey: publishableKey, log: log,
		now: func() time.Time { return time.Now().UTC() }}
}

var (
	// ErrNotConfigured: no connected account, or Stripe Tax is not active on it.
	ErrNotConfigured = errors.New("sales tax not configured")
	// ErrAddress: Stripe cannot place the customer's address.
	ErrAddress   = errors.New("customer address not usable for sales tax")
	errForbidden = auth.Error(http.StatusForbidden, "forbidden", "Only an owner or admin can connect Stripe.", nil)
	errNotUS     = auth.Error(http.StatusConflict, "sales_tax_unavailable",
		"Sales tax through Stripe is for businesses in the United States: set the company's country to US first.", nil)
	errNotConnected = auth.Error(http.StatusNotFound, "not_connected", "Connect Stripe first.", nil)
	errNoStripe     = auth.Error(http.StatusServiceUnavailable, "stripe_unavailable", "Stripe is not set up on this server.", nil)
)

type handler func(http.ResponseWriter, *http.Request, store.Session) error

func (s *Service) Register(mux *http.ServeMux) {
	handle := func(pattern string, manage bool, h handler) {
		mux.HandleFunc(pattern, s.auth.SignedIn(func(w http.ResponseWriter, r *http.Request, sess store.Session) {
			err := errForbidden
			if !manage || members.CanManage(sess.Role) {
				err = h(w, r, sess)
			}
			if err != nil {
				s.auth.WriteError(w, r, providerError(err))
			}
		}))
	}
	handle("GET /api/v1/workspace/sales-tax", false, s.status)
	handle("POST /api/v1/workspace/sales-tax/connect", true, s.connect)
	handle("POST /api/v1/workspace/sales-tax/session", true, s.session)
	handle("DELETE /api/v1/workspace/sales-tax", true, s.disconnect)
}

// providerError answers a refused Stripe call as 502, like billing.
func providerError(err error) error {
	var se *ProviderError
	if errors.As(err, &se) {
		return auth.Error(http.StatusBadGateway, "payment_provider_error", "Stripe could not complete this: try again.",
			map[string]any{"provider_code": se.Code})
	}
	return err
}

// statusView is the settings card: not_connected, onboarding (Stripe still needs details) or connected; tax_active
// once Stripe Tax can calculate (the head office is set).
type statusView struct {
	Available      bool     `json:"available"` // a US seller on a server with Stripe
	Status         string   `json:"status"`
	AccountID      *string  `json:"account_id"`
	TaxActive      bool     `json:"tax_active"`
	TaxMissing     []string `json:"tax_missing"`
	PublishableKey *string  `json:"publishable_key"` // embedded tax settings and registrations; null: the Stripe Dashboard
}

func (s *Service) us(ctx context.Context, workspaceID string) (bool, error) {
	country, err := s.db.SellerCountry(ctx, workspaceID)
	return country == "US", err
}

func (s *Service) status(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	v := statusView{Status: "not_connected", TaxMissing: []string{}}
	us, err := s.us(r.Context(), sess.Workspace.ID)
	if err != nil {
		return err
	}
	v.Available = us && s.stripe != nil
	acc, err := s.db.WorkspaceStripeAccount(r.Context(), sess.Workspace.ID)
	if errors.Is(err, store.ErrNotFound) || !v.Available {
		auth.WriteJSON(w, http.StatusOK, map[string]any{"data": v})
		return nil
	} else if err != nil {
		return err
	}
	v.AccountID, v.Status = &acc.AccountID, "onboarding"
	state, err := s.stripe.Account(r.Context(), acc.AccountID)
	if err != nil {
		return err
	}
	if state.DetailsSubmitted != acc.DetailsSubmitted {
		if err := s.db.SetStripeAccountState(r.Context(), acc.AccountID, state.DetailsSubmitted, s.now()); err != nil {
			return err
		}
	}
	if state.DetailsSubmitted {
		v.Status = "connected"
	}
	v.TaxActive, v.TaxMissing = state.TaxActive, append(v.TaxMissing, state.TaxMissing...)
	if s.publishableKey != "" {
		v.PublishableKey = &s.publishableKey
	}
	auth.WriteJSON(w, http.StatusOK, map[string]any{"data": v})
	return nil
}

// connect makes the workspace's account once (the workspace row locked, so two clicks make one), then an onboarding
// link back to Settings → Company.
func (s *Service) connect(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	if err := s.ready(r.Context(), sess); err != nil {
		return err
	}
	var account string
	err := s.db.Tx(r.Context(), func(q store.Q) error {
		acc, err := q.LockWorkspaceStripeAccount(r.Context(), sess.Workspace.ID)
		if err == nil {
			account = acc.AccountID
			return nil
		} else if !errors.Is(err, store.ErrNotFound) {
			return err
		}
		if account, err = s.stripe.CreateAccount(r.Context(), sess.Workspace.ID, sess.User.Email, sess.Workspace.Name,
			"salestax-account-"+auth.NewID("key")); err != nil {
			return err
		}
		if err := q.SetWorkspaceStripeAccount(r.Context(), sess.Workspace.ID, account, s.now()); err != nil {
			return err
		}
		return s.audit(r.Context(), q, sess, "sales_tax.connected", map[string]string{"account_id": account})
	})
	if err != nil {
		return err
	}
	back := s.publicURL + "/settings/company?sales_tax="
	link, err := s.stripe.OnboardingLink(r.Context(), account, back+"return#sales-tax", back+"refresh#sales-tax")
	if err != nil {
		return err
	}
	auth.WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]string{"url": link}})
	return nil
}

func (s *Service) session(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	if err := s.ready(r.Context(), sess); err != nil {
		return err
	}
	acc, err := s.db.WorkspaceStripeAccount(r.Context(), sess.Workspace.ID)
	if errors.Is(err, store.ErrNotFound) {
		return errNotConnected
	} else if err != nil {
		return err
	}
	secret, err := s.stripe.AccountSession(r.Context(), acc.AccountID)
	if err != nil {
		return err
	}
	auth.WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]string{"client_secret": secret}})
	return nil
}

// disconnect forgets the account; the Stripe account and its tax records stay the company's.
func (s *Service) disconnect(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	err := s.db.Tx(r.Context(), func(q store.Q) error {
		acc, err := q.LockWorkspaceStripeAccount(r.Context(), sess.Workspace.ID)
		if errors.Is(err, store.ErrNotFound) {
			return nil
		} else if err != nil {
			return err
		}
		if err := q.ForgetWorkspaceStripeAccount(r.Context(), sess.Workspace.ID); err != nil {
			return err
		}
		return s.audit(r.Context(), q, sess, "sales_tax.disconnected", map[string]string{"account_id": acc.AccountID})
	})
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (s *Service) ready(ctx context.Context, sess store.Session) error {
	if s.stripe == nil {
		return errNoStripe
	}
	if us, err := s.us(ctx, sess.Workspace.ID); err != nil {
		return err
	} else if !us {
		return errNotUS
	}
	return nil
}

func (s *Service) audit(ctx context.Context, q store.Q, sess store.Session, kind string, payload any) error {
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	actor := sess.User.ID
	return q.LogEvent(ctx, store.FinancialEvent{WorkspaceID: sess.Workspace.ID, Kind: kind, SubjectType: "workspace",
		SubjectID: sess.Workspace.ID, ActorID: &actor, At: s.now(), Payload: raw})
}

// AccountUpdated is billing's account.updated hook: the account's onboarding state, read again from Stripe.
func (s *Service) AccountUpdated(ctx context.Context, account string) error {
	if s.stripe == nil {
		return nil
	}
	state, err := s.stripe.Account(ctx, account)
	if err != nil {
		return err
	}
	return s.db.SetStripeAccountState(ctx, account, state.DetailsSubmitted, s.now())
}

// Calculate asks Stripe Tax for the workspace's connected account. ErrNotConfigured without an account or with
// Stripe Tax inactive, ErrAddress for an address Stripe cannot place.
func (s *Service) Calculate(ctx context.Context, workspaceID string, in Input, idempotencyKey string) (store.SalesTax, error) {
	if s.stripe == nil {
		return store.SalesTax{}, ErrNotConfigured
	}
	acc, err := s.db.WorkspaceStripeAccount(ctx, workspaceID)
	if errors.Is(err, store.ErrNotFound) {
		return store.SalesTax{}, ErrNotConfigured
	} else if err != nil {
		return store.SalesTax{}, err
	}
	st, err := s.stripe.Calculate(ctx, acc.AccountID, in, idempotencyKey)
	return st, providerError(err)
}

// Record sends the workspace's issued documents whose tax Stripe has not recorded yet (workspaceID "": every
// workspace's): an invoice's tax transaction from its calculation, a credit note's reversal once its invoice's is
// recorded. Idempotency keys come from the document's id, so a repeat after a lost answer records once.
func (s *Service) Record(ctx context.Context, workspaceID string) {
	if s.stripe == nil {
		return
	}
	pending, err := s.db.UnrecordedSalesTaxes(ctx, workspaceID, 100)
	if err != nil {
		s.log.ErrorContext(ctx, "listing unrecorded sales tax", "error", err)
		return
	}
	for _, p := range pending {
		if err := s.record(ctx, p); err != nil {
			s.log.WarnContext(ctx, "recording sales tax in Stripe", "invoice", p.InvoiceID, "error", err)
		}
	}
}

func (s *Service) record(ctx context.Context, p store.UnrecordedSalesTax) error {
	acc, err := s.db.WorkspaceStripeAccount(ctx, p.WorkspaceID)
	if err != nil {
		return err // disconnected: it waits for the account
	}
	var tx string
	switch {
	case p.SalesTax.Reverses == "":
		tx, err = s.stripe.RecordTransaction(ctx, acc.AccountID, p.SalesTax.Calculation, reference(p.InvoiceID), "salestax-tx-"+p.InvoiceID)
	case p.Original == "":
		return nil // the invoice's own transaction comes first
	default:
		tx, err = s.stripe.Reverse(ctx, acc.AccountID, p.Original, reference(p.InvoiceID), p.SalesTax.Full, p.SalesTax.Gross, "salestax-rev-"+p.InvoiceID)
	}
	if err != nil {
		return err
	}
	return s.db.SetSalesTaxTransaction(ctx, p.InvoiceID, tx)
}

// reference is the document's id as Stripe Tax keeps it: Stripe refuses references holding a reserved string such as
// "cn_", so the id's underscore becomes a hyphen ("inv-…").
func reference(invoiceID string) string { return strings.ReplaceAll(invoiceID, "_", "-") }

// Run records what is left unrecorded every 10 minutes (a Stripe outage at issue time) until ctx ends.
func (s *Service) Run(ctx context.Context) {
	tick := time.NewTicker(10 * time.Minute)
	defer tick.Stop()
	for {
		s.Record(ctx, "")
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}
