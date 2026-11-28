package scheduling

import (
	"context"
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
	e.do(b, "PUT", path, map[string]string{"canton": ""}, 200, &response)
	if response.Data.Canton == nil || *response.Data.Canton != "" || len(response.Data.Days) != 1 || response.Data.Days[0] != days[0] {
		t.Fatalf("federal-only save changed the days or lost the selection: %+v", response.Data)
	}
	setAddress("CH", "1201", "Genève")
	get()
	if response.Data.Canton == nil || *response.Data.Canton != "" {
		t.Fatalf("new address overrode federal-only: %+v", response.Data)
	}
}
