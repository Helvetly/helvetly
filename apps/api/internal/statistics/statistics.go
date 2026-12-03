// Package statistics serves the yearly Statistics page: revenue, expenses and their estimated result against the year
// before, month by month, by source, client, category and supplier, the VAT (or US sales tax) of the year's periods
// and the receivables' ageing. Session-only. Every figure comes from the documents the ledger posts
// (store.LedgerSources) in the workspace's currency, the VAT of Swiss and Liechtenstein sellers from the VAT return.
package statistics

import (
	"cmp"
	"context"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/invoicecalc"
	"helvetly.com/api/internal/ledgercalc"
	"helvetly.com/api/internal/permissions"
	"helvetly.com/api/internal/store"
)

type Money = invoicecalc.Money

type Auth interface {
	SignedIn(func(http.ResponseWriter, *http.Request, store.Session)) http.HandlerFunc
	WriteError(http.ResponseWriter, *http.Request, error)
}

// VATReturn is the Swiss VAT return of one period ("2026-Q1", "2026-H2"), as internal/vatreturn computes it.
type VATReturn interface {
	Totals(ctx context.Context, workspaceID, period string) (due, input, payable Money, err error)
}

type Service struct {
	db   *store.Store
	auth Auth
	vat  VATReturn
	now  func() time.Time
}

func New(db *store.Store, a Auth, vat VATReturn) *Service {
	return &Service{db: db, auth: a, vat: vat, now: time.Now}
}

func (s *Service) Register(mux *http.ServeMux) {
	// Session-only: not a public API operation. Each section checks its own resource.
	mux.HandleFunc("GET /api/v1/reports/statistics", s.auth.SignedIn(func(w http.ResponseWriter, r *http.Request, sess store.Session) {
		out, err := s.read(r.Context(), sess, r.URL.Query().Get("year"))
		if err != nil {
			s.auth.WriteError(w, r, err)
			return
		}
		w.Header().Set("Cache-Control", "private, no-store")
		auth.WriteJSON(w, http.StatusOK, map[string]any{"data": out})
	}))
}

var errYear = auth.Error(http.StatusBadRequest, "invalid_request", "year must be a year from 2000 to 2100.", nil)

// The year's sections; a section the member may not read is null and named in Hidden.
type response struct {
	Year     int    `json:"year"`
	Years    []int  `json:"years"` // the years with records, and this one, newest first
	Currency string `json:"currency"`
	// Through is the last day compared: today in the current year (the year before up to the same day), else empty.
	Through         string     `json:"through"`
	Hidden          []string   `json:"hidden"` // invoices | expenses | vat
	Revenue         *figure    `json:"revenue"`
	Expenses        *figure    `json:"expenses"`
	Result          *figure    `json:"result"`
	ExpensesToCheck int        `json:"expenses_to_check"`
	Months          []month    `json:"months"`
	Sources         []entry    `json:"sources"`
	Clients         *ranking   `json:"clients"`
	Categories      *ranking   `json:"categories"`
	Suppliers       *ranking   `json:"suppliers"`
	VAT             *vat       `json:"vat"`
	Ageing          []ageing   `json:"ageing"`
	OtherCurrencies []currency `json:"other_currencies"` // documents left out: not in the workspace's currency
}

type figure struct {
	Amount   Money `json:"amount"`
	Previous Money `json:"previous"`
	Count    int   `json:"count"`
}

type month struct {
	Month            string `json:"month"` // YYYY-MM
	Revenue          Money  `json:"revenue"`
	Expenses         Money  `json:"expenses"`
	PreviousRevenue  Money  `json:"previous_revenue"`
	PreviousExpenses Money  `json:"previous_expenses"`
}

type entry struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Amount   Money  `json:"amount"`
	Previous Money  `json:"previous"`
}

type ranking struct {
	Top    []entry `json:"top"`
	Others struct {
		Count  int   `json:"count"`
		Amount Money `json:"amount"`
	} `json:"others"`
}

type vatPeriod struct {
	Period  string `json:"period"`
	From    string `json:"from"`
	To      string `json:"to"`
	Due     string `json:"due"` // the payment deadline where Helvetly knows it (Swiss VAT: 60 days), else empty
	Output  Money  `json:"output"`
	Input   Money  `json:"input"`
	Payable Money  `json:"payable"`
	Current bool   `json:"current"`
}

type vat struct {
	Kind     string      `json:"kind"`    // vat | sales_tax
	Default  string      `json:"default"` // quarters | halves: the workspace's VAT period
	Quarters []vatPeriod `json:"quarters"`
	Halves   []vatPeriod `json:"halves"`
	Total    vatPeriod   `json:"total"`
}

type ageing = store.AgeingBucket

type currency struct {
	Currency string `json:"currency"`
	Count    int    `json:"count"`
}

func (s *Service) read(ctx context.Context, sess store.Session, yearText string) (response, error) {
	ws := sess.Workspace.ID
	today := sess.Workspace.Today(s.now())
	thisYear, _ := strconv.Atoi(today[:4])
	year := thisYear
	if yearText != "" {
		y, err := strconv.Atoi(yearText)
		if err != nil || y < 2000 || y > 2100 {
			return response{}, errYear
		}
		year = y
	}
	can := func(need string) bool { return permissions.Allows(sess.Role, sess.Scopes, need) }
	canInvoices, canExpenses, canVAT := can("read:invoices"), can("read:expenses"), can("read:vat-return")

	defaults, err := s.db.Defaults(ctx, ws)
	if err != nil {
		return response{}, err
	}
	accounts, err := s.db.LedgerAccounts(ctx, ws)
	if err != nil {
		return response{}, err
	}
	names, err := s.db.LedgerAccountNames(ctx, ws)
	if err != nil {
		return response{}, err
	}
	src, _, err := s.db.LedgerSources(ctx, ws, strconv.Itoa(max(year, thisYear))+"-12-31")
	if err != nil {
		return response{}, err
	}
	var invoices map[string]store.StatisticsInvoice
	if canInvoices {
		if invoices, err = s.db.StatisticsInvoices(ctx, ws); err != nil {
			return response{}, err
		}
	}
	chart := ledgercalc.ChartFor(accounts.Chart)
	out := summarise(input{
		year: year, today: today, currency: defaults.Currency, sources: src, invoices: invoices,
		canInvoices: canInvoices, canExpenses: canExpenses,
		accountName: func(code string) string {
			if n, ok := names[code]; ok {
				return n
			}
			return chart.AccountName(code)
		},
	})
	if !canVAT {
		out.Hidden = append(out.Hidden, "vat")
	}
	from, to := strconv.Itoa(year)+"-01-01", strconv.Itoa(year)+"-12-31"
	if canExpenses {
		if out.ExpensesToCheck, err = s.db.StatisticsDraftExpenses(ctx, ws, from, to); err != nil {
			return out, err
		}
	}
	if canInvoices {
		if out.Ageing, err = s.db.ReceivablesAgeing(ctx, ws, defaults.Currency, today); err != nil {
			return out, err
		}
	}
	if canVAT {
		country, err := s.db.SellerCountry(ctx, ws)
		if err != nil {
			return out, err
		}
		if out.VAT, err = s.vatSection(ctx, ws, country, defaults.VATRegistered, year, today, src, defaults.Currency); err != nil {
			return out, err
		}
	}
	return out, nil
}

// vatSection: a Swiss or Liechtenstein seller's VAT from the VAT return, another VAT-registered seller's from the
// ledger's VAT postings, a US seller's sales tax as stored on its invoices (none when it collected none).
func (s *Service) vatSection(ctx context.Context, ws, country string, registered bool, year int, today string,
	src ledgercalc.Sources, currency string) (*vat, error) {
	set, err := s.db.VATReturnSettings(ctx, ws)
	if err != nil {
		return nil, err
	}
	v := &vat{Kind: "vat", Default: "quarters"}
	if set.Period == "half_yearly" {
		v.Default = "halves"
	}
	var monthly [12]vatPeriod
	switch {
	case country == "US":
		v.Kind, v.Default = "sales_tax", "quarters"
		monthly = salesTaxByMonth(src, year, currency)
		collected := false
		for _, m := range monthly {
			collected = collected || m.Output != 0
		}
		if !collected {
			return nil, nil
		}
	case !registered:
		return nil, nil
	case country != "CH" && country != "LI":
		monthly = vatByMonth(src, year, currency)
	}
	swiss := country == "CH" || country == "LI"
	build := func(name string, first, months int) (vatPeriod, error) {
		start := time.Date(year, time.Month(first), 1, 0, 0, 0, 0, time.UTC)
		end := start.AddDate(0, months, -1)
		p := vatPeriod{Period: name, From: start.Format(time.DateOnly), To: end.Format(time.DateOnly)}
		p.Current = today >= p.From && today <= p.To
		if swiss {
			var err error
			if p.Output, p.Input, p.Payable, err = s.vat.Totals(ctx, ws, name); err != nil {
				return p, err
			}
			p.Due = end.AddDate(0, 0, 60).Format(time.DateOnly) // MWSTG art. 71: within 60 days of the period's end
			return p, nil
		}
		for _, m := range monthly[first-1 : first-1+months] {
			p.Output += m.Output
			p.Input += m.Input
		}
		p.Payable = p.Output - p.Input
		return p, nil
	}
	for q := range 4 {
		p, err := build(fmt.Sprintf("%d-Q%d", year, q+1), 3*q+1, 3)
		if err != nil {
			return nil, err
		}
		v.Quarters = append(v.Quarters, p)
		v.Total.Output += p.Output
		v.Total.Input += p.Input
		v.Total.Payable += p.Payable
	}
	for h := range 2 {
		p, err := build(fmt.Sprintf("%d-H%d", year, h+1), 6*h+1, 6)
		if err != nil {
			return nil, err
		}
		v.Halves = append(v.Halves, p)
	}
	v.Total.Period, v.Total.From, v.Total.To = strconv.Itoa(year), v.Quarters[0].From, v.Quarters[3].To
	return v, nil
}

// vatByMonth is the output VAT (invoices and acquisition tax) and the input tax the ledger posts in each month.
func vatByMonth(src ledgercalc.Sources, year int, currency string) (out [12]vatPeriod) {
	prefix := strconv.Itoa(year) + "-"
	for _, inv := range src.Invoices {
		if inv.Currency != currency || inv.Date[:5] != prefix {
			continue
		}
		m := &out[monthIndex(inv.Date)]
		for _, g := range inv.Groups {
			m.Output += sign(inv) * g.VATAmount
		}
	}
	for _, e := range src.Expenses {
		if e.Currency != currency || e.Date[:5] != prefix {
			continue
		}
		m := &out[monthIndex(e.Date)]
		m.Output += e.AcquisitionTax
		m.Input += e.Deductible + e.AcquisitionDeductible
	}
	return out
}

// salesTaxByMonth is the US sales tax the year's invoices and credit notes carry, by month.
func salesTaxByMonth(src ledgercalc.Sources, year int, currency string) (out [12]vatPeriod) {
	prefix := strconv.Itoa(year) + "-"
	for _, inv := range src.Invoices {
		if inv.Currency == currency && inv.Date[:5] == prefix {
			out[monthIndex(inv.Date)].Output += sign(inv) * inv.SalesTax
		}
	}
	return out
}

func monthIndex(date string) int { m, _ := strconv.Atoi(date[5:7]); return m - 1 }

func sign(inv ledgercalc.Invoice) Money {
	if inv.Sign < 0 {
		return -1
	}
	return 1
}

type input struct {
	year                     int
	today                    string
	currency                 string
	sources                  ledgercalc.Sources
	invoices                 map[string]store.StatisticsInvoice
	canInvoices, canExpenses bool
	accountName              func(code string) string
}

// window is a span of days, both ends included.
type window struct{ from, to string }

func (w window) has(date string) bool { return date >= w.from && date <= w.to }

// windows: the year (up to today while it runs), the year before up to the same day, and the whole year before.
func windows(year int, today string) (cur, prev, prevYear window, through string) {
	y, p := strconv.Itoa(year), strconv.Itoa(year-1)
	cur, prev = window{y + "-01-01", y + "-12-31"}, window{p + "-01-01", p + "-12-31"}
	prevYear = prev
	if today[:4] == y {
		t, _ := time.Parse(time.DateOnly, today)
		same := time.Date(year-1, t.Month(), t.Day(), 0, 0, 0, 0, time.UTC)
		if same.Month() != t.Month() { // 29 February: the year before ends on the 28th
			same = same.AddDate(0, 0, -same.Day())
		}
		cur.to, prev.to, through = today, same.Format(time.DateOnly), today
	}
	return cur, prev, prevYear, through
}

// summarise computes every invoice and expense section from the ledger's sources, in the workspace's currency.
func summarise(in input) response {
	cur, prev, prevYear, through := windows(in.year, in.today)
	out := response{Year: in.year, Currency: in.currency, Through: through, Hidden: []string{}, Ageing: []ageing{},
		OtherCurrencies: []currency{}, Sources: []entry{}}
	for m := range 12 {
		out.Months = append(out.Months, month{Month: fmt.Sprintf("%d-%02d", in.year, m+1)})
	}
	years := map[int]bool{}
	thisYear, _ := strconv.Atoi(in.today[:4])
	years[thisYear] = true
	others := map[string]int{}
	note := func(date, docCurrency string) bool {
		y, _ := strconv.Atoi(date[:4])
		years[y] = true
		if docCurrency != in.currency {
			if cur.has(date) {
				others[docCurrency]++
			}
			return false
		}
		return true
	}

	if in.canInvoices {
		revenue := &figure{}
		byClient, byClientPrev, clientNames := map[string]Money{}, map[string]Money{}, map[string]string{}
		bySource, bySourcePrev := map[string]Money{}, map[string]Money{}
		for _, inv := range in.sources.Invoices {
			if !note(inv.Date, inv.Currency) {
				continue
			}
			var net Money
			for _, g := range inv.Groups {
				net += sign(inv) * g.TaxableAmount
			}
			info := in.invoices[inv.ID]
			switch {
			case cur.has(inv.Date):
				revenue.Amount += net
				if inv.Sign > 0 {
					revenue.Count++
				}
				byClient[info.ClientID] += net
				clientNames[info.ClientID] = info.Client
				bySource[info.Source] += net
			case prev.has(inv.Date):
				revenue.Previous += net
				byClientPrev[info.ClientID] += net
				bySourcePrev[info.Source] += net
			}
			if i := monthIndex(inv.Date); inv.Date[:4] == cur.from[:4] {
				out.Months[i].Revenue += net
			} else if prevYear.has(inv.Date) {
				out.Months[i].PreviousRevenue += net
			}
		}
		out.Revenue = revenue
		out.Clients = rank(byClient, byClientPrev, clientNames, 5)
		out.Sources = rank(bySource, bySourcePrev, map[string]string{}, 4).Top
	} else {
		out.Hidden = append(out.Hidden, "invoices")
	}

	if in.canExpenses {
		expenses := &figure{}
		byCategory, byCategoryPrev, categoryNames := map[string]Money{}, map[string]Money{}, map[string]string{}
		bySupplier, bySupplierPrev, supplierNames := map[string]Money{}, map[string]Money{}, map[string]string{}
		for _, e := range in.sources.Expenses {
			if !note(e.Date, e.Currency) {
				continue
			}
			inCur, inPrev := cur.has(e.Date), prev.has(e.Date)
			if inCur {
				expenses.Count++
			}
			for _, sp := range e.Splits {
				// what the ledger posts to the expense account: net, non-deductible VAT and acquisition tax
				cost := sp.Net + sp.AcquisitionTax - sp.AcquisitionDeductible
				switch {
				case inCur:
					expenses.Amount += cost
					byCategory[sp.Account] += cost
					categoryNames[sp.Account] = in.accountName(sp.Account)
					bySupplier[e.Party] += cost
					supplierNames[e.Party] = e.Party
				case inPrev:
					expenses.Previous += cost
					byCategoryPrev[sp.Account] += cost
					bySupplierPrev[e.Party] += cost
				}
				if i := monthIndex(e.Date); e.Date[:4] == cur.from[:4] {
					out.Months[i].Expenses += cost
				} else if prevYear.has(e.Date) {
					out.Months[i].PreviousExpenses += cost
				}
			}
		}
		out.Expenses = expenses
		out.Categories = rank(byCategory, byCategoryPrev, categoryNames, 5)
		out.Suppliers = rank(bySupplier, bySupplierPrev, supplierNames, 5)
	} else {
		out.Hidden = append(out.Hidden, "expenses")
	}

	if out.Revenue != nil && out.Expenses != nil {
		out.Result = &figure{Amount: out.Revenue.Amount - out.Expenses.Amount, Previous: out.Revenue.Previous - out.Expenses.Previous}
	}
	for y := range years {
		if y <= thisYear {
			out.Years = append(out.Years, y)
		}
	}
	slices.SortFunc(out.Years, func(a, b int) int { return b - a })
	for c, n := range others {
		out.OtherCurrencies = append(out.OtherCurrencies, currency{c, n})
	}
	slices.SortFunc(out.OtherCurrencies, func(a, b currency) int { return cmp.Compare(a.Currency, b.Currency) })
	return out
}

// rank is the n largest amounts of the year (with the year before's), largest first, and what the rest add up to.
// Keys with nothing this year are left out.
func rank(amounts, previous map[string]Money, names map[string]string, n int) *ranking {
	r := &ranking{Top: []entry{}}
	var all []entry
	for id, amount := range amounts {
		if amount != 0 {
			all = append(all, entry{ID: id, Name: names[id], Amount: amount, Previous: previous[id]})
		}
	}
	slices.SortFunc(all, func(a, b entry) int {
		return cmp.Or(cmp.Compare(b.Amount, a.Amount), cmp.Compare(a.Name, b.Name), cmp.Compare(a.ID, b.ID))
	})
	for i, e := range all {
		if i < n {
			r.Top = append(r.Top, e)
			continue
		}
		r.Others.Count++
		r.Others.Amount += e.Amount
	}
	return r
}
