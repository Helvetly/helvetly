package banks

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

func TestLookup(t *testing.T) {
	for _, tt := range []struct {
		name, country, iid string
		want               *bank
	}{
		{"PostFinance", "CH", "09000", &bank{Name: "PostFinance AG", BIC: "POFICHBEXXX"}},
		{"PostFinance QR-IID", "CH", "30000", &bank{Name: "PostFinance AG", BIC: "POFICHBEXXX"}},
		{"Liechtenstein QR-IID", "LI", "30172", &bank{Name: "Liechtensteinische Landesbank Aktiengesellschaft", BIC: "LILALI2XXXX"}},
		{"unknown IID", "CH", "99999", nil},
		{"IID in CH93 0076 2011 6238 5295 7", "CH", "00762", nil},
		{"different country", "DE", "09000", nil},
		{"whole IBAN", "DE", "DE89370400440532013000", nil},
		{"unsupported country", "GB", "601613", nil},
	} {
		t.Run(tt.name, func(t *testing.T) {
			got := lookup(tt.country, tt.iid)
			if (got == nil) != (tt.want == nil) || (got != nil && *got != *tt.want) {
				t.Errorf("lookup(%q, %q) = %+v, want %+v", tt.country, tt.iid, got, tt.want)
			}
		})
	}
}

func TestIBANExamples(t *testing.T) {
	cases := []struct {
		iban     string
		codeSize int
		want     bank
	}{
		{"BE71096123456769", 3, bank{Name: "BELFIUS BANK", BIC: "GKCCBEBB"}},
		{"CH5809000000000123456", 5, bank{Name: "PostFinance AG", BIC: "POFICHBEXXX"}},
		{"CZ6508000000192000145399", 4, bank{Name: "Česká spořitelna, a.s.", BIC: "GIBACZPX"}},
		{"DE89370400440532013000", 8, bank{Name: "Commerzbank", BIC: "COBADEFFXXX"}},
		{"ES9121000418450200051332", 4, bank{Name: "Caixabank, S.A.", BIC: "CAIXESBBXXX"}},
		{"FR1420041010050500013M02606", 5, bank{Name: "La Banque Postale", BIC: "PSSTFRPPXXX"}},
		{"LI21088100002324013AA", 5, bank{Name: "LGT Bank AG", BIC: "BLFLLI2XXXX"}},
		{"MT84MALT011000012345MTLCAST001S", 4, bank{Name: "Central Bank of Malta", BIC: "MALTMTMT"}},
		{"SI56191000012345438", 5, bank{Name: "DEZELNA BANKA SLOVENIJE D.D.", BIC: "SZKBSI2XXXX"}},
		{"SK6807200002891987426353", 4, bank{Name: "Národná banka Slovenska", BIC: "NBSBSKBX"}},
	}
	for _, tt := range cases {
		country := tt.iban[:2]
		t.Run(country, func(t *testing.T) {
			if got := lookup(country, tt.iban[4:4+tt.codeSize]); got == nil || *got != tt.want {
				t.Fatalf("lookup for example IBAN %s = %v, want %+v", tt.iban, got, tt.want)
			}
		})
	}
}

type signedIn struct{ auth.Service }

func (*signedIn) SignedIn(next func(http.ResponseWriter, *http.Request, store.Session)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) { next(w, r, store.Session{}) }
}

func TestRoutes(t *testing.T) {
	mux := http.NewServeMux()
	Routes(mux, &signedIn{})
	for _, tt := range []struct{ path, body string }{
		{"?country=CH&iid=30000", `{"data":{"bank_name":"PostFinance AG","bic":"POFICHBEXXX"}}` + "\n"},
		{"?country=FR&iid=30000", `{"data":null}` + "\n"},
	} {
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/banks/lookup"+tt.path, nil))
		if rec.Code != http.StatusOK || rec.Body.String() != tt.body {
			t.Errorf("%s: got %d %s, want 200 %s", tt.path, rec.Code, rec.Body, tt.body)
		}
	}
	for i := 2; i < 60; i++ {
		mux.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/api/v1/banks/lookup", nil))
	}
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/banks/lookup", nil))
	if rec.Code != http.StatusTooManyRequests {
		t.Errorf("rate limit: got %d, want 429", rec.Code)
	}
}
