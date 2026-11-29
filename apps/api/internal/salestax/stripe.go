package salestax

import (
	"context"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"helvetly.com/api/internal/billing"
	"helvetly.com/api/internal/store"
)

// Stripe is the Stripe API calls of sales tax, behind an interface so tests use a fake.
type Stripe interface {
	// CreateAccount makes the workspace's connected account (Accounts v2, the company's own full Dashboard).
	CreateAccount(ctx context.Context, workspaceID, email, name, idempotencyKey string) (string, error)
	OnboardingLink(ctx context.Context, account, returnURL, refreshURL string) (string, error)
	// Account reads whether onboarding is done and whether Stripe Tax is active (head office set).
	Account(ctx context.Context, account string) (AccountState, error)
	// AccountSession opens Stripe's embedded tax settings and registrations for the account.
	AccountSession(ctx context.Context, account string) (string, error)
	Calculate(ctx context.Context, account string, in Input, idempotencyKey string) (store.SalesTax, error)
	RecordTransaction(ctx context.Context, account, calculation, reference, idempotencyKey string) (string, error)
	// Reverse reverses a recorded transaction in full, or by gross (tax included, > 0) when not full.
	Reverse(ctx context.Context, account, original, reference string, full bool, gross store.Money, idempotencyKey string) (string, error)
}

// AccountState is what the settings show of a connected account.
type AccountState struct {
	DetailsSubmitted bool
	TaxActive        bool     // Stripe Tax can calculate: the head office is set
	TaxMissing       []string // what Stripe Tax still needs (head_office)
}

// Address is a customer's address as Stripe Tax takes it.
type Address struct {
	Line1, Line2, City, State, PostalCode, Country string
}

// Input is one calculation: line amounts after discounts, in the document's currency (minor units), tax exclusive.
type Input struct {
	Currency string
	Customer Address
	Lines    []store.Money
}

type stripeAPI struct{ c *billing.StripeClient }

// NewStripe uses billing's client and key; Connect calls carry the Stripe-Account header.
func NewStripe(c *billing.StripeClient) Stripe { return stripeAPI{c} }

func (s stripeAPI) CreateAccount(ctx context.Context, workspaceID, email, name, key string) (string, error) {
	body := map[string]any{
		"identity":      map[string]any{"country": "US"},
		"contact_email": email,
		"display_name":  name,
		// Express is refused on a platform whose connected accounts' losses Stripe carries; the full Dashboard also lets
		// the company keep its tax registrations in Stripe itself.
		"dashboard": "full",
		"defaults":  map[string]any{"responsibilities": map[string]any{"fees_collector": "stripe", "losses_collector": "stripe"}},
		"configuration": map[string]any{"merchant": map[string]any{"capabilities": map[string]any{
			"card_payments": map[string]any{"requested": true}}}},
		"metadata": map[string]string{"helvetly_workspace": workspaceID},
	}
	var out struct {
		ID string `json:"id"`
	}
	err := s.c.PostJSON(ctx, "/v2/core/accounts", body, key, &out)
	return out.ID, err
}

func (s stripeAPI) OnboardingLink(ctx context.Context, account, returnURL, refreshURL string) (string, error) {
	var out struct {
		URL string `json:"url"`
	}
	err := s.c.Call(ctx, http.MethodPost, "/v1/account_links", url.Values{"account": {account}, "type": {"account_onboarding"},
		"return_url": {returnURL}, "refresh_url": {refreshURL}}, "", &out)
	return out.URL, err
}

func (s stripeAPI) Account(ctx context.Context, account string) (AccountState, error) {
	var acc struct {
		DetailsSubmitted bool `json:"details_submitted"`
	}
	if err := s.c.Call(ctx, http.MethodGet, "/v1/accounts/"+url.PathEscape(account), nil, "", &acc); err != nil {
		return AccountState{}, err
	}
	var set struct {
		Status        string `json:"status"`
		StatusDetails struct {
			Pending struct {
				MissingFields []string `json:"missing_fields"`
			} `json:"pending"`
		} `json:"status_details"`
	}
	if err := s.c.CallAs(ctx, account, http.MethodGet, "/v1/tax/settings", nil, "", &set); err != nil {
		return AccountState{}, err
	}
	return AccountState{DetailsSubmitted: acc.DetailsSubmitted, TaxActive: set.Status == "active",
		TaxMissing: set.StatusDetails.Pending.MissingFields}, nil
}

func (s stripeAPI) AccountSession(ctx context.Context, account string) (string, error) {
	var out struct {
		ClientSecret string `json:"client_secret"`
	}
	err := s.c.Call(ctx, http.MethodPost, "/v1/account_sessions", url.Values{"account": {account},
		"components[tax_settings][enabled]": {"true"}, "components[tax_registrations][enabled]": {"true"}}, "", &out)
	return out.ClientSecret, err
}

// calculation is the part of Stripe's tax calculation sales tax keeps.
type calculation struct {
	ID           string `json:"id"`
	TaxAmount    int64  `json:"tax_amount_exclusive"`
	TaxBreakdown []struct {
		TaxabilityReason string `json:"taxability_reason"`
	} `json:"tax_breakdown"`
	LineItems struct {
		Data []struct {
			Reference    string `json:"reference"`
			AmountTax    int64  `json:"amount_tax"`
			TaxBreakdown []struct {
				Amount       int64 `json:"amount"`
				Jurisdiction struct {
					DisplayName string `json:"display_name"`
					Level       string `json:"level"`
					State       string `json:"state"`
				} `json:"jurisdiction"`
				TaxableAmount  int64 `json:"taxable_amount"`
				TaxRateDetails *struct {
					PercentageDecimal string `json:"percentage_decimal"`
				} `json:"tax_rate_details"`
			} `json:"tax_breakdown"`
		} `json:"data"`
	} `json:"line_items"`
}

func (s stripeAPI) Calculate(ctx context.Context, account string, in Input, key string) (store.SalesTax, error) {
	var out calculation
	if err := s.c.CallAs(ctx, account, http.MethodPost, "/v1/tax/calculations", calculationForm(in), key, &out); err != nil {
		return store.SalesTax{}, err
	}
	return result(out, len(in.Lines)), nil
}

// calculationForm: lines referenced by their index; zero lines are left out (Stripe taxes nothing on them).
func calculationForm(in Input) url.Values {
	f := url.Values{"currency": {strings.ToLower(in.Currency)}, "customer_details[address_source]": {"billing"},
		"expand[]": {"line_items.data.tax_breakdown"}}
	for k, v := range map[string]string{"line1": in.Customer.Line1, "line2": in.Customer.Line2, "city": in.Customer.City,
		"state": in.Customer.State, "postal_code": in.Customer.PostalCode, "country": in.Customer.Country} {
		if v != "" {
			f.Set("customer_details[address]["+k+"]", v)
		}
	}
	n := 0
	for i, amount := range in.Lines {
		if amount == 0 {
			continue
		}
		p := "line_items[" + strconv.Itoa(n) + "]"
		f.Set(p+"[amount]", strconv.FormatInt(int64(amount), 10))
		f.Set(p+"[reference]", strconv.Itoa(i))
		f.Set(p+"[tax_behavior]", "exclusive")
		n++
	}
	return f
}

// result turns Stripe's calculation into what the invoice keeps: the tax per line and per jurisdiction (the same
// jurisdiction and rate across lines summed), the jurisdictions in Stripe's order.
func result(c calculation, lines int) store.SalesTax {
	st := store.SalesTax{Calculation: c.ID, Amount: store.Money(c.TaxAmount), Lines: make([]store.Money, lines),
		Jurisdictions: []store.SalesTaxJurisdiction{}}
	index := map[[4]string]int{}
	for _, l := range c.LineItems.Data {
		if i, err := strconv.Atoi(l.Reference); err == nil && i >= 0 && i < lines {
			st.Lines[i] = store.Money(l.AmountTax)
		}
		for _, b := range l.TaxBreakdown {
			if b.Amount == 0 || b.TaxRateDetails == nil {
				continue
			}
			k := [4]string{b.Jurisdiction.DisplayName, b.Jurisdiction.Level, b.Jurisdiction.State, b.TaxRateDetails.PercentageDecimal}
			j, ok := index[k]
			if !ok {
				j, index[k] = len(st.Jurisdictions), len(st.Jurisdictions)
				st.Jurisdictions = append(st.Jurisdictions, store.SalesTaxJurisdiction{Name: k[0], Level: k[1], State: k[2], Rate: k[3]})
			}
			st.Jurisdictions[j].Taxable += store.Money(b.TaxableAmount)
			st.Jurisdictions[j].Amount += store.Money(b.Amount)
		}
	}
	if st.Amount == 0 && len(c.TaxBreakdown) > 0 {
		st.Reason = c.TaxBreakdown[0].TaxabilityReason
	}
	return st
}

func (s stripeAPI) RecordTransaction(ctx context.Context, account, calc, reference, key string) (string, error) {
	var out struct {
		ID string `json:"id"`
	}
	err := s.c.CallAs(ctx, account, http.MethodPost, "/v1/tax/transactions/create_from_calculation",
		url.Values{"calculation": {calc}, "reference": {reference}}, key, &out)
	return out.ID, err
}

func (s stripeAPI) Reverse(ctx context.Context, account, original, reference string, full bool, gross store.Money, key string) (string, error) {
	f := url.Values{"original_transaction": {original}, "reference": {reference}, "mode": {"full"}}
	if !full {
		f.Set("mode", "partial")
		f.Set("flat_amount", strconv.FormatInt(-int64(gross), 10))
	}
	var out struct {
		ID string `json:"id"`
	}
	err := s.c.CallAs(ctx, account, http.MethodPost, "/v1/tax/transactions/create_reversal", f, key, &out)
	return out.ID, err
}
