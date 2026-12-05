package scheduling

import (
	"context"
	"slices"
	"testing"

	"helvetly.com/api/internal/store"
)

func TestHolidayCantonFollowsAddressUntilChosen(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	const path = "/api/v1/scheduling/holidays"
	setAddress := func(country, zip, city string) {
		t.Helper()
		settings := map[string]store.Party{"seller": {Country: country, Zip: zip, City: city}}
		if err := e.st.PutInvoiceSettings(context.Background(), b.workspace, settings, fixedNow); err != nil {
			t.Fatal(err)
		}
	}
	var response struct {
		Data struct {
			Days          []store.SchedHoliday `json:"days"`
			Canton        *string              `json:"canton"`
			DefaultCanton string               `json:"default_canton"`
		}
	}
	get := func() { e.do(b, "GET", path, nil, 200, &response) }
	get()
	if response.Data.Canton != nil || response.Data.DefaultCanton != "" {
		t.Fatalf("no address: %+v", response.Data)
	}
	setAddress("DE", "8001", "Zürich")
	get()
	if response.Data.Canton != nil || response.Data.DefaultCanton != "" {
		t.Fatalf("foreign address: %+v", response.Data)
	}
	setAddress("CH", "8001", "Zürich")
	get()
	if response.Data.Canton != nil || response.Data.DefaultCanton != "ZH" {
		t.Fatalf("Swiss address: %+v", response.Data)
	}
	e.fails(b, "PUT", path, map[string]string{"canton": "DE"}, 422, "validation_failed")
	e.do(b, "PUT", path, map[string]string{"canton": "BE"}, 200, nil)
	e.do(b, "PUT", "/api/v1/scheduling/settings", map[string]string{"cutoff_time": "14:00"}, 200, nil)
	days := []store.SchedHoliday{{Day: "2027-01-02", Name: "Closed"}}
	e.do(b, "PUT", path, map[string]any{"days": days}, 200, &response)
	if response.Data.Canton == nil || *response.Data.Canton != "BE" {
		t.Fatalf("days-only save discarded the canton: %+v", response.Data)
	}
	// Federal only keeps the owner's days and adds the federal public holidays of this year and the next.
	e.do(b, "PUT", path, map[string]string{"canton": ""}, 200, &response)
	if response.Data.Canton == nil || *response.Data.Canton != "" || !slices.Contains(response.Data.Days, days[0]) ||
		!slices.Contains(response.Data.Days, store.SchedHoliday{Day: "2027-08-01", Name: "Swiss National Day"}) {
		t.Fatalf("federal-only save lost the days or the selection: %+v", response.Data)
	}
	setAddress("CH", "1201", "Genève")
	get()
	if response.Data.Canton == nil || *response.Data.Canton != "" {
		t.Fatalf("new address overrode federal-only: %+v", response.Data)
	}
}
