package invoicenumber

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"maps"
	"regexp"
	"strconv"
	"strings"
)

const MaxLength = 40
const DefaultFormat = "{YYYY}-{NNN}"

var (
	formatToken = regexp.MustCompile(`\{[A-Z]+\}`)
	seqToken    = regexp.MustCompile(`^\{N{1,6}\}$`)
	formatText  = regexp.MustCompile(`^[A-Za-z0-9 ./_#-]*$`)
)

// defaultTypeCodes is what {TYPE} prints for each document kind until the workspace sets its own (type_codes);
// a partial invoice prints the invoice's code.
var defaultTypeCodes = map[string]string{
	"invoice": "INV", "prepayment": "PP", "debit_note": "DN", "corrected": "COR",
	"credit_note": "CN", "proforma": "PF", "self_billed": "SB", "quote": "Q", "contract": "C",
}

// TypeCode: what {TYPE} prints for the kind with the workspace's codes.
func TypeCode(codes map[string]string, kind string) string {
	if kind == "partial" {
		kind = "invoice"
	}
	if c := codes[kind]; c != "" {
		return c
	}
	return defaultTypeCodes[kind]
}

// FormatDigest binds an issue to the effective numbering settings used by both Go and WebAssembly.
func FormatDigest(format string, codes map[string]string) string {
	fields := []string{format}
	if strings.Contains(format, "{TYPE}") {
		for _, kind := range []string{"invoice", "prepayment", "debit_note", "corrected", "credit_note", "proforma", "self_billed"} {
			fields = append(fields, TypeCode(codes, kind))
		}
	}
	raw, _ := json.Marshal(fields)
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])
}

// Parse checks a format; the message says what is wrong with it.
func Parse(v string) (string, string) {
	if len(v) > MaxLength {
		return "", fmt.Sprintf("Use at most %d characters.", MaxLength)
	}
	seqs, years := 0, 0
	for _, t := range formatToken.FindAllString(v, -1) {
		switch {
		case seqToken.MatchString(t):
			seqs++
		case t == "{YYYY}" || t == "{YY}":
			years++
		case t != "{MM}" && t != "{DD}" && t != "{TYPE}":
			return "", "Use only {YYYY}, {YY}, {MM}, {DD}, {TYPE} and {N} to {NNNNNN}; " + t + " is not one of them."
		}
	}
	switch {
	case !formatText.MatchString(formatToken.ReplaceAllString(v, "")):
		return "", "Besides the {…} placeholders, use only letters, digits, spaces and . / _ # -"
	case seqs != 1:
		return "", "Put the running number in exactly once, as {N} or {NNN} (zero-padded to three digits)."
	}
	return v, ""
}

func Annual(format string) bool {
	return strings.Contains(format, "{YYYY}") || strings.Contains(format, "{YY}")
}

// CounterYear is the year whose counter numbers a document issued on date: without a year in the format the
// running number never restarts, so every year shares counter 0.
func CounterYear(format, date string) int {
	if !Annual(format) {
		return 0
	}
	year, _ := strconv.Atoi(date[:4])
	return year
}

// Format fills the format for a document of the kind issued on date (YYYY-MM-DD) with the sequence seq; a
// negative seq prints "-", the place of a number a draft does not have yet.
func Format(format string, codes map[string]string, kind, date string, seq int64) string {
	return formatToken.ReplaceAllStringFunc(format, func(t string) string {
		switch t {
		case "{YYYY}":
			return date[:4]
		case "{YY}":
			return date[2:4]
		case "{MM}":
			return date[5:7]
		case "{DD}":
			return date[8:10]
		case "{TYPE}":
			return TypeCode(codes, kind)
		}
		if seq < 0 {
			return "-"
		}
		return fmt.Sprintf("%0*d", len(t)-2, seq)
	})
}

// Document: the format filled in; prefix (CN-, PF-…) keeps the series apart unless the format prints the type.
func Document(format string, codes map[string]string, prefix, kind, date string, seq int64) string {
	if strings.Contains(format, "{TYPE}") {
		prefix = ""
	}
	return prefix + Format(format, codes, kind, date, seq)
}

func DefaultTypeCodes() map[string]string { return maps.Clone(defaultTypeCodes) }
func ContainsToken(s string) bool         { return formatToken.MatchString(s) }

// Series: the counter series of a kind and its number prefix; partial, prepayment, debit and corrected
// invoices share the invoice numbers.
func Series(kind string) (series, prefix string) {
	switch kind {
	case "credit_note":
		return "credit_note", "CN-"
	case "proforma":
		return "proforma", "PF-"
	case "self_billed":
		return "self_billed", "SB-"
	}
	return "invoice", ""
}
