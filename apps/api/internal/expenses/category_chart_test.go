package expenses

import (
	"strings"
	"testing"
)

// TestCategoriesFollowTheChart: a workspace's catalogue categories take its chart's expense accounts, except one a
// person gave another account and one with a booked expense; a new or changed account must be of the chart's format.
func TestCategoriesFollowTheChart(t *testing.T) {
	e := newEnv(t)
	owner := e.workspace()
	kmu := e.categories(owner) // seeded on the Swiss KMU numbers: no seller country is Switzerland
	if kmu["6000"].ID == "" || kmu["6640"].ID == "" {
		t.Fatalf("KMU catalogue: %+v", kmu)
	}
	travel, rent := kmu["6640"].ID, kmu["6000"].ID
	e.booked(owner, "2026-10-01") // books on travel (6640)
	e.do(owner, "PATCH", "/api/v1/expense-categories/"+kmu["6600"].ID, map[string]any{"account_code": "6601"}, 200, nil)

	if _, err := e.raw.Exec(t.Context(), `INSERT INTO invoice_settings (workspace_id, settings, updated_at)
		VALUES ($1, '{"seller":{"country":"FR"}}', now())`, owner.workspace); err != nil {
		t.Fatal(err)
	}
	var out struct {
		Data []struct {
			category
			Preset *string `json:"preset"`
			Group  string  `json:"group"`
		}
	}
	e.do(owner, "GET", "/api/v1/expense-categories?include_archived=1", nil, 200, &out)
	byPreset := map[string]string{}
	for _, c := range out.Data {
		if c.Preset != nil {
			byPreset[*c.Preset] = c.AccountCode
		}
		if c.ID == rent && c.Group != "premises" {
			t.Errorf("rent is listed under %q", c.Group)
		}
	}
	for preset, want := range map[string]string{
		"rent": "613200", "telecom": "626000", "wages": "641000", "pension_bvg": "645000",
		"travel":    "6640", // booked: the ledger posts it on its account
		"marketing": "6601", // a person's account
	} {
		if byPreset[preset] != want {
			t.Errorf("%s: %q, want %q", preset, byPreset[preset], want)
		}
	}

	err := e.fails(owner, "POST", "/api/v1/expense-categories", map[string]any{"name": "Coworking", "account_code": "6010"}, 422, "validation_failed", "account_code")
	if msg := err.Error.Details.Fields["account_code"]; !strings.Contains(msg, "Plan comptable général") || !strings.Contains(msg, "628000") {
		t.Errorf("message %q", msg)
	}
	e.do(owner, "POST", "/api/v1/expense-categories", map[string]any{"name": "Coworking", "account_code": "613500"}, 201, nil)
	// The booked category keeps its KMU number, though not of the chart's format, while anything else changes.
	e.do(owner, "PATCH", "/api/v1/expense-categories/"+travel, map[string]any{"account_code": "6640", "vat_treatment": "none"}, 200, nil)
	e.fails(owner, "PATCH", "/api/v1/expense-categories/"+rent, map[string]any{"account_code": "6000"}, 422, "validation_failed", "account_code")
}
