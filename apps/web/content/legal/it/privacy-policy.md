# Informativa sulla privacy

## 1. Chi siamo

Helvetly («Helvetly», «noi») gestisce il sito helvetly.com, la documentazione docs.helvetly.com,
la piattaforma Helvetly e il portale clienti. Contatto per la protezione dei dati:
[support@helvetly.com](mailto:support@helvetly.com).

Helvetly è un servizio per imprese. Non è rivolto ai minori.

## 2. Due ruoli

- **Titolare del trattamento** per i dati delle persone che usano Helvetly: dati di account e accesso,
  fatturazione dei piani Helvetly, dati di sicurezza, feedback e richieste di assistenza, nonché il sito.
- **Responsabile del trattamento** per i dati aziendali che i nostri clienti conservano nei propri
  spazi di lavoro: clienti e contatti (comprese le persone che accedono al portale clienti del cliente),
  fatture, spese, documenti, richieste di firma e firmatari, incarichi, importazioni IA, conversazioni
  con Heidi e dati del personale e dei salari dei dipendenti. Il cliente è titolare di questi dati;
  li trattiamo solo su sue istruzioni, in base al nostro [accordo sul trattamento dei dati](dpa.md).
  Se sei cliente, contatto, firmatario o dipendente di un nostro cliente, rivolgiti a lui per i tuoi dati.

**Dati dei dipendenti e dei salari.** Un cliente con piano Business può conservare in Helvetly dati
del personale e dei salari: identità (nome, numero dipendente), contatti, dati del rapporto di lavoro
(posizione, reparto, tipo di contratto, date, termine di disdetta, orario, luogo e paese di lavoro,
paese di residenza e di assicurazione sociale, status di frontaliere), condizioni retributive e cifre
salariali che inserisce o importa, numeri di assicurazione sociale (come il numero AVS svizzero),
identificativi fiscali, coordinate bancarie, assoggettamento e cantone per l’imposta alla fonte e
documenti caricati per un dipendente (come contratti, conteggi paga o permessi). Helvetly non calcola
retribuzioni, imposte o contributi, non conserva dati sulla salute o sulle assenze e non ha campi per
altre categorie particolari di dati; i documenti caricati dal cliente possono contenerne, sotto la sua
responsabilità. Helvetly non recupera i dati dei dipendenti e dei salari per le richieste a OpenAI. Questi dati non
sono disponibili tramite MCP o token API personali. Spetta al cliente, in qualità di titolare del
trattamento, determinare la base giuridica applicabile (ad esempio ai sensi degli art. 6(1)(b) e (c)
e 88 GDPR, della nLPD, dell’art. 328b del Codice delle obbligazioni svizzero o degli art. 50e–50g LAVS
per il numero AVS); l’[accordo sul trattamento dei dati](dpa.md) descrive i dettagli.

## 3. Cosa trattiamo come titolare, perché e su quale base

| Dati                                                                                                                                                                                                                                         | Finalità                                            | Base (GDPR)                                                                       | Conservazione                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Indirizzo email, nome, immagine del profilo (da Google, se usato, o foto caricata), identità di accesso, passkey (solo chiavi pubbliche), impostazioni a due fattori (segreto cifrato con AES-GCM; codici di recupero memorizzati come hash) | Creare e proteggere l’account, consentire l’accesso | Contratto (art. 6(1)(b))                                                          | Fino all’eliminazione dell’account; poi i dati di accesso vengono eliminati e il profilo anonimizzato (email sostituita, nome e foto rimossi) |
| Sessioni: browser, sistema operativo, indirizzo IP, ora di accesso, ultima attività                                                                                                                                                          | Mostrare e terminare le sessioni attive, sicurezza  | Legittimo interesse alla sicurezza (art. 6(1)(f))                                 | Fino alla fine o scadenza della sessione (30 giorni per impostazione predefinita); le sessioni scadute vengono rimosse                        |
| Codici di accesso monouso e tentativi a due fattori falliti                                                                                                                                                                                  | Prevenire l’appropriazione dell’account             | Legittimo interesse (art. 6(1)(f))                                                | Codici: validi per pochi minuti, rimossi dopo 24 ore; tentativi falliti: fino al successivo accesso riuscito                                  |
| Token API personali: nome, ambiti, primi caratteri, creazione e ultimo utilizzo (il token stesso solo come hash SHA-256)                                                                                                                     | Consentire di collegare i propri strumenti          | Contratto                                                                         | Fino alla revoca o scadenza del token; rifiutati dopo la chiusura dell’account                                                                |
| Email del titolare dello spazio di lavoro, nome dello spazio, indirizzo di fatturazione e numero fiscale inseriti al pagamento, piano, posti e stato del pagamento (i dati della carta restano con Stripe)                                   | Fatturare i piani Helvetly                          | Contratto; obbligo legale di conservazione dei documenti contabili (art. 6(1)(c)) | 10 anni per i documenti contabili (art. 958f del Codice delle obbligazioni svizzero)                                                          |
| Chi ha iniziato una prova gratuita, come impronte unidirezionali dell’account, della sua email e dell’impronta della carta (mai la carta)                                                                                                    | Offrire una sola prova a ogni cliente               | Legittimo interesse a prevenire abusi delle prove (art. 6(1)(f))                  | 24 mesi dall’inizio della prova, poi eliminati                                                                                                |
| Feedback e segnalazioni di problemi: descrizione, pagina in cui ti trovavi, fino a cinque screenshot, account e spazio di lavoro                                                                                                             | Risponderti e migliorare Helvetly                   | Legittimo interesse (art. 6(1)(f))                                                | 2 anni dalla chiusura della segnalazione; le segnalazioni vengono inviate anche alla casella email del nostro team                            |
| Email che ti inviamo: codici di accesso, inviti, avvisi, allarmi di sicurezza, riepiloghi                                                                                                                                                    | Gestire il servizio                                 | Contratto                                                                         | Per il periodo in cui il fornitore email conserva i log di consegna                                                                           |
| Log degli errori (percorso, errore, ora) e log del nostro fornitore di hosting (che possono contenere indirizzi IP)                                                                                                                          | Gestire e proteggere il servizio                    | Legittimo interesse                                                               | 30 giorni. L’applicazione non scrive un registro degli accessi; registra gli errori senza i token degli URL                                   |

Non vendiamo dati personali, non personalizziamo la pubblicità, non effettuiamo profilazione e non
prendiamo decisioni su di te con mezzi esclusivamente automatizzati (art. 21 nLPD, art. 22 GDPR).

**Misurazione pubblicitaria facoltativa.** Con il tuo consenso, Google Ads può collegare il clic su un annuncio alla creazione di un account Helvetly. Google riceve l’identificativo del clic, dati sul browser e sulla rete e un identificativo di conversione casuale. L’evento non contiene indirizzi e-mail o dati dello spazio di lavoro. Google utilizza cookie di attribuzione di prima parte (`_gcl_*`). Helvetly conserva la scelta per 180 giorni e l’indicatore di registrazione per un massimo di dieci minuti. Puoi rifiutare o revocare il consenso alla voce «Misurazione pubblicitaria» a piè di pagina (art. 6, par. 1, lett. a RGPD).

Se consenti anche la misurazione del primo pagamento del tuo abbonamento, Helvetly associa al tuo nuovo spazio di lavoro un identificativo casuale del consenso di questo browser per un massimo di 90 giorni. Dopo la conferma del pagamento da parte di Stripe, il browser può inviare a Google un identificativo di conversione casuale distinto. L’importo e i dati di pagamento rimangono presso Helvetly e il suo prestatore di servizi di pagamento.

**Statistiche di visita senza cookie.** Il sito usa anche Ahrefs Web Analytics (Ahrefs Pte. Ltd., Singapore) per contare le visite e capire quali pagine e ricerche portano visitatori. Non imposta cookie e non salva nulla nel browser. Ahrefs riceve l’indirizzo della pagina, la pagina di provenienza, browser, tipo di dispositivo e lingua, e l’indirizzo IP, usato solo per ricavare il paese e non conservato (legittimo interesse, art. 6(1)(f); trasferimento in base alle clausole contrattuali standard). Bloccare gli script nel browser lo disattiva.

**Cookie e archiviazione nel browser.** Il sito (www.helvetly.com) usa Google Analytics 4 per contare
le visite e capire quali pagine e canali portano visitatori; imposta i cookie Google `_ga` (fino a
2 anni) e invia a Google visualizzazioni di pagina e dati del dispositivo. Google usa l’indirizzo IP
solo per ricavare una posizione approssimativa e non lo conserva (legittimo interesse, art. 6(1)(f)).
Bloccare cookie o script nel browser disattiva questa funzione. La documentazione non imposta cookie
e non usa analisi, pubblicità o tracciamento. La piattaforma (app.helvetly.com) usa Google Analytics 4
allo stesso modo, ma invia solo l’indirizzo di ogni pagina senza query o frammento, mai ciò che
inserisci o i dati dello spazio di lavoro. Dopo l’accesso aggiunge uno pseudonimo del tuo account e dello
spazio di lavoro (un’impronta con chiave che Google non può ricondurre a te) e il tuo ruolo. Gli pseudonimi permettono di contare le visite da più dispositivi come una sola persona. La piattaforma invia anche il piano dello spazio di lavoro, se disponibile, compreso lo stato di prova. Il portale clienti non carica strumenti di analisi.
A parte la misurazione pubblicitaria facoltativa e i cookie Google `_ga`, piattaforma e portale impostano solo i cookie strettamente necessari
per l’accesso:

| Nome                      | Impostato da    | Finalità                                                | Durata                                   |
| ------------------------- | --------------- | ------------------------------------------------------- | ---------------------------------------- |
| `helvetly_session`        | Piattaforma     | Mantiene l’accesso                                      | Fino alla disconnessione o per 30 giorni |
| `helvetly_login`          | Piattaforma     | Protegge l’accesso con Google mentre è in corso         | 10 minuti                                |
| `helvetly_portal_session` | Portale clienti | Mantiene l’accesso del cliente di un cliente al portale | Fino alla disconnessione o alla scadenza |

La piattaforma conserva inoltre preferenze di visualizzazione nell’archiviazione locale del browser
(ad esempio barra laterale compressa, colonne delle tabelle, periodo della dashboard, avviso chiuso).
Non lasciano mai il browser. L’ambiente di prova API della documentazione conserva il token API che
incolli solo nell’archiviazione di sessione della scheda del browser.

## 4. Heidi, importazione IA e OpenAI

Approvi una sola volta il tuo utilizzo dell’IA in ogni spazio di lavoro. L’approvazione copre tutte
le funzioni IA di quello spazio; non vale per altri membri né in altri spazi. Se rifiuti o chiudi la
finestra di approvazione, non viene avviata alcuna azione IA. Helvetly registra la versione di questa
informativa che hai approvato: quando l’informativa cambia, le approvazioni precedenti non valgono
più e ogni membro approva una volta la nuova versione prima che i suoi contenuti vengano di nuovo
inviati. Puoi revocare l’approvazione in qualsiasi momento; da allora nulla di ciò che invii o
carichi in quello spazio viene trasmesso a OpenAI.

Heidi risponde a molte domande usando i dati dello spazio di lavoro senza servizi esterni. Per altre
domande, per l’**importazione IA**, che legge file caricati e propone record, per la lettura delle
ricevute, per il suggerimento del nome dello spazio e per l’**archiviazione automatica** dei
documenti che carichi, Helvetly usa l’API di OpenAI (OpenAI, USA) solo dopo la tua approvazione per
questo spazio. L’importazione IA, la lettura delle ricevute e l’archiviazione automatica sono
disponibili nei piani che includono l’importazione IA.

Cosa viene inviato:

- Heidi invia il messaggio che scrivi, fino a 20 messaggi precedenti della conversazione (che possono
  contenere cifre mostrate da Heidi) e i file allegati a quel messaggio. Viene inviato a OpenAI anche
  un breve controllo per stabilire se il messaggio riguarda Helvetly o l’attività.
- In base alla richiesta, Heidi invia anche risultati limitati dei dati dello spazio di lavoro a cui hai accesso (compresi dati aziendali e dei clienti), il contenuto del documento che le chiedi di leggere, gli identificativi della pagina e dei comandi disponibili e lo stile di risposta scelto.
- L’importazione IA invia il contenuto dei file selezionati, una parte alla volta; la lettura delle
  ricevute invia la ricevuta selezionata.
- Il suggerimento del nome dello spazio invia solo il nome dell’azienda inserito.
- **Archiviazione automatica:** dopo che carichi un file in Documents, Helvetly invia in background
  il nome e il tipo del file, l’inizio del suo testo (fino a circa 6000 byte) oppure, se non ha
  testo leggibile, il PDF o l’immagine stessi (fino a 4 MiB; un file più grande solo con il suo
  nome), insieme ai nomi di al massimo 200 cartelle dello spazio e di al massimo 50 tag in uso. Il
  modello propone tag e una cartella; puoi annullare il risultato.
- Prima di ogni richiesta lo stesso contenuto viene inviato anche al servizio di conteggio dei token
  di OpenAI, per verificarlo rispetto al budget IA dello spazio.

Helvetly non recupera i dati di Employees o Payroll, né i file conservati con un dipendente, per le
richieste IA, e le importazioni dei salari vengono lette senza IA. Se incolli tali dati in un
messaggio, li alleghi o li carichi in Documents invece che nella scheda del dipendente, vengono
inviati come qualsiasi altro contenuto: ti chiediamo di non farlo.

Chiediamo a OpenAI di non conservare richieste e risposte come stato applicativo memorizzato
(`store: false`). Ciò è distinto dalla conservazione propria di OpenAI: secondo le condizioni API di
OpenAI, i dati API possono essere conservati fino a 30 giorni per rilevare abusi e non vengono usati
per addestrare i modelli, a meno che il cliente dell’API acconsenta a condividerli con OpenAI.
Helvetly conserva i propri dati separatamente: le conversazioni con Heidi sono memorizzate in
Helvetly, per ora senza un termine di cancellazione fissato, fino all’eliminazione del tuo account
(in uno spazio eliminato restano memorizzate con gli altri dati); file importati, record e documenti
archiviati restano nello spazio come qualsiasi altro dato. Heidi è indicata come assistente IA; le sue
risposte, i record importati e le proposte di archiviazione possono essere errati e sono
suggerimenti da verificare.

Helvetly conta le consultazioni e le azioni completate per argomento per suggerirti domande nelle chat successive in questo spazio di lavoro. Nelle impostazioni dell’account puoi vedere e cancellare i conteggi e lo stile di risposta oppure disattivare la memoria. I conteggi restano in Helvetly.

## 5. Collegamenti con calendari e Zoom

Ogni membro può collegare, in Pianificazione, il proprio calendario Google, Microsoft 365 o Outlook, o il proprio
account Zoom. Ogni collegamento è facoltativo, viene creato solo da quel membro e può essere scollegato in qualsiasi
momento in Helvetly o nelle impostazioni dell’account del fornitore.

- **Google Calendar** chiede due autorizzazioni: `calendar.events`, per creare, modificare ed eliminare gli eventi
  delle sessioni Helvetly del membro e leggere gli eventi dei calendari che sceglie, mostrati come orari occupati; e
  `calendar.calendarlist.readonly`, per elencare i suoi calendari affinché li scelga. A Microsoft vengono chieste le
  autorizzazioni equivalenti. **Zoom** serve solo a creare, modificare ed eliminare le riunioni delle sessioni online
  nell’account Zoom del membro.
- Helvetly conserva, cifrati, i token di accesso e, per ogni evento importato, il suo orario e i dettagli (titolo,
  luogo, descrizione, link, il colore dell’evento e i suoi invitati: nomi, indirizzi e-mail e risposte). I dettagli
  sono visibili al membro che ha collegato il calendario e agli altri membri dell’area di lavoro solo se li condivide
  per quel calendario; gli altri vedono «Occupato». Gli indirizzi e-mail degli invitati sono confrontati solo con i
  clienti dell’area di lavoro, per mostrare con quale cliente è un evento; la corrispondenza non viene salvata.
- I dati servono solo a mostrare la disponibilità, evitare doppie prenotazioni e sincronizzare le sessioni con il
  calendario del membro. Non sono venduti, né usati per pubblicità, né comunicati a terzi salvo obbligo di legge, né
  inclusi nell’esportazione dell’area di lavoro, e non sono mai inviati a OpenAI, a Heidi o ad altri modelli di IA.
- Scollegando si eliminano i token e gli eventi importati. Gli eventi passati sono eliminati automaticamente. Lasciare
  o eliminare un’area di lavoro revoca il collegamento.

Helvetly's use and transfer to any other app of information received from Google APIs will adhere to the
[Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements. (L’uso e il trasferimento da parte di Helvetly delle informazioni ricevute
dalle API Google rispettano questa policy, compresi i requisiti di Limited Use.) I dati ricevuti dalle API di Google
Workspace non sono usati per sviluppare, migliorare o addestrare modelli di IA o di apprendimento automatico
generalizzati o non personalizzati.

## 6. Destinatari e trasferimenti all’estero

I servizi che trattano dati per noi sono elencati in [subprocessors.md](subprocessors.md). Alcuni si
trovano negli USA (Stripe, Google, OpenAI, Cloudflare). Comunichiamo dati all’estero solo nei casi
consentiti dagli art. 16–17 nLPD e dal capo V GDPR: verso paesi riconosciuti adeguati dal Consiglio
federale o dalla Commissione europea (per gli USA, aziende certificate ai sensi dei Data Privacy
Framework Svizzera–USA e UE–USA), oppure in base a clausole contrattuali standard riconosciute
dall’IFPDT e dalla Commissione europea.

Helvetly non invia nulla alle autorità fiscali o alle reti di fatturazione elettronica: i clienti
scaricano rendiconti IVA e file di fatture elettroniche e li presentano autonomamente.

## 7. I tuoi diritti

Puoi chiedere accesso ai dati (art. 25 nLPD, art. 15 GDPR), rettifica o cancellazione, opporti al
trattamento o limitarlo e ricevere i dati in un formato comune leggibile da macchina (art. 28 nLPD,
art. 20 GDPR). Rispondiamo entro 30 giorni (GDPR: un mese, prorogabile ove consentito dalla legge).
La maggior parte delle operazioni è disponibile direttamente:

- **Scaricare i dati:** Account settings → Your data fornisce un file JSON con profilo, metodi di
  accesso, passkey, sessioni, token API (senza i token stessi), spazi di lavoro, messaggi Heidi e
  feedback inviati.
- **Dati dello spazio di lavoro:** Il titolare può scaricare lo ZIP dello spazio di lavoro da **Impostazioni → Spazio di lavoro → Esporta tutti i dati**. Lo ZIP dello spazio di lavoro contiene file e cartelle di Documenti, clienti e relativi contatti, prodotti e servizi, fatture, preventivi e note di credito (PDF salvati e CSV), spese e ricevute, pagamenti, incarichi e registrazioni delle ore, impostazioni di base e, se presenti, dati del personale e delle retribuzioni.
- **Eliminare l’account:** Account settings → Delete account. Metodi di accesso, sessioni,
  appartenenze e conversazioni con Heidi vengono eliminati e il profilo anonimizzato. I record che
  hai creato in uno spazio di lavoro appartengono allo spazio e restano senza il tuo nome o
  indirizzo; chiedi al titolare dello spazio o a noi se vuoi che vengano rimossi.

Il titolare che ha eliminato lo spazio di lavoro può ripristinarlo dal proprio account durante il periodo di 30 giorni. I membri riottengono l’accesso e l’abbonamento resta annullato. Helvetly può conservare una copia di ripristino interna durante questo periodo.

Il ripristino si chiude 30 giorni dopo l’eliminazione. Helvetly elimina quindi definitivamente i record dello spazio di lavoro dal database, i file e le loro versioni e la copia temporanea. Se un blocco dell’archiviazione o un vincolo legale impedisce di cancellare un file, Helvetly lo elimina quando il vincolo cessa. Scarica lo ZIP dello spazio di lavoro prima di eliminarlo.

Scrivi a [support@helvetly.com](mailto:support@helvetly.com) per far cancellare i dati prima, ove la
legge lo consente, o per qualsiasi altra richiesta; potremmo
prima chiederti di confermare l’identità. Puoi presentare un reclamo a noi, all’Incaricato federale
della protezione dei dati e della trasparenza (IFPDT, www.edoeb.admin.ch) oppure, nell’UE, alla tua
autorità locale di protezione dei dati.

## 8. Residenti in California (CCPA)

Se vivi in California, il California Consumer Privacy Act, come modificato dal California Privacy Rights Act (CCPA), ti riconosce i diritti seguenti sulle informazioni personali che Helvetly tratta come impresa (business), cioè i dati trattati come titolare (punto 3).

**Cosa raccogliamo, da dove e perché.** Nelle categorie del CCPA: identificativi (nome, indirizzo e-mail, indirizzo IP, pseudonimi di account e spazio di lavoro), informazioni commerciali (piano, posti e dati di fatturazione), attività su Internet o su altra rete elettronica (sessioni, pagine visitate sul nostro sito e sulla piattaforma, log degli errori), posizione approssimativa ricavata dall’indirizzo IP e contenuto dei feedback che ci invii. Le raccogliamo da te, dal tuo browser e, se accedi con Google, da Google. Le usiamo per le finalità elencate al punto 3 e le conserviamo per i periodi ivi indicati.

**Vendita e condivisione.** Non vendiamo informazioni personali e non le condividiamo per pubblicità comportamentale cross-context. L’unica eccezione sarebbe la misurazione pubblicitaria facoltativa descritta al punto 3, che si avvia solo dopo il tuo consenso e che puoi disattivare in qualsiasi momento alla voce «Misurazione pubblicitaria» a piè di pagina del sito. Non usiamo né comunichiamo informazioni personali sensibili per scopi che ti darebbero il diritto di limitarne l’uso e non raccogliamo consapevolmente informazioni personali di persone di età inferiore a 16 anni.

**Comunicazioni.** Comunichiamo informazioni personali per scopi aziendali solo ai fornitori di servizi elencati in [subprocessors.md](subprocessors.md), in base a contratti che ne limitano l’uso alla prestazione del loro servizio a nostro favore.

**Dati dei clienti.** Per i dati aziendali che i nostri clienti tengono nei loro spazi di lavoro (punto 2), Helvetly agisce come fornitore di servizi (service provider) di quel cliente. Se sei cliente, contatto, firmatario o dipendente di un nostro cliente, invia la richiesta a quel cliente; lo aiuteremo a rispondere.

**I tuoi diritti.** Puoi chiederci di indicarti quali informazioni personali abbiamo raccolto su di te, da quali fonti, per quali finalità e a chi le abbiamo comunicate; di darti una copia; di cancellarle; e di correggerle. Puoi anche opporti a qualsiasi vendita o condivisione (opt-out). Scrivi a [support@helvetly.com](mailto:support@helvetly.com) o usa le opzioni self-service del punto 6. Confermiamo la richiesta entro 10 giorni lavorativi e rispondiamo entro 45 giorni (prorogabili una volta di altri 45 giorni, con comunicazione). Verifichiamo la tua identità chiedendoti di confermare la richiesta dall’indirizzo e-mail del tuo account Helvetly. Un rappresentante autorizzato può presentare una richiesta per tuo conto con la tua autorizzazione firmata; possiamo chiederti di confermare direttamente a noi la tua identità. Non ti discrimineremo per l’esercizio di questi diritti.

## 9. Sicurezza

Accesso senza password (Google, codici email, passkey) con autenticazione a due fattori facoltativa;
token di sessione e API conservati solo come hash SHA-256; connessioni cifrate; dati di ogni spazio
di lavoro separati in ogni interrogazione; dati finanziari in un registro concatenato tramite hash
che consente solo aggiunte; ove lo storage sia configurato per farlo, fatture emesse e ricevute
contabilizzate protette dall’eliminazione (S3 Object Lock); dati a riposo cifrati e sottoposti a
backup regolari.

## 10. Modifiche

Pubblichiamo qui le modifiche con la relativa data. Ultima modifica: 8 dicembre 2026.
