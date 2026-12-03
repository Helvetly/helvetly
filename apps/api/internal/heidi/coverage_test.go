package heidi

import (
	"encoding/json"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

type capability struct {
	Guide   string   `json:"guide"`
	Route   string   `json:"route"`
	Status  string   `json:"status"`
	How     string   `json:"how"`
	Reason  string   `json:"reason"`
	Actions []string `json:"actions"`
	UI      []string `json:"ui"`
}

func loadCoverage(t *testing.T) []capability {
	t.Helper()
	raw, err := os.ReadFile("coverage.json")
	if err != nil {
		t.Fatal(err)
	}
	var doc struct{ Capabilities []capability }
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	return doc.Capabilities
}

// platformRoutes are the platform's pages: every page.tsx under src/app, route groups left out.
func platformRoutes(t *testing.T) []string {
	t.Helper()
	app := filepath.Join("..", "..", "..", "platform", "src", "app")
	var routes []string
	err := filepath.WalkDir(app, func(file string, d fs.DirEntry, err error) error {
		if err != nil || d.Name() != "page.tsx" {
			return err
		}
		rel, _ := filepath.Rel(app, filepath.Dir(file))
		var segments []string
		for s := range strings.SplitSeq(filepath.ToSlash(rel), "/") {
			if s != "." && !strings.HasPrefix(s, "(") {
				segments = append(segments, s)
			}
		}
		routes = append(routes, "/"+strings.Join(segments, "/"))
		return nil
	})
	if err != nil || len(routes) < 20 {
		t.Fatalf("%d routes in %s: %v", len(routes), app, err)
	}
	return routes
}

// The inventory (coverage.json) classifies every capability: one entry per guide section, so a new feature written up
// in the guide must say how Heidi covers it, and every page of the platform belongs to one.
func TestEveryCapabilityIsClassified(t *testing.T) {
	caps := loadCoverage(t)
	statuses := []string{"api", "parity", "client", "screen", "guide", "manual"}
	clientActions := []string{"open_page", "set_language", "set_theme", "toggle_sidebar"}
	seen := map[string]bool{}
	pages := map[string]bool{}
	used := map[string]bool{}
	for _, c := range caps {
		key := c.Guide + c.Route
		switch {
		case !slices.Contains(statuses, c.Status):
			t.Errorf("%q: status %q is not one of %v", key, c.Status, statuses)
		case strings.TrimSpace(c.How) == "":
			t.Errorf("%q: say how Heidi covers it", key)
		case c.Status == "manual" && strings.TrimSpace(c.Reason) == "":
			t.Errorf("%q: a manual capability needs its reason", key)
		case seen[key]:
			t.Errorf("%q is listed twice", key)
		case (c.Guide == "") == (c.Route == ""):
			t.Errorf("%q: an entry is a guide section or, outside the app, a route", key)
		case c.Route != "" && c.Status != "manual":
			t.Errorf("%q: a page outside the signed-in app has no Heidi", key)
		}
		seen[key] = true
		for _, a := range c.Actions {
			if !slices.Contains(clientActions, a) {
				t.Errorf("%q: unknown client action %q", key, a)
			}
			used[a] = true
		}
		if c.Status == "client" && len(c.Actions) == 0 {
			t.Errorf("%q: a client capability names its client actions", key)
		}
		if c.Route != "" {
			pages[c.Route] = true
		}
	}
	for _, a := range clientActions {
		if !used[a] {
			t.Errorf("client action %s is in no capability", a)
		}
	}
	titles := map[string]bool{}
	for _, s := range guide {
		if titles[s.title] {
			t.Errorf("guide section %q appears twice", s.title)
		}
		titles[s.title] = true
		if !seen[s.title] {
			t.Errorf("guide section %q has no entry in coverage.json: say how Heidi covers it", s.title)
		}
		if seen[s.title] {
			for _, p := range s.pages {
				pages[p] = true
			}
		}
	}
	for _, c := range caps {
		if c.Guide != "" && !titles[c.Guide] {
			t.Errorf("coverage.json names %q, which is not a guide section", c.Guide)
		}
	}
	for _, route := range platformRoutes(t) {
		if !pages[route] {
			t.Errorf("page %s is in no guide section's Pages line nor in coverage.json", route)
		}
	}
}

// ui_actions.json, the allowlist of open_page, names only real pages, and every client action Heidi can return is in it.
func TestClientActionCatalogMatchesThePlatform(t *testing.T) {
	routes := platformRoutes(t)
	for path := range uiCatalog.Pages {
		if !slices.Contains(routes, path) {
			t.Errorf("ui_actions.json opens %s, which is no page", path)
		}
	}
	for _, path := range append(slices.Collect(maps.Keys(pageNames)), settingsPages...) {
		if _, ok := uiCatalog.Pages[path]; !ok {
			t.Errorf("the short-command page %s is not in ui_actions.json", path)
		}
	}
	for path, names := range pageNames {
		for _, lang := range requestLanguages {
			if names[lang] == "" {
				t.Errorf("%s has no %s label", path, lang)
			}
		}
	}
	for _, lang := range requestLanguages {
		if clientTexts[lang].language == "" || themeNames[lang]["dark"] == "" || statusNames[lang]["overdue"] == "" {
			t.Errorf("the %s texts are incomplete", lang)
		}
	}
	if !slices.Equal(slices.Sorted(maps.Keys(languageNames)), slices.Sorted(slices.Values(uiCatalog.Languages))) {
		t.Errorf("language names %v differ from the interface languages %v", languageNames, uiCatalog.Languages)
	}
}
