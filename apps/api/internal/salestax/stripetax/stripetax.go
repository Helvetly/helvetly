// Package stripetax is salestax.Stripe over billing's Stripe client (its key; Connect calls carry Stripe-Account).
package stripetax

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"helvetly.com/api/internal/billing"
	"helvetly.com/api/internal/salestax"
	"helvetly.com/api/internal/store"
)

type stripeAPI struct{ c *billing.StripeClient }

// New uses billing's client and key; Connect calls carry the Stripe-Account header.
func New(c *billing.StripeClient) salestax.Stripe { return stripeAPI{c} }

// wrap turns a refused call into salestax's errors: Stripe Tax not set up on the account, an address it cannot
// place, else a ProviderError.
func wrap(err error) error {
	var se *billing.StripeError
	if !errors.As(err, &se) {
		return err
	}
	switch se.Code {
	case "stripe_tax_inactive", "tax_settings_head_office_missing":
		return salestax.ErrNotConfigured
	case "customer_tax_location_invalid":
		return salestax.ErrAddress
	}
	return &salestax.ProviderError{Code: se.Code, Err: err}
}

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
	return out.ID, wrap(err)
}

func (s stripeAPI) OnboardingLink(ctx context.Context, account, returnURL, refreshURL string) (string, error) {
	var out struct {
		URL string `json:"url"`
	}
	err := s.c.Call(ctx, http.MethodPost, "/v1/account_links", url.Values{"account": {account}, "type": {"account_onboarding"},
		"return_url": {returnURL}, "refresh_url": {refreshURL}}, "", &out)
	return out.URL, wrap(err)
}

func (s stripeAPI) Account(ctx context.Context, account string) (salestax.AccountState, error) {
	var acc struct {
		DetailsSubmitted bool `json:"details_submitted"`
	}
	if err := s.c.Call(ctx, http.MethodGet, "/v1/accounts/"+url.PathEscape(account), nil, "", &acc); err != nil {
		return salestax.AccountState{}, wrap(err)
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
		return salestax.AccountState{}, wrap(err)
	}
	return salestax.AccountState{DetailsSubmitted: acc.DetailsSubmitted, TaxActive: set.Status == "active",
		TaxMissing: set.StatusDetails.Pending.MissingFields}, nil
}

func (s stripeAPI) AccountSession(ctx context.Context, account string) (string, error) {
	var out struct {
		ClientSecret string `json:"client_secret"`
	}
	err := s.c.Call(ctx, http.MethodPost, "/v1/account_sessions", url.Values{"account": {account},
		"components[tax_settings][enabled]": {"true"}, "components[tax_registrations][enabled]": {"true"}}, "", &out)
	return out.ClientSecret, wrap(err)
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

func (s stripeAPI) Calculate(ctx context.Context, account string, in salestax.Input, key string) (store.SalesTax, error) {
	var out calculation
	if err := s.c.CallAs(ctx, account, http.MethodPost, "/v1/tax/calculations", calculationForm(in), key, &out); err != nil {
		return store.SalesTax{}, wrap(err)
	}
	return result(out, len(in.Lines)), nil
}

// calculationForm: lines referenced by their index; zero lines are left out (Stripe taxes nothing on them).
func calculationForm(in salestax.Input) url.Values {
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
	// a line may owe two taxes of one name and rate (two transit measures of Los Angeles County): they stay two rows
	type key struct {
		name, level, state, rate string
		nth                      int
	}
	index := map[key]int{}
	for _, l := range c.LineItems.Data {
		if i, err := strconv.Atoi(l.Reference); err == nil && i >= 0 && i < lines {
			st.Lines[i] = store.Money(l.AmountTax)
		}
		seen := map[key]int{}
		for _, b := range l.TaxBreakdown {
			if b.Amount == 0 || b.TaxRateDetails == nil {
				continue
			}
			k := key{b.Jurisdiction.DisplayName, b.Jurisdiction.Level, b.Jurisdiction.State, b.TaxRateDetails.PercentageDecimal, 0}
			k.nth = seen[k]
			seen[key{k.name, k.level, k.state, k.rate, 0}]++
			j, ok := index[k]
			if !ok {
				j, index[k] = len(st.Jurisdictions), len(st.Jurisdictions)
				st.Jurisdictions = append(st.Jurisdictions, store.SalesTaxJurisdiction{Name: k.name, Level: k.level, State: k.state, Rate: k.rate})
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
	return out.ID, wrap(err)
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
	return out.ID, wrap(err)
}
