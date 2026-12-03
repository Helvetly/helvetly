// A write is shown before it runs: what it does, to which record, every value it sets and what follows from it.
package heidi

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strings"

	"helvetly.com/api/internal/invoicecalc"
	"helvetly.com/api/internal/invoices"
	"helvetly.com/api/internal/openapi"
	"helvetly.com/api/internal/store"
)

// Change is one value a write sets; From is the record's current value, absent for a new record or field.
type Change struct {
	Field string  `json:"field"`
	From  *string `json:"from,omitempty"`
	To    string  `json:"to"`
}

// Effect is a consequence beyond the values: the platform words each kind; Detail names whom or what.
type Effect struct {
	Kind   string `json:"kind"` // delete | email | number | pdf | financial | irreversible | portal_sign_out | sessions_cancelled
	Detail string `json:"detail,omitempty"`
}

// digest binds an approval to exactly the confirmation shown: its id and the stored operation and body.
// The payload is hashed in a canonical form (sorted keys), since the database stores it as jsonb and reorders it.
func digest(c store.HeidiConfirmation) string {
	var v any
	dec := json.NewDecoder(bytes.NewReader(c.Payload))
	dec.UseNumber()
	canonical := []byte(c.Payload)
	if dec.Decode(&v) == nil {
		canonical, _ = json.Marshal(v)
	}
	sum := sha256.Sum256(append([]byte(c.ID+"\n"), canonical...))
	return hex.EncodeToString(sum[:])
}

type confirmedKey struct{}

// confirmed marks the one dispatch the member approved; execute refuses a write without it.
func confirmed(ctx context.Context) context.Context {
	return context.WithValue(ctx, confirmedKey{}, true)
}

func isConfirmed(ctx context.Context) bool { v, _ := ctx.Value(confirmedKey{}).(bool); return v }

// recordRead is the read of the record a write's path names: the same path, else its nearest parent ending in {id}.
func recordRead(op openapi.Operation) (openapi.Operation, bool) {
	for path := op.Path; strings.Contains(path, "{id}"); path = path[:strings.LastIndex(path, "/")] {
		if strings.HasSuffix(path, "{id}") {
			for _, read := range workspaceOps {
				if read.Method == http.MethodGet && read.Path == path {
					return read, true
				}
			}
		}
	}
	return openapi.Operation{}, false
}

// describe reads the record a write targets and lists what changes; a failed read leaves only the body's values.
func (s *Service) describe(r *http.Request, sess store.Session, op openapi.Operation, cmd workspaceCommand) (string, []Change, []Effect) {
	var current map[string]any
	if read, ok := recordRead(op); ok && canOperate(sess, read) {
		if raw, err := s.execute(r, sess, workspaceCommand{Operation: read.ID, Params: map[string]string{"id": cmd.Params["id"]}}); err == nil {
			var out struct{ Data map[string]any }
			dec := json.NewDecoder(bytes.NewReader(raw))
			dec.UseNumber()
			if dec.Decode(&out) == nil {
				current = out.Data
			}
		}
	}
	target := recordLabel(current)
	var body map[string]any
	dec := json.NewDecoder(bytes.NewReader(cmd.body(op)))
	dec.UseNumber()
	_ = dec.Decode(&body)
	currency := first(body["currency"], current["currency"])
	samePath := current != nil && op.Method == http.MethodPatch
	var changes []Change
	for _, key := range slices.Sorted(maps.Keys(body)) {
		to := shown(body[key], key, currency)
		c := Change{Field: key, To: to}
		if samePath {
			if old, ok := current[key]; ok {
				from := shown(old, key, currency)
				if from == to {
					continue // unchanged values are not changes
				}
				c.From = &from
			}
		}
		changes = append(changes, c)
	}
	if op.ID == "create_credit_note" {
		changes = append(changes, creditAmounts(current, body)...)
	}
	out := effects(op, body, current, target)
	if cmd.Issue {
		out = append(out, Effect{Kind: "number"}, Effect{Kind: "pdf"}, Effect{Kind: "financial"})
	}
	return target, changes, out
}

// creditAmounts are what a credit note against the invoice (current) will be: its net, VAT per rate and total, and
// what the invoice then owes or must pay back, computed as the API computes them.
func creditAmounts(current, body map[string]any) []Change {
	raw, _ := json.Marshal(current)
	var src store.Invoice
	if current == nil || json.Unmarshal(raw, &src) != nil || src.Currency == "" {
		return nil
	}
	var share invoicecalc.Money
	if p, ok := invoicecalc.ParsePercent(fmt.Sprint(body["percent"])); ok && body["percent"] != nil {
		share = invoicecalc.Share(src.Total, p)
	} else if m, ok := invoicecalc.ParseMoney(fmt.Sprint(body["amount"])); ok && body["amount"] != nil {
		share = m
	}
	var t invoicecalc.Totals
	switch {
	case share > 0:
		var lines []invoicecalc.Line
		for _, l := range invoices.CreditShare(src, share) {
			lines = append(lines, invoicecalc.Line{Quantity: l.Quantity, UnitPrice: l.UnitPrice, Category: l.VATCategory, Rate: l.VATRate})
		}
		t = invoicecalc.Compute(src.VATMode, src.Currency, lines, 0)
	case body["lines"] == nil:
		t = invoicecalc.Totals{NetTotal: src.NetTotal, Breakdown: src.VATBreakdown, VATTotal: src.VATTotal, Total: src.Total, RoundingAmount: src.RoundingAmount}
	default:
		return nil // chosen lines: their values are listed above
	}
	money := func(m invoicecalc.Money) string { return src.Currency + " " + m.String() }
	var vat []string
	for _, g := range t.Breakdown {
		if g.VATAmount != 0 {
			vat = append(vat, money(g.VATAmount)+" ("+g.Rate.String()+"%)")
		}
	}
	changes := []Change{
		{Field: "invoice_total", To: money(src.Payable()) + ", paid " + money(src.AmountPaid) + ", credited before " + money(src.AmountCredited)},
		{Field: "credit_net", To: money(t.NetTotal)},
	}
	if len(vat) > 0 {
		changes = append(changes, Change{Field: "credit_vat", To: strings.Join(vat, ", ")})
	}
	changes = append(changes, Change{Field: "credit_total", To: money(t.Payable())})
	if owed := src.Payable() - src.AmountCredited - t.Payable() - src.AmountPaid + src.AmountRefunded; owed < 0 {
		changes = append(changes, Change{Field: "refund_due_after", To: money(-owed)})
	} else {
		changes = append(changes, Change{Field: "amount_due_after", To: money(owed)})
	}
	return changes
}

func first(values ...any) string {
	for _, v := range values {
		if s, ok := v.(string); ok && s != "" {
			return s
		}
		if list, ok := v.([]any); ok && len(list) > 0 { // recipients
			var names []string
			for _, item := range list {
				if s, ok := item.(string); ok {
					names = append(names, s)
				}
			}
			return strings.Join(names, ", ")
		}
	}
	return ""
}

func recordLabel(record map[string]any) string {
	label := first(record["number"], record["name"], record["title"], record["id"])
	client, _ := record["client"].(map[string]any)
	if name := first(record["client_name"], client["name"]); name != "" && name != label {
		label += " · " + name
	}
	return label
}

// shown writes a value as the person reads it: amounts with their currency, nested values compact.
func shown(v any, key, currency string) string {
	var text string
	switch x := v.(type) {
	case nil:
		return "—"
	case string:
		text = x
	case json.Number, bool:
		text = fmt.Sprint(x)
	default:
		raw, _ := json.Marshal(x)
		text = string(raw)
	}
	if currency != "" && (strings.Contains(key, "amount") || strings.Contains(key, "total") || strings.Contains(key, "price")) {
		text = currency + " " + text
	}
	if r := []rune(text); len(r) > 200 {
		text = string(r[:200]) + "…"
	}
	return text
}

func effects(op openapi.Operation, body, current map[string]any, target string) []Effect {
	var out []Effect
	id := op.ID
	if op.Method == http.MethodDelete {
		out = append(out, Effect{Kind: "delete", Detail: target})
	}
	if strings.Contains(id, "send") {
		out = append(out, Effect{Kind: "email", Detail: first(body["to"], body["email"], current["billing_email"], current["email"], current["client_email"])})
	}
	if strings.HasPrefix(id, "issue_") || id == "convert_proforma" {
		out = append(out, Effect{Kind: "number"}, Effect{Kind: "pdf"})
	}
	if strings.HasPrefix(id, "issue_") || strings.HasPrefix(id, "void_") || strings.Contains(id, "payment") || strings.Contains(id, "refund") || id == "mark_invoice_paid" || id == "book_expense" || id == "close_period" {
		out = append(out, Effect{Kind: "financial"})
	}
	if id == "delete_client" {
		out = append(out, Effect{Kind: "portal_sign_out"}, Effect{Kind: "sessions_cancelled"})
	}
	if op.Destructive && op.Method != http.MethodDelete {
		out = append(out, Effect{Kind: "irreversible"})
	}
	return out
}
