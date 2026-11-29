package billing

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"time"

	"helvetly.com/api/internal/aimodel"
	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

// AI token packs: one-time prices of the product AITokensProduct, one per pack of the offer on sale
// (Offer.Billing.AIPacks, looked up by PackLookupKey). A pack feeds only its pool, beyond the plan's monthly allowance
// of it, oldest-expiring first, for packValidity from payment (ai_token_packs, store.SaveHeidiUsage). Pro and Business
// buy them (the pool's feature); Free and Basic get the usual upgrade answer.
const (
	AITokensProduct = "helvetly_ai_tokens"
	AITokensKey     = "helvetly_ai_tokens" // price and Checkout metadata: the pack's tokens
	AIPoolKey       = "helvetly_ai_pool"   // price and Checkout metadata: the pack's pool
	// aiPackCheckoutKey names the recorded ai_pack_checkouts row in a pack Checkout's metadata.
	aiPackCheckoutKey = "ai_pack_checkout_id"
)

// packMonths is how long a pack's tokens last from payment.
const packMonths = 3

// packFeature is the feature a plan needs to buy a pool's packs: the pool's own AI features.
var packFeature = map[string]Feature{aimodel.PoolHeidi: store.FeatureHeidi, aimodel.PoolAutomation: store.FeatureAIImport}

// packPools in the order they are listed.
var packPools = []string{aimodel.PoolHeidi, aimodel.PoolAutomation}

// PackLookupKey is the Stripe lookup key of a pack's price on an offer ("helvetly-v2_ai_heidi_small").
func PackLookupKey(offerID, pool, pack string) string { return offerID + "_ai_" + pool + "_" + pack }

// packPriceKey is a pack's key in planPrices.
func packPriceKey(pool, pack string) string { return "ai_" + pool + "_" + pack }

var (
	errNoPack = auth.Error(http.StatusUnprocessableEntity, "ai_pack_unavailable", "This AI token pack is not on sale.",
		map[string]any{"fields": map[string]string{"pack": "invalid"}})
	errPackTrial = auth.Error(http.StatusConflict, "ai_pack_trial",
		"AI token packs can be bought once the trial has ended and the plan is paid.", nil)
	errPackOverdue = auth.Error(http.StatusPaymentRequired, "payment_overdue",
		"The last payment is overdue. Pay it first, then buy AI tokens.", nil)
)

// buyAITokens opens a Checkout Session (payment mode) for one pack of a pool. Only a paid plan with the pool's
// features buys, never during the trial or while a payment is overdue. What is sold is recorded first
// (ai_pack_checkouts); the webhook credits exactly that once Stripe says it is paid.
func (s *Service) buyAITokens(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	var in struct {
		Pool     string `json:"pool"`
		Pack     string `json:"pack"`
		Language string `json:"language"`
	}
	if !s.auth.Decode(w, r, &in) {
		return nil
	}
	feature, ok := packFeature[in.Pool]
	if !ok {
		return auth.Error(http.StatusBadRequest, "invalid_request", "Choose Heidi's or the automation pool.",
			map[string]any{"fields": map[string]string{"pool": "invalid"}})
	}
	if !slices.Contains(checkoutLanguages, in.Language) {
		in.Language = ""
	}
	ctx, ws, now := r.Context(), sess.Workspace.ID, s.now()
	v, err := s.db.CurrentOffer(ctx)
	if err != nil {
		return err
	}
	o, err := LoadOffer(v)
	if err != nil {
		return err
	}
	pack, ok := o.aiPack(in.Pool, in.Pack)
	if !ok {
		return errNoPack
	}
	b, err := s.db.WorkspaceBilling(ctx, ws)
	if err != nil {
		return err
	}
	rights, err := s.entitlementsOf(ctx, s.db.Q, ws, b)
	if err != nil {
		return err
	}
	if err := s.requireIn(ctx, s.db.Q, rights, feature); err != nil {
		return err
	}
	switch {
	case rights.Trial:
		return errPackTrial
	case b.Status == "past_due":
		return errPackOverdue
	case b.CustomerID == "":
		return errNoCustomer
	}
	cur, err := s.requestCurrency(r, sess, b.CustomerID)
	if err != nil {
		return err
	}
	target := s.planPrices(ctx)[packPriceKey(in.Pool, in.Pack)]
	if _, ok := target.amountIn(cur); target.ID == "" || !ok {
		return errUnavailable
	}
	co := store.AIPackCheckout{ID: auth.NewID("apc"), WorkspaceID: ws, OfferID: v.ID, Pool: in.Pool, Pack: pack.ID,
		Tokens: pack.Tokens, CostMicros: pack.CostUSDMicros, Currency: cur, Amount: pack.AmountMinor, PriceID: target.ID,
		CreatedBy: sess.User.ID}
	if err := s.db.InsertAIPackCheckout(ctx, co, now); err != nil {
		return err
	}
	back := s.publicURL + "/settings/billing?checkout="
	form := url.Values{
		"mode": {"payment"}, "customer": {b.CustomerID}, "client_reference_id": {ws}, "currency": {cur},
		"line_items[0][price]": {target.ID}, "line_items[0][quantity]": {"1"},
		"metadata[workspace_id]": {ws}, "metadata[" + AITokensKey + "]": {strconv.FormatInt(pack.Tokens, 10)},
		"metadata[" + AIPoolKey + "]": {in.Pool}, "metadata[" + aiPackCheckoutKey + "]": {co.ID},
		"payment_intent_data[metadata][workspace_id]": {ws}, "invoice_creation[enabled]": {"true"},
		"billing_address_collection": {"required"}, "tax_id_collection[enabled]": {"true"},
		"customer_update[name]": {"auto"}, "customer_update[address]": {"auto"},
		"success_url": {back + "ai_tokens"}, "cancel_url": {back + "canceled"},
	}
	if in.Language != "" {
		form.Set("locale", in.Language)
	}
	if s.cfg.AutomaticTax {
		form.Set("automatic_tax[enabled]", "true")
	}
	if s.cfg.ManagedPayments {
		managedPayments(form)
	}
	var cs struct {
		URL string `json:"url"`
	}
	if err := s.stripe.Call(ctx, http.MethodPost, "/v1/checkout/sessions", form, "", &cs); err != nil {
		return err
	}
	auth.WriteJSON(w, http.StatusOK, map[string]string{"url": cs.URL})
	return nil
}

// packsCount: the pool's packs add to limit now: on a plan with the pool's features, outside the trial (its tokens are
// its own) and while no payment is overdue (they wait with the plan's).
func packsCount(r Rights, limit Limit, pool string) bool {
	e := r.Items[string(limit)]
	return r.Includes(packFeature[pool]) && !r.Trial && e.State == StateLimited && e.Source != SourcePaymentOverdue
}

// packOf is what a pack Checkout Session sold: its recorded checkout (when it is the session's workspace's), or, for
// a session opened before checkouts were recorded, the tokens in its metadata for Heidi's pool, with the cost guard
// the offer's pools carry (0.6 micro-USD a token). ok is false for anything else.
func packOf(ctx context.Context, q store.Q, cs checkoutSession) (co store.AIPackCheckout, ok bool, err error) {
	ws := cs.Metadata["workspace_id"]
	if id := cs.Metadata[aiPackCheckoutKey]; id != "" {
		co, err = q.AIPackCheckout(ctx, id)
		if errors.Is(err, store.ErrNotFound) {
			return store.AIPackCheckout{}, false, nil
		}
		return co, err == nil && ws != "" && co.WorkspaceID == ws, err
	}
	n, err := strconv.ParseInt(cs.Metadata[AITokensKey], 10, 64)
	if err != nil || n <= 0 || ws == "" {
		return store.AIPackCheckout{}, false, nil
	}
	return store.AIPackCheckout{WorkspaceID: ws, Pool: aimodel.PoolHeidi, Tokens: n, CostMicros: n * 3 / 5}, true, nil
}

// packRow is the pack a session's payment at paid adds: valid for packMonths from then.
func packRow(sessionID string, co store.AIPackCheckout, paid time.Time) store.AITokenPack {
	return store.AITokenPack{SessionID: sessionID, WorkspaceID: co.WorkspaceID, Pool: co.Pool, Period: store.UsagePeriod(paid),
		Tokens: co.Tokens, CostMicros: co.CostMicros, ExpiresAt: paid.AddDate(0, packMonths, 0)}
}

// creditAITokens records a paid pack Checkout Session on its workspace, once, and the event with it. A session for
// another customer than the workspace's, not paid yet or not a pack adds nothing.
func (s *Service) creditAITokens(ctx context.Context, ev event, cs checkoutSession) error {
	if cs.PaymentStatus != "paid" {
		return nil // an asynchronous payment is credited by its async_payment_succeeded
	}
	err := s.db.Tx(ctx, func(q store.Q) error {
		if err := s.record(ctx, q, ev); err != nil {
			return err
		}
		co, ok, err := packOf(ctx, q, cs)
		if err != nil || !ok {
			return err
		}
		b, err := q.WorkspaceBilling(ctx, co.WorkspaceID)
		if err != nil || b.CustomerID == "" || b.CustomerID != cs.Customer {
			return err
		}
		now := s.now()
		added, err := q.AddAITokenPack(ctx, packRow(cs.ID, co, now), now)
		if added {
			s.log.InfoContext(ctx, "AI token pack credited", "workspace", co.WorkspaceID, "pool", co.Pool, "tokens", co.Tokens)
		}
		return err
	})
	if errors.Is(err, errSeen) {
		return nil
	}
	return err
}

// aiPoolItem is one AI pool on the billing page: the plan's monthly allowance (nil: unlimited), what the month used,
// what packs gave the month and still hold with the nearest expiry, whether the workspace may buy packs now and the
// packs on sale in its currency.
type aiPoolItem struct {
	Pool          string       `json:"pool"`
	Allowance     *int64       `json:"allowance"`
	Used          int64        `json:"used"`
	FromPacks     int64        `json:"from_packs"`
	PackBalance   int64        `json:"pack_balance"`
	PackExpiresAt *time.Time   `json:"pack_expires_at"`
	CanBuy        bool         `json:"can_buy"`
	Packs         []aiPackItem `json:"packs"`
}

type aiPackItem struct {
	ID       string `json:"id"`
	Tokens   int64  `json:"tokens"`
	Amount   int64  `json:"amount"` // minor units, VAT included
	Currency string `json:"currency"`
}

// aiPools describes the workspace's AI pools and adds what each pool's packs give this month to its limit in rights
// (on a paid plan, outside the trial and while no payment is overdue: when they count), so the page's usage and every
// "used up" check include them.
func (s *Service) aiPools(ctx context.Context, sess store.Session, rights *Rights, u store.Usage, cur string, manage bool) ([]aiPoolItem, error) {
	ws, now := sess.Workspace.ID, s.now()
	var o Offer
	if v, err := s.db.CurrentOffer(ctx); err == nil {
		if o, err = LoadOffer(v); err != nil {
			return nil, err
		}
	} else if !errors.Is(err, store.ErrNotFound) {
		return nil, err
	}
	prices := s.planPrices(ctx)
	out := make([]aiPoolItem, 0, len(packPools))
	for _, pool := range packPools {
		limit := AITokens
		if pool == aimodel.PoolAutomation {
			limit = AIAutomationTokens
		}
		item := aiPoolItem{Pool: pool, Used: used(u, limit), Packs: []aiPackItem{}}
		plan := Unlimited
		if rights.Plan != "" || rights.SelfHosted {
			var err error
			if plan, err = rights.capFor(limit); err != nil {
				return nil, err
			}
		}
		item.Allowance = maxOf(plan)
		hu, err := s.db.HeidiUsage(ctx, ws, pool, store.UsagePeriod(now))
		if err != nil {
			return nil, err
		}
		bal, err := s.db.AIPackBalance(ctx, ws, pool, now)
		if err != nil {
			return nil, err
		}
		item.FromPacks, item.PackBalance, item.PackExpiresAt = hu.PackTokens, bal.Tokens, bal.NextExpiry
		e := rights.Items[string(limit)]
		counts := packsCount(*rights, limit, pool) && plan != Unlimited
		if counts {
			e.Value += hu.PackTokens + bal.Tokens
			rights.Items[string(limit)] = e
		}
		item.CanBuy = s.enabled && manage && counts
		for _, p := range o.Billing.AIPacks[pool] {
			if _, ok := prices[packPriceKey(pool, p.ID)].amountIn(cur); ok {
				item.Packs = append(item.Packs, aiPackItem{p.ID, p.Tokens, p.AmountMinor, cur})
			}
		}
		out = append(out, item)
	}
	return out, nil
}
