package invoicecalc

import "testing"

func TestConvertAndShare(t *testing.T) {
	tests := []struct{ amount, rate, converted, percent, share string }{
		{"100.00", "0.9412", "94.12", "100", "100.00"},
		{"10.81", "1.052513", "11.38", "50", "5.41"}, // 11.3776… rounds up; 5.405 half away from zero
		{"0.01", "0.5", "0.01", "33.33", "0.00"},     // 0.005 rounds up; 0.0033 down
		{"1234.56", "1", "1234.56", "0", "0.00"},
	}
	for _, tt := range tests {
		m, _ := ParseMoney(tt.amount)
		r, ok := ParseRate(tt.rate)
		p, _ := ParsePercent(tt.percent)
		if !ok {
			t.Fatalf("rate %s did not parse", tt.rate)
		}
		if got := Convert(m, r).String(); got != tt.converted {
			t.Errorf("Convert(%s, %s) = %s, want %s", tt.amount, tt.rate, got, tt.converted)
		}
		if got := Share(m, p).String(); got != tt.share {
			t.Errorf("Share(%s, %s) = %s, want %s", tt.amount, tt.percent, got, tt.share)
		}
	}
	for _, bad := range []string{"0", "-1", "1.1234567", "abc", ""} {
		if _, ok := ParseRate(bad); ok {
			t.Errorf("ParseRate(%q) accepted", bad)
		}
	}
	if r, _ := ParseRate("1.050000"); r.String() != "1.05" {
		t.Errorf("rate string %s", r.String())
	}
}

func TestRateFromAndProrate(t *testing.T) {
	tests := []struct {
		name, total, paid, rate string
		rateMisses              bool // converting the total by the six-decimal rate misses what was paid
	}{
		{"card payment", "152.00", "132.56", "0.872105", false},
		{"rate alone is a rappen off", "1234567.89", "1076543.21", "0.872", true},
		{"tiny amounts", "0.01", "0.01", "1", false},
		{"tiny payment of a large total keeps a rate above 0", "1000000.00", "0.01", "0.000001", true},
		{"paid more than the total", "10.00", "1234.56", "123.456", false},
	}
	for _, tt := range tests {
		total, _ := ParseMoney(tt.total)
		paid, _ := ParseMoney(tt.paid)
		r := RateFrom(paid, total)
		if r.String() != tt.rate {
			t.Errorf("%s: RateFrom = %s, want %s", tt.name, r, tt.rate)
		}
		if got := Prorate(total, paid, total); got != paid {
			t.Errorf("%s: Prorate(total) = %s, want %s", tt.name, got, paid)
		}
		if misses := Convert(total, r) != paid; misses != tt.rateMisses {
			t.Errorf("%s: Convert(total, rate) = %s, misses %v", tt.name, Convert(total, r), misses)
		}
	}
	if RateFrom(100, 0) != 0 || Prorate(5, 100, 0) != 0 {
		t.Error("a total of 0 implies no rate")
	}
	// The VAT of 172.50 EUR (19.00 + 3.50) paid with 161.37 CHF: 22.50 × 161.37 / 172.50 = 21.0483 → 21.05.
	if got := Prorate(2250, 16137, 17250).String(); got != "21.05" {
		t.Errorf("Prorate(VAT) = %s", got)
	}
}
