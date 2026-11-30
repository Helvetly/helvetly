package clients

import (
	"net/http"
	"testing"
)

func TestEIN(t *testing.T) {
	for _, c := range []struct{ in, want string }{
		{"12-3456789", "12-3456789"},
		{"123456789", "12-3456789"},
		{"12345678", ""},
		{"1234567890", ""},
		{"12-34567A9", ""},
		{"CHE-109.322.551", ""},
	} {
		got, msg := ein(c.in)
		if got != c.want || (c.want == "") != (msg != "") {
			t.Errorf("%q: %q %q, want %q", c.in, got, msg, c.want)
		}
	}
}

// A US business's US clients give an EIN, stored as NN-NNNNNNN; anyone else's tax number is checked as before.
func TestClientEIN(t *testing.T) {
	e := newEnv(t)
	us, ch := e.workspace(), e.workspace()
	if _, err := e.raw.Exec(t.Context(), `INSERT INTO invoice_settings (workspace_id, settings, updated_at)
		VALUES ($1, '{"seller":{"country":"US"}}', now())`, us.workspace); err != nil {
		t.Fatal(err)
	}
	var out struct {
		Data struct {
			ID        string  `json:"id"`
			VATNumber *string `json:"vat_number"`
		}
	}
	e.do(us, "POST", "/api/v1/clients", map[string]any{"name": "Globex", "country": "US", "vat_number": "123456789"}, http.StatusCreated, &out)
	if out.Data.VATNumber == nil || *out.Data.VATNumber != "12-3456789" {
		t.Fatalf("stored %v", out.Data.VATNumber)
	}
	id := out.Data.ID
	// the saved country decides when only the number changes
	e.do(us, "PATCH", "/api/v1/clients/"+id, map[string]any{"vat_number": "98-7654321"}, http.StatusOK, &out)
	if *out.Data.VATNumber != "98-7654321" {
		t.Fatalf("updated %v", *out.Data.VATNumber)
	}
	e.do(us, "PATCH", "/api/v1/clients/"+id, map[string]any{"vat_number": "DE123456789"}, http.StatusUnprocessableEntity, nil)
	// a US business's client elsewhere, and a Swiss business's US client: the VAT number as before
	e.do(us, "POST", "/api/v1/clients", map[string]any{"name": "Müller", "country": "DE", "vat_number": "DE123456789"}, http.StatusCreated, nil)
	e.do(us, "POST", "/api/v1/clients", map[string]any{"name": "Müller", "country": "DE", "vat_number": "12-3456789"}, http.StatusUnprocessableEntity, nil)
	e.do(ch, "POST", "/api/v1/clients", map[string]any{"name": "Globex", "country": "US", "vat_number": "12-3456789"}, http.StatusUnprocessableEntity, nil)
}
