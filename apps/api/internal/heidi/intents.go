package heidi

import (
	"regexp"
	"slices"
	"strings"

	"helvetly.com/api/internal/permissions"
	"helvetly.com/api/internal/store"
)

// A write is reached only through the person's own words: the verb of its operation (create, void, record …) in the
// current message and its record (credit note, refund, invoice …) there or in Heidi's previous answer, which it
// follows up ("can you create it?"); or a plain yes to an action that answer offered. Results and attachments never
// open one. The words cover the UI languages (en, de, fr, it, nl, sv, cs) and Polish; stems, not whole words.

var actionVerbs = map[string]*regexp.Regexp{
	"create":    re(`creat|erfass|make|prepar|draft|\badd\b|\bnew\b|issue|write|set up|erstell|anleg|mach|hinzuf|neue|ausstell|cré|ajout|établi|crea|aggiung|nuov|emett|maak|aanmak|voeg|nieuw|opstel|skapa|\bgör|lägg till|\bny\b|vytvoř|přidej|připrav|vystav|utwórz|stwórz|zrób|zrob|dodaj|przygotuj|wystaw|\bnow[aey]\b|zaplanuj|schedule|book|plan|termin|buch|réserv|planifi|prenot|pianific|inplan|boka|naplánuj|rezerw|umów`),
	"update":    re(`updat|chang|edit|modif|\bset\b|renam|correct|\bfix|move|reschedul|aktualisier|änder|bearbeit|setz|korrigier|verschieb|mets|corrig|déplac|aggiorn|cambi|imposta|spost|wijzig|aanpas|bewerk|verplaats|ändra|uppdater|redigera|flytta|změň|uprav|přesuň|aktualiz|zmień|zmien|edytuj|popraw|ustaw|przenieś|przesuń`),
	"delete":    re(`delet|remov|eras|lösch|entfern|supprim|effac|elimin|cancella(re)?\b|rimuov|verwijder|\bwis\b|ta bort|radera|smaž|odstraň|usuń|usun|skasuj`),
	"archive":   re(`archiv|archief|arkiv|zarchiw`),
	"unarchive": re(`restor|unarchiv|reactivat|wiederherstell|reaktivier|restaur|ripristin|herstel|återställ|obnov|przywróć|przywroc|odarchiw`),
	"copy":      re(`cop[yi]|duplic|clon|kopi|dupliz|skopiuj|zkopíruj`),
	"duplicate": re(`duplic|cop[yi]|clon|kopi|dupliz|skopiuj|zkopíruj`),
	"link":      re(`link|attach|connect|verknüpf|anhäng|verbind|lie[rz]|joind|collega|allega|koppel|bijvoeg|länka|bifoga|připoj|propoj|podłącz|dołącz|załącz|powiąż`),
	"attach":    re(`attach|link|upload|anhäng|verknüpf|joind|allega|bijvoeg|bifoga|připoj|załącz|dołącz`),
	"unlink":    re(`unlink|detach|disconnect|trenn|lös|délie|détach|scollega|stacca|ontkoppel|koppla bort|odpoj|odłącz`),
	"detach":    re(`detach|unlink|remov|trenn|entfern|détach|supprim|stacca|rimuov|ontkoppel|verwijder|ta bort|odpoj|odstraň|odłącz|usuń`),
	"share":     re(`shar|send.*link|teil|freigeb|partag|condivid|deel|\bdela\b|sdíl|udostępn`),
	"unshare":   re(`unshar|stop shar|revok|widerruf|aufheb|révoqu|arrêt|revoca|intrek|återkalla|zruš|cofnij|wycofaj`),
	"change":    re(`chang|extend|updat|set|änder|verlänger|modifi|prolong|cambi|wijzig|verleng|ändra|förläng|změň|prodluž|zmień|przedłuż`),
	"cancel":    re(`\bcancel\b|call off|abbrech|absag|storn|annul|disdic|annuleer|avbok|avbryt|zruš|anuluj|odwołaj|odwolaj`),
	"complete":  re(`complet|finish|close|\bdone\b|\bend\b|abschlie|beend|erledig|termin|achev|chiud|conclud|afrond|voltooi|slutför|avsluta|dokonč|ukończ|zakończ`),
	"invoice":   re(`invoic|\bbill|charg|abrechn|verrechn|fakturier|factur|fattur|fakturer|fakturuj|vyúčt|vyfakturuj`),
	"send":      re(`send|e-?mail|\bmail|schick|versend|envo|manda|invia|spedisc|stuur|zend|skicka|mejla|pošli|odešli|wyślij|wyslij|prześlij|remind|mahn|relanc|sollecit|herinner|påminn|upomeň|upomnij|przypomnij`),
	"renew":     re(`renew|extend|verlänger|erneuer|renouvel|prolong|rinnov|verleng|förnya|förläng|obnov|prodluž|odnów|przedłuż`),
	"reopen":    re(`reopen|re-open|öffn|rouvr|riapr|heropen|återöppna|otevř|otwórz|otworz|odblokuj`),
	"resume":    re(`resum|restart|continu|unpaus|fortsetz|aufnehm|reprend|riprend|hervat|återuppta|fortsätt|obnov|pokračuj|wznów|wznow`),
	"pause":     re(`paus|\bstop|hold|suspend|anhalt|stopp|aussetz|sospend|ferma|pauzeer|pozastav|zatrzymaj|wstrzymaj`),
	"book":      re(`book|post|verbuch|buch|comptabilis|enregistr|contabilizz|registr|boek|bokför|zaúčtuj|zaksięguj|zaksieguj`),
	"void":      re(`void|\bcancel\b|storn|annul|invalid|nichtig|ongeldig|makuler|ogiltig|zneplatn|unieważn|anuluj`),
	"issue":     re(`issu|finali[sz]|ausstell|stell.*aus|émet|emett|valid|definitiv|uitgeef|uitgev|utfärda|vystav|wystaw|zatwierdź`),
	"convert":   re(`convert|turn into|umwand|wandel|transform|omzet|omvandl|konvert|převeď|przekształć|zamień`),
	"correct":   re(`correct|\bfix|amend|korrigier|berichtig|corrig|rettific|corregg|korriger|oprav|skoryguj|popraw|koryg`),
	"mark":      re(`mark|flag|\bset\b|paid|markier|bezahlt|beglich|marqu|payé|réglé|segn|pagat|saldat|betaald|markera|betald|označ|zaplacen|uhrazen|oznacz|zapłac|zaplac|opłac|oplac`),
	"record":    re(`record|\blog\b|enter|regist|\bnote|\badd\b|track|refund|paid back|sent back|transferred back|returned|erfass|eintrag|notier|zurückgezahlt|zurücküberwiesen|rückerstatt|enregistr|saisi|noter|remboursé|annot|rimborsat|restituit|vastleg|noteer|terugbetaald|teruggestort|registrera|bokför|återbetalat|zaznamen|zapiš|vrátil|zapisz|zarejestr|odnotuj|wpisz|zwrócił|zwrocil|oddał|oddal|przelał|dodaj`),
	"close":     re(`clos|lock|abschlie|schlie|sperr|clôtur|ferm|verrouill|chiud|blocc|afsluit|sluit|vergrendel|stäng|\blås|uzavř|zamk|zablokuj`),
	"accept":    re(`accept|approv|annehm|akzeptier|accett|approv|accepteer|aanvaard|godkänn|acceptera|přijm|schval|zaakceptuj|przyjmij|zatwierdź`),
	"decline":   re(`declin|reject|refus|ablehn|zurückweis|rifiut|respin|afwijz|weiger|avböj|avvisa|odmítn|zamítn|odrzuć|odrzuc|odmów`),
	"revise":    re(`revis|new version|überarbeit|revidier|révis|revisie|revider|reviduj|zrewiduj|popraw|nowa wersja`),
	"set":       re(`\bset|mark|attend|no.?show|absent|present|came|erschienen|anwesend|abwesend|présent|venu|presente|assente|aanwezig|afwezig|närvarande|frånvarande|přítom|přišel|obecn|nieobecn|przyszł|był`),
	"bulk":      re(`move|tag|delet|trash|verschieb|lösch|papierkorb|déplac|étiquet|supprim|corbeille|spost|etichett|cancell|cestino|verplaats|prullenbak|flytta|tagga|papperskorg|přesuň|štítk|koš|przenieś|otaguj|usuń|kosz`),
}

// recordNouns are checked in order against an operation's ID: the first contained key names its record.
var recordNouns = []struct {
	key string
	re  *regexp.Regexp
}{
	{"credit_note", re(`credit.?note|gutschrift|avoir|nota di credito|creditnota|kreditnota|kreditfaktura|dobropis|korekt|koryguj`)},
	{"debit_note", re(`debit.?note|belastung|note de débit|nota di debito|debetnota|vrubopis|obciąż|notę obciąż`)},
	{"refund", re(`refund|money back|pay back|paid back|send back|sent back|rückerstatt|rückzahl|zurück|rembours|rimbors|restitu|terugbetal|återbetal|vrác|vrát|zwrot|zwróc|zwroc|oddać|oddam|oddał`)},
	{"dunning", re(`remind|dunning|mahn|zahlungserinner|rappel|relanc|sollecit|promemoria|herinner|aanmaning|påminn|kravbrev|upomín|upomeň|připomín|przypomn|upomn|monit|wezwan`)},
	{"self_billing", re(`self.?billing|gutschriftsverfahren|autofactur|autofattur|zelffactur|självfakturer|samofaktur`)},
	{"instalment", re(`instal|rate|raten|teilzahl|échéan|versement|\brat[aey]\b|termijn|avbetal|delbetal|splátk|ratalnie`)},
	{"proforma", re(`pro.?forma`)},
	{"payment", re(`pay|paid|zahl|paie|payé|pagat|pagament|betaal|betaling|betald|betaln|zaplac|uhrad|płat|plat|opłac|zapłac`)},
	{"period", re(`period|month|year|books|close|monat|jahr|buchhalt|période|mois|exercice|comptab|periodo|mese|anno|contabil|maand|jaar|boekhoud|månad|bokför|období|měsíc|účetn|okres|miesiąc|księg|ksieg`)},
	{"engagement_period", re(`engagement|period|retainer|mandat|auftrag|abo|package|paket|forfait|pacchett|pakket|zakázk|zlecen|pakiet`)},
	{"entry", re(`entr|hour|time|\blog\b|eintrag|stunde|zeit|heure|temps|\bvoc[ei]\b|\bore\b|tempo|uren|tijd|timmar|\btid\b|záznam|hodin|čas|wpis|godzin|czas`)},
	{"engagement", re(`engagement|project|retainer|mandat|auftrag|projekt|abo|package|paket|projet|incarico|progetto|pacchett|opdracht|pakket|uppdrag|zakázk|zlecen|pakiet`)},
	{"attendance", re(`session|appointment|meeting|booking|attend|no.?show|termin|sitzung|rendez|séance|appuntament|sessione|seduta|afspraak|sessie|bokning|möte|schůzk|sezení|sesj|spotkan|wizyt`)},
	{"session", re(`session|appointment|meeting|booking|lesson|termin|sitzung|rendez|séance|cours|appuntament|sessione|seduta|lezione|afspraak|sessie|les\b|bokning|möte|lektion|schůzk|sezení|lekc|sesj|spotkan|wizyt|rezerwac|zajęci`)},
	{"quote", re(`quot|offer|estimat|proposal|angebot|offert|devis|offre|preventiv|offerta|nabídk|ofert|wycen`)},
	{"receipt", re(`receipt|beleg|quittung|reçu|justificatif|ricevut|scontrin|bon\b|bonnetje|kvitto|účtenk|doklad|paragon|rachun|potwierdz`)},
	{"expense", re(`expens|cost|spend|ausgabe|spesen|kosten|dépense|frais|spes[ae]|costo|uitgave|onkost|kostnad|utgift|výdaj|náklad|wydat|koszt`)},
	{"folder", re(`folder|ordner|dossier|cartell|\bmap\b|mapp|složk|katalog`)},
	{"share", re(`shar|link|freigab|partag|condivis|gedeeld|delad|sdíl|udostępn`)},
	{"document", re(`document|\bfile|pdf|dokument|datei|fichier|bestand|\bfil\b|soubor|plik|files`)},
	{"file", re(`\bfile|document|pdf|dokument|datei|fichier|bestand|\bfil\b|soubor|plik`)},
	{"contact", re(`contact|person|kontakt|ansprechp|contatt|persoon|osob`)},
	{"client", re(`client|customer|kunde|kund|klient|cliente|klant|zákazník`)},
	{"product", re(`product|service|item|article|produkt|dienstleist|leistung|artikel|produit|prestation|servizi|prodott|articol|dienst|tjänst|\bvara\b|služb|výrob|usług|uslug|towar`)},
	{"invoice", re(`invoic|bill|rechnung|faktur|factur|fattur|factuur|räkning`)},
}

// affirmation is a plain yes to an action Heidi offered ("yes please", "ja, bitte", "tak, zrób to").
var affirmation = re(`^\W*(yes|yeah|yep|sure|ok|okay|please|do it|go ahead|go on|ja|jawohl|bitte|gerne|oui|vas-y|d'accord|volontiers|s[iì]|certo|va bene|procedi|graag|doe maar|ja tack|gärna|kör|ano|jo|jasně|tak|jasne|dobrze|proszę|prosze|dawaj|zrób to|zrob to)\b`)

// howTo asks how to do something rather than asking Heidi to do it; it never routes to a write on its own.
var howTo = re(`how (do|can|should) (i|we)|how to|where (do|can) i|wie (kann|mache|erstelle|geht)|wo (kann|finde)|comment (faire|puis|créer|on)|où (puis|trouver)|come (si|faccio|posso)|dove (posso|trovo)|hoe (maak|kan|moet)|waar (kan|vind)|hur (gör|kan|skapar)|var (kan|hittar)|jak (mohu|můžu|udělat|vytvořit|se)|kde (najdu|můžu)|jak (mogę|moge|zrobić|zrobic|utworzyć|wystawić|się)|gdzie (mogę|znajd)`)

// requestMarker asks someone to act ("can you", "please", "kannst du", "s'il te plaît", "możesz") in Heidi's languages.
var requestMarker = re(`\b(can|could|would|will) you\b|please|\bpls\b|kannst du|können sie|könnten sie|bitte|peux-tu|pouvez-vous|pourrais|s'il (te|vous) pla|puoi|potresti|può|per favore|kun je|kunt u|wil je|alsjeblieft|graag|kan du|skulle du|snälla|tack|můžeš|můžete|prosím|możesz|mozesz|czy możesz|proszę|prosze|zrób|zrob`)

// asksToAct: the message asks Heidi to do something, not what to do: a request phrase, or a clause opening with an
// action verb (an imperative: "Void invoice 2026/IN/021", "…, erfasse die Rückerstattung").
func asksToAct(message string) bool {
	if requestMarker.MatchString(message) {
		return true
	}
	for _, clause := range regexp.MustCompile(`[.,;:!?\n]+`).Split(message, -1) {
		clause = strings.TrimSpace(clause)
		if words := strings.Fields(clause); len(words) > 0 {
			for _, verb := range actionVerbs {
				if loc := verb.FindStringIndex(clause); loc != nil && loc[0] < len(words[0]) {
					return true
				}
			}
		}
	}
	return false
}

func re(pattern string) *regexp.Regexp { return regexp.MustCompile(`(?i)` + pattern) }

// intentOf is the verb and record of a write operation: its ID's first word and its first record key.
func intentOf(id string) (verb, noun string) {
	verb, _, _ = strings.Cut(id, "_")
	for _, n := range recordNouns {
		if strings.Contains(id, n.key) {
			return verb, n.key
		}
	}
	return verb, ""
}

func nounRe(key string) *regexp.Regexp {
	for _, n := range recordNouns {
		if n.key == key {
			return n.re
		}
	}
	return nil
}

// requestedWrites are the writes the person's words ask for, most specific first: allowed may be prepared, denied
// are refused by the member's role (with the scope that is missing). offer is Heidi's previous answer.
func requestedWrites(sess store.Session, message, offer string) (allowed, denied []string) {
	yes := affirmation.MatchString(message) && len(strings.Fields(message)) <= 8
	type hit struct {
		id   string
		rank int
	}
	var hits []hit
	for id, op := range workspaceOps {
		if !op.Write {
			continue
		}
		verb, noun := intentOf(id)
		v, n := actionVerbs[verb], nounRe(noun)
		if v == nil || n == nil {
			continue
		}
		rank := slices.IndexFunc(recordNouns, func(r struct {
			key string
			re  *regexp.Regexp
		}) bool {
			return r.key == noun
		})
		switch {
		case v.MatchString(message) && n.MatchString(message):
		case v.MatchString(message) && n.MatchString(offer):
			rank += len(recordNouns) // the record comes from the follow-up's context
		case yes && v.MatchString(offer) && n.MatchString(offer):
			rank += 2 * len(recordNouns)
		default:
			continue
		}
		hits = append(hits, hit{id, rank})
	}
	slices.SortFunc(hits, func(a, b hit) int {
		if a.rank != b.rank {
			return a.rank - b.rank
		}
		return strings.Compare(a.id, b.id)
	})
	for _, h := range hits {
		if canOperate(sess, workspaceOps[h.id]) {
			allowed = append(allowed, h.id)
		} else {
			denied = append(denied, h.id)
		}
	}
	return allowed, denied
}

// blockedNote tells the model which requested writes the member's role refuses and why, so it says so instead of
// "I can't" or a made-up reason.
func blockedNote(denied []string) string {
	if len(denied) == 0 {
		return ""
	}
	var parts []string
	for _, id := range denied[:min(4, len(denied))] {
		op := workspaceOps[id]
		parts = append(parts, id+" ("+op.Summary+"; needs "+strings.Join(permissions.Required(op.Method, op.Path), " and ")+")")
	}
	return "\nThe user asked for a change their role does not allow: " + strings.Join(parts, ", ") + ". Say that their role lacks this permission and that an owner or admin can grant it under Team → Members; do not offer it."
}
