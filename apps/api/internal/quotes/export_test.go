package quotes

import (
	"encoding/csv"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestExportStreamsTheFilteredListAsCSV(t *testing.T) {
	e := newEnv(t)
	b := e.workspace()
	client := e.client(b)
	sent := e.quote(b, "POST", "/api/v1/quotes", map[string]any{"client_id": client, "issue_date": "2026-11-01",
		"reference": "=SUM(A1)", "lines": []any{line("2", "100.00")}}, http.StatusCreated)
	e.quote(b, "POST", "/api/v1/quotes/"+sent.ID+"/send", map[string]any{"email": false}, http.StatusOK)
	e.quote(b, "POST", "/api/v1/quotes", map[string]any{"client_id": client, "issue_date": "2026-11-02",
		"lines": []any{line("1", "50.00")}}, http.StatusCreated)

	export := func(query string) [][]string {
		t.Helper()
		req, _ := http.NewRequest("GET", e.srv.URL+"/api/v1/quotes/export?"+query, nil)
		req.AddCookie(&http.Cookie{Name: "helvetly_session", Value: b.token})
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(resp.Body)
		if resp.StatusCode != http.StatusOK || !strings.HasPrefix(resp.Header.Get("Content-Disposition"), `attachment; filename="quotes-`) {
			t.Fatalf("status %d, disposition %q: %s", resp.StatusCode, resp.Header.Get("Content-Disposition"), raw)
		}
		rows, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(string(raw), "\uFEFF"))).ReadAll()
		if err != nil {
			t.Fatal(err)
		}
		return rows
	}

	all := export("")
	if len(all) != 3 || strings.Join(all[0], ",") != strings.Join(csvHeader, ",") {
		t.Fatalf("rows = %v", all)
	}
	only := export("status=sent")
	if len(only) != 2 {
		t.Fatalf("sent rows = %v", only)
	}
	row := only[1]
	if row[2] != "sent" || row[4] != "Kunde AG" || row[11] != "'=SUM(A1)" || row[12] == "" {
		t.Fatalf("sent row = %v", row)
	}
}
