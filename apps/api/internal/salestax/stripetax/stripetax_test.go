package stripetax

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"testing"

	"helvetly.com/api/internal/billing"
	"helvetly.com/api/internal/salestax"
	"helvetly.com/api/internal/store"
)

// stripeAt answers every call with handle's status and body, recording the request.
func stripeAt(t *testing.T, handle func(r *http.Request, form url.Values) (int, string)) salestax.Stripe {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		form, _ := url.ParseQuery(string(raw))
		status, body := handle(r, form)
		w.WriteHeader(status)
		_, _ = io.WriteString(w, body)
	}))
	t.Cleanup(srv.Close)
	return New(billing.NewStripeClient("sk_test_x", srv.URL))
}

// The sandbox's calculation for $1,000 of goods (line 0) and $500 of exempt services (line 1) to Los Angeles, from a
// head office in San Francisco (testdata/calculation.json, trimmed from a real answer).
func TestCalculateReadsStripesBreakdown(t *testing.T) {
	answer, err := os.ReadFile("testdata/calculation.json")
	if err != nil {
		t.Fatal(err)
	}
	var got url.Values
	var account, key string
	api := stripeAt(t, func(r *http.Request, form url.Values) (int, string) {
		got, account, key = form, r.Header.Get("Stripe-Account"), r.Header.Get("Idempotency-Key")
		return http.StatusOK, string(answer)
	})
	st, err := api.Calculate(context.Background(), "acct_1", salestax.Input{Currency: "USD", Lines: []store.Money{100000, 0, 50000},
		Customer: salestax.Address{Line1: "200 N Spring St", City: "Los Angeles", State: "CA", PostalCode: "90012", Country: "US"}}, "k1")
	if err != nil {
		t.Fatal(err)
	}
	for k, want := range map[string]string{"currency": "usd", "line_items[0][amount]": "100000", "line_items[0][reference]": "0",
		"line_items[1][reference]": "2", "line_items[1][tax_behavior]": "exclusive", "customer_details[address][state]": "CA",
		"customer_details[address_source]": "billing", "expand[]": "line_items.data.tax_breakdown"} {
		if got.Get(k) != want {
			t.Errorf("%s = %q, want %q", k, got.Get(k), want)
		}
	}
	if got.Has("line_items[2][amount]") || account != "acct_1" || key != "k1" {
		t.Fatalf("zero line sent or headers wrong: %v %q %q", got, account, key)
	}
	if st.Calculation == "" || st.Amount != 10250 || st.Lines[0] != 10250 || st.Lines[1] != 0 || st.Reason != "" {
		t.Fatalf("result: %+v", st)
	}
	var sum store.Money
	names := []string{}
	for _, j := range st.Jurisdictions {
		sum += j.Amount
		names = append(names, j.Name+" "+j.Rate)
	}
	// both 0.5 % Metro Transportation Authority taxes stay rows of their own; zero rows are left out
	want := []string{"California 6.0", "San Francisco 1.25", "Los Angeles County Transactions and Use Tax 1.0",
		"Los Angeles County Metro Transportation Authority 0.5", "Los Angeles County Metro Transportation Authority 0.5",
		"Los Angeles County Traffic Improvement Plan 0.5", "Los Angeles County Transportation Commission 0.5"}
	if sum != 10250 || len(names) != len(want) {
		t.Fatalf("jurisdictions %v sum %v", names, sum)
	}
	for i := range want {
		if names[i] != want[i] {
			t.Fatalf("jurisdictions %v", names)
		}
	}
}

func TestErrorsMapToSalesTaxReasons(t *testing.T) {
	for _, c := range []struct {
		code string
		want error
	}{{"stripe_tax_inactive", salestax.ErrNotConfigured}, {"customer_tax_location_invalid", salestax.ErrAddress}} {
		api := stripeAt(t, func(*http.Request, url.Values) (int, string) {
			return http.StatusBadRequest, `{"error":{"type":"invalid_request_error","code":"` + c.code + `"}}`
		})
		if _, err := api.Calculate(context.Background(), "acct_1", salestax.Input{Currency: "USD", Lines: []store.Money{1}}, ""); !errors.Is(err, c.want) {
			t.Errorf("%s: %v", c.code, err)
		}
	}
	api := stripeAt(t, func(*http.Request, url.Values) (int, string) {
		return http.StatusBadRequest, `{"error":{"type":"invalid_request_error","code":"resource_missing"}}`
	})
	_, err := api.RecordTransaction(context.Background(), "acct_1", "taxcalc_1", "inv_1", "")
	var pe *salestax.ProviderError
	if !errors.As(err, &pe) || pe.Code != "resource_missing" {
		t.Fatalf("other refusals: %v", err)
	}
}

func TestReverseAndAccount(t *testing.T) {
	var calls []string
	api := stripeAt(t, func(r *http.Request, form url.Values) (int, string) {
		calls = append(calls, r.Method+" "+r.URL.Path+" "+form.Get("mode")+" "+form.Get("flat_amount")+" "+r.Header.Get("Stripe-Account"))
		switch r.URL.Path {
		case "/v1/accounts/acct_1":
			return http.StatusOK, `{"id":"acct_1","details_submitted":true}`
		case "/v1/tax/settings":
			return http.StatusOK, `{"status":"pending","status_details":{"pending":{"missing_fields":["head_office"]}}}`
		case "/v2/core/accounts":
			if r.Header.Get("Content-Type") != "application/json" {
				return http.StatusBadRequest, `{}`
			}
			return http.StatusOK, `{"id":"acct_new"}`
		}
		return http.StatusOK, `{"id":"taxrev_1"}`
	})
	ctx := context.Background()
	if _, err := api.Reverse(ctx, "acct_1", "tax_1", "cn_1", false, 11025, ""); err != nil {
		t.Fatal(err)
	}
	if _, err := api.Reverse(ctx, "acct_1", "tax_1", "cn_2", true, 0, ""); err != nil {
		t.Fatal(err)
	}
	state, err := api.Account(ctx, "acct_1")
	if err != nil || !state.DetailsSubmitted || state.TaxActive || len(state.TaxMissing) != 1 {
		t.Fatalf("account: %+v %v", state, err)
	}
	if id, err := api.CreateAccount(ctx, "wsp_1", "a@example.com", "Acme", "k"); err != nil || id != "acct_new" {
		t.Fatalf("create: %q %v", id, err)
	}
	want := []string{"POST /v1/tax/transactions/create_reversal partial -11025 acct_1", "POST /v1/tax/transactions/create_reversal full  acct_1",
		"GET /v1/accounts/acct_1   ", "GET /v1/tax/settings   acct_1", "POST /v2/core/accounts   "}
	for i := range want {
		if i >= len(calls) || calls[i] != want[i] {
			t.Fatalf("calls %q", calls)
		}
	}
}
