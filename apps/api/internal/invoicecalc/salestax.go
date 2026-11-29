package invoicecalc

// NetLines are the line amounts after the document discount, which is shared over them by Allocate: what a sales
// tax engine taxes per line. They sum to the subtotal less the discount.
func NetLines(t Totals) []Money {
	shares := Allocate(t.DiscountAmount, t.Amounts)
	out := make([]Money, len(t.Amounts))
	for i, a := range t.Amounts {
		out[i] = a - shares[i]
	}
	return out
}

// WithSalesTax adds a sales tax (US, computed outside) to the totals: the total and, in CHF, its cash rounding.
func WithSalesTax(t Totals, currency string, tax Money) Totals {
	t.Total = t.NetTotal + t.VATTotal + tax
	t.RoundingAmount = 0
	if currency == "CHF" {
		t.RoundingAmount = CashRound(t.Total) - t.Total
	}
	return t
}

// Proportion is part/whole of amount, rounded half away from zero: a credit note's share of its invoice's sales tax.
func Proportion(amount, part, whole Money) Money {
	if whole == 0 {
		return 0
	}
	return Money(divRound(mul(int64(amount), int64(part)), int64(whole)))
}

// Allocate splits total over parts proportionally, by largest remainder, so the shares sum exactly to total.
func Allocate(total Money, parts []Money) []Money { return allocate(total, parts) }
