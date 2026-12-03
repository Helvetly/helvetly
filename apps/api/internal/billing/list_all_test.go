package billing

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"testing"
)

// listAll follows has_more across pages (Stripe's limit is 100 a page) and stops on a list that never ends.
func TestListAllPages(t *testing.T) {
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		q := r.URL.Query()
		if r.URL.Path == "/v1/endless" {
			_ = json.NewEncoder(w).Encode(map[string]any{"data": []map[string]any{{"id": "x_" + strconv.Itoa(calls)}}, "has_more": true})
			return
		}
		if q.Get("customer") != "cus_1" || q.Get("limit") != "100" {
			t.Errorf("query %v", q)
		}
		start := 0
		if after := q.Get("starting_after"); after != "" {
			fmt.Sscanf(after, "sub_%d", &start)
			start++
		}
		data := []map[string]any{}
		for i := start; i < 230 && len(data) < 100; i++ {
			data = append(data, map[string]any{"id": fmt.Sprintf("sub_%d", i), "status": "canceled"})
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"data": data, "has_more": start+len(data) < 230})
	}))
	t.Cleanup(srv.Close)
	c := NewStripeClient("sk_test", srv.URL)
	id := func(s subscription) string { return s.ID }
	form := url.Values{"customer": {"cus_1"}}
	subs, err := listAll(context.Background(), c, "/v1/subscriptions", form, id)
	if err != nil {
		t.Fatal(err)
	}
	if len(subs) != 230 || subs[0].ID != "sub_0" || subs[229].ID != "sub_229" || calls != 3 {
		t.Fatalf("%d subscriptions in %d calls", len(subs), calls)
	}
	if form.Get("limit") != "" {
		t.Error("the caller's form was changed")
	}
	if _, err := listAll(context.Background(), c, "/v1/endless", nil, id); err == nil {
		t.Fatal("an endless list must stop")
	}
}
