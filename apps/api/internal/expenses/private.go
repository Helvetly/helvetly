package expenses

import (
	"archive/zip"
	"cmp"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/invoicecalc"
	"helvetly.com/api/internal/store"
)

// Private deductions (expenses of kind private): the person's own costs for their tax return, totalled per calendar
// year and downloaded with their receipts. Session-only: not in the public API (openapi.json).

type deductionTotal struct {
	DeductionCategory string            `json:"deduction_category"`
	Currency          string            `json:"currency"`
	Amount            invoicecalc.Money `json:"amount"`
	Count             int               `json:"count"`
}

type deductionReport struct {
	Year   int              `json:"year"`
	Totals []deductionTotal `json:"totals"`
	Rows   []store.Expense  `json:"rows"`
}

// deductionYear: the private deductions dated in ?year, oldest first, with their totals per category and currency
// (in the catalogue's order). A deduction counts in the workspace's currency, converted at its exchange rate; one in
// another currency still without its rate counts in its own, never converted 1:1. Paid or not, every one counts: the
// rows carry the payment, for the return's own rules.
func (s *Service) deductionYear(r *http.Request, sess store.Session) (deductionReport, error) {
	year, err := intParam(r.URL.Query(), "year", 0, 2000, 2100)
	if err == nil && year == 0 {
		err = badRequest("year must be a whole number from 2000 to 2100.")
	}
	if err != nil {
		return deductionReport{}, err
	}
	rep := deductionReport{Year: year, Totals: []deductionTotal{}, Rows: []store.Expense{}}
	f := store.ExpenseFilter{Kind: "private", From: fmt.Sprintf("%d-01-01", year), To: fmt.Sprintf("%d-12-31", year),
		Sort: "document_date"}
	err = s.db.EachExpense(r.Context(), sess.Workspace.ID, s.today(sess.Workspace), f, 0, 0, func(e store.Expense) error {
		rep.Rows = append(rep.Rows, e)
		return nil
	})
	if err != nil {
		return rep, err
	}
	for _, e := range rep.Rows {
		category, currency, amount := *e.DeductionCategory, e.Base.Currency, e.Base.Total
		if slices.Contains(e.MissingFields, "exchange_rate") {
			currency, amount = e.Currency, e.Total
		}
		i := slices.IndexFunc(rep.Totals, func(t deductionTotal) bool { return t.DeductionCategory == category && t.Currency == currency })
		if i < 0 {
			rep.Totals = append(rep.Totals, deductionTotal{DeductionCategory: category, Currency: currency})
			i = len(rep.Totals) - 1
		}
		rep.Totals[i].Amount += amount
		rep.Totals[i].Count++
	}
	ids := DeductionIDs()
	slices.SortFunc(rep.Totals, func(a, b deductionTotal) int {
		return cmp.Or(cmp.Compare(slices.Index(ids, a.DeductionCategory), slices.Index(ids, b.DeductionCategory)),
			strings.Compare(a.Currency, b.Currency))
	})
	return rep, nil
}

func (s *Service) privateDeductions(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	rep, err := s.deductionYear(r, sess)
	if err != nil {
		return err
	}
	auth.WriteJSON(w, http.StatusOK, data(rep))
	return nil
}

var deductionCSVHeader = []string{"number", "document_date", "deduction_category", "supplier", "description", "currency",
	"total", "base_currency", "base_total", "payment_status", "paid_on", "note", "receipt_missing_reason", "receipts"}

// exportPrivateDeductions streams one ZIP of the year: a CSV of the deductions and every receipt under receipts/.
func (s *Service) exportPrivateDeductions(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	rep, err := s.deductionYear(r, sess)
	if err != nil {
		return err
	}
	receipts := make([][]store.Receipt, len(rep.Rows))
	files := 0
	for i, e := range rep.Rows {
		if receipts[i], err = s.db.Receipts(r.Context(), e.ID); err != nil {
			return err
		}
		files += len(receipts[i])
	}
	raw, err := json.Marshal(map[string]any{"year": rep.Year, "rows": len(rep.Rows), "receipts": files})
	if err != nil {
		return err
	}
	if err := s.db.LogEvent(r.Context(), store.FinancialEvent{WorkspaceID: sess.Workspace.ID, Kind: "expense.private_deductions_exported",
		SubjectType: "workspace", SubjectID: sess.Workspace.ID, ActorID: &sess.User.ID, At: s.now(), Payload: raw}); err != nil {
		return err
	}

	name := "private-deductions-" + strconv.Itoa(rep.Year)
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", `attachment; filename="`+name+`.zip"`)
	w.Header().Set("Cache-Control", "no-store")
	z := zip.NewWriter(w)
	paths := make([][]string, len(rep.Rows))
	for i, e := range rep.Rows {
		for j, f := range receipts[i] {
			paths[i] = append(paths[i], fmt.Sprintf("receipts/%d-%d-%s", e.Number, j+1, zipSafe(f.Name)))
		}
	}
	if err := writeDeductionsCSV(z, name+".csv", rep.Rows, paths); err != nil {
		panic(http.ErrAbortHandler) // the ZIP is half sent: cut the connection, so it does not look complete
	}
	for i := range rep.Rows {
		for j, f := range receipts[i] {
			if err := s.zipObject(r, z, paths[i][j], f.ObjectKey); err != nil {
				s.log.ErrorContext(r.Context(), "private deductions export", "object", f.ObjectKey, "error", err)
				panic(http.ErrAbortHandler)
			}
		}
	}
	if err := z.Close(); err != nil {
		panic(http.ErrAbortHandler)
	}
	return nil
}

func writeDeductionsCSV(z *zip.Writer, name string, rows []store.Expense, paths [][]string) error {
	f, err := z.Create(name)
	if err != nil {
		return err
	}
	if _, err := f.Write([]byte("\uFEFF")); err != nil { // a BOM, so spreadsheet apps read UTF-8
		return err
	}
	out := csv.NewWriter(f)
	if err := out.Write(deductionCSVHeader); err != nil {
		return err
	}
	for i, e := range rows {
		row := []string{strconv.FormatInt(e.Number, 10), str(e.DocumentDate), deductionLabel(*e.DeductionCategory),
			str(e.SupplierName), str(e.Description), e.Currency, e.Total.String(), e.Base.Currency, e.Base.Total.String(),
			e.PaymentStatus, str(e.PaidOn), str(e.Note), str(e.ReceiptMissingReason), strings.Join(paths[i], "; ")}
		for k := range row {
			row[k] = cell(row[k])
		}
		if err := out.Write(row); err != nil {
			return err
		}
	}
	out.Flush()
	return out.Error()
}

func (s *Service) zipObject(r *http.Request, z *zip.Writer, path, key string) error {
	obj, err := s.files.Open(r.Context(), key)
	if err != nil {
		return err
	}
	defer obj.Close()
	f, err := z.Create(path)
	if err != nil {
		return err
	}
	_, err = io.Copy(f, obj)
	return err
}

// zipSafe: a receipt's name as one ZIP path segment.
func zipSafe(name string) string {
	name = strings.Map(func(c rune) rune {
		if c == '/' || c == '\\' || c < ' ' {
			return '-'
		}
		return c
	}, name)
	return cmp.Or(strings.Trim(name, ". "), "receipt")
}
