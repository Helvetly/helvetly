package store

import (
	"context"
	"encoding/json"
	"reflect"
	"testing"
)

// The instalment reminders' days become dunning steps of the workspaces that use instalments
// (20261202124635_instalment_dunning.sql), and their settings go.
func TestInstalmentDunningMigration(t *testing.T) {
	ctx := context.Background()
	p, pool := migrationProvider(t)
	if _, err := p.UpTo(ctx, 20261202113004); err != nil {
		t.Fatal(err)
	}
	type step = map[string]any
	before := func(days int) step {
		return step{"name": nil, "fee": "0.00", "qr_bill": true, "timing": "before_due", "days": float64(days)}
	}
	after := func(timing string, days int) step {
		return step{"name": nil, "fee": "0.00", "qr_bill": true, "timing": timing, "days": float64(days)}
	}
	for _, c := range []struct {
		ws, settings string
		instalments  bool
	}{
		{"wsp_default", `{}`, true},
		{"wsp_days", `{"instalments": {"remind_before_days": 2, "remind_after_days": [10, 4], "count": 4}}`, true},
		{"wsp_dunning", `{"dunning": {"enabled": true, "steps": [{"name": "Erste", "timing": "after_due", "days": 10, "fee": "5.00", "qr_bill": false}]}}`, true},
		{"wsp_unused", `{"instalments": {"remind_before_days": 3}}`, false},
		{"wsp_none", `{"instalments": {"remind_before_days": 0, "remind_after_days": []}}`, true},
		{"wsp_off", `{"instalments": {"reminders_enabled": false, "remind_before_days": 4}}`, true},
		{"wsp_legacy", `{"dunning": {"enabled": true}}`, true},
	} {
		exec(t, pool, `INSERT INTO workspaces (id, name, timezone, created_at) VALUES ($1, $1, 'UTC', now())`, c.ws)
		exec(t, pool, `INSERT INTO clients (id, workspace_id, number, name, created_at, updated_at) VALUES ($1, $2, 1, 'One', now(), now())`, "cli_"+c.ws, c.ws)
		exec(t, pool, `INSERT INTO invoice_settings (workspace_id, settings, updated_at) VALUES ($1, $2, now())`, c.ws, c.settings)
		interval := any(nil)
		if c.instalments {
			interval = "monthly"
		}
		exec(t, pool, `INSERT INTO invoices (id, workspace_id, kind, status, number, client_id, issue_date, due_date, currency, language,
			vat_mode, discount_percent, subtotal, discount_amount, net_total, vat_total, total, rounding_amount, vat_breakdown, created_at,
			updated_at, instalment_interval)
			VALUES ($1, $2, 'invoice', 'open', $1, $3, '2026-10-01', '2026-11-01', 'CHF', 'de', 'exclusive', 0, 100, 0, 100, 0, 100, 0,
			'[]', now(), now(), $4)`, "inv_"+c.ws, c.ws, "cli_"+c.ws, interval)
	}
	notice := func(ws, title string) {
		exec(t, pool, `INSERT INTO dunning_notices (workspace_id, invoice_id, level, levels, sent_at, sent_on, open_amount, fee, interest,
			interest_rate, total, email, title) VALUES ($1, $2, 1, 1, now(), '2026-11-11', 100, 0, 0, 0, 100, 'a@b.ch', $3)`, ws, "inv_"+ws, title)
	}
	notice("wsp_dunning", "Erste")
	var legacyTitle *string
	exec(t, pool, `INSERT INTO dunning_notices (workspace_id, invoice_id, level, levels, sent_at, sent_on, open_amount, fee, interest,
		interest_rate, total, email, title) VALUES ('wsp_legacy', 'inv_wsp_legacy', 1, 3, now(), '2026-11-11', 100, 0, 0, 0, 100, 'a@b.ch', $1)`, legacyTitle)
	if _, err := p.UpTo(ctx, 20261202124635); err != nil {
		t.Fatal(err)
	}

	settings := func(ws string) (inst, dun map[string]any) {
		t.Helper()
		var raw []byte
		if err := pool.QueryRow(ctx, `SELECT settings FROM invoice_settings WHERE workspace_id = $1`, ws).Scan(&raw); err != nil {
			t.Fatal(err)
		}
		var s struct{ Instalments, Dunning map[string]any }
		if err := json.Unmarshal(raw, &s); err != nil {
			t.Fatal(err)
		}
		for _, gone := range []string{"remind_before_days", "remind_after_days"} {
			if _, ok := s.Instalments[gone]; ok {
				t.Errorf("%s keeps %s", ws, gone)
			}
		}
		return s.Instalments, s.Dunning
	}
	steps := func(ws string) []any {
		_, dun := settings(ws)
		got, _ := dun["steps"].([]any)
		return got
	}
	for _, c := range []struct {
		ws   string
		want []any
	}{
		{"wsp_default", []any{before(5), after("after_due", 3), after("after_previous", 7)}},
		{"wsp_days", []any{before(2), after("after_due", 4), after("after_previous", 6)}},
		{"wsp_dunning", []any{before(5), step{"name": "Erste", "timing": "after_due", "days": float64(10), "fee": "5.00", "qr_bill": false}}},
		{"wsp_unused", nil},
		{"wsp_none", nil},
		{"wsp_off", nil},
		{"wsp_legacy", nil}, // a notice from before titles were stored keeps the default steps as they are
	} {
		if got := steps(c.ws); !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s steps = %v\nwant %v", c.ws, got, c.want)
		}
	}
	if inst, _ := settings("wsp_days"); inst["count"] != float64(4) {
		t.Errorf("other instalment settings must stay: %v", inst)
	}
	if inst, _ := settings("wsp_none"); inst["reminders_enabled"] != false {
		t.Errorf("no reminder days: reminders off, got %v", inst)
	}
	if _, dun := settings("wsp_dunning"); dun["enabled"] != true {
		t.Errorf("dunning stays on: %v", dun)
	}
	// The note put first moves the notice sent so far on with its step.
	var level, levels, seq int
	if err := pool.QueryRow(ctx, `SELECT seq, level, levels FROM dunning_notices WHERE invoice_id = 'inv_wsp_dunning'`).Scan(&seq, &level, &levels); err != nil ||
		seq != 0 || level != 2 || levels != 2 {
		t.Fatalf("shifted notice: seq %d level %d of %d, %v", seq, level, levels, err)
	}
	if err := pool.QueryRow(ctx, `SELECT level FROM dunning_notices WHERE invoice_id = 'inv_wsp_legacy'`).Scan(&level); err != nil || level != 1 {
		t.Fatalf("legacy notice: level %d, %v", level, err)
	}
	// Notices of instalments: the same level once per instalment.
	for _, s := range []int{1, 2} {
		exec(t, pool, `INSERT INTO dunning_notices (workspace_id, invoice_id, seq, level, levels, sent_at, sent_on, open_amount, fee, interest,
			interest_rate, total, email) VALUES ('wsp_default', 'inv_wsp_default', $1, 1, 3, now(), '2026-11-11', 100, 0, 0, 0, 100, 'a@b.ch')`, s)
	}
}
