package invoicepdf

import "testing"

func TestDocumentFooterContactVisibility(t *testing.T) {
	for _, kind := range []string{"invoice", "quote"} {
		t.Run(kind, func(t *testing.T) {
			for _, tc := range []struct {
				name                 string
				hideEmail, hidePhone bool
				want                 string
			}{
				{"defaults", false, false, "rechnung@muster.ch · +41 78 653 32 24 · firma.ch"},
				{"without email", true, false, "+41 78 653 32 24 · firma.ch"},
				{"without phone", false, true, "rechnung@muster.ch · firma.ch"},
				{"without either", true, true, "firma.ch"},
			} {
				t.Run(tc.name, func(t *testing.T) {
					d := sample("en", 1)
					d.Invoice.Kind, d.Bill = kind, nil
					d.Phone, d.Website = ptr("+41786533224"), ptr("https://firma.ch")
					d.HideFooterEmail, d.HideFooterPhone = tc.hideEmail, tc.hidePhone
					if !shows(pageText(t, d), tc.want) {
						t.Fatalf("footer does not show %q", tc.want)
					}
				})
			}
		})
	}
}

func TestContactLine(t *testing.T) {
	for _, tc := range []struct {
		email, phone, website *string
		want                  string
	}{
		{ptr("info@muster.ch"), ptr("+41786533224"), nil, "info@muster.ch · +41 78 653 32 24"},
		{ptr("info@muster.ch"), nil, nil, "info@muster.ch"},
		{nil, ptr(" +41786533224 "), nil, "+41 78 653 32 24"},
		{ptr(" "), ptr(""), ptr(" "), ""},
		{nil, nil, nil, ""},
		{ptr("info@muster.ch"), ptr("+41786533224"), ptr("https://www.firma.ch/"), "info@muster.ch · +41 78 653 32 24 · firma.ch"},
		{ptr("info@muster.ch"), nil, ptr("https://firma.ch"), "info@muster.ch · firma.ch"},
	} {
		if got := contactLine(tc.email, tc.phone, tc.website); got != tc.want {
			t.Errorf("contactLine(%v, %v, %v) = %q, want %q", tc.email, tc.phone, tc.website, got, tc.want)
		}
	}
}
