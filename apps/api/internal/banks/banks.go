// Package banks resolves national bank codes against embedded directories.
package banks

import (
	"compress/gzip"
	"embed"
	"encoding/csv"
	"io"
	"net/http"
	"strings"
	"time"

	"golang.org/x/text/encoding/charmap"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

//go:embed bank-master.csv
var bankMaster string

//go:embed data/*.csv.gz
var extracts embed.FS

type bank struct {
	Name string `json:"bank_name"`
	BIC  string `json:"bic"`
}

var directories = loadDirectories()

func loadDirectories() map[string]map[string]bank {
	six := loadRows(strings.NewReader(bankMaster), "CH")
	directories := map[string]map[string]bank{"CH": six, "LI": six}
	files, err := extracts.ReadDir("data")
	if err != nil {
		panic(err)
	}
	for _, file := range files {
		name := file.Name()
		compressed, err := extracts.Open("data/" + name)
		if err != nil {
			panic(err)
		}
		reader, err := gzip.NewReader(compressed)
		if err != nil {
			panic(err)
		}
		country := strings.TrimSuffix(name, ".csv.gz")
		directories[country] = loadRows(reader, country)
		_ = reader.Close()
		_ = compressed.Close()
	}
	return directories
}

func loadRows(source io.Reader, country string) map[string]bank {
	r := csv.NewReader(source)
	r.Comment, r.FieldsPerRecord = '#', 3
	if country == "SK" {
		// The publisher requires the original file to be redistributed unchanged.
		r = csv.NewReader(charmap.Windows1250.NewDecoder().Reader(source))
		r.Comma, r.FieldsPerRecord = ';', 4
		if _, err := r.Read(); err != nil {
			panic(err)
		}
	}
	rows, err := r.ReadAll()
	if err != nil {
		panic("invalid embedded bank directory: " + err.Error())
	}
	banks := make(map[string]bank, len(rows))
	for _, row := range rows {
		code := row[0]
		if country == "SK" && len(code) == 3 {
			code = "0" + code
		}
		banks[code] = bank{Name: strings.TrimSpace(row[1]), BIC: row[2]}
	}
	return banks
}

func lookup(country, code string) *bank {
	match, found := directories[country][code]
	if !found {
		return nil
	}
	return &match
}

type sessionAuth interface {
	SignedIn(func(http.ResponseWriter, *http.Request, store.Session)) http.HandlerFunc
	WriteError(http.ResponseWriter, *http.Request, error)
}

func Routes(mux *http.ServeMux, a sessionAuth) {
	limit := auth.NewRateLimiter(60, time.Minute)
	mux.HandleFunc("GET /api/v1/banks/lookup", a.SignedIn(func(w http.ResponseWriter, r *http.Request, sess store.Session) {
		if !limit.AllowKey(sess.User.ID) {
			a.WriteError(w, r, auth.Error(http.StatusTooManyRequests, "rate_limited", "Too many bank lookups. Wait a moment.", nil))
			return
		}
		query := r.URL.Query()
		auth.WriteJSON(w, http.StatusOK, map[string]any{"data": lookup(query.Get("country"), query.Get("iid"))})
	}))
}
