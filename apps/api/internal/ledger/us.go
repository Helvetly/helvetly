package ledger

import (
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/permissions"
	"helvetly.com/api/internal/store"
)

// US sellers only (seller.country "US"): a QuickBooks Online import of invoices or bills, and the payees of a tax year
// for the accountant's Forms 1099-NEC. Every other seller gets 404, as if the routes did not exist.

var (
	errUSOnly  = auth.Error(http.StatusNotFound, "not_found", "This export is for businesses in the United States.", nil)
	errQBOKind = auth.Error(http.StatusBadRequest, "invalid_request", "kind must be invoices or expenses.", nil)
	errYear    = auth.Error(http.StatusBadRequest, "invalid_request", "year must be a year such as 2026.", nil)
)

// qboInvoiceHeader: the columns of QuickBooks Online's invoice import (its sample CSV, Settings > Import data >
// Invoices: InvoiceNo, Customer, InvoiceDate, DueDate and ItemAmount required), plus the line's stored sales tax and
// the invoice's total, which the mapping step leaves "Not applicable" when the company file has no such field.
// https://quickbooks.intuit.com/learn-support/en-us/help-article/import-export-data-files/import-multiple-invoices/L7E9Xrd8l_US_en_US
// https://digitalasset.intuit.com/DOCUMENT/A5EA0szyV/import-invoices-quickbooks-online-guide.pdf
var qboInvoiceHeader = []string{"InvoiceNo", "Customer", "InvoiceDate", "DueDate", "ItemDescription", "ItemAmount",
	"ItemTaxAmount", "InvoiceTotal", "Currency"}

// qboBillHeader: the columns of QuickBooks Online's bill import (Settings > Import data > Bills), one line per bill.
// https://quickbooks.intuit.com/learn-support/en-us/help-articles/import-your-bills/00/324773
var qboBillHeader = []string{"Bill No", "Vendor", "Bill Date", "Due Date", "Account", "Line Description", "Line Amount",
	"Currency"}

// mdy turns YYYY-MM-DD into MM/DD/YYYY, the date format a US QuickBooks company file is set to.
func mdy(d string) string {
	if len(d) == 10 && d[4] == '-' && d[7] == '-' {
		return d[5:7] + "/" + d[8:] + "/" + d[:4]
	}
	return d
}

func writeRows(w io.Writer, header []string, rows [][]string) error {
	cw := csv.NewWriter(w)
	if err := cw.Write(header); err != nil {
		return fmt.Errorf("write export header: %w", err)
	}
	for _, r := range rows {
		for i := range r {
			r[i] = cell(r[i])
		}
		if err := cw.Write(r); err != nil {
			return fmt.Errorf("write export row: %w", err)
		}
	}
	cw.Flush()
	return cw.Error()
}

// WriteQBOInvoices writes the invoice import, one row per line.
func WriteQBOInvoices(w io.Writer, lines []store.QBOInvoiceLine) error {
	rows := make([][]string, len(lines))
	for i, l := range lines {
		rows[i] = []string{l.Number, l.Customer, mdy(l.IssueDate), mdy(l.DueDate), l.Description, l.Amount.String(),
			l.Tax.String(), l.Total.String(), l.Currency}
	}
	return writeRows(w, qboInvoiceHeader, rows)
}

// WriteQBOBills writes the bill import, one row per booked expense.
func WriteQBOBills(w io.Writer, bills []store.QBOBill) error {
	rows := make([][]string, len(bills))
	for i, b := range bills {
		rows[i] = []string{strconv.FormatInt(b.Number, 10), b.Vendor, mdy(b.Date), mdy(b.DueDate), b.Account,
			b.Description, b.Total.String(), b.Currency}
	}
	return writeRows(w, qboBillHeader, rows)
}

// necThresholds: the Form 1099-NEC reporting threshold in cents by the first tax year it applies to (IRC §6041(a) as
// amended by Public Law 119-21 §70433: 600 USD for payments before 2026, 2,000 USD for payments made in 2026; indexed
// for inflation from 2027, so add each year's amount once the IRS publishes it).
// https://www.irs.gov/businesses/small-businesses-self-employed/am-i-required-to-file-a-form-1099-or-other-information-return
var necThresholds = []struct {
	from   int
	amount store.Money
}{{0, 60000}, {2026, 200000}}

// NECThreshold is the 1099-NEC threshold of a tax year: the latest one in force from that year.
func NECThreshold(year int) store.Money {
	var t store.Money
	for _, n := range necThresholds {
		if year >= n.from {
			t = n.amount
		}
	}
	return t
}

type payee struct {
	store.Payee
	Reportable bool // paid at least the year's 1099-NEC threshold
}

// Flag1099 marks each payee paid at least the year's threshold.
func Flag1099(year int, list []store.Payee) []payee {
	t, out := NECThreshold(year), make([]payee, len(list))
	for i, p := range list {
		out[i] = payee{p, p.Total >= t}
	}
	return out
}

// usOnly answers errUSOnly unless the workspace's seller is in the United States.
func (s *Service) usOnly(ctx context.Context, sess store.Session) error {
	country, err := s.db.SellerCountry(ctx, sess.Workspace.ID)
	if err != nil {
		return err
	}
	if country != "US" {
		return errUSOnly
	}
	return nil
}

func need(sess store.Session, scope string) error {
	if permissions.Allows(sess.Role, sess.Scopes, scope) {
		return nil
	}
	return auth.Error(http.StatusForbidden, "forbidden", "You do not have access to this.", map[string]any{"scope": scope})
}

// logExport audits a download (ledger.exported) with what it held.
func (s *Service) logExport(ctx context.Context, sess store.Session, fields map[string]any) error {
	raw, err := json.Marshal(fields)
	if err != nil {
		return err
	}
	return s.db.LogEvent(ctx, store.FinancialEvent{WorkspaceID: sess.Workspace.ID, Kind: "ledger.exported",
		SubjectType: "workspace", SubjectID: sess.Workspace.ID, ActorID: &sess.User.ID, At: s.now(), Payload: raw})
}

func download(w http.ResponseWriter, name string, body []byte) {
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="`+name+`"`)
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(body)
}

// quickbooks: GET /api/v1/ledger/quickbooks?kind=invoices|expenses&from&to. Credit notes are left out and counted in
// X-Skipped-Rows: QuickBooks Online's invoice import takes no negative amounts or credit memos.
func (s *Service) quickbooks(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	if err := s.usOnly(r.Context(), sess); err != nil {
		return err
	}
	from, to, err := s.period(r, sess)
	if err != nil {
		return err
	}
	kind := r.URL.Query().Get("kind")
	var buf bytes.Buffer
	skipped := 0
	switch kind {
	case "invoices":
		if err := need(sess, "read:invoices"); err != nil {
			return err
		}
		lines, credits, err := s.db.QBOInvoiceLines(r.Context(), sess.Workspace.ID, from, to)
		if err != nil {
			return err
		}
		if err := WriteQBOInvoices(&buf, lines); err != nil {
			return err
		}
		skipped = credits
	case "expenses":
		if err := need(sess, "read:expenses"); err != nil {
			return err
		}
		bills, err := s.db.QBOBills(r.Context(), sess.Workspace.ID, from, to)
		if err != nil {
			return err
		}
		if err := WriteQBOBills(&buf, bills); err != nil {
			return err
		}
	default:
		return errQBOKind
	}
	if err := s.logExport(r.Context(), sess, map[string]any{"format": "quickbooks_" + kind, "from": from, "to": to}); err != nil {
		return err
	}
	w.Header().Set("X-Skipped-Rows", strconv.Itoa(skipped))
	download(w, fmt.Sprintf("quickbooks-%s-%s-%s.csv", kind, from, to), buf.Bytes())
	return nil
}

// form1099: GET /api/v1/ledger/1099?year=2026, the payees of booked and paid expenses in the year, each flagged when
// paid at least the 1099-NEC threshold, as CSV. Entity types are not stored, so corporations are listed too.
func (s *Service) form1099(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	if err := s.usOnly(r.Context(), sess); err != nil {
		return err
	}
	if err := need(sess, "read:expenses"); err != nil {
		return err
	}
	year := sess.Workspace.Today(s.now())[:4]
	if v := r.URL.Query().Get("year"); v != "" {
		year = v
	}
	y, err := strconv.Atoi(year)
	if err != nil || y < 2000 || y > 2100 {
		return errYear
	}
	list, err := s.db.Payees(r.Context(), sess.Workspace.ID, y)
	if err != nil {
		return err
	}
	rows := [][]string{}
	for _, p := range Flag1099(y, list) {
		rows = append(rows, []string{p.Name, p.TaxID, p.Total.String(), strconv.Itoa(p.Count), strconv.FormatBool(p.Reportable)})
	}
	var buf bytes.Buffer
	header := []string{"Payee", "Tax ID", "Total paid", "Payments", "At or above 1099-NEC threshold (" + NECThreshold(y).String() + ")"}
	if err := writeRows(&buf, header, rows); err != nil {
		return err
	}
	if err := s.logExport(r.Context(), sess, map[string]any{"format": "1099_summary", "year": y}); err != nil {
		return err
	}
	download(w, "1099-summary-"+year+".csv", buf.Bytes())
	return nil
}
