package quotes

import (
	"encoding/csv"
	"net/http"
	"strconv"
	"strings"
	"time"

	"helvetly.com/api/internal/store"
)

var csvHeader = []string{"number", "revision", "status", "client_number", "client", "issue_date", "valid_until",
	"currency", "net_total", "vat_total", "total", "reference", "sent_at", "decided_at", "invoice_number"}

// exportPage is how many quotes one query reads while the CSV streams.
const exportPage = 200

// export streams the list's quotes, with its filters, as CSV.
func (s *Service) export(w http.ResponseWriter, r *http.Request, sess store.Session) error {
	f, err := parseFilter(r.URL.Query())
	if err != nil {
		return err
	}
	day := today(sess.Workspace, s.now())
	out := csv.NewWriter(w)
	started := false
	start := func() {
		if started {
			return
		}
		started = true
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="quotes-`+day+`.csv"`)
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write([]byte("\uFEFF")) // a BOM, so spreadsheet apps read UTF-8
		_ = out.Write(csvHeader)
	}
	for offset := 0; ; offset += exportPage {
		list, _, err := s.db.ListQuotes(r.Context(), sess.Workspace.ID, day, f, exportPage, offset)
		if err != nil && started {
			panic(http.ErrAbortHandler) // the CSV is half sent: cut the connection, so it does not look complete
		}
		if err != nil {
			return err
		}
		start()
		for _, q := range list {
			if err := out.Write(exportRow(q)); err != nil {
				panic(http.ErrAbortHandler) // the client left
			}
		}
		if len(list) < exportPage {
			break
		}
	}
	out.Flush()
	return nil
}

func exportRow(q store.Quote) []string {
	invoice := ""
	if q.Invoice != nil {
		invoice = q.Invoice.Number
	}
	row := []string{deref(q.Number), strconv.Itoa(q.Revision), q.Status, strconv.FormatInt(q.Client.Number, 10), q.Client.Name,
		q.IssueDate, q.ValidUntil, q.Currency, q.NetTotal.String(), q.VATTotal.String(), q.Total.String(), deref(q.Reference),
		stamp(q.SentAt), stamp(q.DecidedAt), invoice}
	for k := range row {
		row[k] = cell(row[k])
	}
	return row
}

func deref(v *string) string {
	if v == nil {
		return ""
	}
	return *v
}

func stamp(t *time.Time) string {
	if t == nil {
		return ""
	}
	return t.Format(time.RFC3339)
}

// cell keeps a spreadsheet from running a value as a formula: text starting with = + - @ tab or CR gets a
// leading apostrophe, unless it is just a number.
func cell(v string) string {
	if v != "" && strings.ContainsRune("=+-@\t\r", rune(v[0])) {
		if _, err := strconv.ParseFloat(v, 64); err != nil {
			return "'" + v
		}
	}
	return v
}
