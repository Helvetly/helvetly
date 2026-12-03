// Client actions: what Heidi offers to do in the browser itself, with no API write: switch the interface language or
// theme, show or hide the sidebar, open a page, a record, a filtered list, a new record's form or an import. The reply
// carries the action; the platform shows it as a button and runs it only when the person clicks it, through the same
// code as the menu that does it by hand (the language menu, the theme menu, the sidebar, links). ui_actions.json is
// the allowlist both sides check: the pages and the query keys each page reads.
package heidi

import (
	_ "embed"
	"encoding/json"
	"net/url"
	"slices"
	"strings"
	"unicode"

	"helvetly.com/api/internal/aimodel"
	"helvetly.com/api/internal/permissions"
	"helvetly.com/api/internal/store"
)

//go:embed ui_actions.json
var uiActionsJSON []byte

type uiPage struct {
	Need   string   `json:"need"` // scopes, any of them, separated by |; empty: everyone signed in
	Params []string `json:"params"`
}

var uiCatalog = func() (c struct {
	Languages []string          `json:"languages"`
	Themes    []string          `json:"themes"`
	Pages     map[string]uiPage `json:"pages"`
}) {
	if err := json.Unmarshal(uiActionsJSON, &c); err != nil {
		panic(err)
	}
	return c
}()

// formParams open a form or an import: they need the page's write scope.
var formParams = []string{"new", "compose", "import"}

// pageHref is the address an open_page action may carry: a known page the person may open, only its own query keys.
func pageHref(sess store.Session, path string, query url.Values) (string, bool) {
	page, ok := uiCatalog.Pages[path]
	if !ok || (path == "/settings/approvals" && sess.Role != "owner" && sess.Role != "admin") {
		return "", false
	}
	need := page.Need
	if path == "/invoices/new" {
		query.Del("kind") // the editor's default kind; another kind is the page's own editor
	}
	for key, values := range query {
		if !slices.Contains(page.Params, key) || len(values) == 0 || len(values) > 8 {
			return "", false
		}
		for _, v := range values {
			if strings.TrimSpace(v) == "" || len(v) > 200 || strings.IndexFunc(v, unicode.IsControl) >= 0 {
				return "", false
			}
		}
		if slices.Contains(formParams, key) {
			need = strings.ReplaceAll(need, "read:", "write:")
		}
	}
	if need != "" && !permissions.AllowsAny(sess.Role, sess.Scopes, need) {
		return "", false
	}
	if len(query) == 0 {
		return path, true
	}
	return path + "?" + query.Encode(), true
}

// languageNames are the interface languages' own names, as the language menu shows them.
var languageNames = map[string]string{"en": "English", "de": "Deutsch", "fr": "Français", "it": "Italiano", "nl": "Nederlands", "cs": "Čeština", "sv": "Svenska"}

// clientActionStep: the model, which chose client_action from the catalogue, fills one action as a tool call, with the
// lookups already made (a record number's ID). Whatever it returns is checked against the allowlist (pageHref).
func (s *Service) clientActionStep(generate func(string, string, *aimodel.Schema) (ProviderReply, error), sess store.Session) (turn, error) {
	pages := make([]string, 0, len(uiCatalog.Pages))
	var described []string
	for path, page := range uiCatalog.Pages {
		pages = append(pages, path)
		described = append(described, path+" ("+strings.Join(page.Params, ", ")+")")
	}
	slices.Sort(pages)
	slices.Sort(described)
	schema := objectSchema("heidi_client_action", map[string]any{
		"action":   map[string]any{"type": "string", "enum": []string{"set_language", "set_theme", "toggle_sidebar", "open_page", "none"}},
		"language": map[string]any{"type": "string", "enum": append(slices.Clone(uiCatalog.Languages), "")},
		"theme":    map[string]any{"type": "string", "enum": append(slices.Clone(uiCatalog.Themes), "")},
		"page":     map[string]any{"type": "string", "enum": append(pages, "")},
		"query":    stringField, "label": stringField, "answer": stringField,
	})
	reply, err := generate("client_action", `The person wants something the interface does in the browser. Choose one action:
- set_language: the interface language (language), not the language of an answer, a document or a client's emails. Polish and other languages are not interface languages: choose none and say which are.
- set_theme: light, dark or system (theme).
- toggle_sidebar: show or hide the sidebar.
- open_page: open page with query, a URL query string using only that page's keys: `+strings.Join(described, "; ")+`. A record opens with id set to its ID from the results (on /documents file=, on /scheduling session=); never guess an ID. A new record's form: new=1 (a new invoice is page /invoices/new). An import: import=1. List filters: q is search text; invoices status is draft, open, overdue, paid, void, replaced or refund_due and kind is invoice, credit_note, proforma or prepayment; from and to are YYYY-MM-DD; min and max are amounts.
- none: nothing fits; explain the manual steps from the guide.
label is the button's text in the user's language, at most five words. In answer say in one or two sentences, in the user's language, what the button does and where it is done by hand (the screens and buttons the guide names). Never claim it already happened.`, schema)
	if err != nil {
		return turn{}, err
	}
	var p struct{ Action, Language, Theme, Page, Query, Label, Answer string }
	if json.Unmarshal([]byte(reply.Text), &p) != nil || strings.TrimSpace(p.Answer) == "" || len(p.Label) > 80 || len(p.Query) > 1000 {
		return turn{}, invalid("The interface action could not be identified.")
	}
	t := turn{Text: p.Answer, Model: true}
	label := strings.TrimSpace(p.Label)
	switch p.Action {
	case "set_language":
		if slices.Contains(uiCatalog.Languages, p.Language) {
			t.Actions = []Action{{ID: "set_language", Value: p.Language, Label: languageNames[p.Language]}}
		}
	case "set_theme":
		if slices.Contains(uiCatalog.Themes, p.Theme) && label != "" {
			t.Actions = []Action{{ID: "set_theme", Value: p.Theme, Label: label}}
		}
	case "toggle_sidebar":
		if label != "" {
			t.Actions = []Action{{ID: "toggle_sidebar", Label: label}}
		}
	case "open_page":
		query, err := url.ParseQuery(strings.TrimPrefix(p.Query, "?"))
		if href, ok := pageHref(sess, p.Page, query); err == nil && ok && label != "" {
			t.Actions = []Action{{ID: "open_page", Href: href, Label: label}}
		}
	}
	return t, nil
}
