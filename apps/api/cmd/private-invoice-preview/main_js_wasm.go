// Command private-invoice-preview exposes invoicecalc in the experimental browser worker.
package main

import (
	"encoding/json"
	"slices"
	"syscall/js"

	"helvetly.com/api/internal/invoicecalc"
)

func preview(_ js.Value, args []js.Value) any {
	if len(args) != 1 || args[0].Type() != js.TypeString {
		return nil
	}
	var input struct {
		Mode          string               `json:"vat_mode"`
		Currency      string               `json:"currency"`
		PaidBaseTotal *invoicecalc.Money   `json:"paid_base_total"`
		ExchangeRate  string               `json:"exchange_rate"`
		Deductible    *invoicecalc.Percent `json:"deductible_percent"`
		Discount      invoicecalc.Percent  `json:"discount_percent"`
		Lines         []struct {
			Quantity invoicecalc.Quantity `json:"quantity"`
			Price    invoicecalc.Money    `json:"unit_price"`
			Discount invoicecalc.Percent  `json:"discount_percent"`
			Category string               `json:"vat_category"`
			Rate     invoicecalc.Percent  `json:"vat_rate"`
		} `json:"lines"`
	}
	if json.Unmarshal([]byte(args[0].String()), &input) != nil ||
		!slices.Contains([]string{invoicecalc.None, invoicecalc.Exclusive, invoicecalc.Inclusive}, input.Mode) ||
		len(input.Currency) != 3 || len(input.Lines) > 200 || input.Discount < 0 || input.Discount > invoicecalc.Hundred {
		return nil
	}
	lines := make([]invoicecalc.Line, len(input.Lines))
	for i, l := range input.Lines {
		if l.Quantity <= 0 || l.Quantity > 1_000_000_000 || l.Price < 0 || l.Price > 10_000_000_000 ||
			l.Discount < 0 || l.Discount > invoicecalc.Hundred || l.Rate < 0 || l.Rate > invoicecalc.Hundred {
			return nil
		}
		if input.Mode == invoicecalc.None {
			l.Category, l.Rate = "O", 0
		} else if !slices.Contains(invoicecalc.Categories, l.Category) || (l.Category == "S") != (l.Rate > 0) {
			return nil
		}
		lines[i] = invoicecalc.Line{Quantity: l.Quantity, UnitPrice: l.Price, Discount: l.Discount, Category: l.Category, Rate: l.Rate}
	}
	result := invoicecalc.Compute(input.Mode, input.Currency, lines, input.Discount)
	var output any = result
	if percent := input.Deductible; percent != nil {
		if *percent < 0 || *percent > invoicecalc.Hundred {
			return nil
		}
		shares := make([]invoicecalc.Money, len(result.Breakdown))
		var sum invoicecalc.Money
		for i, group := range result.Breakdown {
			shares[i] = invoicecalc.Share(group.VATAmount, *percent)
			sum += shares[i]
		}
		rate, ok := invoicecalc.ParseRate(input.ExchangeRate)
		if !ok {
			return nil
		}
		baseTotal := invoicecalc.Convert(result.Total, rate)
		baseVAT := invoicecalc.Convert(result.VATTotal, rate)
		baseDeductible := invoicecalc.Convert(sum, rate)
		if paid := input.PaidBaseTotal; paid != nil {
			if *paid <= 0 || *paid > 99999999999 || result.Total <= 0 {
				return nil
			}
			baseTotal = *paid
			baseVAT = invoicecalc.Prorate(result.VATTotal, *paid, result.Total)
			baseDeductible = invoicecalc.Prorate(sum, *paid, result.Total)
			rate = invoicecalc.RateFrom(*paid, result.Total)
		}
		output = struct {
			ExchangeRate invoicecalc.Rate
			invoicecalc.Totals
			DeductibleVAT invoicecalc.Money
			Shares        []invoicecalc.Money
			Base          map[string]invoicecalc.Money
		}{rate, result, sum, shares, map[string]invoicecalc.Money{
			"total": baseTotal, "vat_total": baseVAT, "net_total": baseTotal - baseVAT,
			"deductible_vat": baseDeductible,
		}}
	}
	b, err := json.Marshal(output)
	if err != nil {
		return nil
	}
	return string(b)
}

func main() {
	js.Global().Set("helvetlyInvoicePreview", js.FuncOf(preview))
	select {}
}
