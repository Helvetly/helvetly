package invoices

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"helvetly.com/api/internal/store"
)

func TestDefaultIntro(t *testing.T) {
	e := newEnv(t)
	b, clientID := e.ready()
	const settingsPath = "/api/v1/invoice-settings"
	const intro = "Thank you for your order."
	var settings struct{ Data Settings }
	old := e.draft(b, clientID, nil)

	e.fails(b, "PUT", settingsPath, map[string]any{"intro": strings.Repeat("ä", MaxDocumentText+1)},
		http.StatusUnprocessableEntity, "validation_failed", "intro")
	e.fails(b, "PUT", settingsPath, map[string]any{"intro": true}, http.StatusUnprocessableEntity, "validation_failed", "intro")
	e.do(b, "PUT", settingsPath, map[string]any{"intro": strings.Repeat("ä", MaxDocumentText)}, http.StatusOK, nil)
	e.do(b, "PUT", settingsPath, map[string]any{"intro": "  " + intro + "  "}, http.StatusOK, nil)
	e.do(b, "GET", settingsPath, nil, http.StatusOK, &settings)
	if settings.Data.Intro == nil || *settings.Data.Intro != intro {
		t.Fatalf("saved intro = %v, want %q", settings.Data.Intro, intro)
	}

	defaulted := e.draft(b, clientID, nil)
	if defaulted.Intro == nil || *defaulted.Intro != intro {
		t.Fatalf("defaulted intro = %v, want %q", defaulted.Intro, intro)
	}
	overridden := e.draft(b, clientID, map[string]any{"intro": "An individual introduction"})
	if overridden.Intro == nil || *overridden.Intro != "An individual introduction" {
		t.Fatalf("overridden intro = %v", overridden.Intro)
	}
	cleared := e.draft(b, clientID, map[string]any{"intro": nil})
	if cleared.Intro != nil {
		t.Fatalf("explicitly cleared intro = %q", *cleared.Intro)
	}
	old = e.invoice(b, "GET", "/api/v1/invoices/"+old.ID, nil, http.StatusOK)
	if old.Intro != nil {
		t.Fatalf("existing draft intro changed to %q", *old.Intro)
	}

	e.do(b, "PUT", settingsPath, map[string]any{"intro": nil}, http.StatusOK, nil)
	if draft := e.draft(b, clientID, nil); draft.Intro != nil {
		t.Fatalf("intro after clearing the default = %q", *draft.Intro)
	}
	defaulted = e.invoice(b, "GET", "/api/v1/invoices/"+defaulted.ID, nil, http.StatusOK)
	if defaulted.Intro == nil || *defaulted.Intro != intro {
		t.Fatalf("previously defaulted intro changed to %v", defaulted.Intro)
	}
}

func TestIntroAndFooterLimit(t *testing.T) {
	cases := []struct {
		name    string
		text    string
		refused bool
	}{
		{"exactly the limit", strings.Repeat("a", MaxDocumentText), false},
		{"one over", strings.Repeat("a", MaxDocumentText+1), true},
		// 800 characters are 1600 bytes: characters are counted, as the editors do.
		{"multi-byte characters at the limit", strings.Repeat("ä", MaxDocumentText), false},
		{"multi-byte characters one over", strings.Repeat("ä", MaxDocumentText+1), true},
		{"emoji at the limit", strings.Repeat("😀", MaxDocumentText), false},
	}
	for _, field := range []string{"intro", "footer"} {
		for _, tt := range cases {
			t.Run(field+"/"+tt.name, func(t *testing.T) {
				raw, _ := json.Marshal(tt.text)
				inv := &store.Invoice{Kind: "invoice"}
				invalid, err := checkInput(inv, map[string]json.RawMessage{field: raw}, Settings{})
				if err != nil {
					t.Fatal(err)
				}
				if got := invalid[field] != ""; got != tt.refused {
					t.Fatalf("refused = %v (%q), want %v", got, invalid[field], tt.refused)
				}
			})
		}
	}
}
