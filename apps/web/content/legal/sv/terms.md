# Användarvillkor

## 1. Parter och omfattning

Dessa villkor utgör ett avtal mellan Helvetly (”Helvetly”, ”vi”) och företaget som registrerar sig
på Helvetly-plattformen (”Kunden”, ”du”). Helvetly är enbart avsett för företag, inte konsumenter.
Den som godkänner villkoren för ett företag bekräftar sin behörighet att binda det.
[Personuppgiftsbiträdesavtalet](dpa.md) och [integritetspolicyn](privacy-policy.md) ingår i villkoren.
Dina egna allmänna villkor gäller inte.

## 2. Konton, arbetsytor och roller

- Du loggar in utan lösenord: med Google, en engångskod via e-post eller en passkey. Du kan aktivera tvåfaktorsautentisering. Skydda ditt e-postkonto och dina enheter; du ansvarar för det som sker under din inloggning.
- Dina uppgifter finns i en **arbetsyta**. Den som skapar en arbetsyta är dess **ägare**. Ägaren kan bjuda in personer som **administratörer** eller **medlemmar**; ägare och administratörer hanterar medlemmar, inställningar och fakturering, och medlemmar kan begränsas till delar av arbetsytan. En arbetsyta har alltid minst en ägare.
- Du ansvarar för vilka du bjuder in och vad de gör i din arbetsyta.

## 3. Abonnemang, provperiod och priser

- Varje arbetsyta har en egen plan: **Free** eller ett abonnemang på **Basic**, **Pro** eller **Business**. Funktioner och kvoter skiljer sig åt enligt [prissidan](/pricing) före köp och Inställningar → Fakturering. Heidi, AI-import, mallar, underskrifter, fakturakorrigeringar, momsdeklarationer, huvudboken, dataexporter och automatiseringar kräver Pro eller Business; kundportalen och XML-export av e-fakturor kräver Business.
- Med Basic, Pro och Business kan du skapa personliga API-tokens för REST-API:t och MCP. På Free fortsätter befintliga aktiva tokens att fungera med sina nuvarande behörigheter.
- **Free** kostar ingenting, kräver inget kort och har inget slutdatum. Den är för en person och har de minsta kvoterna. En arbetsyta utan betald plan har Free.
- Med Free och Basic får mejl till dina kunder och PDF:er du skapar en kort rad "Sent with Helvetly"; Pro och Business gör det inte.
- **Kvoter:** kunder, produkter, uppdrag, sparade utkast och sparade offerter har fasta tak per arbetsyta där abonnemanget anger ett sådant. Övriga kvoter (till exempel fakturautfärdanden, offertutskick, utgifter, signeringsförfrågningar, lagring, e-post, AI-token och automatiseringsåtgärder) gäller per person och summeras till en gemensam pott för arbetsytan, där minst de personer som ingår i planen räknas; tillägg eller ändring av en medlem förnyar dem inte. Månadskvoter börjar om kl. 00:00 UTC den första varje månad; den första delmånaden och höjningar under en månad proportioneras. Årsbetalning ger inte tolv månaders kvoter på en gång. Lagring räknar det arbetsytan behåller, inklusive historik och filer i papperskorgen, och nollställs inte. MB och GB är decimala (1 GB = 1 000 MB).
- När en kvot är slut nekas nya åtgärder som kräver den till nästa månad eller en uppgradering; inget debiteras extra och inget raderas, och utkast och manuellt arbete förblir tillgängliga.
- Varje betald plans pris **inkluderar ett antal personer**, och varje ytterligare person kostar extra. Varje person i arbetsytan (ägare, administratörer och medlemmar oavsett åtkomst) räknas. En öppen inbjudan räknas först när den godkänns, och kunder i portalen och personer som ombeds signera dokument räknas inte. Per månad: Basic CHF 19 med 1 person, varje ytterligare person CHF 10, upp till 5 personer; Pro CHF 49 med 2 personer, varje ytterligare person CHF 15, upp till 25 personer; Business CHF 99 med 5 personer, varje ytterligare person CHF 20. Årsbetalning kostar tolv månader minus 20 %, avrundat uppåt till hela franc (Basic CHF 183 och CHF 96 per ytterligare person, Pro CHF 471 och CHF 144, Business CHF 951 och CHF 192 per år).
- Priser visas och debiteras i **CHF** i Schweiz och Liechtenstein, i **EUR** i EU och i **USD** överallt annars, med samma belopp (Basic EUR 19 eller USD 19 per månad, och så vidare); din plats avgör valutan. Efter din betalning behåller Stripe den valutan för senare betalningar.
- Priserna **inkluderar schweizisk moms** där vi tar ut den: visat pris är det du betalar. Om ditt företag finns utomlands och omvänd skattskyldighet gäller debiteras samma belopp utan moms och du redovisar skatten själv.
- När personer ansluter eller lämnar följer antalet fakturerade personer med: en person som läggs till utöver de som ingår debiteras omedelbart, proportionerat från ändringsdagen, och en som lämnar debiteras inte längre från nästa förnyelse (inget krediteras). Äldre abonnemang med fast pris per arbetsyta behåller priset och medlemsgränsen tills abonnemang eller faktureringsintervall ändras.
- **Provperiod:** nya berättigade provperioder omfattar Pro i 14 dagar, med upp till 2 personer och de gemensamma kvoterna för de 2 personer som ingår i Pro för hela provperioden, som varken nollställs eller växer med antalet personer. Kort krävs. Utan giltigt kort vid provperiodens slut upphör abonnemanget och arbetsytan går över till Free. Varje kund får endast en provperiod. När den övergår till betalabonnemang gäller det valda abonnemangets pris. Provperioder som redan beviljats enligt äldre erbjudanden behåller sina ursprungliga villkor.
- Kampanjkoder gäller endast enligt villkoren som anges för koden.

## 4. Betalning, förnyelse, ändringar och uppsägning

- Betalningar hanteras av Stripe. Helvetly ser aldrig dina fullständiga kortuppgifter.
- Abonnemang betalas i förskott och **förnyas automatiskt** för samma period (månad eller år) tills de sägs upp. Om en betalning misslyckas försöker Stripe igen; abonnemanget förblir aktivt till tre dagar efter den betalda periodens slut, sedan har arbetsytan Free tills fakturan betalas.
- Utanför provperioden börjar ett abonnemang först när den första betalningen gått igenom: en obetald första betalning aktiverar det aldrig.
- **Uppgraderingar** och byte från månads- till årsbetalning debiteras omedelbart, proportionerat, och gäller när betalningen gått igenom; tills dess fortsätter det redan betalda abonnemanget att fungera. **Nedgraderingar** och byte till månadsbetalning gäller från slutet av den betalda perioden; inget krediteras och tills dess fortsätter det nuvarande abonnemanget att fungera. Ett mindre abonnemang raderar inget: befintliga poster förblir läsbara, men nytt arbete måste rymmas inom dess funktioner och kvoter.
- **Kortreklamationer:** om du bestrider en betalning hos banken eller kortutgivaren och tvisten avgörs till vår nackdel upphör abonnemanget omedelbart.
- **Uppsägning:** en ägare eller administratör kan när som helst säga upp abonnemanget i Inställningar → Fakturering. Det gäller till den betalda periodens slut och förnyas inte.
- **Återbetalning:** betalda perioder återbetalas inte, inte heller när en arbetsyta raderas, om inte schweizisk lag kräver annat.
- Vi får ändra priser med minst 30 dagars förvarning via e-post. Ett nytt pris gäller från nästa förnyelse; du kan säga upp innan dess.

## 5. Arbetsytor utan betald plan och dataexport

- En arbetsyta utan aktivt abonnemang (avslutad provperiod, uppsagt abonnemang, avslut efter förlorad kortreklamation eller betalning fortfarande obetald tre dagar efter den betalda periodens slut) har **Free**: ingenting raderas och du kan fortfarande se och ladda ned allt, även poster utöver Frees kvoter, men nya tillägg måste rymmas inom Frees funktioner och kvoter tills du väljer en betald plan igen.
- I alla planer kan du se och ladda ned varje befintlig post och dokument, till exempel en enskild faktura som PDF. Med Pro eller Business kan ägare även **ladda ned hela arbetsytan** (poster och filer som ZIP) och affärsexporter som kund- och produkt-CSV i Inställningar → Arbetsyta → Exportera alla uppgifter. Alla kan ladda ned sina egna kontouppgifter som JSON.
- Oavsett abonnemang ger vi dig på begäran en fullständig export av arbetsytan utan kostnad när du avslutar avtalet eller byter leverantör.
- **Export av affärsuppgifter.** Arbetsytans ZIP-fil innehåller filer och mappar från Dokument, kunder och deras kontakter, produkter och tjänster, fakturor, offerter och kreditnotor (sparade PDF-filer och CSV), utgifter och kvitton, betalningar, uppdrag och tidposter, grundinställningar och eventuella personal- och löneuppgifter.

## 6. Avtalets upphörande och radering

- Du kan avsluta avtalet genom att säga upp alla abonnemang och radera dina arbetsytor (endast ägare; arbetsytans namn måste skrivas in som bekräftelse). Radering av en arbetsyta säger omedelbart upp dess abonnemang. Exportera dina uppgifter först: efter radering kan ingen längre komma åt arbetsytan.
- Ägaren som raderade arbetsytan kan återställa den från sitt konto under 30-dagarsperioden. Medlemmarna får tillbaka sin åtkomst och abonnemanget förblir uppsagt.
- Möjligheten att återställa upphör 30 dagar efter raderingen. Helvetly raderar då arbetsytans databasposter, filer med alla versioner och den tillfälliga kopian permanent. Om ett lagringslås eller ett rättsligt bevarandekrav hindrar radering av en fil, raderar Helvetly den när begränsningen upphör. Du ansvarar för att dina affärshandlingar sparas under den tid lagen kräver (i Schweiz 10 år enligt art. 958f OR och GeBüV).
- För att radera ditt personliga konto måste du först överlåta eller radera arbetsytor där du är sista ägaren. Dina inloggningsmetoder, sessioner, medlemskap och Heidi-konversationer tas då bort och din profil anonymiseras; arbetsytornas affärshandlingar, även de du skapat, stannar i arbetsytan utan ditt namn eller din adress.
- Kunder i EU kan byta leverantör enligt EU:s dataförordning (EU Data Act): exporten i avsnitt 5 ger alla poster och filer i vanliga format utan kostnad.
- Vi får stänga av eller avsluta åtkomst omedelbart vid allvarligt brott mot dessa villkor, särskilt avsnitt 8. Annars avslutar vi tjänsten endast med 3 månaders uppsägningstid.

## 7. Dina uppgifter

- Allt du lägger i en arbetsyta förblir ditt. Vi behandlar det enbart för att tillhandahålla tjänsten, som personuppgiftsbiträde enligt [personuppgiftsbiträdesavtalet](dpa.md). Hur vi hanterar personuppgifter framgår av [integritetspolicyn](privacy-policy.md); tjänsterna vi använder listas i [subprocessors.md](subprocessors.md).
- Du ansvarar för rätten att lagra uppladdade uppgifter, inklusive dina kunders och kontakters personuppgifter, och för att föra egna register enligt lag. Exporten i avsnitt 5 låter dig när som helst behålla en kopia.

## 8. Tillåten användning

Du får inte:

- använda Helvetly för något olagligt, inklusive bedrägeri, falska fakturor eller skatteundandragande;
- ladda upp skadlig kod eller innehåll som kränker andras rättigheter;
- skicka oönskad massutskickad e-post via Helvetly (fakturor, påminnelser, inbjudningar och signeringsförfrågningar går endast till personer du gör affärer med);
- försöka komma åt andra arbetsytors uppgifter, kringgå abonnemangsgränser eller överbelasta, sondera eller bakåtkompilera tjänsten, utom där lagen tillåter det;
- sälja vidare åtkomst till plattformen utan vårt skriftliga medgivande;
- använda Helvetly till annat än det är avsett för, att driva ditt eget företag med dina kunder: särskilt inget nätfiske, inga falska betalnings- eller ”verifiera ditt konto”-förfrågningar och inga meddelanden som utger sig för att komma från ett annat företag, en annan plattform eller person.

När en arbetsyta bryter mot dessa regler eller utsätter andra för risk får vi stoppa dess e-post eller stänga av den omedelbart och utan förvarning, och avsluta den om överträdelsen fortsätter. Du ansvarar för skador som din användning orsakar.

## 9. AI-funktioner (Heidi och AI-import)

- Assistenten **Heidi** svarar på frågor om Helvetly och ditt företag. **AI-import** läser uppladdade filer och föreslår poster för din granskning.
- För svar som kräver en AI-modell, AI-import, kvittoläsning och automatisk sortering av dokument du laddar upp skickar Helvetly berört innehåll till AI-leverantören (OpenAI, USA) endast efter ditt eget godkännande för arbetsytan. Godkännandet omfattar alla AI-verktyg där, gäller endast dig och följer inte med till en annan arbetsyta; när AI-informationen ändras godkänner du den nya versionen en gång och du kan när som helst återkalla ditt godkännande. Vad som skickas beskrivs i [integritetspolicyn](privacy-policy.md#4-heidi-ai-import-och-openai). Helvetly hämtar inte poster från Anställda eller Löner för AI-förfrågningar. Ta inte med dessa uppgifter i meddelanden eller filer.
- AI-svar och utlästa poster kan vara **felaktiga eller ofullständiga**. Kontrollera dem innan du förlitar dig på dem; AI-import skapar inget förrän en person granskar och bekräftar posterna. Inget Heidi säger utgör juridisk, skattemässig eller finansiell rådgivning.
- Heidi och AI-import kräver Pro eller Business, som omfattar en månadskvot av AI-token per person, delad av arbetsytan; Free och Basic innehåller inga AI-funktioner eller AI-token. Förfrågningar, svar och samtalskontext använder token. När kvoten är slut pausas AI-funktionerna till nästa månad eller en uppgradering.
- **Automatiseringar** (som schemalagda fakturor, automatiska utskick och betalningspåminnelser) kräver Pro eller Business och använder automatiseringsåtgärder: varje affärsåtgärd eller utgående meddelande per mottagare är en åtgärd; tomma kontroller och nya försök med samma åtgärd räknas inte igen. När kvoten är slut pausas automatiseringarna och manuellt arbete förblir tillgängligt.

## 10. Elektroniska underskrifter

Helvetly erbjuder en **enkel elektronisk underskrift (SES)**, inte en kvalificerad (QES enligt
ZertES). Den är bindande där lagen inte kräver en särskild form, vilket omfattar de flesta avtal
(OR art. 11). Den ersätter **inte** en handskriven underskrift där lagen kräver skriftlig form
(OR art. 13–14, till exempel borgensåtaganden och vissa anställnings- och hyresvillkor). Du ansvarar
för att välja rätt form för dokumentet.

## 11. Skatter, moms och e-fakturor

Helvetly hjälper dig att förbereda fakturor, schweiziska QR-räkningar, påminnelser, underlag för
momsdeklarationer och e-fakturafiler. **Du ansvarar fortfarande** för innehållet och för dina
bokförings-, skatte- och momsskyldigheter. Helvetly lämnar inte in något till myndigheterna: du
kontrollerar och lämnar själv in din momsdeklaration (till exempel i ESTV ePortal) och skickar
e-fakturor genom den kanal som mottagaren eller lagen kräver, om inte Helvetly uttryckligen
erbjuder en leveranskanal för detta. Kontrollera beloppen innan du utfärdar, skickar eller lämnar in dem.

## 12. Tillgänglighet och support

- Vi strävar efter att Helvetly alltid ska vara tillgängligt men garanterar inte avbrottsfri tjänst. Underhåll, uppdateringar och händelser utanför vår kontroll kan orsaka avbrott.
- Vi får förbättra och ändra funktioner. Vi tar inte bort en väsentlig funktion i ett betalabonnemang under en betald period utan att informera dig i förväg.
- Support: [support@helvetly.com](mailto:support@helvetly.com), besvaras på schweiziska arbetsdagar.

## 13. Immateriella rättigheter

Plattformen, programvaran, formgivningen och varumärket tillhör Helvetly eller dess licensgivare.
Under avtalstiden får du en icke-exklusiv, icke-överlåtbar rätt att använda dem för ditt företag.
Om du skickar återkoppling eller förslag till oss får vi använda dem fritt.

## 14. Ansvar

- Helvetly ansvarar utan begränsning för skada orsakad uppsåtligen eller genom grov vårdslöshet (OR art. 100.1) och där lagen inte tillåter begränsning, till exempel vid personskada.
- Vid lindrig vårdslöshet begränsas vårt ansvar till direkt skada och de avgifter du betalat för den berörda arbetsytan under de 12 månaderna före skadan. I den utsträckning lagen tillåter ansvarar vi vid lindrig vårdslöshet inte för indirekt skada eller följdskada, utebliven vinst, förlust av uppgifter som regelbunden export hade bevarat, böter eller skattekonsekvenser av dokument du utfärdat eller lämnat in, eller medhjälpares handlingar (OR art. 101.2).
- Du ansvarar för skada orsakad av brott mot dessa villkor, inklusive krav från tredje part om uppgifter du laddat upp.

## 15. Ändringar av dessa villkor

Vi får ändra villkoren. Vi skickar e-post till ägarna av varje arbetsyta minst 30 dagar innan en
ändring träder i kraft. Om du inte godtar den kan du säga upp innan dess; fortsatt användning av
Helvetly efter datumet innebär att du godkänner ändringen.

## 16. Slutbestämmelser

- Schweizisk lag gäller, med undantag för FN:s konvention om internationella köp av varor (CISG).
- Behörig domstol är domstolen på Helvetlys sätesort i Schweiz.
- Om en bestämmelse är ogiltig gäller resten fortsatt och den ogiltiga bestämmelsen ersätts med det som ligger närmast dess syfte.

Senast ändrad: 10 december 2026.
