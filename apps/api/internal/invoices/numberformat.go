package invoices

import (
	"cmp"
	"helvetly.com/api/internal/invoicenumber"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"helvetly.com/api/internal/store"
)

// A number format is a template: literal text and tokens in braces, filled from the document's issue date, its
// type and its sequence, which counts per series and year, or per series for ever when the format has no year.
const maxFormatLen = invoicenumber.MaxLength

var digitRun = regexp.MustCompile(`[0-9]+`)
var defaultTypeCodes = invoicenumber.DefaultTypeCodes()

// typeCodeKinds: the kinds with a code of their own, in the order a duplicate is reported.
var typeCodeKinds = []string{"invoice", "prepayment", "debit_note", "corrected", "credit_note", "proforma", "self_billed", "quote", "contract"}

var typeCodePattern = regexp.MustCompile(`^[A-Z0-9]{1,6}$`)

// parseTypeCode normalises a code: 1 to 6 letters or digits, uppercase.
func parseTypeCode(v string) (string, string) {
	v = strings.ToUpper(strings.TrimSpace(v))
	if !typeCodePattern.MatchString(v) {
		return "", "Use 1 to 6 letters or digits, such as INV."
	}
	return v, ""
}

// duplicateTypeCodes: each kind whose code an earlier kind already prints, with that kind. Counters go by series,
// never by code, so two kinds printing the same code would give two documents the same number.
func duplicateTypeCodes(codes map[string]string) map[string]string {
	first, dup := map[string]string{}, map[string]string{}
	for _, k := range typeCodeKinds {
		c := invoicenumber.TypeCode(codes, k)
		if other, ok := first[c]; ok {
			dup[k] = other
			continue
		}
		first[c] = k
	}
	return dup
}

// draftNumber: the number a draft will get, with "-" for the running number it gets only when issued.
func draftNumber(format string, codes map[string]string, inv store.Invoice, credited *store.Invoice, now time.Time) string {
	_, prefix := seriesOf(inv, credited)
	date := inv.IssueDate
	if len(date) < len(time.DateOnly) {
		date = now.Format(time.DateOnly)
	}
	return invoicenumber.Document(format, codes, prefix, inv.Kind, date, -1)
}

// NumberSuggestion: the format the imported numbers follow, and the last sequence of its latest year.
type NumberSuggestion struct {
	Format string `json:"format"`
	Year   int    `json:"year"`
	Last   int64  `json:"last"`
}

// suggestFormat reads the format most imported numbers follow: each digit run is a part of its issue date or the
// sequence. False when no format with a year and one sequence explains them.
func suggestFormat(numbers []store.ImportedInvoiceNumber) (NumberSuggestion, bool) {
	type seen struct {
		votes, pad int
		year       int
		last       int64
	}
	shapes := map[string]*seen{}
	for _, n := range numbers {
		shape, seq, ok := shapeOf(n.Number, n.IssueDate)
		if !ok {
			continue
		}
		s := shapes[shape]
		if s == nil {
			s = &seen{}
			shapes[shape] = s
		}
		s.votes++
		if len(seq) > 1 && seq[0] == '0' {
			s.pad = max(s.pad, len(seq))
		}
		year, _ := strconv.Atoi(n.IssueDate[:4])
		value, _ := strconv.ParseInt(seq, 10, 64)
		if year > s.year {
			s.year, s.last = year, 0
		}
		if year == s.year {
			s.last = max(s.last, value)
		}
	}
	keys := make([]string, 0, len(shapes))
	for k := range shapes {
		keys = append(keys, k)
	}
	if len(keys) == 0 {
		return NumberSuggestion{}, false
	}
	slices.SortFunc(keys, func(a, b string) int { return cmp.Or(shapes[b].votes-shapes[a].votes, strings.Compare(a, b)) })
	best := shapes[keys[0]]
	token := "{N}"
	if best.pad > 0 {
		token = "{" + strings.Repeat("N", min(best.pad, 6)) + "}"
	}
	format, msg := invoicenumber.Parse(strings.Replace(keys[0], "{SEQ}", token, 1))
	// shortcut: a suggestion raises one year's counter, so a yearless format is not suggested; upgrade when
	// imports should continue a continuous series.
	if msg != "" || invoicenumber.CounterYear(format, "2000-01-01") == 0 {
		return NumberSuggestion{}, false
	}
	return NumberSuggestion{Format: format, Year: best.year, Last: best.last}, true
}

// shapeOf: the number with its date parts as tokens and the sequence as {SEQ}, and the sequence's digits. Of the
// ways to read it, one with the year wins, then the one whose sequence comes last.
func shapeOf(number, date string) (string, string, bool) {
	if len(date) < 10 || invoicenumber.ContainsToken(number) {
		return "", "", false
	}
	parts := map[string]string{date[:4]: "{YYYY}"}
	for _, p := range [][2]string{{date[2:4], "{YY}"}, {date[5:7], "{MM}"}, {date[8:10], "{DD}"}} {
		if _, taken := parts[p[0]]; !taken {
			parts[p[0]] = p[1]
		}
	}
	runs := digitRun.FindAllStringIndex(number, -1)
	shape, seq, withYear := "", "", false
	for i := len(runs) - 1; i >= 0; i-- {
		var b strings.Builder
		at, ok, year := 0, true, false
		for j, r := range runs {
			b.WriteString(number[at:r[0]])
			at = r[1]
			if j == i {
				b.WriteString("{SEQ}")
				continue
			}
			token, isDate := parts[number[r[0]:r[1]]]
			if !isDate {
				ok = false
				break
			}
			year = year || token == "{YYYY}" || token == "{YY}"
			b.WriteString(token)
		}
		if !ok || (shape != "" && (withYear || !year)) {
			continue
		}
		b.WriteString(number[at:])
		shape, seq, withYear = b.String(), number[runs[i][0]:runs[i][1]], year
	}
	return shape, seq, shape != ""
}
