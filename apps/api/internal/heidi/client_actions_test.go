package heidi

import (
	"context"
	"encoding/json"
	"net/url"
	"strings"
	"testing"

	"helvetly.com/api/internal/store"
)

var owner = store.Session{Role: "owner"}

// Natural short commands in the seven interface languages and in Polish, per kind of client action.
func TestShortCommandsMapToClientActions(t *testing.T) {
	tests := []struct {
		message, action, value, lang string // value: the language, theme or the action's href
	}{
		// interface language
		{"Switch to German", "set_language", "de", "en"},
		{"change the language to French please", "set_language", "fr", "en"},
		{"Stelle die Sprache auf Französisch um", "set_language", "fr", "de"},
		{"Bitte auf Englisch umstellen", "set_language", "en", "de"},
		{"Passe l'interface en italien", "set_language", "it", "fr"},
		{"Cambia la lingua in tedesco", "set_language", "de", "it"},
		{"Zet de taal op Engels", "set_language", "en", "nl"},
		{"Byt språk till svenska", "set_language", "sv", "sv"},
		{"Přepni jazyk do angličtiny", "set_language", "en", "cs"},
		{"Zmień język na niemiecki", "set_language", "de", "pl"},
		{"przełącz na czeski", "set_language", "cs", "pl"},
		{"chcę po polsku", "set_language", "pl", "pl"},
		{"switch the interface to Polish", "set_language", "pl", "en"},
		// theme
		{"dark mode", "set_theme", "dark", "en"},
		{"switch to light mode please", "set_theme", "light", "en"},
		{"Dunkelmodus", "set_theme", "dark", "de"},
		{"Mode sombre", "set_theme", "dark", "fr"},
		{"Attiva il tema scuro", "set_theme", "dark", "it"},
		{"Donkere modus", "set_theme", "dark", "nl"},
		{"Mörkt läge", "set_theme", "dark", "sv"},
		{"Tmavý režim", "set_theme", "dark", "cs"},
		{"włącz tryb ciemny", "set_theme", "dark", "pl"},
		{"ustaw jasny motyw", "set_theme", "light", "pl"},
		{"use the system theme", "set_theme", "system", "en"},
		// sidebar
		{"hide the sidebar", "toggle_sidebar", "", "en"},
		{"Seitenleiste ausblenden", "toggle_sidebar", "", "de"},
		{"zwiń pasek boczny", "toggle_sidebar", "", "pl"},
		// open a page
		{"open clients", "open_page", "/clients", "en"},
		{"Zeig mir die Offerten", "open_page", "/quotes", "de"},
		{"Ouvre les dépenses", "open_page", "/expenses", "fr"},
		{"Apri le impostazioni", "open_page", "/settings/workspace", "it"},
		{"Ga naar het dashboard", "open_page", "/", "nl"},
		{"Öppna kalendern", "open_page", "/scheduling", "sv"},
		{"Otevři dokumenty", "open_page", "/documents", "cs"},
		{"pokaż powiadomienia", "open_page", "/notifications", "pl"},
		{"otwórz MWST", "open_page", "/books/vat-return", "pl"},
		{"open the audit log", "open_page", "/settings/audit-log", "en"},
		// a filtered list
		{"Zeig mir überfällige Rechnungen", "open_page", "/invoices?status=overdue", "de"},
		{"Montre les factures en retard", "open_page", "/invoices?status=overdue", "fr"},
		{"Mostra le fatture non pagate", "open_page", "/invoices?status=open", "it"},
		{"Toon betaalde facturen", "open_page", "/invoices?status=paid", "nl"},
		{"Visa öppna fakturor", "open_page", "/invoices?status=open", "sv"},
		{"Ukaž faktury po splatnosti", "open_page", "/invoices?status=overdue", "cs"},
		{"pokaż przeterminowane faktury", "open_page", "/invoices?status=overdue", "pl"},
		{"show draft invoices", "open_page", "/invoices?status=draft", "en"},
		{"open invoices", "open_page", "/invoices", "en"},
		// start a flow
		{"Neue Rechnung", "open_page", "/invoices/new", "de"},
		{"Nouvelle dépense", "open_page", "/expenses?new=1", "fr"},
		{"Nuovo cliente", "open_page", "/clients?new=1", "it"},
		{"Nieuwe offerte", "open_page", "/quotes?new=1", "nl"},
		{"Ny produkt", "open_page", "/products?new=1", "sv"},
		{"Nová zakázka", "open_page", "/engagements?new=1", "cs"},
		{"wystaw fakturę", "open_page", "/invoices/new", "pl"},
		{"dodaj wydatek", "open_page", "/expenses?new=1", "pl"},
		{"upload a receipt", "open_page", "/expenses?new=1", "en"},
		{"import clients", "open_page", "/clients?import=1", "en"},
		{"Kunden importieren", "open_page", "/clients?import=1", "de"},
		{"zaimportuj produkty", "open_page", "/products?import=1", "pl"},
	}
	for _, tc := range tests {
		t.Run(tc.message, func(t *testing.T) {
			in, ok := parseClientCommand(tc.message)
			if !ok || in.action != tc.action || in.lang != tc.lang {
				t.Fatalf("parsed %+v %v", in, ok)
			}
			got, ok := clientCommand(owner, tc.message, false)
			if !ok || got.Text == "" {
				t.Fatalf("no answer: %+v", got)
			}
			if tc.value == "pl" { // not an interface language: said so, no button
				if len(got.Actions) != 0 || !strings.Contains(got.Text, "Svenska") {
					t.Fatalf("%+v", got)
				}
				return
			}
			if len(got.Actions) != 1 || got.Actions[0].ID != tc.action || got.Actions[0].Label == "" {
				t.Fatalf("%+v", got.Actions)
			}
			if a := got.Actions[0]; a.Value != tc.value && a.Href != tc.value && tc.value != "" {
				t.Fatalf("value %q href %q, want %q", a.Value, a.Href, tc.value)
			}
		})
	}
}

// Questions, data requests and anything with a word outside a command go to the model or the guide, never to a button.
func TestOnlyWholeShortCommandsAreRecognised(t *testing.T) {
	for _, message := range []string{
		"How do I switch the language to German?",
		"Wie ändere ich die Sprache?",
		"Comment changer la langue ?",
		"Come si cambia la lingua?",
		"Hoe verander ik de taal?",
		"Hur byter jag språk?",
		"Jak změním jazyk?",
		"jak zmienić język?",
		"Write the reminder in German",
		"answer in German",
		"odpowiadaj po niemiecku",
		"change the client's language to German",
		"German",
		"invoices pls",
		"create an invoice for Acme for 500 CHF",
		"show overdue invoices for Hana",
		"Which invoices are overdue?",
		"open invoice 2026/IN/020",
		"switch invoices to German",
		"dark",
		"what is the dark mode for",
	} {
		if in, ok := parseClientCommand(message); ok {
			t.Errorf("%q recognised as %+v", message, in)
		}
	}
}

func TestPageHrefIsTheAllowlist(t *testing.T) {
	member := store.Session{Role: "member", Scopes: []string{"read:invoices"}}
	tests := []struct {
		sess  store.Session
		path  string
		query string
		want  string // "" = refused
	}{
		{owner, "/invoices", "status=overdue&kind=invoice", "/invoices?kind=invoice&status=overdue"},
		{owner, "/invoices", "id=inv_1", "/invoices?id=inv_1"},
		{owner, "/invoices", "redirect=https://evil.test", ""},
		{owner, "/invoices", "q=" + strings.Repeat("x", 201), ""},
		{owner, "/nowhere", "", ""},
		{owner, "https://evil.test", "", ""},
		{member, "/invoices", "status=paid", "/invoices?status=paid"},
		{member, "/invoices", "compose=new", ""}, // a form needs write
		{member, "/clients", "", ""},
		{member, "/settings/approvals", "", ""},
		{owner, "/settings/approvals", "", "/settings/approvals"},
		{member, "/account", "", "/account"},
	}
	for _, tc := range tests {
		query, _ := url.ParseQuery(tc.query)
		got, ok := pageHref(tc.sess, tc.path, query)
		if got != tc.want || ok != (tc.want != "") {
			t.Errorf("%s?%s: %q %v, want %q", tc.path, tc.query, got, ok, tc.want)
		}
	}
	// With the planner live, creating is left to it (it may propose the record); interface commands stay buttons.
	if _, ok := clientCommand(owner, "Dodaj klienta", true); ok {
		t.Error("a create request skipped the live planner")
	}
	if _, ok := clientCommand(owner, "Zmień język na niemiecki", true); !ok {
		t.Error("a language switch waited for the model")
	}
	// A member without access to clients gets no button for them; the model answers instead.
	if _, ok := clientCommand(member, "open clients", false); ok {
		t.Error("a page the member may not open was offered")
	}
}

// Without an AI model (or consent), a short command still gets its button.
func TestShortCommandWorksWithoutTheModel(t *testing.T) {
	_, mux, _, _ := fixture(t)
	w := chat(t, mux, "lang", "Zmień język na niemiecki")
	body := w.Body.String()
	if w.Code != 200 || !strings.Contains(body, `"id":"set_language"`) || !strings.Contains(body, `"value":"de"`) || !strings.Contains(body, "Ustawienia") {
		t.Fatalf("%d %s", w.Code, body)
	}
}

// A request the parser leaves alone reaches the model's client_action step; what it returns is checked again.
func TestModelChosenClientActionIsValidated(t *testing.T) {
	tests := []struct {
		reply, want string // want: the action's JSON fragment; "" = no action
	}{
		{`{"action":"open_page","page":"/invoices","query":"id=inv_20","label":"Open 2026/IN/020","language":"","theme":"","answer":"Opens the invoice."}`, `"href":"/invoices?id=inv_20"`},
		{`{"action":"open_page","page":"/invoices","query":"next=https://evil.test","label":"Open","language":"","theme":"","answer":"Opens it."}`, ""},
		{`{"action":"open_page","page":"/admin","query":"","label":"Open","language":"","theme":"","answer":"Opens it."}`, ""},
		{`{"action":"set_language","page":"","query":"","label":"Deutsch","language":"de","theme":"","answer":"Switches to German."}`, `"id":"set_language"`},
		{`{"action":"set_theme","page":"","query":"","label":"Dark","language":"","theme":"dark","answer":"Dark theme."}`, `"value":"dark"`},
		{`{"action":"none","page":"","query":"","label":"","language":"","theme":"","answer":"Use Settings → Account."}`, ""},
	}
	for i, tc := range tests {
		s, mux, p, _ := modelFixture(t)
		s.SetAPI((&apiCalls{}).handler(hanaInvoices))
		p.scope = func(r ProviderRequest) (ProviderReply, error) {
			zero := int64(0)
			if !strings.Contains(r.Instructions, "Use client_action") {
				t.Error("the classifier is not told about client actions")
			}
			return ProviderReply{Text: `{"in_scope":true,"reason":"ui","operation":"client_action","read_file":false,"file_names":[],"language":"en"}`, Tokens: &zero}, nil
		}
		var step ProviderRequest
		p.answer = func(_ context.Context, r ProviderRequest) (ProviderReply, error) {
			one := int64(1)
			step = r
			return ProviderReply{Text: tc.reply, Tokens: &one}, nil
		}
		w := chat(t, mux, "ui"+string(rune('a'+i)), "could you bring up that invoice 2026/IN/020 for me")
		body := w.Body.String()
		if w.Code != 200 || step.Schema == nil || step.Schema.Name != "heidi_client_action" {
			t.Fatalf("%d %s", w.Code, body)
		}
		var answer string
		_ = json.Unmarshal([]byte(tc.reply), &struct{ Answer *string }{&answer})
		if !strings.Contains(body, answer) || (tc.want == "") == strings.Contains(body, `"type":"actions"`) || (tc.want != "" && !strings.Contains(body, tc.want)) {
			t.Fatalf("%s:\n%s", tc.reply, body)
		}
	}
}
