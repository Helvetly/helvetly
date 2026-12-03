// Client actions: what Heidi offers to do in the browser itself, with no API write: switch the interface language or
// theme, show or hide the sidebar, open a page, a record, a filtered list, a new record's form or an import. The reply
// carries the action; the platform shows it as a button and runs it only when the person clicks it, through the same
// code as the menu that does it by hand (the language menu, the theme menu, the sidebar, links). ui_actions.json is
// the allowlist both sides check: the pages and the query keys each page reads.
package heidi

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"unicode"

	"golang.org/x/text/runes"
	"golang.org/x/text/transform"
	"golang.org/x/text/unicode/norm"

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

// settingsPages is the order "Settings" opens in, as the platform's SETTINGS_PAGES: the first one the person may read.
var settingsPages = []string{"/settings/workspace", "/account"}

// fold lowercases and drops accents, so "Übersicht", "ubersicht" and "uebersicht"-less typing all match; ł and ß too.
func fold(s string) string {
	t := transform.Chain(norm.NFD, runes.Remove(runes.In(unicode.Mn)), norm.NFC)
	out, _, err := transform.String(t, strings.ToLower(s))
	if err != nil {
		out = strings.ToLower(s)
	}
	return strings.NewReplacer("ł", "l", "ß", "ss", "ø", "o", "æ", "ae", "œ", "oe").Replace(out)
}

// requestLanguages are the languages a command may be written in: the interface's seven and Polish.
var requestLanguages = []string{"en", "de", "fr", "it", "nl", "sv", "cs", "pl"}

// vocabulary: kind → value → language → words. A word of five letters or more also matches as a prefix (faktur →
// fakturu, fakturor); shorter ones match whole. Accents are folded.
var vocabulary = map[string]map[string]map[string]string{
	"lang": {
		"de": {"en": "german deutsch", "de": "deutsch", "fr": "allemand", "it": "tedesco tedesca", "nl": "duits", "sv": "tyska tysk", "cs": "nemcin nemeck", "pl": "niemieck niemiec"},
		"en": {"en": "english", "de": "englisch", "fr": "anglais", "it": "inglese", "nl": "engels", "sv": "engelska", "cs": "anglictin anglick", "pl": "angielsk"},
		"fr": {"en": "french francais", "de": "franzosisch", "fr": "francais", "it": "francese", "nl": "frans", "sv": "franska", "cs": "francouz", "pl": "francusk"},
		"it": {"en": "italian italiano", "de": "italienisch", "fr": "italien", "it": "italiano", "nl": "italiaans", "sv": "italienska", "cs": "italstin italsk", "pl": "wlosk"},
		"nl": {"en": "dutch nederlands", "de": "niederlandisch hollandisch", "fr": "neerlandais", "it": "olandese", "nl": "nederlands", "sv": "nederlandska hollandska", "cs": "nizozem", "pl": "holendersk niderlandzk"},
		"sv": {"en": "swedish svenska", "de": "schwedisch", "fr": "suedois", "it": "svedese", "nl": "zweeds", "sv": "svenska", "cs": "svedstin svedsk", "pl": "szwedzk"},
		"cs": {"en": "czech cestina", "de": "tschechisch", "fr": "tcheque", "it": "ceco ceca", "nl": "tsjechisch", "sv": "tjeckiska", "cs": "cestin cesky ceska cesk", "pl": "czesk"},
		// Not an interface language: the answer says which ones are.
		"pl": {"en": "polish polski", "de": "polnisch", "fr": "polonais", "it": "polacco", "nl": "pools", "sv": "polska", "cs": "polstin", "pl": "polsk polsku"},
	},
	"theme": {
		"dark":   {"en": "dark darkmode night", "de": "dunkel dunkle dunklen dunkles dunkelmodus nacht nachtmodus", "fr": "sombre nuit", "it": "scuro scura notte", "nl": "donker donkere", "sv": "mork morkt morka", "cs": "tmavy tmava tmave tmavou", "pl": "ciemny ciemna ciemne ciemnego"},
		"light":  {"en": "light lightmode bright", "de": "hell helle hellen heller helles", "fr": "clair claire", "it": "chiaro chiara", "nl": "licht lichte", "sv": "ljus ljust ljusa", "cs": "svetly svetla svetle svetlou", "pl": "jasny jasna jasne jasnego"},
		"system": {"en": "system auto automatic", "de": "system automatisch", "fr": "systeme automatique", "it": "sistema automatico automatica", "nl": "systeem automatisch", "sv": "system automatisk", "cs": "system systemu systemovy automaticky", "pl": "systemowy systemowa automatyczny"},
	},
	"page": {
		"/":                   {"en": "dashboard home", "de": "dashboard ubersicht startseite", "fr": "tableau bord accueil", "it": "cruscotto panoramica dashboard", "nl": "dashboard overzicht", "sv": "dashboard oversikt startsida", "cs": "prehled nastenka dashboard", "pl": "pulpit dashboard"},
		"/invoices":           {"en": "invoice", "de": "rechnung", "fr": "factur", "it": "fattur", "nl": "factuur factur", "sv": "faktur", "cs": "faktur", "pl": "faktur"},
		"/quotes":             {"en": "quote", "de": "offert angebot", "fr": "devis", "it": "preventiv offert", "nl": "offert", "sv": "offert", "cs": "nabidk", "pl": "ofert"},
		"/clients":            {"en": "client customer", "de": "kunde kunden klient", "fr": "client", "it": "client", "nl": "klant", "sv": "kund kunder kunden klient", "cs": "klient zakaznik", "pl": "klient"},
		"/engagements":        {"en": "engagement retainer", "de": "mandat auftrag auftrage", "fr": "mandat engagement", "it": "mandat incaric", "nl": "opdracht", "sv": "uppdrag", "cs": "zakazk", "pl": "zlecen"},
		"/expenses":           {"en": "expense receipt", "de": "ausgabe spesen beleg quittung", "fr": "depense recu", "it": "spese spesa ricevut", "nl": "uitgave onkost", "sv": "utgift kvitto kvitton", "cs": "vydaj naklad uctenk", "pl": "wydat paragon"},
		"/products":           {"en": "product service", "de": "produkt leistung dienstleistung", "fr": "produit prestation", "it": "prodott serviz", "nl": "product dienst", "sv": "produkt tjanst", "cs": "produkt sluzb", "pl": "produkt uslug"},
		"/documents":          {"en": "document file files", "de": "dokument datei", "fr": "document fichier", "it": "document file", "nl": "document bestand", "sv": "dokument filer", "cs": "dokument soubor", "pl": "dokument plik pliki"},
		"/scheduling":         {"en": "schedul calendar session appointment", "de": "kalender termin sitzung", "fr": "calendrier agenda rendez seance", "it": "calendario agenda appuntament sedut", "nl": "agenda planning afspraak sessie", "sv": "kalender schema bokning", "cs": "kalendar rozvrh schuzk", "pl": "kalendarz terminarz wizyt spotkan"},
		"/books":              {"en": "books bookkeeping accounting", "de": "buchhaltung", "fr": "comptabilit", "it": "contabilit", "nl": "boekhouding", "sv": "bokforing", "cs": "ucetnictv", "pl": "ksiegowosc ksiegi"},
		"/books/vat-return":   {"en": "vat", "de": "mwst mehrwertsteuer", "fr": "tva", "it": "iva", "nl": "btw", "sv": "moms momsdeklaration", "cs": "dph", "pl": "vat"},
		"/books/ledger":       {"en": "ledger", "de": "hauptbuch saldenliste", "fr": "grand-livre livre", "it": "mastro", "nl": "grootboek", "sv": "huvudbok", "cs": "hlavni", "pl": "glowna"},
		"/members":            {"en": "member team", "de": "mitglied team", "fr": "membre equipe", "it": "membri membro team", "nl": "leden team", "sv": "medlem team", "cs": "clen clenove tym", "pl": "czlonk zespol"},
		"/employees":          {"en": "employee staff", "de": "mitarbeit angestellt personal", "fr": "employe salarie personnel", "it": "dipendent personale", "nl": "medewerker werknemer personeel", "sv": "anstalld personal", "cs": "zamestnan", "pl": "pracownik pracownic"},
		"/employees/payroll":  {"en": "payroll", "de": "lohn lohnlauf lohnabrechnung gehalt", "fr": "paie salaire", "it": "stipendi buste", "nl": "salaris loonadministratie", "sv": "lonelista loner", "cs": "mzdy mzda", "pl": "wynagrodz"},
		"/notifications":      {"en": "notification", "de": "benachrichtigung mitteilung", "fr": "notification", "it": "notifich", "nl": "melding", "sv": "avisering notis notiser", "cs": "upozorneni oznameni", "pl": "powiadom"},
		"settings":            {"en": "settings setting preferences", "de": "einstellung", "fr": "parametre reglage", "it": "impostazion", "nl": "instelling", "sv": "installning", "cs": "nastaveni", "pl": "ustawien"},
		"/account":            {"en": "account profile", "de": "konto profil", "fr": "compte profil", "it": "account profilo", "nl": "account profiel", "sv": "konto profil", "cs": "ucet profil", "pl": "konto profil"},
		"/settings/company":   {"en": "company", "de": "firma unternehmen", "fr": "entreprise societe", "it": "azienda societa", "nl": "bedrijf", "sv": "foretag", "cs": "firma spolecnost", "pl": "firma firmy"},
		"/settings/workspace": {"en": "workspace", "de": "arbeitsbereich", "fr": "espace", "it": "workspace", "nl": "werkruimte", "sv": "arbetsyta", "cs": "workspace", "pl": "obszar"},
		"/settings/documents": {"en": "numbering", "de": "nummerierung nummernkreis", "fr": "numerotation", "it": "numerazione", "nl": "nummering", "sv": "numrering", "cs": "cislovani", "pl": "numeracj"},
		"/settings/billing":   {"en": "billing subscription plan plans", "de": "abo abonnement", "fr": "abonnement", "it": "abbonament", "nl": "abonnement", "sv": "abonnemang prenumeration", "cs": "predplatn", "pl": "subskrypcj abonament"},
		"/settings/audit-log": {"en": "audit", "de": "audit protokoll", "fr": "audit journal", "it": "audit registro", "nl": "audit logboek", "sv": "audit granskningslogg", "cs": "audit", "pl": "audyt audytu"},
		"/settings/approvals": {"en": "approval", "de": "freigabe genehmigung", "fr": "approbation", "it": "approvazion", "nl": "goedkeuring", "sv": "godkannande", "cs": "schvalovani", "pl": "zatwierdz akceptacj"},
		"/developers":         {"en": "api mcp developer", "de": "api mcp entwickler", "fr": "api mcp developpeur", "it": "api mcp sviluppator", "nl": "api mcp ontwikkelaar", "sv": "api mcp utvecklare", "cs": "api mcp vyvojar", "pl": "api mcp deweloper programist"},
	},
	"status": {
		"overdue": {"en": "overdue late", "de": "uberfallig", "fr": "retard", "it": "scadut", "nl": "achterstallig verlopen", "sv": "forfalln", "cs": "splatnost", "pl": "przeterminowan zaleg"},
		"open":    {"en": "unpaid outstanding open", "de": "offen unbezahlt ausstehend", "fr": "impaye ouvert", "it": "insolut aperte aperta", "nl": "onbetaald openstaand open", "sv": "obetald oppna", "cs": "nezaplacen neuhrazen otevren", "pl": "niezaplacon nieoplacon otwart"},
		"paid":    {"en": "paid", "de": "bezahlt", "fr": "paye payee payees payes", "it": "pagat", "nl": "betaald", "sv": "betald", "cs": "zaplacen uhrazen", "pl": "zaplacon oplacon"},
		"draft":   {"en": "draft drafts", "de": "entwurf entwurfe", "fr": "brouillon", "it": "bozza bozze", "nl": "concept", "sv": "utkast", "cs": "koncept", "pl": "szkic robocz"},
	},
	"verb": {
		"open":   {"en": "open show go goto take display view see list bring navigate", "de": "offne oeffne zeig zeige gehe geh bring anzeigen", "fr": "ouvre ouvrir montre affiche afficher va aller voir", "it": "apri aprire mostra mostrami vai visualizza vedere", "nl": "open toon ga laat zien bekijk", "sv": "oppna visa ga", "cs": "otevri ukaz zobraz jdi prejdi", "pl": "otworz pokaz przejdz idz wyswietl"},
		"new":    {"en": "new create add start make upload", "de": "neu neue neuer neues neuen erstelle erstellen erfasse erfassen lege anlegen hochladen lade hoch", "fr": "nouveau nouvelle nouvel cree creer creez ajoute ajouter televerser", "it": "nuovo nuova crea creare aggiungi carica caricare", "nl": "nieuw nieuwe maak aanmaken voeg toe upload uploaden", "sv": "ny nytt nya skapa lagg ladda upp", "cs": "novy nova nove novou vytvor pridej zaloz nahraj nahrat", "pl": "nowy nowa nowe nowego nowej utworz dodaj wystaw zaloz stworz przeslij wgraj"},
		"import": {"en": "import", "de": "importiere importieren", "fr": "importer importe", "it": "importa importare", "nl": "importeer importeren", "sv": "importera", "cs": "importuj importovat", "pl": "importuj zaimportuj"},
		"switch": {"en": "switch change set use make put turn enable activate", "de": "wechsle wechseln andere andern stelle stell umstellen verwende schalte aktiviere", "fr": "passe passer change changer mets mettre utilise active activer", "it": "passa passare cambia cambiare imposta usa attiva", "nl": "schakel wissel verander zet gebruik activeer", "sv": "byt andra vaxla stall anvand aktivera sla", "cs": "prepni zmen nastav pouzij zapni", "pl": "przelacz zmien ustaw uzyj wlacz"},
		"toggle": {"en": "hide show collapse expand toggle close open minimize", "de": "ausblenden einblenden verstecke verstecken zeige zeig klappe schliesse offne", "fr": "masque masquer affiche afficher replie replier deplie ferme ouvre", "it": "nascondi mostra chiudi apri comprimi espandi", "nl": "verberg toon klap sluit open", "sv": "dolj visa fall stang oppna", "cs": "skryj zobraz sbal rozbal zavri otevri", "pl": "ukryj pokaz zwin rozwin zamknij otworz"},
		"want":   {"en": "want like would need", "de": "will mochte moechte brauche", "fr": "veux voudrais", "it": "voglio vorrei", "nl": "wil", "sv": "vill", "cs": "chci", "pl": "chce chcialbym chcialabym"},
		"not":    {"en": "not", "de": "nicht", "fr": "pas", "it": "non", "nl": "niet", "sv": "inte", "cs": "ne", "pl": "nie"},
	},
	"noun": {
		"language": {"en": "language interface app ui", "de": "sprache oberflache app", "fr": "langue interface", "it": "lingua interfaccia", "nl": "taal interface", "sv": "sprak granssnitt", "cs": "jazyk rozhrani", "pl": "jezyk interfejs aplikacj"},
		"theme":    {"en": "mode theme appearance", "de": "modus design thema ansicht darstellung", "fr": "mode theme apparence affichage", "it": "tema modalita aspetto", "nl": "modus thema weergave", "sv": "lage tema utseende", "cs": "rezim motiv vzhled", "pl": "tryb motyw wyglad"},
		"sidebar":  {"en": "sidebar", "de": "seitenleiste", "fr": "laterale", "it": "laterale", "nl": "zijbalk", "sv": "sidofalt sidopanel", "cs": "postranni", "pl": "boczny boczne pasek"},
	},
	// Words a short command carries besides its meaning.
	"fill": {"": {
		"en": "please pls me my the a an to in on into for i would like can you could now heidi hey all return log", "de": "bitte mir mich die der das den dem ein eine einen auf in zu zur zum nach ich kannst du sie jetzt mal alle meine meinen um abrechnung",
		"fr": "s il te plait vous svp moi me le la les l un une en au aux a je peux tu maintenant mes mon ma des du de d decompte declaration grand",
		"it": "per favore mi me il lo la i gli le un una in a al alla puoi ora adesso miei mie mio mia delle dei degli di rendiconto dichiarazione libro",
		"nl": "alsjeblieft aub graag mij me de het een naar in ik kun kan je nu mijn alle op aangifte",
		"sv": "snalla tack mig till pa i en ett jag kan du nu mina min alla deklaration",
		"cs": "prosim mi me mne na do v ve muzes ted moje moji vsechny priznani kniha",
		"pl": "prosze mi mnie na do w po mozesz teraz moje wszystkie deklaracja deklaracje",
	}},
}

type vocabEntry struct{ word, kind, value, lang string }

var vocabIndex = func() []vocabEntry {
	var out []vocabEntry
	for kind, values := range vocabulary {
		for value, langs := range values {
			for lang, words := range langs {
				for _, w := range strings.Fields(words) {
					out = append(out, vocabEntry{w, kind, value, lang})
				}
			}
		}
	}
	return out
}()

func lookupWord(token string) []vocabEntry {
	var out []vocabEntry
	for _, e := range vocabIndex {
		if token == e.word || (e.kind != "fill" && e.kind != "verb" && len(e.word) >= 5 && strings.HasPrefix(token, e.word)) {
			out = append(out, e)
		}
	}
	return out
}

// clientIntent is a short command recognised without a model: every word known, one meaning.
type clientIntent struct {
	action string // set_language, set_theme, toggle_sidebar, open_page
	value  string // the language, theme or page path
	verb   string // open, new or import, for open_page
	status string // an invoice list filter
	lang   string // the language it was written in
}

// parseClientCommand recognises a whole short command; a question or anything with an unknown word is left to the model.
func parseClientCommand(message string) (clientIntent, bool) {
	// Digits stay in their word: a record number is never a command word.
	tokens := strings.FieldsFunc(fold(message), func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) })
	if len(tokens) == 0 || len(tokens) > 10 {
		return clientIntent{}, false
	}
	// Page and language names are borrowed across languages (MWST, Deutsch): the other words decide, when there are any.
	votes, borrowed := map[string]int{}, map[string]int{}
	found := map[string][]string{} // kind/value groups seen: "lang", "theme", "page", "status", "verb:open"…
	for i, token := range tokens {
		entries := lookupWord(token)
		if len(entries) == 0 {
			return clientIntent{}, false
		}
		langs, names := map[string]bool{}, true
		for _, e := range entries {
			langs[e.lang] = true
			names = names && (e.kind == "page" || e.kind == "lang")
			key := e.kind
			if e.kind == "verb" || e.kind == "noun" {
				key += ":" + e.value
			}
			// "open"/"öppna" first is the verb ("open invoices"); later it describes the list ("show open invoices").
			if e.kind == "status" && i == 0 && slices.ContainsFunc(entries, func(o vocabEntry) bool { return o.kind == "verb" && o.value == "open" }) {
				continue
			}
			if e.kind == "verb" && e.value == "open" && i > 0 && slices.ContainsFunc(entries, func(o vocabEntry) bool { return o.kind == "status" }) {
				continue
			}
			if e.kind != "fill" && e.kind != "verb" && e.kind != "noun" && !slices.Contains(found[key], e.value) {
				found[key] = append(found[key], e.value)
			} else if _, ok := found[key]; !ok {
				found[key] = nil
			}
		}
		for lang := range langs {
			if names {
				borrowed[lang]++
			} else {
				votes[lang]++
			}
		}
	}
	in := clientIntent{lang: "en"}
	if len(votes) == 0 {
		votes = borrowed
	}
	for _, lang := range requestLanguages {
		if votes[lang] > votes[in.lang] {
			in.lang = lang
		}
	}
	has := func(key string) bool { _, ok := found[key]; return ok }
	one := func(key string) (string, bool) {
		if len(found[key]) == 1 {
			return found[key][0], true
		}
		return "", false
	}
	targets := 0
	for _, key := range []string{"lang", "theme", "page", "noun:sidebar"} {
		if has(key) {
			targets++
		}
	}
	if targets != 1 {
		return clientIntent{}, false
	}
	switch {
	case has("lang"):
		value, ok := one("lang")
		if !ok || has("status") || !(has("verb:switch") || has("noun:language") || has("verb:want")) {
			return clientIntent{}, false
		}
		in.action, in.value = "set_language", value
	case has("theme"):
		value, ok := one("theme")
		if !ok || has("status") || !(has("verb:switch") || has("noun:theme") || strings.Contains(fold(message), "mode") || strings.Contains(fold(message), "modus")) {
			return clientIntent{}, false
		}
		in.action, in.value = "set_theme", value
	case has("noun:sidebar"):
		if has("status") || !has("verb:toggle") {
			return clientIntent{}, false
		}
		in.action = "toggle_sidebar"
	default:
		page, ok := one("page")
		if !ok {
			return clientIntent{}, false
		}
		in.action, in.value = "open_page", page
		switch {
		case has("verb:import"):
			in.verb = "import"
		case has("verb:new"):
			in.verb = "new"
		case has("verb:open"):
			in.verb = "open"
		default:
			return clientIntent{}, false
		}
		if has("status") {
			status, ok := one("status")
			if !ok || page != "/invoices" || in.verb != "open" {
				return clientIntent{}, false
			}
			if status == "paid" && has("verb:not") {
				status = "open"
			}
			in.status = status
		}
	}
	return in, true
}

// importPages and newForms are where an import or a new record's form opens.
var (
	importPages = []string{"/invoices", "/quotes", "/clients", "/engagements", "/expenses", "/products"}
	newForms    = map[string]string{"/invoices": "/invoices/new", "/quotes": "/quotes?new=1", "/clients": "/clients?new=1", "/engagements": "/engagements?new=1", "/expenses": "/expenses?new=1", "/products": "/products?new=1"}
)

// clientCommand answers a recognised short command with its action, in the language it was written in. With the
// planner live, "add a client" is left to it: it may propose the record itself, or choose the form.
func clientCommand(sess store.Session, message string, planner bool) (turn, bool) {
	in, ok := parseClientCommand(message)
	if !ok || (planner && (in.verb == "new" || in.verb == "import")) {
		return turn{}, false
	}
	text := clientTexts[in.lang]
	switch in.action {
	case "set_language":
		if in.value == "pl" {
			return turn{Text: text.polish}, true
		}
		name := languageNames[in.value]
		return turn{Text: fmt.Sprintf(text.language, name), Actions: []Action{{ID: "set_language", Value: in.value, Label: name}}}, true
	case "set_theme":
		name := themeNames[in.lang][in.value]
		return turn{Text: fmt.Sprintf(text.theme, name), Actions: []Action{{ID: "set_theme", Value: in.value, Label: name}}}, true
	case "toggle_sidebar":
		return turn{Text: text.sidebar, Actions: []Action{{ID: "toggle_sidebar", Label: text.sidebarLabel}}}, true
	}
	path, query := in.value, url.Values{}
	if path == "settings" {
		for _, p := range settingsPages {
			if _, ok := pageHref(sess, p, url.Values{}); ok {
				path = p
				break
			}
		}
	}
	label := pageNames[path][in.lang]
	if label == "" {
		return turn{}, false
	}
	format := text.open
	switch in.verb {
	case "new":
		form, ok := newForms[path]
		if !ok {
			return turn{}, false
		}
		u, _ := url.Parse(form)
		path, query, label, format = u.Path, u.Query(), newNames[in.value][in.lang], text.newForm
	case "import":
		if !slices.Contains(importPages, path) {
			return turn{}, false
		}
		query.Set("import", "1")
		format = text.importOn
	}
	if in.status != "" {
		query.Set("status", in.status)
		label += " · " + statusNames[in.lang][in.status]
	}
	href, ok := pageHref(sess, path, query)
	if !ok {
		return turn{}, false // a page this member may not open: the model or the guide answers instead
	}
	return turn{Text: fmt.Sprintf(format, label), Actions: []Action{{ID: "open_page", Href: href, Label: label}}}, true
}

// languageNames are the interface languages' own names, as the language menu shows them.
var languageNames = map[string]string{"en": "English", "de": "Deutsch", "fr": "Français", "it": "Italiano", "nl": "Nederlands", "cs": "Čeština", "sv": "Svenska"}

var themeNames = map[string]map[string]string{
	"en": {"light": "Light", "dark": "Dark", "system": "System"},
	"de": {"light": "Hell", "dark": "Dunkel", "system": "System"},
	"fr": {"light": "Clair", "dark": "Sombre", "system": "Système"},
	"it": {"light": "Chiaro", "dark": "Scuro", "system": "Sistema"},
	"nl": {"light": "Licht", "dark": "Donker", "system": "Systeem"},
	"sv": {"light": "Ljust", "dark": "Mörkt", "system": "System"},
	"cs": {"light": "Světlý", "dark": "Tmavý", "system": "Systém"},
	"pl": {"light": "Jasny", "dark": "Ciemny", "system": "Systemowy"},
}

var statusNames = map[string]map[string]string{
	"en": {"overdue": "Overdue", "open": "Open", "paid": "Paid", "draft": "Draft"},
	"de": {"overdue": "Überfällig", "open": "Offen", "paid": "Bezahlt", "draft": "Entwurf"},
	"fr": {"overdue": "En retard", "open": "Ouvertes", "paid": "Payées", "draft": "Brouillons"},
	"it": {"overdue": "Scadute", "open": "Aperte", "paid": "Pagate", "draft": "Bozze"},
	"nl": {"overdue": "Achterstallig", "open": "Open", "paid": "Betaald", "draft": "Concept"},
	"sv": {"overdue": "Förfallna", "open": "Öppna", "paid": "Betalda", "draft": "Utkast"},
	"cs": {"overdue": "Po splatnosti", "open": "Otevřené", "paid": "Zaplacené", "draft": "Koncepty"},
	"pl": {"overdue": "Przeterminowane", "open": "Otwarte", "paid": "Zapłacone", "draft": "Szkice"},
}

// pageNames label a page's button in the command's language.
var pageNames = map[string]map[string]string{
	"/":                   {"en": "Dashboard", "de": "Dashboard", "fr": "Tableau de bord", "it": "Dashboard", "nl": "Dashboard", "sv": "Översikt", "cs": "Přehled", "pl": "Pulpit"},
	"/invoices":           {"en": "Invoices", "de": "Rechnungen", "fr": "Factures", "it": "Fatture", "nl": "Facturen", "sv": "Fakturor", "cs": "Faktury", "pl": "Faktury"},
	"/quotes":             {"en": "Quotes", "de": "Offerten", "fr": "Devis", "it": "Preventivi", "nl": "Offertes", "sv": "Offerter", "cs": "Nabídky", "pl": "Oferty"},
	"/clients":            {"en": "Clients", "de": "Kunden", "fr": "Clients", "it": "Clienti", "nl": "Klanten", "sv": "Kunder", "cs": "Klienti", "pl": "Klienci"},
	"/engagements":        {"en": "Engagements", "de": "Mandate", "fr": "Mandats", "it": "Incarichi", "nl": "Opdrachten", "sv": "Uppdrag", "cs": "Zakázky", "pl": "Zlecenia"},
	"/expenses":           {"en": "Expenses", "de": "Ausgaben", "fr": "Dépenses", "it": "Spese", "nl": "Uitgaven", "sv": "Utgifter", "cs": "Výdaje", "pl": "Wydatki"},
	"/products":           {"en": "Products & services", "de": "Produkte & Leistungen", "fr": "Produits et services", "it": "Prodotti e servizi", "nl": "Producten en diensten", "sv": "Produkter och tjänster", "cs": "Produkty a služby", "pl": "Produkty i usługi"},
	"/documents":          {"en": "Documents", "de": "Dokumente", "fr": "Documents", "it": "Documenti", "nl": "Documenten", "sv": "Dokument", "cs": "Dokumenty", "pl": "Dokumenty"},
	"/scheduling":         {"en": "Scheduling", "de": "Termine", "fr": "Agenda", "it": "Agenda", "nl": "Agenda", "sv": "Bokningar", "cs": "Rezervace", "pl": "Kalendarz"},
	"/books":              {"en": "Books", "de": "Buchhaltung", "fr": "Comptabilité", "it": "Contabilità", "nl": "Boekhouding", "sv": "Bokföring", "cs": "Účetnictví", "pl": "Księgowość"},
	"/books/vat-return":   {"en": "VAT return", "de": "MWST-Abrechnung", "fr": "Décompte TVA", "it": "Rendiconto IVA", "nl": "Btw-aangifte", "sv": "Momsdeklaration", "cs": "Přiznání DPH", "pl": "Deklaracja VAT"},
	"/books/ledger":       {"en": "Ledger", "de": "Hauptbuch", "fr": "Grand livre", "it": "Libro mastro", "nl": "Grootboek", "sv": "Huvudbok", "cs": "Hlavní kniha", "pl": "Księga główna"},
	"/members":            {"en": "Members", "de": "Mitglieder", "fr": "Membres", "it": "Membri", "nl": "Leden", "sv": "Medlemmar", "cs": "Členové", "pl": "Członkowie"},
	"/employees":          {"en": "Employees", "de": "Mitarbeitende", "fr": "Employés", "it": "Dipendenti", "nl": "Medewerkers", "sv": "Anställda", "cs": "Zaměstnanci", "pl": "Pracownicy"},
	"/employees/payroll":  {"en": "Payroll", "de": "Lohnlauf", "fr": "Paie", "it": "Buste paga", "nl": "Salarisadministratie", "sv": "Lönelista", "cs": "Mzdy", "pl": "Wynagrodzenia"},
	"/notifications":      {"en": "Notifications", "de": "Benachrichtigungen", "fr": "Notifications", "it": "Notifiche", "nl": "Meldingen", "sv": "Aviseringar", "cs": "Upozornění", "pl": "Powiadomienia"},
	"/account":            {"en": "Account settings", "de": "Kontoeinstellungen", "fr": "Paramètres du compte", "it": "Impostazioni account", "nl": "Accountinstellingen", "sv": "Kontoinställningar", "cs": "Nastavení účtu", "pl": "Ustawienia konta"},
	"/settings/workspace": {"en": "Workspace settings", "de": "Arbeitsbereich", "fr": "Espace de travail", "it": "Impostazioni workspace", "nl": "Werkruimte", "sv": "Arbetsyta", "cs": "Nastavení workspace", "pl": "Ustawienia obszaru roboczego"},
	"/settings/company":   {"en": "Company settings", "de": "Firma", "fr": "Entreprise", "it": "Azienda", "nl": "Bedrijf", "sv": "Företag", "cs": "Firma", "pl": "Firma"},
	"/settings/documents": {"en": "Document settings", "de": "Dokumenteinstellungen", "fr": "Paramètres des documents", "it": "Impostazioni documenti", "nl": "Documentinstellingen", "sv": "Dokumentinställningar", "cs": "Nastavení dokladů", "pl": "Ustawienia dokumentów"},
	"/settings/billing":   {"en": "Billing", "de": "Abo & Rechnungen", "fr": "Abonnement", "it": "Abbonamento", "nl": "Abonnement", "sv": "Abonnemang", "cs": "Předplatné", "pl": "Subskrypcja"},
	"/settings/audit-log": {"en": "Audit log", "de": "Audit-Protokoll", "fr": "Journal d'audit", "it": "Registro attività", "nl": "Auditlogboek", "sv": "Granskningslogg", "cs": "Auditní protokol", "pl": "Dziennik audytu"},
	"/settings/approvals": {"en": "Approvals", "de": "Freigaben", "fr": "Approbations", "it": "Approvazioni", "nl": "Goedkeuringen", "sv": "Godkännanden", "cs": "Schvalování", "pl": "Zatwierdzenia"},
	"/developers":         {"en": "API & MCP", "de": "API & MCP", "fr": "API et MCP", "it": "API e MCP", "nl": "API en MCP", "sv": "API och MCP", "cs": "API a MCP", "pl": "API i MCP"},
}

// newNames label a new record's form.
var newNames = map[string]map[string]string{
	"/invoices":    {"en": "New invoice", "de": "Neue Rechnung", "fr": "Nouvelle facture", "it": "Nuova fattura", "nl": "Nieuwe factuur", "sv": "Ny faktura", "cs": "Nová faktura", "pl": "Nowa faktura"},
	"/quotes":      {"en": "New quote", "de": "Neue Offerte", "fr": "Nouveau devis", "it": "Nuovo preventivo", "nl": "Nieuwe offerte", "sv": "Ny offert", "cs": "Nová nabídka", "pl": "Nowa oferta"},
	"/clients":     {"en": "New client", "de": "Neuer Kunde", "fr": "Nouveau client", "it": "Nuovo cliente", "nl": "Nieuwe klant", "sv": "Ny kund", "cs": "Nový klient", "pl": "Nowy klient"},
	"/engagements": {"en": "New engagement", "de": "Neues Mandat", "fr": "Nouveau mandat", "it": "Nuovo incarico", "nl": "Nieuwe opdracht", "sv": "Nytt uppdrag", "cs": "Nová zakázka", "pl": "Nowe zlecenie"},
	"/expenses":    {"en": "New expense", "de": "Neue Ausgabe", "fr": "Nouvelle dépense", "it": "Nuova spesa", "nl": "Nieuwe uitgave", "sv": "Ny utgift", "cs": "Nový výdaj", "pl": "Nowy wydatek"},
	"/products":    {"en": "New product", "de": "Neues Produkt", "fr": "Nouveau produit", "it": "Nuovo prodotto", "nl": "Nieuw product", "sv": "Ny produkt", "cs": "Nový produkt", "pl": "Nowy produkt"},
}

type clientText struct{ language, polish, theme, sidebar, sidebarLabel, open, newForm, importOn string }

// clientTexts are the answers to a recognised command; each names the button and the way to do it by hand.
var clientTexts = map[string]clientText{
	"en": {
		language: "Switch Helvetly to **%s** with the button below; the page reloads in it. By hand: click your name at the bottom left → **Settings** → **Account** → **Language** → **Change**.",
		polish:   "Helvetly's interface is available in English, Deutsch, Français, Italiano, Nederlands, Čeština and Svenska. Polish isn't one of them yet, but write to me in Polish and I answer in Polish.",
		theme:    "Switch to the **%s** theme with the button below. By hand: press `D`, or click your name at the bottom left → **Theme**.",
		sidebar:  "Show or hide the sidebar with the button below. By hand: press ⌘B (Ctrl+B on Windows and Linux).", sidebarLabel: "Show or hide the sidebar",
		open:     "Open **%s** with the button below.",
		newForm:  "The button below opens the **%s** form. Nothing is saved until you save it.",
		importOn: "The button below opens the import on **%s**: choose your files, check the rows the AI read, then choose **Import**. Nothing is created before that.",
	},
	"de": {
		language: "Mit der Schaltfläche unten stellen Sie Helvetly auf **%s** um; die Seite lädt neu. Von Hand: unten links auf Ihren Namen klicken → **Einstellungen** → **Konto** → **Sprache** → **Ändern**.",
		polish:   "Helvetly gibt es auf English, Deutsch, Français, Italiano, Nederlands, Čeština und Svenska. Polnisch ist noch nicht dabei, aber schreiben Sie mir auf Polnisch, dann antworte ich auf Polnisch.",
		theme:    "Mit der Schaltfläche unten wechseln Sie zum Design **%s**. Von Hand: Taste `D` drücken oder unten links auf Ihren Namen klicken → **Design**.",
		sidebar:  "Mit der Schaltfläche unten blenden Sie die Seitenleiste ein oder aus. Von Hand: ⌘B (Ctrl+B unter Windows und Linux).", sidebarLabel: "Seitenleiste ein- oder ausblenden",
		open:     "Mit der Schaltfläche unten öffnen Sie **%s**.",
		newForm:  "Die Schaltfläche unten öffnet das Formular **%s**. Gespeichert wird erst, wenn Sie speichern.",
		importOn: "Die Schaltfläche unten öffnet den Import unter **%s**: Dateien wählen, die von der KI gelesenen Zeilen prüfen, dann **Importieren**. Vorher wird nichts angelegt.",
	},
	"fr": {
		language: "Le bouton ci-dessous passe Helvetly en **%s** ; la page se recharge. À la main : cliquez sur votre nom en bas à gauche → **Paramètres** → **Compte** → **Langue** → **Modifier**.",
		polish:   "L'interface de Helvetly existe en English, Deutsch, Français, Italiano, Nederlands, Čeština et Svenska. Le polonais n'en fait pas encore partie, mais écrivez-moi en polonais et je vous réponds en polonais.",
		theme:    "Le bouton ci-dessous passe au thème **%s**. À la main : touche `D`, ou cliquez sur votre nom en bas à gauche → **Thème**.",
		sidebar:  "Le bouton ci-dessous affiche ou masque la barre latérale. À la main : ⌘B (Ctrl+B sous Windows et Linux).", sidebarLabel: "Afficher ou masquer la barre latérale",
		open:     "Ouvrez **%s** avec le bouton ci-dessous.",
		newForm:  "Le bouton ci-dessous ouvre le formulaire **%s**. Rien n'est enregistré avant que vous enregistriez.",
		importOn: "Le bouton ci-dessous ouvre l'import dans **%s** : choisissez vos fichiers, vérifiez les lignes lues par l'IA, puis choisissez **Importer**. Rien n'est créé avant.",
	},
	"it": {
		language: "Con il pulsante qui sotto passi Helvetly in **%s**; la pagina si ricarica. A mano: clicca sul tuo nome in basso a sinistra → **Impostazioni** → **Account** → **Lingua** → **Cambia**.",
		polish:   "L'interfaccia di Helvetly è disponibile in English, Deutsch, Français, Italiano, Nederlands, Čeština e Svenska. Il polacco non c'è ancora, ma scrivimi in polacco e ti rispondo in polacco.",
		theme:    "Con il pulsante qui sotto passi al tema **%s**. A mano: premi `D`, oppure clicca sul tuo nome in basso a sinistra → **Tema**.",
		sidebar:  "Con il pulsante qui sotto mostri o nascondi la barra laterale. A mano: ⌘B (Ctrl+B su Windows e Linux).", sidebarLabel: "Mostra o nascondi la barra laterale",
		open:     "Apri **%s** con il pulsante qui sotto.",
		newForm:  "Il pulsante qui sotto apre il modulo **%s**. Nulla viene salvato finché non salvi.",
		importOn: "Il pulsante qui sotto apre l'importazione in **%s**: scegli i file, controlla le righe lette dall'IA, poi scegli **Importa**. Prima non viene creato nulla.",
	},
	"nl": {
		language: "Met de knop hieronder zet je Helvetly in het **%s**; de pagina laadt opnieuw. Met de hand: klik linksonder op je naam → **Instellingen** → **Account** → **Taal** → **Wijzigen**.",
		polish:   "Helvetly is er in English, Deutsch, Français, Italiano, Nederlands, Čeština en Svenska. Pools hoort er nog niet bij, maar schrijf me in het Pools en ik antwoord in het Pools.",
		theme:    "Met de knop hieronder schakel je naar het thema **%s**. Met de hand: druk op `D`, of klik linksonder op je naam → **Thema**.",
		sidebar:  "Met de knop hieronder toon of verberg je de zijbalk. Met de hand: ⌘B (Ctrl+B op Windows en Linux).", sidebarLabel: "Zijbalk tonen of verbergen",
		open:     "Open **%s** met de knop hieronder.",
		newForm:  "De knop hieronder opent het formulier **%s**. Er wordt niets opgeslagen tot je opslaat.",
		importOn: "De knop hieronder opent de import bij **%s**: kies je bestanden, controleer de rijen die de AI las en kies **Importeren**. Daarvoor wordt niets aangemaakt.",
	},
	"sv": {
		language: "Med knappen nedan byter du Helvetly till **%s**; sidan laddas om. För hand: klicka på ditt namn längst ned till vänster → **Inställningar** → **Konto** → **Språk** → **Ändra**.",
		polish:   "Helvetly finns på English, Deutsch, Français, Italiano, Nederlands, Čeština och Svenska. Polska finns inte än, men skriv till mig på polska så svarar jag på polska.",
		theme:    "Med knappen nedan byter du till temat **%s**. För hand: tryck `D`, eller klicka på ditt namn längst ned till vänster → **Tema**.",
		sidebar:  "Med knappen nedan visar eller döljer du sidofältet. För hand: ⌘B (Ctrl+B i Windows och Linux).", sidebarLabel: "Visa eller dölj sidofältet",
		open:     "Öppna **%s** med knappen nedan.",
		newForm:  "Knappen nedan öppnar formuläret **%s**. Inget sparas förrän du sparar.",
		importOn: "Knappen nedan öppnar importen under **%s**: välj filerna, kontrollera raderna som AI:n läste och välj **Importera**. Inget skapas innan dess.",
	},
	"cs": {
		language: "Tlačítkem níže přepnete Helvetly do jazyka **%s**; stránka se znovu načte. Ručně: klikněte vlevo dole na své jméno → **Nastavení** → **Účet** → **Jazyk** → **Změnit**.",
		polish:   "Rozhraní Helvetly je v jazycích English, Deutsch, Français, Italiano, Nederlands, Čeština a Svenska. Polština mezi nimi zatím není, ale napište mi polsky a odpovím polsky.",
		theme:    "Tlačítkem níže přepnete na motiv **%s**. Ručně: stiskněte `D`, nebo klikněte vlevo dole na své jméno → **Motiv**.",
		sidebar:  "Tlačítkem níže zobrazíte nebo skryjete postranní panel. Ručně: ⌘B (Ctrl+B ve Windows a Linuxu).", sidebarLabel: "Zobrazit nebo skrýt postranní panel",
		open:     "Otevřete **%s** tlačítkem níže.",
		newForm:  "Tlačítko níže otevře formulář **%s**. Nic se neuloží, dokud neuložíte.",
		importOn: "Tlačítko níže otevře import v sekci **%s**: vyberte soubory, zkontrolujte řádky, které AI přečetla, a zvolte **Importovat**. Předtím se nic nevytvoří.",
	},
	"pl": {
		language: "Przyciskiem poniżej przełączysz Helvetly na **%s**; strona się przeładuje. Ręcznie: kliknij swoje imię w lewym dolnym rogu → **Ustawienia** → **Konto** → **Język** → **Zmień**.",
		polish:   "Interfejs Helvetly jest dostępny w językach: English, Deutsch, Français, Italiano, Nederlands, Čeština i Svenska. Polskiego jeszcze nie ma, ale pisz do mnie po polsku, a odpowiem po polsku.",
		theme:    "Przyciskiem poniżej przełączysz motyw na **%s**. Ręcznie: naciśnij `D` albo kliknij swoje imię w lewym dolnym rogu → **Motyw**.",
		sidebar:  "Przyciskiem poniżej pokażesz lub ukryjesz pasek boczny. Ręcznie: ⌘B (Ctrl+B w Windows i Linuksie).", sidebarLabel: "Pokaż lub ukryj pasek boczny",
		open:     "Otwórz **%s** przyciskiem poniżej.",
		newForm:  "Przycisk poniżej otwiera formularz **%s**. Nic się nie zapisze, dopóki nie zapiszesz.",
		importOn: "Przycisk poniżej otwiera import w sekcji **%s**: wybierz pliki, sprawdź wiersze odczytane przez AI i wybierz **Importuj**. Wcześniej nic nie powstaje.",
	},
}

// clientActionStep lets the model choose one client action for a request the short-command parser did not settle,
// with the lookups already made (a record number's ID). Whatever it returns is checked against the same allowlist.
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
