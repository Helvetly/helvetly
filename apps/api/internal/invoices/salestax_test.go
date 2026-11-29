package invoices

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"testing"

	"helvetly.com/api/internal/salestax"
	"helvetly.com/api/internal/store"
)

// fakeStripeTax is salestax.Stripe without Stripe: 10.25 % of every line (Los Angeles), split like Stripe's breakdown.
type fakeStripeTax struct {
	mu        sync.Mutex
	calcKeys  []string
	inputs    []salestax.Input
	txs       map[string]string // idempotency key -> transaction id: a repeat answers the same
	reversals []string          // "original full|gross" per reversal
	fail      error             // Calculate refuses with it
	failTx    bool              // RecordTransaction fails (Stripe down after the issue committed)
}

func (f *fakeStripeTax) CreateAccount(context.Context, string, string, string, string) (string, error) {
	return "acct_test", nil
}
func (f *fakeStripeTax) OnboardingLink(context.Context, string, string, string) (string, error) {
	return "https://connect.stripe.test/setup", nil
}
func (f *fakeStripeTax) Account(context.Context, string) (salestax.AccountState, error) {
	return salestax.AccountState{DetailsSubmitted: true, TaxActive: true}, nil
}
func (f *fakeStripeTax) AccountSession(context.Context, string) (string, error) { return "secret", nil }

func (f *fakeStripeTax) Calculate(_ context.Context, account string, in salestax.Input, key string) (store.SalesTax, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.fail != nil {
		return store.SalesTax{}, f.fail
	}
	f.calcKeys, f.inputs = append(f.calcKeys, key), append(f.inputs, in)
	st := store.SalesTax{Calculation: "taxcalc_" + key, Lines: make([]store.Money, len(in.Lines)), Jurisdictions: []store.SalesTaxJurisdiction{}}
	if in.Customer.Country != "US" {
		st.Reason = "not_collecting"
		return st, nil
	}
	state := store.SalesTaxJurisdiction{Name: "California", Level: "state", State: "CA", Rate: "6.0"}
	district := store.SalesTaxJurisdiction{Name: "Los Angeles County", Level: "district", State: "CA", Rate: "4.25"}
	for i, l := range in.Lines {
		s, d := (l*600+5000)/10000, (l*425+5000)/10000
		st.Lines[i] = s + d
		state.Taxable, state.Amount = state.Taxable+l, state.Amount+s
		district.Taxable, district.Amount = district.Taxable+l, district.Amount+d
		st.Amount += s + d
	}
	st.Jurisdictions = append(st.Jurisdictions, state, district)
	return st, nil
}

func (f *fakeStripeTax) RecordTransaction(_ context.Context, _, calc, reference, key string) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.failTx {
		return "", &salestax.ProviderError{Code: "api_error", Err: io.ErrUnexpectedEOF}
	}
	if f.txs == nil {
		f.txs = map[string]string{}
	}
	if id, ok := f.txs[key]; ok {
		return id, nil
	}
	f.txs[key] = "tax_" + reference
	return f.txs[key], nil
}

func (f *fakeStripeTax) Reverse(_ context.Context, _, original, reference string, full bool, gross store.Money, _ string) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	mode := gross.String()
	if full {
		mode = "full"
	}
	f.reversals = append(f.reversals, original+" "+mode)
	return "taxrev_" + reference, nil
}

var usSettings = map[string]any{
	"seller": map[string]any{"name": "Acme Inc", "street": "Market Street", "street_number": "1", "zip": "94105",
		"city": "San Francisco", "country": "US", "email": "billing@acme.example"},
	"vat_registered": false, "iban": "DE89 3704 0044 0532 0130 00", "currency": "USD",
}

// usEnv: a US seller, a Los Angeles client, sales tax wired to Stripe through the fake; connected when asked.
func (e *env) usEnv(connected bool) (*browser, string, *fakeStripeTax, *salestax.Service) {
	e.t.Helper()
	fake := &fakeStripeTax{}
	tax := salestax.New(e.st, nil, fake, "https://helvetly.example.com", "", slog.New(slog.NewTextHandler(io.Discard, nil)))
	e.svc.SetSalesTax(tax)
	b := e.workspace()
	e.do(b, "PUT", "/api/v1/invoice-settings", usSettings, http.StatusOK, nil)
	if connected {
		if err := e.st.SetWorkspaceStripeAccount(context.Background(), b.workspace, "acct_"+b.workspace, e.svc.now()); err != nil {
			e.t.Fatal(err)
		}
	}
	client := e.client(b, map[string]any{"name": "Sunset LLC", "street": "N Spring St", "street_number": "200", "zip": "90012",
		"city": "Los Angeles", "country": "US", "region": "US-CA", "currency": "USD"})
	return b, client, fake, tax
}

type salesTaxed struct {
	Data struct {
		Status, Total string
		PayableTotal  string          `json:"payable_total"`
		SalesTax      *store.SalesTax `json:"sales_tax"`
	}
}

func (e *env) salesTaxed(b *browser, method, path string, want int) salesTaxed {
	e.t.Helper()
	var out salesTaxed
	e.do(b, method, path, nil, want, &out)
	return out
}

func TestSalesTaxLeavesOtherSellersAlone(t *testing.T) {
	e := newEnv(t)
	fake := &fakeStripeTax{}
	e.svc.SetSalesTax(salestax.New(e.st, nil, fake, "", "", slog.New(slog.NewTextHandler(io.Discard, nil))))
	b, client := e.ready() // a Swiss seller
	inv := e.draft(b, client, nil)
	got := e.salesTaxed(b, "POST", path(inv.ID, "issue"), http.StatusOK)
	if got.Data.SalesTax != nil || got.Data.Total != "216.20" || len(fake.calcKeys) != 0 {
		t.Fatalf("a Swiss invoice: %+v, %d calculations", got.Data, len(fake.calcKeys))
	}
	e.fails(b, "POST", path(e.draft(b, client, nil).ID, "sales-tax"), nil, http.StatusConflict, "sales_tax_unavailable")
}

func TestSalesTaxOnIssue(t *testing.T) {
	e := newEnv(t)
	b, client, fake, tax := e.usEnv(true)
	inv := e.draft(b, client, map[string]any{"currency": "USD", "discount_percent": "10",
		"lines": []any{line("2", "500.00"), line("1", "500.00")}})

	var preview struct {
		SalesTax *store.SalesTax `json:"data"`
	}
	e.do(b, "POST", path(inv.ID, "sales-tax"), nil, http.StatusOK, &preview)
	if preview.SalesTax == nil || preview.SalesTax.Amount != 13838 || preview.SalesTax.Calculation != "" {
		t.Fatalf("estimate: %+v", preview.SalesTax)
	}
	got := e.salesTaxed(b, "POST", path(inv.ID, "issue"), http.StatusOK)
	st := got.Data.SalesTax
	// 1350.00 after the 10 % discount (900 + 450), 6 % + 4.25 % per line: 54.00 + 38.25 and 27.00 + 19.13
	if st == nil || st.Amount != 13838 || got.Data.Total != "1488.38" || got.Data.PayableTotal != "1488.38" ||
		len(st.Lines) != 2 || st.Lines[0] != 9225 || st.Lines[1] != 4613 || len(st.Jurisdictions) != 2 || !st.Record {
		t.Fatalf("issued: %+v %+v", got.Data, st)
	}
	in := fake.inputs[len(fake.inputs)-1]
	if in.Currency != "USD" || in.Customer.State != "CA" || in.Customer.PostalCode != "90012" || in.Customer.Line1 != "N Spring St 200" ||
		in.Lines[0] != 90000 || in.Lines[1] != 45000 {
		t.Fatalf("calculation input: %+v", in)
	}
	// the estimate and the issue asked with the same key: a retried issue gets Stripe's same calculation
	if len(fake.calcKeys) != 2 || fake.calcKeys[0] != fake.calcKeys[1] || !strings.HasPrefix(fake.calcKeys[0], "salestax-calc-"+inv.ID+"-") {
		t.Fatalf("keys: %v", fake.calcKeys)
	}
	if st.Transaction != "tax_"+strings.ReplaceAll(inv.ID, "_", "-") { // recorded right after the issue committed
		t.Fatalf("transaction: %+v", st)
	}

	// issued: never recalculated, and a second issue is refused
	e.fails(b, "POST", path(inv.ID, "issue"), nil, http.StatusConflict, "invalid_state")
	tax.Record(context.Background(), b.workspace)
	if again := e.salesTaxed(b, "GET", path(inv.ID), http.StatusOK); again.Data.SalesTax.Amount != 13838 || len(fake.calcKeys) != 2 || len(fake.txs) != 1 {
		t.Fatalf("after: %+v, %d calculations", again.Data.SalesTax, len(fake.calcKeys))
	}
}

func TestSalesTaxNotConfigured(t *testing.T) {
	for _, c := range []struct {
		name      string
		connected bool
		fail      error
		code      string
	}{
		{"not connected", false, nil, "sales_tax_not_configured"},
		{"Stripe Tax inactive", true, salestax.ErrNotConfigured, "sales_tax_not_configured"},
		{"address Stripe cannot place", true, salestax.ErrAddress, "sales_tax_address"},
	} {
		t.Run(c.name, func(t *testing.T) {
			e := newEnv(t)
			b, client, fake, _ := e.usEnv(c.connected)
			fake.fail = c.fail
			inv := e.draft(b, client, map[string]any{"currency": "USD"})
			got := e.fails(b, "POST", path(inv.ID, "issue"), nil, http.StatusUnprocessableEntity, "cannot_issue")
			if len(got.Error.Details.Reasons) != 1 || got.Error.Details.Reasons[0].Code != c.code {
				t.Fatalf("reasons: %+v", got.Error.Details.Reasons)
			}
			if after := e.salesTaxed(b, "GET", path(inv.ID), http.StatusOK); after.Data.Status != "draft" || after.Data.SalesTax != nil {
				t.Fatalf("still a draft: %+v", after.Data)
			}
		})
	}
	t.Run("no sales tax service", func(t *testing.T) {
		e := newEnv(t)
		b := e.workspace()
		e.do(b, "PUT", "/api/v1/invoice-settings", usSettings, http.StatusOK, nil)
		inv := e.draft(b, e.client(b, map[string]any{"country": "US", "zip": "90012", "region": "US-CA"}), nil)
		got := e.fails(b, "POST", path(inv.ID, "issue"), nil, http.StatusUnprocessableEntity, "cannot_issue")
		if got.Error.Details.Reasons[0].Code != "sales_tax_not_configured" {
			t.Fatalf("reasons: %+v", got.Error.Details.Reasons)
		}
	})
	t.Run("VAT still on", func(t *testing.T) {
		e := newEnv(t)
		b, client, _, _ := e.usEnv(true)
		e.do(b, "PUT", "/api/v1/invoice-settings", map[string]any{"vat_registered": true, "seller": map[string]any{"vat_number": "DE123456789"}}, http.StatusOK, nil)
		inv := e.draft(b, client, map[string]any{"vat_mode": "exclusive"})
		got := e.fails(b, "POST", path(inv.ID, "issue"), nil, http.StatusUnprocessableEntity, "cannot_issue")
		if got.Error.Details.Reasons[0].Code != "sales_tax_vat" {
			t.Fatalf("reasons: %+v", got.Error.Details.Reasons)
		}
	})
}

func TestSalesTaxOutsideTheUS(t *testing.T) {
	e := newEnv(t)
	b, _, _, _ := e.usEnv(true)
	client := e.client(b, map[string]any{"currency": "USD"}) // Lausanne
	got := e.salesTaxed(b, "POST", path(e.draft(b, client, map[string]any{"currency": "USD"}).ID, "issue"), http.StatusOK)
	if st := got.Data.SalesTax; st == nil || st.Amount != 0 || st.Reason != "not_collecting" || got.Data.Total != "200.00" {
		t.Fatalf("a client abroad: %+v %+v", got.Data, got.Data.SalesTax)
	}
}

func TestSalesTaxVoidAndCreditNoteReverse(t *testing.T) {
	e := newEnv(t)
	b, client, fake, tax := e.usEnv(true)
	fake.failTx = true // Stripe down after the issue: the transaction waits
	inv := e.salesTaxed(b, "POST", path(e.draft(b, client, map[string]any{"currency": "USD"}).ID, "issue"), http.StatusOK)
	if inv.Data.SalesTax.Transaction != "" {
		t.Fatalf("recorded while Stripe was down: %+v", inv.Data.SalesTax)
	}

	// a partial credit note: half the net, half the tax, waiting for the invoice's own transaction
	var list struct{ Data []struct{ ID string } }
	e.do(b, "GET", "/api/v1/invoices", nil, http.StatusOK, &list)
	id := list.Data[0].ID
	half := e.derived(b, id, "credit_note", func(d *store.Invoice) {
		d.Lines[0].Quantity /= 2
		compute(d)
	})
	cn := e.salesTaxed(b, "POST", path(half, "issue"), http.StatusOK)
	if st := cn.Data.SalesTax; st == nil || st.Amount != 1025 || st.Reverses != id || st.Full || st.Gross != 11025 || cn.Data.Total != "110.25" {
		t.Fatalf("credit note: %+v %+v", cn.Data, cn.Data.SalesTax)
	}
	if len(fake.reversals) != 0 {
		t.Fatalf("reversed before the invoice was recorded: %v", fake.reversals)
	}
	fake.failTx = false
	tax.Record(context.Background(), "") // the job: the invoice first, then its credit note
	tax.Record(context.Background(), "")
	if len(fake.reversals) != 1 || fake.reversals[0] != "tax_"+strings.ReplaceAll(id, "_", "-")+" 110.25" {
		t.Fatalf("reversals: %v", fake.reversals)
	}
	cnAfter := e.salesTaxed(b, "GET", path(half), http.StatusOK)
	if cnAfter.Data.SalesTax.Transaction != "taxrev_"+strings.ReplaceAll(half, "_", "-") {
		t.Fatalf("credit note's reversal: %+v", cnAfter.Data.SalesTax)
	}

	// voiding another invoice reverses its transaction in full
	e.salesTaxed(b, "POST", path(e.draft(b, client, map[string]any{"currency": "USD"}).ID, "issue"), http.StatusOK)
	var otherID struct{ Data []struct{ ID, Status string } }
	e.do(b, "GET", "/api/v1/invoices?status=open", nil, http.StatusOK, &otherID)
	for _, o := range otherID.Data {
		if o.ID != id {
			e.do(b, "POST", path(o.ID, "void"), map[string]any{}, http.StatusOK, nil)
			if len(fake.reversals) != 2 || fake.reversals[1] != "tax_"+strings.ReplaceAll(o.ID, "_", "-")+" full" {
				t.Fatalf("void reversals: %v", fake.reversals)
			}
			return
		}
	}
	t.Fatal("no second open invoice")
}

func TestCreditSalesTaxSharesExactly(t *testing.T) {
	orig := store.Invoice{ID: "inv_1", NetTotal: 100000, SalesTax: &store.SalesTax{Amount: 10250, Record: true,
		Jurisdictions: []store.SalesTaxJurisdiction{{Name: "California", Amount: 6000, Taxable: 100000}, {Name: "LA", Amount: 4250, Taxable: 100000}}}}
	credit := store.Invoice{NetTotal: 33333, Lines: []store.InvoiceLine{{Amount: 33333}}}
	st := creditSalesTax(credit, orig)
	if st.Amount != 3417 || st.Jurisdictions[0].Amount+st.Jurisdictions[1].Amount != 3417 || st.Lines[0] != 3417 || st.Full ||
		st.Gross != 36750 || st.Reverses != "inv_1" || !st.Record {
		raw, _ := json.Marshal(st)
		t.Fatalf("share: %s", raw)
	}
	if full := creditSalesTax(store.Invoice{NetTotal: 100000}, orig); !full.Full || full.Amount != 10250 {
		t.Fatalf("whole: %+v", full)
	}
}
