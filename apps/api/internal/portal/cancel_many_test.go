package portal

import (
	"strings"
	"testing"
	"time"
)

func TestPortalCancelMany(t *testing.T) {
	e := newEnv(t)
	e.host()
	now := time.Now().UTC().Truncate(time.Minute)
	e.session("soon", "cli_1", "scheduled", now.Add(2*time.Hour), "")   // late
	e.session("later", "cli_1", "scheduled", now.Add(96*time.Hour), "") // on time
	e.session("other", "cli_3", "scheduled", now.Add(96*time.Hour), "")
	c, csrf := e.signIn("ana@acme.ch")
	path := "/scheduling/occurrences/cancel"
	both := []string{"soc_soon", "soc_later"}

	for _, tc := range []struct {
		name   string
		body   map[string]any
		csrf   string
		status int
		code   string
	}{
		{"no csrf", map[string]any{"occurrence_ids": both, "reason": "Ill"}, "", 403, "csrf_failed"},
		{"a reason is required", map[string]any{"occurrence_ids": both, "reason": "  "}, csrf, 422, "validation_failed"},
		{"reason too long", map[string]any{"occurrence_ids": both, "reason": strings.Repeat("x", 501)}, csrf, 422, "validation_failed"},
		{"no sessions", map[string]any{"occurrence_ids": []string{}, "reason": "Ill"}, csrf, 422, "validation_failed"},
		{"another client's", map[string]any{"occurrence_ids": []string{"soc_later", "soc_other"}, "reason": "Ill"}, csrf, 404, "not_found"},
		{"make-up not offered", map[string]any{"occurrence_ids": both, "reason": "Ill", "make_up": true}, csrf, 422, "validation_failed"},
		{"preview without a reason", map[string]any{"occurrence_ids": both, "dry_run": true}, csrf, 200, ""},
		{"cancels", map[string]any{"occurrence_ids": both, "reason": "Ill"}, csrf, 200, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			res, out := e.do("POST", path, tc.body, c, tc.csrf)
			if res.StatusCode != tc.status || errCode(out) != tc.code {
				t.Fatalf("%d %s, want %d %s: %v", res.StatusCode, errCode(out), tc.status, tc.code, out)
			}
		})
	}
	var later, soon string
	if err := e.raw.QueryRow(t.Context(), `SELECT status FROM scheduling_occurrences WHERE id = 'soc_later'`).Scan(&later); err != nil {
		t.Fatal(err)
	}
	if err := e.raw.QueryRow(t.Context(), `SELECT note FROM scheduling_requests WHERE occurrence_id = 'soc_soon' AND status = 'pending' AND late`).Scan(&soon); err != nil {
		t.Fatal(err)
	}
	if later != "cancelled_on_time" || soon != "Ill" {
		t.Fatalf("on time %s, late request's reason %q", later, soon)
	}
	// Again: both are closed or asked about already, so nothing happens.
	if res, out := e.do("POST", path, map[string]any{"occurrence_ids": both, "reason": "Ill"}, c, csrf); res.StatusCode != 200 ||
		!strings.Contains(strings.Join(results(out), ","), "skipped,skipped") {
		t.Fatalf("again: %d %v", res.StatusCode, out)
	}
}

func results(out map[string]any) []string {
	d, _ := out["data"].(map[string]any)
	list, _ := d["sessions"].([]any)
	var r []string
	for _, s := range list {
		m, _ := s.(map[string]any)
		r = append(r, m["result"].(string))
	}
	return r
}

func TestPortalCancelManyPreview(t *testing.T) {
	e := newEnv(t)
	preview, csrf := e.previewing()
	e.session("later", "cli_1", "scheduled", time.Now().Add(96*time.Hour), "")
	body := map[string]any{"occurrence_ids": []string{"soc_later"}, "reason": "Ill"}
	if res, out := e.do("POST", "/scheduling/occurrences/cancel", body, preview, csrf); res.StatusCode != 403 || errCode(out) != "preview_read_only" {
		t.Fatalf("preview: %d %v", res.StatusCode, out)
	}
}

func TestPortalCancelManyParticipant(t *testing.T) {
	e := newEnv(t)
	e.participants()
	c, csrf := e.signIn("lorenzo@eurochem.ch")
	for _, tc := range []struct {
		ids    []string
		status int
	}{{[]string{"soc_liam"}, 404}, {[]string{"soc_lorenzo", "soc_company"}, 404}, {[]string{"soc_lorenzo"}, 200}} {
		if res, out := e.do("POST", "/scheduling/occurrences/cancel", map[string]any{"occurrence_ids": tc.ids, "reason": "Ill"}, c, csrf); res.StatusCode != tc.status {
			t.Fatalf("%v: %d %v", tc.ids, res.StatusCode, out)
		}
	}
	var status string
	if err := e.raw.QueryRow(t.Context(), `SELECT status FROM scheduling_occurrences WHERE id = 'soc_company'`).Scan(&status); err != nil || status != "scheduled" {
		t.Fatalf("the company's session stays: %s %v", status, err)
	}
}
