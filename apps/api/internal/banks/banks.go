// Package banks resolves CH and LI institution IDs against the embedded SIX Bank Master.
package banks

import (
	_ "embed"
	"encoding/csv"
	"net/http"
	"strings"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
)

//go:embed bank-master.csv
var bankMaster string

type bank struct {
	Name string `json:"bank_name"`
	BIC  string `json:"bic"`
}

var directory = loadDirectory()

func loadDirectory() map[string]bank {
	r := csv.NewReader(strings.NewReader(bankMaster))
	r.Comment, r.FieldsPerRecord = '#', 3
	rows, err := r.ReadAll()
	if err != nil {
		panic("invalid embedded bank master: " + err.Error())
	}
	banks := make(map[string]bank, len(rows))
	for _, row := range rows {
		banks[row[0]] = bank{Name: row[1], BIC: row[2]}
	}
	return banks
}

func lookup(country, iid string) *bank {
	if country != "CH" && country != "LI" {
		return nil
	}
	match, found := directory[iid]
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
