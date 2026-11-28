package addresses

import "testing"

func TestSwissCanton(t *testing.T) {
	for _, tc := range []struct{ country, postcode, city, want string }{
		{"CH", "8001", "Zürich", "ZH"},
		{" ch ", " 1201 ", "Geneva", "GE"},
		{"CH", "", "  LAUSANNE  ", "VD"},
		{"CH", "1290", "Chavannes-des-Bois", "VD"},
		{"CH", "1290", "", ""},
		{"CH", "1085", "Vulliens", ""},
		{"CH", "9999", "Unknown", ""},
		{"LI", "8001", "Zürich", ""},
	} {
		if got := SwissCanton(tc.country, tc.postcode, tc.city); got != tc.want {
			t.Errorf("SwissCanton(%q, %q, %q) = %q, want %q", tc.country, tc.postcode, tc.city, got, tc.want)
		}
	}
}
