package invoicecalc

import (
	"slices"
	"testing"
)

func TestNetLinesShareTheDiscount(t *testing.T) {
	tot := Compute(None, "USD", []Line{{Quantity: 1000, UnitPrice: 100000}, {Quantity: 1000, UnitPrice: 50001}}, 1000)
	got := NetLines(tot)
	var sum Money
	for _, m := range got {
		sum += m
	}
	if sum != tot.NetTotal || !slices.Equal(got, []Money{90000, 45001}) {
		t.Fatalf("net lines %v sum %v net %v", got, sum, tot.NetTotal)
	}
}

func TestWithSalesTax(t *testing.T) {
	tot := Compute(None, "USD", []Line{{Quantity: 1000, UnitPrice: 100000}}, 0)
	if got := WithSalesTax(tot, "USD", 10250); got.Total != 110250 || got.RoundingAmount != 0 || got.Payable() != 110250 {
		t.Fatalf("USD %+v", got)
	}
	if got := WithSalesTax(tot, "CHF", 10252); got.Total != 110252 || got.RoundingAmount != -2 {
		t.Fatalf("CHF %+v", got)
	}
}

func TestProportion(t *testing.T) {
	for _, c := range []struct{ amount, part, whole, want Money }{
		{10250, 50000, 100000, 5125}, {10250, 33333, 100000, 3417}, {10250, 0, 100000, 0}, {10250, 1, 0, 0}, {-10250, 50000, 100000, -5125},
	} {
		if got := Proportion(c.amount, c.part, c.whole); got != c.want {
			t.Errorf("Proportion(%v, %v, %v) = %v, want %v", c.amount, c.part, c.whole, got, c.want)
		}
	}
}
