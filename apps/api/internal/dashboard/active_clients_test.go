package dashboard

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"helvetly.com/api/internal/auth"
	"helvetly.com/api/internal/store"
	"helvetly.com/api/internal/store/storetest"
)

func date(s string) *string { return &s }

func TestActiveByMonth(t *testing.T) {
	spans := []store.DashboardEngagementSpan{
		{Person: "anna", Start: "2026-01-10", End: date("2026-03-05")},
		{Person: "anna", Start: "2026-02-01", End: nil}, // a second engagement: Anna still counts once a month
		{Person: "ben", Start: "2026-02-20", End: date("2026-02-28")},
		{Person: "cara", Start: "2025-12-31", End: date("2026-01-01")},
		{Person: "dora", Start: "2027-01-01", End: nil}, // starts after the chart
	}
	months := activeByMonth(spans, time.Date(2026, 4, 15, 0, 0, 0, 0, time.UTC))
	if len(months) != activeClientMonths || months[0].Month != "2024-05" || months[len(months)-1].Month != "2026-04" {
		t.Fatalf("range %s..%s (%d)", months[0].Month, months[len(months)-1].Month, len(months))
	}
	got := map[string]activeMonth{}
	for _, m := range months {
		got[m.Month] = m
	}
	for _, want := range []activeMonth{
		{Month: "2025-11", Active: 0, New: 0, Ended: 0},
		{Month: "2025-12", Active: 1, New: 1, Ended: 0},
		{Month: "2026-01", Active: 2, New: 1, Ended: 0},
		{Month: "2026-02", Active: 2, New: 1, Ended: 1}, // Cara ended in January, Ben is new
		{Month: "2026-03", Active: 1, New: 0, Ended: 1}, // Ben's one month is over
		{Month: "2026-04", Active: 1, New: 0, Ended: 0},
	} {
		if got[want.Month] != want {
			t.Errorf("%s: got %+v, want %+v", want.Month, got[want.Month], want)
		}
	}
}

func TestActiveClientsEndpoint(t *testing.T) {
	db, raw := storetest.New(t)
	ctx := context.Background()
	for _, id := range []string{"dash", "foreign"} {
		if err := db.CreateWorkspace(ctx, store.Workspace{ID: id, Name: id}, "Europe/Zurich", time.Now()); err != nil {
			t.Fatal(err)
		}
		if err := db.CreateClient(ctx, id, id+"-client", map[string]any{"name": "Buyer"}, time.Now()); err != nil {
			t.Fatal(err)
		}
	}
	_, err := raw.Exec(ctx, `INSERT INTO engagements (id, workspace_id, number, client_id, title, unit, quantity, billing,
		price_basis, unit_price, currency, vat_category, vat_rate, start_date, recurrence, interval, deleted_at, created_at, updated_at)
		VALUES ('live','dash',1,'dash-client','Lessons','hour',10000,'arrears','net',15000,'CHF','S',810,'2026-10-01','monthly',1,NULL,now(),now()),
		('gone','dash',2,'dash-client','Deleted','hour',10000,'arrears','net',15000,'CHF','S',810,'2026-01-01','monthly',1,now(),now(),now()),
		('other','foreign',1,'foreign-client','Other','hour',10000,'arrears','net',15000,'CHF','S',810,'2026-01-01','monthly',1,NULL,now(),now())`)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, role string
		scopes     []string
		status     int
	}{
		{"owner", "owner", nil, http.StatusOK},
		{"engagement reader", "member", []string{"read:engagements"}, http.StatusOK},
		{"no engagements", "member", []string{"read:invoices"}, http.StatusForbidden},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a := testAuth{Service: &auth.Service{}, session: store.Session{Role: tc.role, Scopes: tc.scopes, Workspace: store.Workspace{ID: "dash", Timezone: "Europe/Zurich"}}}
			s := New(db, a)
			s.now = func() time.Time { return time.Date(2026, 11, 15, 12, 0, 0, 0, time.UTC) }
			mux := http.NewServeMux()
			s.Register(mux)
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/v1/reports/active-clients", nil))
			if w.Code != tc.status {
				t.Fatalf("status=%d: %s", w.Code, w.Body.String())
			}
			if tc.status != http.StatusOK {
				return
			}
			var got struct{ Months []activeMonth }
			if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
				t.Fatal(err)
			}
			// Only this workspace's live engagement counts: not the deleted one, not the other workspace's.
			last := got.Months[len(got.Months)-1]
			if last != (activeMonth{Month: "2026-11", Active: 1}) || got.Months[len(got.Months)-2] != (activeMonth{Month: "2026-10", Active: 1, New: 1}) {
				t.Fatalf("months end %+v", got.Months[len(got.Months)-2:])
			}
			for _, m := range got.Months[:len(got.Months)-2] {
				if m.Active != 0 {
					t.Fatalf("%s active=%d", m.Month, m.Active)
				}
			}
		})
	}
}
