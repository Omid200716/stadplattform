# Dclean – snabb & smidig städning

**Dclean** kopplar kunder med granskade städare för **hem, kontor och
lokal**. Kunden väljer sin egen städare bland profiler med betyg och
recensioner – eller låter Dclean skicka den närmaste lediga direkt.
Städare bestämmer sina egna tider, sätter sitt timpris och får betalt efter
varje slutfört jobb.

Idén och plattformen skapades av **Omid Nikzad**, systemutvecklare.

Tre paneler: **kund**, **arbetare** och **admin**. Allt på svenska,
responsivt för mobil, surfplatta och dator.

> ⚠️ **Testversion.** Betalningar och bankutbetalningar körs i testläge
> tills riktiga avtal kopplas (se nedan). Demo-kontona är endast för test –
> ta bort dem innan riktig lansering.

## Testa hela appen: Testa som kund / Testa som arbetare

Logga in som **admin** och tryck **Testa som kund** eller
**Testa som arbetare** överst i adminpanelen – ett tryck, inget extra
lösenord. Testkontona är kompletta (testarbetaren är godkänd, tillgänglig
alla tider, materialval "båda") så hela flödet kan testas: boka som
testkund (manuellt mot testarbetaren eller snabbokning), byt med
**Testa som arbetare** i den gröna testbannern, acceptera under
**Lediga uppdrag**, kör uppdragsstegen till klart och se saldo/
lönespecifikation. **Tillbaka till admin** i bannern återvänder säkert.
Manuella bokningar skapar nu riktigt erbjudande (popup + notis + mejl)
och syns i både Lediga uppdrag och Mina uppdrag; snabbokning som når
ingen behörig inom radien skickas till de 5 närmaste behöriga, och når
den ingen alls får admin besked direkt. Arbetaren ser alltid tydliga
skäl om hen inte kan få uppdrag (godkännande, profil, paus, kalender,
material). Vid skarp lansering: sätt `DCLEAN_TEST_ACCOUNTS=0` (eller
`DCLEAN_LAUNCH_MODE=real`) – då spärras testkontona och knapparna
försvinner.

## Startsidan

Professionell marknadsföringssida med Dclean-logo: snabb och billig
städning för hem, kontor och lokal, tjänster med priser, städarkatalog,
”Så fungerar det” för kund, ”Jobba hos oss” (enkelt att börja, tjäna pengar,
bestäm egna tider) och ”Om oss”. Animerad hero (bubblor/sparkles), mjuka
in-animationer vid scroll, hover-effekter på kort och responsiv layout för
mobil och webb (respekterar `prefers-reduced-motion`). Två tydliga
bokningsvägar direkt i hero: **Välj städare själv** eller
**Snabbokning – närmaste lediga**. Startsidan har också en
**RUT-kalkylator** (timmar + timpris → pris före/efter 50 % RUT-avdrag,
per tillfälle och per månad) och städarkatalogen sorterar som standard
**🥇 Guld-städare först** (se Arbetarnivåer nedan).

## Tvåstegsregistrering (enkelt att börja, komplettera sedan)

Registreringen sker i **två steg** för både kund och arbetare:

- **Steg 1 – enkelt:** namn, mobilnummer, lösenord och godkända villkor
  (e-post är valfri; utan e-post loggar man in med mobilnumret). Direkt
  efteråt skickas en **6-siffrig aktiveringskod via e-post eller SMS** som bekräftas i
  appen. Mobilnumret är unikt – samma nummer kan inte registreras igen.
- **Steg 2 – efter inloggning:** panelen visar en **checklista med
  progress %** tills profilen är 100 % komplett, och **påminnelser**
  (notis i appen, max en per dygn) skickas tills allt obligatoriskt är
  klart. Arbetare kompletterar **profilbild, CV, adress/postnummer/
  stad/område, erfarenhet (år + presentation), färdigheter, timpris
  (220–650 kr), bankkonto eller Swish för utbetalning och Mobilt
  BankID**. Kund kompletterar **adress/postnummer/stad,
  betalning/Swish och Mobilt BankID**.
- **Spärrar tills steg 2 är klart:** arbetaren är **osynlig i
  katalogen**, kan inte bli tillgänglig, se eller acceptera uppdrag
  (även om admin redan godkänt ansökan), och kunden kan **inte boka**
  (vanlig bokning, återkommande eller boka igen). API:t svarar
  `403 PROFILE_INCOMPLETE` med saknade punkter.
- **Admin ser kompletteringsgraden** i ansökningsgranskningen (med
  saknade punkter), i användarlistan (badge med %) och i översikten
  (antal ofullständiga/kompletta profiler), och kan skicka påminnelser
  direkt via `POST /api/admin/profile-reminders/process`.
- **Befintliga konton låses inte ute:** konton som fanns innan
  funktionen infördes (inklusive demo-kontona) markeras som undantagna
  (`onboarding_exempt`) vid migrationen och kan boka/ta jobb som
  tidigare. Alla nya registreringar måste klara steg 2.
- API: `GET /api/me/profile-completion` returnerar checklista,
  `percent`, `missing_labels` och `next_step`; graden följer också med
  i `user.profile_completion` vid registrering, inloggning och
  profiländringar.

## Kundpanel

- **Städarkatalog:** godkända städares profiler med profilbild, omslagsbild
  från jobbgalleriet, rubrik, betyg, antal slutförda jobb, timpris, avstånd,
  erfarenhet, språk, färdigheter, **materialval (egna medel/kundens)** och **nivåbadge (🥉 Brons / 🥈 Silver /
  🥇 Guld)**. Sortera på nivå (Guld först), närmast, bäst betyg eller
  lägst pris.
- **Närmaste städare via position:** knappen ”Använd min position”
  (webbläsarens geolocation, med kundens tillstånd) sorterar städarna efter
  verkligt avstånd (haversine) och visar dem som nålar i en enkel
  **kartvy utan API-nyckel** – kunden i mitten, klickbar nål öppnar
  profilen. Utan position används postnummer som reserv. Städarens exakta
  position visas aldrig, bara ungefärligt område (~1 km) och avstånd.
- **Städarprofil:** stor bild/omslag, statistik (betyg, slutförda jobb,
  erfarenhet, recensioner), erfarenheter, färdighetstaggar, språk,
  **jobbgalleri** med bilder från utförda jobb (klick för förstoring) och
  **all kundfeedback** med betygsfördelning. Boka städaren direkt från
  profilen.
- **Två sätt att boka:** **Välj städare själv** (pris = städarens timpris,
  lista + karta med avstånd) eller **Snabbokning – automatiskt** (kunden
  skickar bara bokningen; den går till lediga städare, närmast först
  utifrån position/postnummer, första som accepterar får jobbet).
- **Konto (två steg):** steg 1 är namn, mobil, lösenord, villkor och
  **aktiveringskod via e-post/SMS**; i steg 2 kompletteras adress, betalning/Swish och Mobilt
  BankID enligt checklistan i panelen. Kunden kan inte boka förrän
  profilen är 100 % komplett. Profilbild, sparade adresser, favoriter
  och bokningshistorik finns också (bank/Swish visas maskerat).
- **Följ uppdraget live:** under Mina bokningar visas stegen
  **Bokad → På väg (med ETA och, om städaren delar den, ungefärlig
  position på kartvy) → På plats → Städning pågår (progress,
  förfluten/kvarvarande tid) → Klar**. Pausas jobbet vid hinder ser
  kunden anledningen direkt. Kunden får notis vid varje steg och kan
  kontakta admin om bokningen.
- **Återkommande bokning:** samma städare **varje vecka (10 % rabatt)**,
  **varannan vecka (5 %)** eller **var fjärde vecka (3 %)**. Varje
  tillfälle genereras som en egen bokning (rabatt på priset, betalningen
  hålls som vanligt) och kunden får **påminnelse 24 timmar före** varje
  tillfälle. Under fliken **Återkommande** ser kunden kommande tillfällen
  och kan **pausa, hoppa över nästa, återuppta eller avsluta** serien –
  genererade kommande tillfällen avbokas då utan avgift.
- **Favoriter & boka igen:** hjärtat sparar favoriter; på favoriten och
  på slutförda bokningar finns **”↻ Boka igen”** som med ett tryck bokar
  samma städare, tjänst, adress och tid nästa samma veckodag.
- **Feedback & dricks (valfritt):** efter städningen kan kunden lämna
  enkel feedback 1–5 när det passar. Först därefter visas diskret
  valfri dricks (50/100/200 kr eller eget belopp 10–2 000 kr) som går
  **oavkortat till städaren**. Inget av detta blockerar utbetalningen.
- **Avbokningsregler:** **gratis fram till 24 timmar före start** (och
  alltid om uppdraget ännu inte accepterats). Sen avbokning av ett
  accepterat uppdrag kostar **50 % av priset**; städaren får avgiften
  minus serviceavgift som ersättning och resten återbetalas. Appen visar
  exakt avgift/återbetalning innan kunden bekräftar avbokningen.
- **Automatisk betalning:** kunden godkänner och reserverar betalningen
  vid bokning; pengarna hålls av Dclean under jobbet. Efter städningen
  får kunden en lugn notis: *”Städningen är klar. Du behöver inte göra
  något. Reklamera inom 48h om något är fel”*. Betalningen släpps
  **automatiskt efter 48 timmar** utan kundbekräftelse (scheduler varje
  minut, lazy vid bokningshämtning och admin
  `POST /api/admin/payments/process-due`). Reklamation inom 48h fryser
  utbetalningen tills admin beslutat. Valfritt **Allt bra** kan släppa
  i förtid. Arbetarens sammanfattning/saldo visar automatiskt
  utbetalningsdatum. Priset visas uppdelat: timpris × timmar, varav
  serviceavgift.

## Arbetarpanel

- **Registrering i två steg:** steg 1 är namn, mobil, lösenord, villkor
  och **aktiveringskod via e-post/SMS**; i steg 2 kompletteras profilbild, CV, adress/område,
  erfarenhet, färdigheter, timpris, bank/Swish och Mobilt BankID enligt
  checklistan med progress %. Arbetaren syns inte i katalogen och kan
  inte ta uppdrag förrän profilen är 100 % komplett **och** admin
  godkänt ansökan.
- **Detaljerad profil:** det kunden ser (stor bild, rubrik, presentation,
  statistik, betyg, all kundfeedback, erfarenheter, färdighetstaggar, språk,
  område, timpris, materialval) + det admin behöver (telefon, postnummer, dokument,
  bankuppgifter). Arbetaren kan ladda upp **jobbgalleribilder** (max 24,
  med bildtext) som visas på profilen och som omslag på städarkortet, och
  spara sitt **arbetsområde via position** så kunder ser ungefärligt
  avstånd.
- **Prisförslag:** Dclean föreslår ett rimligt timpris utifrån område,
  erfarenhet, betyg och efterfrågan. Städaren sätter alltid eget pris.
- **Live-uppdrag:** arbetaren markerar **”Jag är på väg”** (ETA räknas
  ut från avståndet eller anges manuellt; ungefärlig position delas
  frivilligt och stoppas vid ankomst), **checkar in** på plats,
  **startar** efter kundens ID-verifiering, kan **pausa vid hinder**
  med anledning (kommer inte in, kunden inte hemma, material saknas,
  säkerhetsproblem …) och **återuppta** – paustiden räknas inte som
  arbetstid – samt **kontakta admin direkt från uppdraget** och
  **avsluta** när jobbet är klart.
- **Nivå (Brons/Silver/Guld):** arbetarpanelen visar aktuell nivå och
  exakt vad som krävs för nästa (jobb/recensioner/betyg kvar).
- **Saldo (egen sida):** mycket enkelt – tjänat efter skatt stort,
  nästa lön den 27:e med belopp efter skatt och en liten rad med
  uppdrag/timmar denna månad. Knappar leder bara till
  lönespecifikationer och uppdragshistorik (inkomstmål finns under
  Konto). Skatt 32 % och serviceavgift är redan dragna i beloppen.
  Arbetaren ser aldrig kundens exakta betalning, bara sin egen del;
  kunden ser totalen inklusive serviceavgift och admin ser allt.
- **Rättvis synlighet (Rekommenderade):** katalogens standardordning är
  en förklarad poäng 0–100: betyg/feedback (Bayes-utjämnat så en enda
  recension inte dominerar), antal recensioner, slutförda jobb,
  pålitlighet (arbetaravbokningar/reklamationer), svarstid
  (bokning→accept, `accepted_at`), nivå, avstånd till kunden och
  tillgänglighet. Nya arbetare (<5 jobb) får introduktionspoäng som
  trappas av plus daglig rotation, så de kan få sina första jobb i
  stället för att alltid ligga underst. Kunden kan sortera
  **Rekommenderade / Billigast / Bäst betyg / Närmast**
  (`GET /api/workers?sort=recommended|cheapest|best_rated|nearest`).
  Arbetaren ser sin poäng med alla delfaktorer på egna sidan Min synlighet under Konto
  (`GET /api/worker/visibility`, även i `GET /api/worker/income`) och
  admin ser samma förklaring i användardetaljen.

## Adminpanel

- **Ansökningsgranskning med automatiserad analys:** kompletthet, riskpoäng,
  checklista (inklusive aktiveringsstatus e-post/SMS) och rekommendation
  godkänn/granska/avslå. Admin kan öppna CV/dokument och fattar alltid
  beslutet själv. **Kompletteringsgraden (steg 2, % + saknade punkter)**
  syns i ansökan, användarlistan och översikten.
- **Begär komplettering:** admin kryssar i snabbval på vad som saknas
  (CV, ID, profilbild, bank/Swish, erfarenhet, profiltext, färdigheter,
  SMS, BankID, adress, pris) och/eller skriver ett eget meddelande.
  Personen får **notis + meddelande i appen** med exakt vad som saknas,
  kompletterar profil/dokument och trycker **”Skicka in igen”** – då
  hamnar ansökan tillbaka i granskningskön, markerad ”Kompletterad –
  granska igen” och sorterad först. Hela meddelandehistoriken syns för
  både admin och personen.
- **Avslå med motivering:** avslag kräver en motivering som skickas till
  personen, som sedan kan komplettera och skicka in igen.
- **Reklamationskö:** kundens beskrivning och bild, fryst belopp och beslut
  med ett klick – **omstädning** (jobbet görs om, pengarna hålls tills nytt
  slutförande + 48h), **prisavdrag** i procent (återbetalas till kunden,
  resten släpps till städaren) eller **full utbetalning**. Beslutet
  meddelas båda parter.
- **Live-översikt (fliken ”Live-uppdrag”):** på väg / på plats /
  pågående / **pausade uppdrag** (pausade sorteras först) med steg,
  progress och hinder-anledning, plus **olästa meddelanden** från
  arbetare och kunder. Admin svarar direkt i uppdragets
  meddelandetråd; personen får notis. Uppdateras automatiskt
  (Socket.IO + periodisk hämtning).
- Statistik (inkl. öppna reklamationer, fryst belopp och stoppade
  kontaktförsök), användare, bokningar, betalningar
  (hållen → väntar på kundbekräftelse → släppt/fryst → utbetald) med
  städarens maskerade bankkonto och knapp för test-utbetalning,
  recensioner, serviceavgift och tjänstehantering.

## Schema, restid, skip & erbjudanden (snabbokning)

- **Inga överlapp, restid per adress:** En arbetare kan aldrig acceptera
  överlappande uppdrag – det blockeras alltid. Mellan uppdrag beräknas
  avstånd och uppskattad restid från föregående adress (eller
  hem/färsk liveposition) och till nästa adress, plus en
  säkerhetsbuffert (standard 30 min, `TRAVEL_BUFFER_MINUTES` eller
  inställningen `travel_buffer_minutes`). Är luckan mindre än
  restid + buffert är övergången **tight**: arbetaren får frågan
  **restidskort** (grön/gul/röd) med adresser, avstånd, restid och
  lucka, och väljer **”Jag hinner – acceptera”** eller **”För tight – skicka vidare”**
  (`travel_confirmed: true`) för att acceptera. Annars svarar hen
  **Nej/skippa** utan påföljd och uppdraget prioriteras till närmare
  eller ledigare arbetare. Regeln gäller manuell bokning,
  snabbokning/erbjudande, accepterande, återkommande bokning,
  admin-tilldelning (kräver uttrycklig override vid tight) och extra
  tid. Dagen och veckan kan fyllas, även med korta luckor, när
  arbetaren bekräftar att hen hinner.
- **Skip av accepterat uppdrag:** Mer än 24 timmar före start kan
  arbetaren skippa gratis – uppdraget öppnas direkt för närliggande
  arbetare och kund/admin notifieras. Mellan 24 och 2 timmar före start
  är skip tillåtet men ger varning och 5 pålitlighetspoäng som sänker
  synligheten. Mindre än 2 timmar före start kan arbetaren inte skippa
  i appen, utan måste kontakta admin (SOS vid akut fara). Admin kan
  alltid släppa/omfördela ett uppdrag. Att avböja ett erbjudande före
  accept (`POST /api/worker/offers/:id/decline` eller
  `POST /api/bookings/:id/decline-offer`) ger aldrig påföljd; en
  manuell förfrågan som avböjs öppnas som snabbokning till andra.
- **Erbjudanden vid snabbokning:** Bokningen skickas till alla
  granskade, behöriga arbetare inom radien (standard 25 km,
  `QUICK_OFFER_RADIUS_KM`) som inte överlappar tiden, prioriterade
  närmare/ledigare först och tight övergång sist, som popup/notis i
  appen och e-post via Brevo/Resend om det är konfigurerat (annars
  testlogg i e-postkön). Popup, notis och e-post visar **exakt adress**,
  datum, tid, längd, tjänst, avstånd, reseplan (föregående/nästa
  uppdrag eller hem/liveposition, restid + buffert, lucka) och
  arbetarlön. Att läsa erbjudandet reserverar ingenting: första
  accepterande vinner atomärt, övriga får besked att uppdraget är taget.
  Erbjudanden går ut efter `QUICK_OFFER_TTL_MINUTES` (standard 120 min),
  senast vid uppdragets start.
- **Arbetarens schema:** Egen sida **Schema** i mobilmenyn med
  dag-/vecka-/månadsvy: uppdrag med exakt adress och reseplan, lediga
  luckor och tryck på uppdrag för stegflödet. **Bokade timmar**-kort i Schema visar idag/denna vecka/denna
  månad med kommande och klara uppdrag/timmar, beräknat kommande
  arvode och arvode i saldo (`booked_hours_summary` i
  `GET /api/worker/schedule` och `GET /api/worker/income`).
  Kalendern för arbetsdagar/blockerade dagar nås från schemat.
- **Admin:** Fliken **Erbjudanden & skip** visar erbjudanden
  (skickade/lästa/accepterade/tagna/utgångna/nej) med adress,
  prioritetspoäng, skip med varningspoäng och e-postkön. Admin
  släpper/omfördelar uppdrag från bokningslistan.

## Material & utrustning (självständiga städare)

Städarna på Dclean är **självständiga** och ansvarar själva för sitt
arbetsmaterial. **Dclean levererar, lagerhåller och kör inte ut några
medel eller utrustning** – städaren ska inte behöva åka och hämta
material någonstans för att kunna jobba.

- **Arbetarprofilen visar materialvalet:** 🧴 *tar med egna medel &
  utrustning*, 🏠 *kunden tillhandahåller*, eller 🧴🏠 *båda – kunden
  väljer*. Arbetaren ställer in det i profilen, kan lägga ett **fast
  materialtillägg per tillfälle** (0–300 kr) och beskriva vad som ingår
  (t.ex. ”tar med medel, trasor och mopp – dammsugare använder jag
  kundens”). Valet syns på städarkortet och profilen.
- **Kunden väljer vid bokning:** *städaren tar med eget* (ev. tillägg
  visas i prisuppdelningen före betalning) eller *jag tillhandahåller*.
  Vid manuellt val måste alternativet passa städarens profil; vid
  **snabbokning** skickas uppdraget bara till städare som erbjuder det
  valda alternativet, med **standardtillägg 49 kr** om städaren tar med
  eget. Samma val följer med återkommande bokning och ”boka igen”.
- **Tillägget går oavkortat till städaren** – ingen serviceavgift och
  inget RUT-avdrag på material (RUT/rabatt/serviceavgift räknas bara på
  arbetspriset). Vid sen avbokning räknas avgiften på arbetspriset och
  materialtillägget återbetalas alltid helt.
- **Förberedelse-checklista för kunden:** bokningsformuläret visar
  checklistan före bokning och bokningen innehåller den som avbockbar
  lista. Om kunden tillhandahåller material: allrengöring,
  badrumsrengöring, golvmedel, trasor/mopp, fungerande dammsugare och
  soppåsar framställda. Om städaren tar med eget: plocka undan, se till
  att städaren kommer in, vatten/el fungerar och berätta om känsliga
  ytor/allergier/husdjur. Städaren och admin ser hur många punkter som
  är klara, påminnelsen 24 timmar före nämner checklistan, och städaren
  får notis när den är helt avbockad.
- **Villkoren** (version 2026-12-24.8) säger tydligt att arbetaren
  ansvarar för eget material, att Dclean inte levererar något, och att
  kunden ansvarar för att överenskommet material finns framställt enligt
  checklistan – annars kan arbetet pausas eller begränsas.
- API: `supplies` på arbetarprofil/katalog och bokning (val, tillägg,
  notering, checklista), `PUT /api/bookings/:id/supplies-checklist`
  (kunden bockar av), `GET /api/workers?supplies=worker|customer`
  filtrerar katalogen, och `/api/config` innehåller val, standardtillägg
  och checklistor.

## Anti-kringgående

- **Användarvillkor vid registrering** (kund och arbetare måste godkänna,
  version + tidpunkt sparas): bokningar som inleds via Dclean ska
  genomföras och betalas via Dclean i **12 månader**; vid brott kan
  kontot stängas av och serviceavgiften krävas in. Villkorstexten hämtas
  från `GET /api/terms`.
- **Kontaktuppgifter dolda:** granskade arbetare ser exakt
  uppdragsadress i erbjudandet för att kunna bedöma restiden, men inga
  anteckningar, insläppskoder eller telefon/e-post före accept. Privata
  telefonnummer/e-post visas **aldrig** för kund/arbetare, inte ens efter
  accept: all kontakt sker via chatt och samtal i appen (dolda nummer),
  se ”Kommunikation i appen” nedan.
- **Detektering i fritext:** telefonnummer/e-post/**länkar** i
  bokningsanteckningar, profiltext (bio), adressanteckningar,
  recensioner, reklamationer och chatten blockeras med varning och
  loggas (`contact_warnings`, syns i admin). Även utskrivna siffror
  (”noll sju…”), +46-format och domäner (”exempel.se”, ”exempel punkt
  se”) upptäcks.

## Arbetar-ID & digitalt ID-kort (rätt person vid dörren)

Varje registrerad arbetare får direkt ett **unikt Dclean-ID**
(`DC-ÅÅÅÅ-XXXX`, t.ex. `DC-2026-0005`) som aldrig ändras. Syftet är att
arbetaren inte ska kunna skicka en annan person i sitt ställe:

- **Digitalt ID-kort i arbetarpanelen** (fliken ”Mitt ID-kort”): ett
  vändbart kort – tryck/klicka (eller Enter/Blanksteg) så vänds det med
  3D-animation. **Framsidan:** foto, namn, arbetar-ID, status, betyg,
  BankID-/SMS-status och en **QR-kod med roterande 6-siffrig engångskod**
  som byter var 30:e sekund. En skärmdump av kortet kan därför inte
  återanvändas av en ersättare. **Baksidan:** foto, nivå
  (Brons/Silver/Guld), betyg, erfarenhet, språk, område, giltighet och
  medlem sedan.
- **Kunden ser vem som ska komma:** i bokningen visas städarens foto,
  namn och arbetar-ID. Vid dörren jämför kunden personen med kortet och
  verifierar i appen – antingen genom att skanna/klistra in QR-kodens
  innehåll eller skriva arbetar-ID + engångskod. **Arbetet kan inte
  startas** förrän kunden verifierat identiteten.
- **Incheckning vid ankomst:** arbetaren checkar in i appen; tid och
  ungefärlig position sparas och kunden ser avståndet till adressen.
  Endast den bokade arbetaren kan checka in på uppdraget.
- **Fel person/kod nekas och loggas:** misslyckade verifieringar sparas
  (`identity_checks`), admin notifieras direkt och kunden uppmanas att
  inte släppa in personen.
- **Villkor:** endast den arbetare som accepterat uppdraget får utföra
  det. Att skicka ersättare eller låna ut konto/ID är förbjudet utan
  Dcleans skriftliga godkännande i förväg – brott leder till
  avstängning och spärr av arbetar-ID:t.
- **Admin** ser arbetar-ID i ansökningar, användarlista, bokningar och
  betalningar, och kan **spärra/aktivera ett ID** med anledning (t.ex.
  skickade ersättare). Spärrad arbetare syns inte i katalogen, kan inte
  acceptera, checka in eller starta jobb, och kundverifiering nekas.
  Översikten visar spärrade ID samt lyckade/nekade ID-verifieringar.

API: `GET /api/worker/id-card`, `POST /api/bookings/:id/checkin`,
`POST /api/bookings/:id/verify-identity`,
`POST /api/admin/users/:id/id-card/block|unblock`,
`GET /api/admin/identity-checks`.

## Insläpp, försening, klart tidigare & extra tid

Kunden väljer vid bokning (även återkommande/boka igen) **hur städaren
kommer in** – det löser frågan ”om kunden inte är hemma då?”:

1. **🏠 Kunden är hemma** – släpper in och kontrollerar ID-kortet vid
   dörren (QR/engångskod) innan arbetet startar, som förut.
2. **🔑 Nyckel / kodlåda** – kunden lämnar instruktioner i appen
   (t.ex. kodlåda + kod). Instruktionerna är **hemliga**: de visas bara
   för kunden, admin och den **accepterade** städaren (betalningen
   hålls då av Dclean) – aldrig i lediga uppdrag, notiser eller för
   andra städare. Städaren checkar in på plats och trycker ”Jag är inne
   med nyckel/kod”, vilket ersätter dörrverifieringen. Kunden kan ändra
   insläpp/instruktioner fram till start (t.ex. blir sen) och bör byta
   kod efter städningen.
3. **📸 Fjärrverifiering** – kunden är inte hemma. Städaren checkar in
   med **position + foto vid dörren** (privat foto, bara kund/tilldelad
   städare/admin). Arbetet får starta först när **kunden godkänt i
   appen**; svarar kunden inte inom **15 minuter** kan **admin**
   godkänna efter kontroll av incheckning och foto. Avvisning loggas
   och städaren kan skicka ny incheckning.

**🚪 ”Kommer inte in”:** är städaren på plats men kommer inte in
(kunden inte hemma, fel kod/nyckel) trycker hen på knappen i live-vyn.
Då startar en **timer på 20 minuter**, kunden och admin notifieras
direkt och ett systemmeddelande läggs i **livechatten** – parterna
löser det via chatt eller **samtal i appen** (privata nummer byts
aldrig). Kunden trycker ”Jag är framme – släpper in” eller städaren
”Jag kom in nu” för att stoppa timern. Efter 20 minuter (tidigast
20 min efter bokad start) kan uppdraget **avbrytas med ersättning
enligt villkoren**: avgift **50 % av arbetspriset**, städaren får
avgiften minus serviceavgift för reserverad tid/resa, resten
inklusive materialtillägg återbetalas till kunden. Beror hindret på
städaren/Dclean rättar admin det.

**⏰ Försening:** båda parter har snabbknappar **”Jag blir 10/20/30
min sen”** och **”Jag är framme”** i live-vyn. Det syns direkt som
notis, i händelseloggen och som meddelande i livechatten, med
förväntad ankomsttid. Kunden som blir sen till insläppet använder
samma knappar; städaren på väg likaså (ETA justeras).

**✨ Klart tidigare:** städaren trycker knappen under pågående
städning. Kunden ser faktisk tid och nytt pris och **bekräftar i
appen** – priset justeras till faktisk arbetstid (pauser borträknade,
avrundat uppåt till närmaste 15 min, minst 1 timme) med samma
timpris/rabatt/serviceavgift; skillnaden återbetalas (testläge) och
uppdraget avslutas med vanligt 48h-fönster. Avvisar kunden gäller
ordinarie tid/pris.

**⏱️ Extra tid:** städaren eller kunden begär **30/60/90/120 min**
extra; motparten godkänner prisökningen innan den läggs till och
beloppet hålls av Dclean som resten. Utan godkännande debiteras
inget extra. Alla tidsförfrågningar loggas (`booking_time_requests`)
och syns i livechatten. Admin ser aktiva ”kommer inte in”,
väntande fjärrverifieringar och tidsförfrågningar i live-översikten
och statistiken.

API: `PUT /api/bookings/:id/entry`, `POST /api/bookings/:id/entry/confirm`,
`POST /api/bookings/:id/remote-verification` (multipart: photo, lat, lng),
`GET /api/bookings/:id/remote-photo`,
`POST /api/bookings/:id/remote-verification/approve|reject`,
`POST /api/bookings/:id/no-access`, `POST /api/bookings/:id/no-access/resolve|cancel`,
`POST /api/bookings/:id/delay`, `POST /api/bookings/:id/arrived-notice`,
`POST /api/bookings/:id/time-requests`,
`POST /api/bookings/:id/time-requests/:requestId/approve|reject|cancel`.
Bokningssvaret innehåller `entry`, `delay`, `no_access` och
`time_request`; konstanter hämtas från `GET /api/config`
(`entryModes`, `noAccessWaitMinutes`, `remoteAdminAfterMinutes`,
`delayOptions`, `extraTimeOptions`). Villkoren uppdaterades till
version `2026-12-24.10` med insläpp, kommer-inte-in-avgift,
försening samt klart tidigare/extra tid.

## Guidat uppdragsflöde steg för steg

Accepterat uppdrag öppnas som **en kort skärm per steg** för arbetaren,
och samma steg speglas live till kund och admin: 1 Uppdrag accepterat
(detaljer, Skriv/Ring/Google Maps), 2 På väg, 3 Framme/checka in +
insläpp/ID, 4 Före-bilder, 5 Städning pågår (timer/progress, Paus,
Extra tid, SOS, Skriv/Ring), 6 Efter-bilder, 7 Klart med städningen,
8 Sammanfattning/väntar kund/betalning. Bara aktuellt stegs huvudknapp
är stor och sticky; tidigare steg har bock, framtida är låsta och
säkerhetssteg (insläpp/ID, bildsteg) kan inte hoppas över på servern.
Den stora **Klart med städningen**-knappen kan tryckas när som helst
under städningen (även snabbt arbete): arbetstiden stoppas, efter-bilder
tas, sedan bekräftar kunden faktisk tid/prisjustering – eller arbetaren
fortsätter städa/avslutar till ordinarie pris efter uttrycklig bekräftelse.

## Live-uppdrag (följ städningen i realtid)

Som i matleveransappar följer kunden uppdraget steg för steg, och
arbetaren styr flödet från sin panel:

1. **Bokad** – städaren har accepterat; kunden ser vem som kommer
   (foto, namn, arbetar-ID).
2. **På väg** – arbetaren trycker ”Jag är på väg”. ETA beräknas från
   avståndet (~30 km/h i stad + marginal) eller anges manuellt. Med
   arbetarens tillstånd delas **ungefärlig position (~1 km)** som nål
   på kundens kartvy och uppdateras automatiskt under resan;
   delningen kan stoppas när som helst och stängs av vid incheckning.
   Exakt position lämnar aldrig servern.
3. **På plats** – incheckning vid ankomst; kunden verifierar ID-kortet
   vid dörren (se Arbetar-ID ovan).
4. **Städning pågår** – start först efter ID-verifiering. Kunden ser
   **progress i procent, förfluten och kvarvarande tid** samt
   beräknad sluttid, tickande live.
5. **Pausad** – vid hinder på plats pausar arbetaren med anledning +
   beskrivning. Kunden och admin notifieras direkt, paustiden räknas
   bort från arbetstiden/progressen, och jobbet kan inte avslutas
   förrän det återupptagits.
6. **Klar** – arbetaren avslutar; betalningen hålls vidare i 48h för
   kundens bekräftelse/reklamation.

**Kontakta admin direkt från uppdraget:** arbetare (och kund) skriver
till admin i uppdragets meddelandetråd; admin ser olästa meddelanden i
live-översikten och svarar i samma tråd. Kundens och arbetarens trådar
är separata. Telefonnummer/e-post i meddelanden och pausbeskrivningar
stoppas som vanligt (anti-kringgående). Alla steg loggas i en
**händelselogg** (`booking_events`) som visas i live-vyn, och varje
steg skickas i realtid via **Socket.IO** (`booking-live`) till kund,
arbetare och admin, utöver notiserna.

API: `POST /api/bookings/:id/on-the-way`,
`POST /api/bookings/:id/live-location`, `POST /api/bookings/:id/checkin`,
`POST /api/bookings/:id/start`, `POST /api/bookings/:id/pause`,
`POST /api/bookings/:id/resume`, `POST /api/bookings/:id/complete`,
`POST /api/bookings/:id/contact-admin`, `GET /api/bookings/:id/live`,
`GET /api/admin/live`, `POST /api/admin/bookings/:id/message`,
`POST /api/admin/messages/:id/read`. Hinder-anledningar hämtas från
`GET /api/config` (`pauseReasons`).

## Före/efter-bilder (med kundens fototillstånd)

Arbetaren dokumenterar resultatet med bilder **före start** och **efter
avslutat arbete** – det visar kunden resultatet och skyddar båda parter
vid reklamation.

- **Kundens fototillstånd vid bokning:** kunden kryssar aktivt i
  "Jag tillåter före/efter-bilder" i bokningsformuläret (`photoConsent`
  i `POST /api/bookings`). Utan tillstånd blockeras uppladdning på
  servern (`403 PHOTO_CONSENT_DENIED`) och arbetaren ser "Kunden har
  nekat fototillstånd" på uppdraget. Kunden kan ge eller återkalla
  tillståndet i bokningen fram till slutförande
  (`PUT /api/bookings/:id/photo-consent`); återkallande stoppar nya
  uppladdningar direkt och arbetaren notifieras.
- **Påminnelse om rum:** kök, badrum och vardagsrum ska fotograferas
  (även sovrum/hall/annat går att välja). Appen visar vilka rum som
  saknar bild, och start/avsluta ger en påminnelse om bilder saknas –
  det blockerar aldrig arbetet.
- **När:** före-bilder laddas upp på plats efter incheckning och
  kundens ID-verifiering, innan start. Efter-bilder under pågående
  arbete eller inom 48h-fönstret efter slutförande. Max 12 bilder per
  fas, JPG/PNG/WEBP, max 5 MB. Telefon/e-post i bildtext blockeras.
- **Privat – aldrig publikt:** bilderna lagras i
  `server/uploads/booking-photos/` utan statisk servering och hämtas
  bara via autentiserad endpoint av bokningens kund, den tilldelade
  arbetaren och admin. De syns för kunden i bokningen och för admin i
  reklamationskön som bevisunderlag, men aldrig i arbetarens offentliga
  profil/galleri eller marknadsföring. Efter slutförande är bilderna
  låsta (kan inte raderas) som dokumentation.
- API: `POST/GET /api/bookings/:id/photos`,
  `GET /api/bookings/:id/photos/:photoId/file`,
  `DELETE /api/bookings/:id/photos/:photoId` (arbetaren, före
  slutförande), `PUT /api/bookings/:id/photo-consent`.
  Bokningslistan visar `photo_consent` och `photo_counts`.
- Reglerna står i användarvillkoren (fotografera bara rummet – inga
  personer, dokument eller värdesaker).

## Kommunikation i appen (chatt & samtal)

Kund och den arbetare som accepterat uppdraget kan **chatta (text +
bilder) och ringa varandra i appen**, kopplat till bokningen – utan att
privata nummer någonsin visas:

- **Chatten öppnas efter accept** (betalningen hålls då av plattformen)
  och **stängs efter avslutat arbete + reklamationsfönstret** (48h).
  Är en reklamation öppen hålls chatten öppen tills admin avgjort
  ärendet. Före accept (och efter stängning) nekas meddelanden med
  förklaring (`CHAT_CLOSED`).
- **Telefonnummer, e-post och länkar stoppas** i chatten med varning och
  loggas i `contact_warnings` (anti-kringgående). Bilder (JPG/PNG/WEBP,
  max 5 MB) lagras privat i `uploads/chat` och hämtas med inloggning –
  aldrig via publik URL.
- **Notiser + realtid:** motparten får notis och Socket.IO-händelser
  (`booking-chat`, `booking-call`); olästa meddelanden räknas på
  bokningskortet (`chat_unread`) och markeras lästa när chatten öppnas.
- **Admin kan läsa chatten vid tvist** (öppen eller tidigare
  reklamation), skrivskyddat – admin skriver i den separata
  admin-tråden (`contact-admin`), så kund–arbetare-chatten förblir ren
  bevisning vid reklamation.
- **Ring-knapp – röstsamtal genom appen (WebRTC):** kund och städare
  ringer varandra i live-vyn/chatten under aktiv bokning, helt utan
  telefonnummer. Samtalsskärm med ring/svara/avvisa/lägg på, timer
  och mute. Samtal loggas i `booking_calls` (provider, status,
  varaktighet, `connection_state=connected` när ljudet kopplats);
  ringande samtal utan svar markeras missade efter 60 sekunder.
  Saknas WebRTC eller mikrofon i webbläsaren faller samtalet tillbaka
  till **testläge** (simulerad samtalsskärm, `provider='test'` i
  loggen; uppringaren kan simulera svar med `simulate: true`).

API: `GET/POST /api/bookings/:id/chat`,
`GET /api/bookings/:id/chat/images/:messageId`,
`POST /api/bookings/:id/chat/call`,
`POST /api/bookings/:id/chat/call/:callId/answer|decline|end`.
Bokningsobjektet innehåller `chat` (öppen/stängd + anledning +
stängningstid) och `chat_unread`. `GET /api/config` visar
`voiceProvider`/`voiceTestMode`/`webrtcEnabled`/`turnConfigured`
(ICE-servrar med TURN-uppgifter skickas bara i det inloggade
chattsvaret `voice.webrtc.ice_servers`, aldrig publikt).

### Röstsamtal i appen (WebRTC)

Samtalet sker **genom appen, inte via telefonnätet**: ljudet går
direkt mellan kundens och städarens webbläsare med WebRTC
(krypterat med DTLS-SRTP). Inga telefonnummer används eller visas,
och det kostar inget per minut. Servern deltar bara i
**signaleringen**:

1. Uppringaren trycker **Ring i appen** →
   `POST /api/bookings/:id/chat/call` med `{ mode: 'webrtc' }`
   skapar samtalsloggen (`booking_calls`, status `ringing`) och
   notifierar motparten (`booking-call` via Socket.IO + notis).
2. Webbläsarna utbyter **offer/answer/ICE-kandidater** via Socket.IO-
   händelserna `webrtc-signal` / `webrtc-join`. Servern validerar
   varje signal mot samtalsloggen (bara uppringare/uppringd på den
   bokningen, offer bara från uppringaren, answer bara från den
   uppringda) och vidarebefordrar bara till motparten. Signaler
   buffras kort i minnet så mottagaren kan hämta dem med
   `webrtc-join` även om samtalsskärmen öppnas efter offern.
3. Den uppringda trycker **Svara** (mikrofonbehörighet begärs först
   då), ljudet kopplas upp peer-to-peer, och båda ser samtalsskärm
   med timer och mute. **Avvisa/Lägg på** avslutar och loggar
   status/varaktighet. Samtal kan bara ringas medan chatten är
   öppen (efter accept, under aktiv bokning/reklamationsfönstret).
4. **Fallback testläge:** stödjer webbläsaren inte WebRTC, nekas
   mikrofonen, eller är `VOICE_PROVIDER=test`, körs samtalet som
   simulerad samtalsskärm i stället (`{ mode: 'test' }`). Det
   markeras tydligt i appen och i loggen.

**STUN/TURN (`.env`):** STUN hjälper webbläsarna hitta varandra och
är gratis; TURN är ett relä för nät där direktkoppling blockeras
(vissa mobilnät/brandväggar). Utan TURN fungerar de flesta samtal,
men inte alla – koppla TURN före lansering.

```ini
VOICE_PROVIDER=webrtc
STUN_URLS=stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302
TURN_URLS=turn:din-turn-server:3478?transport=udp,turn:din-turn-server:3478?transport=tcp,turns:din-turn-server:5349?transport=tcp
TURN_USERNAME=...
TURN_CREDENTIAL=...
# Alternativ: WEBRTC_ICE_SERVERS=[{"urls":"stun:..."}] (JSON, ersätter ovan)
```

Gratis TURN-alternativ att börja med:

- **Metered / Open Relay Project** – gratis TURN (begränsad
  månadsmängd, ingen SLA). Skapa konto hos Metered, hämta
  TURN-URL:er + användarnamn/lösenord och lägg i `.env` ovan.
- **Cloudflare Realtime TURN** – gratisnivå med generös
  månadsmängd; kräver Cloudflare-konto och TURN-nyckel. Använd
  kortlivade credentials via deras API vid lansering.
- **Egen coturn** (öppen källkod) på samma Hetzner-server som
  appen vid lansering – då betalar man bara servern man redan har.
  Öppna UDP/TCP 3478, TCP 5349 (TLS) och relay-portar
  (t.ex. UDP 49152–65535) i brandväggen, använd starka, helst
  tidsbegränsade credentials (`use-auth-secret` i coturn).

Obs: WebRTC kräver **HTTPS** (eller localhost) för mikrofonåtkomst –
Render-testadressen och den framtida domänen har det. TURN-
uppgifterna skickas till inloggade samtalsparter (det är så WebRTC
fungerar), så använd aldrig samma lösenord som någon annanstans och
byt/rotera credentials vid behov. Samtal spelas **inte** in;
inspelning skulle kräva tydlig information/samtycke (GDPR).

Twilio Voice med proxy-nummer är inte längre planen för samtal i
appen – WebRTC ger samma dolda nummer utan minutkostnad. Twilio
kan fortfarande användas för SMS om man väljer det.

## Återkommande bokning, nivåer, RUT, dricks & avbokning

- **Återkommande bokning:** kunden väljer städare själv och kryssar i
  ”Gör till återkommande bokning” i bokningsformuläret: **varje vecka
  10 % rabatt, varannan vecka 5 %, var fjärde vecka 3 %** på varje
  tillfälle. Serien lagras i `recurring_bookings`; tillfällen inom
  7 dagar genereras automatiskt som vanliga bokningar
  (`bookings.recurring_id`, `base_price`, `discount_pct`,
  `discount_amount`) med betalningen hållen och förfrågan till den valda
  städaren. **Påminnelse** skickas till kund och städare 24 timmar före
  start (även för vanliga bokningar). Kunden kan **pausa** (kommande
  genererade tillfällen avbokas gratis), **återuppta** (rytmen rullas
  fram till nästa framtida tillfälle), **hoppa över nästa** eller
  **avsluta** serien. API: `POST/GET /api/recurring-bookings`,
  `POST /api/recurring-bookings/:id/pause|resume|skip-next|end`.
- **Favoriter + boka igen:** `GET /api/favorites` innehåller
  `last_booking` så favoriten kan bokas igen med ett tryck.
  `POST /api/bookings/:id/rebook` skapar samma bokning (städare, tjänst,
  adress, tid, timmar) nästa samma veckodag; betalningen hålls i
  testläge (Swish-test om nummer finns, annars simulerad).
- **Arbetarnivåer:** 🥉 **Brons** (alla godkända), 🥈 **Silver**
  (≥20 slutförda jobb, betyg ≥4,5, ≥10 recensioner), 🥇 **Guld**
  (≥50 jobb, betyg ≥4,7, ≥25 recensioner). Nivån räknas från verkliga
  slutförda jobb i databasen, visas som badge på kort/profil, nivån är en delfaktor i den rättvisa synlighetspoängen, och profilen/arbetarpanelen
  visar kraven för nästa nivå (jobb/recensioner/betyg kvar).
  API: `level` på `GET /api/workers(/:id)`, `GET /api/worker/level`
  och i `GET /api/worker/income`.
- **RUT-kalkylator:** på startsidan (reglage för timmar/timpris +
  tillfällen per månad) och som API `GET /api/rut-calculator?hours=3&rate=349`
  → pris före RUT, RUT-belopp (50 %) och pris efter RUT. Priser i appen
  visas före RUT; kalkylatorn är en uppskattning – RUT kräver att
  kunden har rätt till avdraget och att företaget hanterar ansökan.
- **Dricks:** `POST /api/bookings/:id/tip` valfritt efter feedback
  (10–2 000 kr, en gång per bokning; servern kräver `reviewed`).
  Dricksen lagras i `tips` + som
  egen betalningsrad utan serviceavgift, syns i arbetarens saldo och
  betalas ut tillsammans med den ordinarie utbetalningen.
- **Avbokningsregler:** gratis fram till **24 timmar** före start och
  alltid för ännu inte accepterade bokningar (admin avbokar alltid
  gratis). Sen avbokning av accepterat uppdrag: **50 % av priset** i
  avgift, städaren får avgiften minus serviceavgift (t.ex. pris 720 kr
  → avgift 360 kr, städaren 306 kr, plattformen 54 kr, 360 kr
  återbetalas). Bokningen visar `cancellation`-policy med exakt
  avgift/återbetalning innan avbokning; ersättningen syns i arbetarens
  saldo och kan betalas ut av admin. Villkoren (version 2026-12-23.6)
  beskriver reglerna för kund och arbetare.

## Admin-konto

Admin loggar in med användarnamn (standard `Omid2020`). Lösenordet sätts
**endast** i `server/.env` och sparas som bcrypt-hash:

```bash
cp server/.env.example server/.env
# fyll i ADMIN_PASSWORD med ett starkt lösenord, samt egen JWT_SECRET
```

Starta sedan servern – admin-kontot skapas/uppdateras automatiskt.

## Betalningar & banköverföringar

- **Testläge (standard):** kundbetalningar simuleras och hålls tills arbetet
  är klart; admin markerar utbetalning som ”banköverföring (test)” till
  städarens sparade konto. Inga riktiga pengar flyttas.
- **Riktiga betalningar:** kräver företag och avtal med betaltjänst
  (t.ex. Stripe + Stripe Connect för utbetalningar till städare) eller
  bankavtal. Sätt `STRIPE_SECRET_KEY` i `server/.env` för Stripe
  PaymentIntents. Datamodellen är förberedd: belopp, serviceavgift,
  städarens del, bankuppgifter (maskerade) och utbetalningsstatus.

## Kontoaktivering med kod – e-post eller SMS

Nya kund- och arbetarkonton aktiveras med en **6-siffrig kod**. Vid
registrering väljer användaren **kod via e-post** (standard, gratis) eller
**kod via SMS**. Kontot räknas som aktiverat när antingen e-post- eller
SMS-koden bekräftats – checklistan i steg 2 räknar aktiveringen oavsett
metod. **Mobilnumret krävs alltid i profilen**, men SMS-verifieringen kan
göras senare om kontot aktiverades via e-post (och tvärtom).

- E-postkoden gäller som standard i **15 minuter**, SMS-koden i
  **10 minuter**. Båda tål max **5 felaktiga försök** och kan skickas om
  efter **60 sekunders** nedkylning. Inställningar:
  `EMAIL_CODE_TTL_SECONDS` / `SMS_CODE_TTL_SECONDS`,
  `EMAIL_CODE_MAX_ATTEMPTS` / `SMS_CODE_MAX_ATTEMPTS` och
  `EMAIL_RESEND_COOLDOWN_SECONDS` / `SMS_RESEND_COOLDOWN_SECONDS`
  i `server/.env`.
- Kunden kan komplettera profilen direkt men **inte boka** förrän kontot
  är aktiverat och steg 2 är 100 % klart. Arbetaren kan ladda upp
  CV/dokument men **inte se eller acceptera uppdrag** förrän kontot är
  aktiverat, steg 2 är klart och admin godkänt ansökan. Endast godkända,
  aktiverade städare med komplett profil syns i katalogen.
- Byter användaren e-postadress eller mobilnummer i profilen nollställs
  respektive verifiering och en ny kod krävs för den nya adressen/numret
  (kontot förblir aktiverat om den andra metoden redan är verifierad).
- Koderna lagras aldrig i klartext i databasen – endast som HMAC-hash
  (`email_verifications` / `sms_verifications`), med status, försök och
  utgångstid.
- Admin ser aktiveringsstatus (e-post/SMS) i ansökningsgranskningen,
  användarlistan och översikten (antal konton som ännu inte aktiverats).
- Befintliga konton i en äldre databas markeras som verifierade vid
  migrationen så ingen låses ute; demo-kontona är verifierade för test.
  Alla nya registreringar måste aktivera kontot med kod.

### Testläge (standard)

`EMAIL_PROVIDER=test` och `SMS_PROVIDER=test` skickar **inget riktigt
mejl och ingen riktig SMS**. Koden visas som tydligt märkt testkod direkt
i appen efter registrering (och loggas på servern), så hela flödet kan
testas lokalt och på gratis testdeploy utan leverantör.

### Riktig e-postleverantör (Resend eller Brevo)

Båda har gratisnivåer som räcker långt för aktiveringskoder. Sätt i
`server/.env` när konto och verifierad avsändardomän/adress är klara:

```bash
# Resend
EMAIL_PROVIDER=resend
RESEND_API_KEY=...
EMAIL_FROM=Dclean <hej@dclean.se>   # avsändare på verifierad domän

# eller Brevo
EMAIL_PROVIDER=brevo
BREVO_API_KEY=...
EMAIL_FROM=Dclean <hej@dclean.se>   # verifierad avsändaradress hos Brevo
```

Med riktig leverantör returneras aldrig koden till frontend – den skickas
endast via e-post. Sätt även en egen lång `JWT_SECRET` (och gärna
`EMAIL_CODE_SECRET`) i produktion. Lägg aldrig leverantörsnycklar i koden
eller på GitHub.

API: `GET /api/auth/email/status`, `POST /api/auth/email/send`
(skicka/skicka om, kan även byta e-postadress) och
`POST /api/auth/email/verify` med `{code}`. Registreringen tar
`activation_method: "email" | "sms"` (standard: e-post om e-post anges).

### Riktig SMS-leverantör

Sätt i `server/.env` när konto/avtal och avsändare är klara:

```bash
# Twilio
SMS_PROVIDER=twilio
TWILIO_ACCOUNT_SID=...
TWILIO_AUTH_TOKEN=...
TWILIO_FROM_NUMBER=+46...          # eller TWILIO_MESSAGING_SERVICE_SID=...

# eller 46elks
SMS_PROVIDER=elks
ELKS_USERNAME=...
ELKS_PASSWORD=...
ELKS_FROM=Dclean               # godkänt avsändarnamn/nummer hos 46elks
```

Med riktig leverantör returneras aldrig koden till frontend – den skickas
endast via SMS. Sätt även en egen lång `JWT_SECRET` (och gärna
`SMS_CODE_SECRET`) i produktion. Lägg aldrig leverantörsnycklar i koden
eller på GitHub.

API: `GET /api/auth/sms/status`, `POST /api/auth/sms/send` (skicka/skicka
om, kan även byta nummer) och `POST /api/auth/sms/verify` med `{code}`.

## Swish & Mobilt BankID

Båda körs i **testläge** som standard – flödena simuleras lokalt och inga
riktiga pengar eller identiteter hanteras:

- **Mobilt BankID i steg 2/profilen:** kund och arbetare verifierar
  identiteten (simulerad signering i testläge). Verifieringsstatus syns för
  admin i ansökningsgranskningen och betalningslistan. **Inga personnummer
  eller BankID-koder samlas in** – signering sker alltid i BankID-appen.
- **Swish-betalning för kund:** välj Swish vid bokning, ange mobilnummer.
  Betalningen hålls av Dclean tills arbetet är slutfört, precis som kort.
- **Swish/bank-utbetalning för arbetare:** arbetaren sparar Swish-nummer
  och/eller bankkonto (maskerat i gränssnittet); admin betalar ut via
  Swish eller banköverföring (test) efter slutfört jobb.

Konfiguration i `server/.env`: `SWISH_*` och `BANKID_*` (se `.env.example`).

**Riktig koppling kräver:**

- **Swish Handel:** företag med organisationsnummer, avtal med banken,
  Swish-nummer för företag och certifikat mot Swish API. Utbetalningar
  (Swish Payout) kräver särskilt avtal.
- **Mobilt BankID:** avtal via en BankID-leverantör, t.ex. **Criipto**
  eller **Signicat**, som hanterar BankID-flödet (starta order → signering
  i BankID-appen → verifierad identitet tillbaka till Dclean).

Sätt `SWISH_TEST_MODE=0` / `BANKID_TEST_MODE=0` först när avtal och
nycklar/certifikat är på plats – tills dess vägrar servern låtsas vara skarp.

## Adminplanering, adressplats & live-plats (Google Maps)

Admin landar direkt i **Planering** (ingen kund-/arbetarhemsida i adminvyn):
karta + lista med bokningar, kunder och arbetare, förslag på närmaste
lediga arbetare (kalender kontrolleras) med avstånd/restidsuppskattning och
**Tilldela**-knapp.

- **Adressplats sparas samtidigt:** när kund/arbetare/admin sparar
  adress/postnummer/stad (profil, adressbok, adminredigering, bokning)
  geokodas platsen och sparas med lat/lng, källa och tid. Med
  `GOOGLE_MAPS_API_KEY` används Google Geocoding, annars svensk
  postnummer/stad-fallback (ungefärlig, källan visas). Användaren kan
  bekräfta platsen med webbläsarens position ("Bekräfta plats").
- **Live-plats (frivillig):** arbetare aktiverar med knappen
  **Aktivera live-plats**; appen påminner (banner + snooze 2 h) när
  live-plats är av/gammal (>30 min) medan arbetaren är tillgänglig,
  inför kommande uppdrag och vid stadsbyte. Ingen tvångsspårning:
  stopp raderar koordinaterna. Kund delar endast under pågående bokning.
  Exakt liveposition visas bara för admin och accepterade bokningsparter
  (kunden ser ungefärlig plats). Admin ser vem som har live-plats
  av/gammal. Närmaste-bokning/planering använder färsk live-plats först,
  annars sparad adress – så stadsbyte slår igenom direkt.
- **Karta:** med `VITE_GOOGLE_MAPS_API_KEY` (client/.env eller Render
  build-env) visas Google Maps i planeringen; annars inbyggd nålkarta.
- **Navigation i appen:** accepterad arbetare (och admin) trycker
  **Hitta adressen / Navigera** på bokningskortet/livevyn och får
  helskärmskarta direkt i Dclean: kundens adressnål, egen liveposition,
  ruttlinje, avstånd, restid/ankomst, färdsätt (till fots/cykel/bil/
  kollektivtrafik), centrera på mig/rutten/adressen samt
  **Jag är på väg** och **Jag är framme – checka in**. Exakt adress
  visas aldrig före accept. Med servernyckel + **Directions API**
  hämtas riktig rutt och vägbeskrivning steg för steg (SV/EN); utan
  nyckel visas OpenStreetMap-karta med tydligt märkt ungefärlig rutt.
  Extern Google Maps-knapp finns bara som valfritt alternativ.

Google-nycklar som behövs (Google Cloud Console, faktureringskonto krävs):

1. Aktivera **Geocoding API** + **Maps JavaScript API** + **Directions API**.
2. Servernyckel -> `GOOGLE_MAPS_API_KEY` i `server/.env` / Render env.
   Begränsa till Geocoding API + Directions API (och serverns IP om möjligt).
3. Klientnyckel -> `VITE_GOOGLE_MAPS_API_KEY` i `client/.env` / Render
   build-env. Begränsa till Maps JavaScript API + er domän (HTTP referrers).
4. Behåll integritetsregeln: exakt hemadress/liveposition visas aldrig
   publikt eller före bekräftad bokning.

## Firebase (valfritt)

Appen fungerar helt med lokal SQLite-databas. Vill du även lagra
användarprofiler i Google Firebase (Firestore):

1. Skapa projekt på https://console.firebase.google.com, aktivera
   **Firestore Database**.
2. Projektinställningar → dina appar → webbapp: kopiera `projectId` och
   `apiKey`.
3. Sätt i `server/.env`: `FIREBASE_PROJECT_ID=...` och `FIREBASE_API_KEY=...`
4. Sätt Firestore-säkerhetsregler så att endast servern kan skriva
   (i test kan du tillfälligt tillåta skrivning till `users`-collection,
   men lås ner reglerna innan lansering).

Då speglas kund-/arbetarprofiler (utan lösenord och bankuppgifter) till
Firestore-collection `users` vid registrering, profiländring och
godkännande. Lokal databas är alltid källan till sanning.

## Teknik

| Del | Teknik |
|---|---|
| Frontend | React + Vite |
| Backend | Node.js + Express, REST API |
| Databas | SQLite lokalt; Postgres (Supabase) via `DATABASE_URL` vid deploy + valfri Firebase-spegling |
| Realtid | Socket.IO-notifikationer |
| Betalning | Testläge; Stripe förberett |
| Säkerhet | JWT, bcrypt, kontoaktivering med e-post-/SMS-kod, rollbehörighet i backend, maskerade bankuppgifter |

## Kom igång (testa lokalt)

Krav: **Node.js 22 eller nyare** (https://nodejs.org).

```bash
cd server
cp .env.example .env   # sätt ADMIN_PASSWORD och JWT_SECRET
npm install
npm start
```

Öppna **http://localhost:4000**. Demo-data skapas automatiskt första gången.

Utveckling med hot reload (två terminaler):

```bash
cd server && npm install && npm run dev     # backend :4000
cd client && npm install && npm run dev     # frontend :5173
```

Ändrar du frontend-koden: bygg om med `cd client && npm run build`.

## Demo-konton (endast test!)

| Roll | Inloggning | Lösenord |
|---|---|---|
| Admin (Dclean) | användarnamn `Omid2020` | sätts i `server/.env` |
| Admin (demo) | `admin@stad.se` | `admin123` |
| Kund | `kund@demo.se` | `kund123` |
| Arbetare (Sara, Malmö) | `arbetare@demo.se` | `arbet123` |
| Arbetare som väntar på godkännande (Nils) | `nils@demo.se` | `arbet123` |

**Testa hela flödet:** registrera en ny kund i steg 1 (namn, mobil,
lösenord, villkor), bekräfta aktiverings-testkoden (e-post/SMS) och komplettera steg 2 till
100 % (adress, Swish, BankID-test) → boka en städare → registrera en ny
arbetare i steg 1, bekräfta SMS-testkoden, komplettera steg 2 till 100 %
(profilbild, CV, adress/område, erfarenhet, färdigheter, timpris,
bank/Swish, BankID-test) → logga in som admin, granska ansökan
(kompletteringsgrad + SMS-status) och dokument, godkänn → arbetaren
accepterar uppdraget (först då syns adress/kontakt), markerar klart →
kunden bekräftar nöjdhet eller
reklamerar inom 48h → admin beslutar vid reklamation och markerar
test-utbetalning som betald. Auto-släppningen efter 48h kan testas med
`DCLEAN_ALLOW_TIME_SIMULATION=1` + `POST /api/admin/payments/process-due`
med `simulate_now` (endast test, aldrig i drift).

> Databasen ligger i `server/data.sqlite` – radera filen för att börja om
> (demo-data skapas igen vid nästa start).

## Ladda upp på GitHub

```bash
cd stadplattform
git init
git add .
git commit -m "Dclean – kund, arbetare och adminpanel"
git branch -M main
git remote add origin https://github.com/DITT-ANVÄNDARNAMN/dclean.git
git push -u origin main
```

`.gitignore` utesluter `node_modules`, databas, uppladdade dokument/bilder
och `.env`. Lägg **aldrig** lösenord eller API-nycklar i koden.

## Gratis testdeploy: Render + Supabase (dela testlänk)

Så får du en riktig länk (t.ex. `https://dclean.onrender.com`) som du
kan ge till någon att testa – **0 kr**, allt i testläge (testbetalningar,
SMS-testkod visas i appen, simulerad BankID/Swish).

**Förutsättning:** koden ligger på GitHub (se ovan), inklusive
`render.yaml` i projektroten.

### 1. Skapa gratis databas hos Supabase (ca 3 min)

1. Gå till https://supabase.com → **Start your project** → logga in
   (t.ex. med GitHub-kontot).
2. **New project**: namn `dclean`, välj ett starkt databaslösenord
   (spara det!), region **EU (Frankfurt)** eller närmaste EU-region.
3. Vänta tills projektet är klart → knappen **Connect** (uppe i
   projektvyn) → fliken **Session pooler** → kopiera
   anslutningssträngen, den ser ut så här:
   `postgresql://postgres.abcdefgh:[DITT-LÖSENORD]@aws-0-eu-central-1.pooler.supabase.com:5432/postgres`
   Byt `[DITT-LÖSENORD]` mot lösenordet från steg 2. Det är din
   `DATABASE_URL`. Dela den aldrig publikt och lägg den inte på GitHub.

> Gratisprojekt hos Supabase **pausas efter en veckas inaktivitet**.
> Pausad databas = appen svarar inte förrän du väcker projektet med ett
> klick i Supabase-panelen (datan finns kvar). Logga in där någon gång i
> veckan under testperioden.

### 2. Skapa tjänsten hos Render (ca 3 min)

1. Gå till https://render.com → **Get Started** → logga in med GitHub
   och ge Render tillgång till repot med Dclean.
2. **New → Blueprint** → välj repot. Render läser `render.yaml` och
   föreslår webbtjänsten `dclean` på gratisplanen (Frankfurt).
3. Render frågar efter två värden som inte ligger i koden:
   - `DATABASE_URL` – Supabase-strängen från steg 1.
   - `ADMIN_PASSWORD` – starkt lösenord för admin (`Omid2020`).
     Använd inte samma som någon annanstans.
   `JWT_SECRET` genererar Render själv. Övriga variabler
   (`SMS_PROVIDER=test`, `SWISH_TEST_MODE=1`, `BANKID_TEST_MODE=1`,
   `VOICE_PROVIDER=webrtc` med gratis STUN; TURN-uppgifter
   fylls i vid deploy om gratis TURN kopplas) sätts av `render.yaml`.
4. **Apply** → Render bygger frontend + backend och startar tjänsten.
   Första bygget tar några minuter. När status är **Live** öppnar du
   länken som visas, t.ex. `https://dclean.onrender.com`, och
   kontrollerar `…/api/health` – den ska svara
   `{"ok":true,"database":"postgres"}`.
5. Demo-data och admin-kontot skapas automatiskt vid första start.
   Logga in som admin och testa hela flödet (se Demo-konton ovan)
   innan du delar länken.

**Uppdatera testversionen:** pusha ny kod till GitHub – Render bygger
och deployar om automatiskt (`autoDeploy` är på som standard för
Blueprint-tjänster). Databasen i Supabase påverkas inte.

### Bra att veta om gratisplanen

- **Sömn:** tjänsten somnar efter ~15 min utan besök. Nästa besökare
  får vänta ~1 minut medan den vaknar – varna testpersonerna, eller
  öppna länken själv strax innan du skickar den.
- **Uppladdade filer försvinner vid omdeploy** (profilbilder, CV,
  före/efter-bilder, chattbilder): Renders gratisdisk är tillfällig.
  Användare, bokningar, betalningar och allt annat i databasen ligger i
  Supabase och överlever. Riktig fillagring (Supabase Storage) kopplas
  vid lansering.
- **Endast test:** demo-kontona med kända lösenord finns kvar och
  betalningar/SMS/BankID/Swish körs simulerat. Dela länken bara med
  personer du litar på och lägg aldrig in riktiga personuppgifter,
  riktiga bankuppgifter eller riktiga pengar.
- **En instans:** Postgres-kopplingen kör synkront via en worker-tråd
  (`server/src/pg-bridge.js`) så att samma kod fungerar mot SQLite
  lokalt och Postgres i deploy. Det räcker gott för test med få
  samtidiga användare; vid riktig lansering bör backend skrivas om
  till async eller köras på egen server (se nedan).

### Felsökning

| Symptom | Trolig orsak |
|---|---|
| `/api/health` svarar `database:"sqlite"` | `DATABASE_URL` saknas/felstavad i Render → Environment. Datan raderas då vid varje omdeploy. |
| Sidan laddar aldrig / 502 | Supabase-projektet är pausat (våck det i panelen) eller fel lösenord i `DATABASE_URL`. Kolla Renders **Logs**. |
| Admin-inloggning fungerar inte | Ändra `ADMIN_USERNAME`/`ADMIN_PASSWORD` i Render → Environment och deploya om. Vid start synkas det befintliga adminkontot mot miljövariablerna (även vid bytt användarnamn/skiftläge), gamla lösenordet slutar fungera och gamla adminsessioner ogiltigförklaras. Inloggning med användarnamnet är skiftlägesokänslig. |
| Första besöket tar ~1 minut | Normalt på gratisplanen (tjänsten vaknar). |

## Arbetarkalender

Arbetaren har en egen flik **Kalender** med månadsvy. Där kan hen:

- sätta ett veckoschema måndag–söndag med start- och sluttid
  (standard för befintliga arbetare: alla dagar 08:00–18:00),
- trycka på en framtida dag för att blockera eller öppna den,
- markera en period och blockera/öppna/återställa den,
- blockera helger, öppna vardagar eller rensa blockeringar för en månad,
- se bokade uppdrag direkt i kalendern.

Datumundantag vinner över veckoschemat. Huvudströmbrytaren
**Tillgänglig för nya uppdrag** pausar fortfarande alla nya jobb.
En dag med accepterad bokning kan inte blockeras.

Kunden ser vald städares lediga/blockerade/bokade dagar vid bokning och
kan filtrera katalogen på datum, tid och timmar. Direktbokning,
återbokning och återkommande bokning stoppas vid blockerad dag, tid
utanför veckoschemat eller överlapp med accepterat uppdrag.
Snabbokning skickas bara till städare som är lediga den tiden, lediga
uppdrag döljs för blockerade städare och accept kontrollerar kalendern
igen. Admin ser kalendersammanfattning och hela kalendern i
arbetarlistan.

API: `GET/PUT /api/worker/calendar`,
`GET /api/workers/:id/availability`,
`GET /api/admin/workers/:id/calendar` samt katalogfilter
`GET /api/workers?date=YYYY-MM-DD&time=HH:MM&hours=2`.
Veckoschemat lagras som JSON i `users.weekly_schedule` och
datumundantag i `worker_availability_exceptions` (SQLite/Postgres).

## Deploy (publicera på riktigt)

Vid riktig lansering: egen server (t.ex. Hetzner) eller betald
Render-plan + Supabase Pro, egen domän med HTTPS, riktig fillagring,
och avtal för Swish Handel, BankID-leverantör, SMS-leverantör och
betaltjänst. Miljövariabler: `DATABASE_URL`, `JWT_SECRET`,
`ADMIN_PASSWORD`, ev. Stripe/Firebase. **Ta bort demo-kontona** och byt
alla lösenord innan lansering.

## Projektstruktur

```
stadplattform/
├── render.yaml          Gratis testdeploy på Render (Blueprint)
├── client/              React-frontend (Vite)
│   ├── public/favicon.svg   Dclean-logo
│   ├── src/App.jsx      Startsida, katalog, kund-/arbetar-/adminpanel
│   └── src/Chat.jsx     Chatt + WebRTC-samtalsskärm (bokningskopplat)
├── server/
│   ├── src/index.js     REST API, auth, bokningar, betalningar, Socket.IO
│   ├── src/logic.js     Avstånd, prisförslag, ansökningsanalys, refund-split, supportassistent
│   ├── src/db.js        Databasschema + migrationer (SQLite/Postgres)
│   ├── src/pg-bridge.js Synkron Postgres-brygga (DATABASE_URL/Supabase)
│   ├── src/pg-worker.js Postgres-anslutning i worker-tråd
│   ├── src/sql-translate.js SQLite-SQL → Postgres-SQL
│   ├── src/seed.js      Demo-data, tjänster och admin-konto (via .env)
│   ├── src/firebase.js  Valfri Firebase-spegling (Firestore)
│   ├── src/sweden-payments.js  Swish & Mobilt BankID (testläge)
│   ├── src/sms.js       SMS-kodaktivering (test/Twilio/46elks)
│   ├── src/email.js     E-postkoder: aktivering + lösenordsåterställning (test/Resend/Brevo)
│   ├── src/chat.js      Chatt/samtal kund–arbetare (WebRTC-signalering/testläge)
│   ├── uploads/         Dokument (CV/ID) och profilbilder
│   └── .env.example     Mall för miljövariabler
└── README.md
```

## Separat registrering + språk SV/EN (2026-12-25)

- **Kund och arbetare registreras separat**, inte blandat: kund via
  ”Boka städning” (header, bottenmeny ”Boka”, snabbokning, bokning av vald
  städare) och arbetare via ”Jobba hos Dclean” / ”Ansök som städare” /
  bottenmeny ”Jobba”. Rollen är fast per flöde (ingen rollväxlare i
  formuläret), formulären korslänkar till varandra, och inloggningen länkar
  till båda. Tvåstegsregistrering, e-post/SMS-aktivering och admin-godkännande
  för arbetare är oförändrade: enkelt för kund, strikt för arbetare.
- **Språkväxlare SV|EN** i headern (syns även på mobil), sparas i
  `localStorage` (`dclean-lang`), svenska är standard. Översättning via
  `client/src/i18n.js` (ordbok + mönster för dynamiska texter) täcker
  startsida, navigation, registrering/inloggning, kund-/arbetar-/adminpanel,
  bokning, kalender, chattetiketter samt fel/toasts som matchar ordboken.
  Datum/tal följer locale (`sv-SE`/`en-GB`).
- **Sessionsfix:** servern parsar nu `Authorization: Bearer <token>` korrekt
  (tidigare lämnade `replace('Bearer','')` ett ledande mellanslag och
  `jwt.verify` avvisade alla tokens med ”Ogiltig eller saknad inloggning”),
  `SESSION_SECRET` accepteras som fallback för `JWT_SECRET`, och klienten
  rensar bara sparad token vid 401 (inte vid nätverksfel), så sessionen
  överlever omladdning och e-postverifieringen fungerar efter registrering
  och inloggning.


## BankID som huvudväg, 18-årsgräns och trygghet (2026-12-25)

- **Fortsätt med Mobilt BankID** separat för kund och arbetare på
  inloggning/registrering (testläge: simulerad identitet med testnamn,
  testfödelsedatum och testidentitet). E-postinloggning finns kvar som
  reserv. BankID ger namn + ålder, **inte adress** – adressen bekräftas
  på karta och platsen sparas samtidigt.
- **18-årsgräns på servern** för både bokning och arbete; under 18
  blockeras (`UNDER_18`), overifierad ålder kräver BankID
  (`AGE_VERIFICATION_REQUIRED`). Befintliga undantagna konton låses inte ute.
- **Ett konto per person**: personnummer lagras aldrig, endast en
  HMAC-hash av leverantörens identitetsnyckel (`identity_hash`, unikt
  index) + födelsedatum för ålderskontroll. Dubblett blockeras
  (`IDENTITY_ALREADY_REGISTERED`).
- Riktig koppling kräver företag + avtal med BankID-leverantör
  (Criipto/Signicat): sätt `BANKID_PROVIDER`, `BANKID_API_URL`,
  `BANKID_CLIENT_ID/SECRET`, `BANKID_IDENTITY_SECRET` och
  `BANKID_TEST_MODE=0` (se `server/.env.example`). Simuleringen stängs
  då av; identiteten ska hämtas från leverantörens svar.
- **Automatisk riskgranskning** i admin: ålder, dubblettidentitet,
  saknade uppgifter, kontaktvarningar och historik (bokningar,
  reklamationer, SOS) i ansökan + `GET /api/admin/risk-review`.
- **Trygghetsgaranti**: UI på startsidan, i villkoren och i
  reklamationsflödet; 48h, fryst utbetalning, admin beslutar om
  omstädning/prisavdrag/full utbetalning (`guarantee_outcome`).
- **SOS-knapp** för arbetare under uppdrag: larmar admin direkt
  (live-vyn), pausar jobbet, kunden får lugnt besked. Ersätter inte 112.
- **Smart ruttplanering** i adminplaneringen + `GET /api/admin/route-plan`:
  dagordning per arbetare, avstånd/restid mellan stopp, åk-senast-tid,
  tight-schema-varningar och föreslagen närmaste-ordning.
- **Automatiska påminnelser** 24h och 2h före bokning till kund och
  arbetare med tid, adress och materialchecklista (notiser i appen,
  `booking_reminders` hindrar dubbletter; körs varje minut).
- **Kvalitet**: före/efter-bilder med samtycke, kvalitetsstatus på
  bokningen och adminlarm vid reklamation med bildantal.
- **Hjälp och språk**: hjälpknapp (?) med tydlig hjälp på
  svenska/engelska, SV|EN som förut.

## Admin Live-karta

Admin har en egen flik **Live-karta** som visar alla godkända arbetare på en
karta med automatisk uppdatering var 15:e sekund. Filter: aktiva live, lediga,
på uppdrag, gamla, av och alla. Nålar/kort visar foto/initialer, namn, status
(ledig/på väg/på uppdrag/paus/SOS/gammal/av), stad, senast sedd och aktuellt
uppdrag; klick fokuserar arbetaren. Exakt position visas endast för admin och
endast för arbetare som aktivt godkänt live-delning (`GET /api/admin/workers/live`).
Google Maps JS används om `VITE_GOOGLE_MAPS_API_KEY` finns, annars
OpenStreetMap/inbyggd karta tydligt markerad i gränssnittet.

## Mobil app – separata sidor

Kund och arbetare har app-liknande navigation med bottenmeny och en sak per sida:

- Kund: Hem, Städare, Bokningar, Meddelanden, Konto. Konto delas upp i Profil, Adress, Sparade adresser, Betalning, Säkerhet/BankID och Inställningar.
- Arbetare: Hem, Uppdrag, Meddelanden, Kalender, Konto. Konto delas upp i Profil, Pris & material, Kalender, Saldo, Recensioner, ID-kort, Dokument & galleri, Adress/live-plats, Betalning, Säkerhet/BankID och Inställningar.
- Bokningslistor visar kort sammanfattning. Detaljsidan har stora knappar: **Skriv meddelande**, **Ring i appen** och för accepterad arbetare/admin **Öppna i Google Maps** (direkt vägbeskrivning) med Dcleans inbyggda karta som alternativ.
- Chatt är en egen helskärmssida med prominent ringknapp, snabbmeddelanden, bildskick och fast skrivfält. Privata nummer visas aldrig.
- Mobil först för 360–430 px: en kolumn, stora tryckytor, safe areas, fast åtgärdsrad på bokningsdetaljen och ingen horisontell sidscroll. Desktop behåller bredare layout.

## Konto, support, audit & reklamationssplit (backend)

### Lösenord, spärr och senaste inloggning

- `users.last_login_at` sätts vid lösenords- och BankID-inloggning.
  `users.must_change_password` sätts när admin skapar konto med
  tillfälligt lösenord eller genererar ett nytt tillfälligt lösenord,
  och rensas av `change-password`/`reset-password`.
  `users.account_blocked` (+ `account_blocked_at`,
  `account_block_reason`) är en separat kontospärr – ansökningsstatusen
  (`pending`/`approved`/`rejected`) rörs inte. Spärrat konto kan inte
  logga in (`403 {code:"ACCOUNT_BLOCKED"}`) och befintliga tokens
  slutar gälla direkt. Spärrad arbetare syns inte i katalogen.
- `POST /api/auth/forgot-password` `{email|identifier}` skickar en
  6-siffrig kod till kontots e-post (generiskt svar som inte avslöjar
  om kontot finns). Svar:
  `{ok, message, password_reset:{sent, provider, test_mode, email_masked?, expires_at?, code_ttl_seconds, max_attempts, resend_cooldown_seconds, test_code?}}`.
  `test_code` finns **endast** i testläge (`EMAIL_PROVIDER=test`);
  med Resend/Brevo skickas koden bara via mejl. Koden lagras hashad i
  `password_resets` (status, försök, utgångstid), standard 15 min,
  max 5 försök, 60 s nedkylning
  (`PASSWORD_RESET_CODE_TTL_SECONDS` / `_MAX_ATTEMPTS` /
  `PASSWORD_RESET_RESEND_COOLDOWN_SECONDS`, annars e-postkodens värden).
- `POST /api/auth/reset-password` `{email|identifier, code, new_password}`
  → `{ok, must_change_password:false, token, account_blocked, user, profile_completion}`
  (`token:null` om kontot är spärrat). Fel kod ger `attempts_left`.
- `POST /api/auth/change-password` (inloggad)
  `{current_password, new_password}` → samma form, rensar
  `must_change_password`.
- `POST /api/auth/login` svarar nu även
  `{must_change_password, last_login_at}` (och `user` innehåller
  `must_change_password`, `account_blocked`/`blocked`, `last_login_at`).
  Klienten ska tvinga lösenordsbyte när `must_change_password` är true.

### Admin: användardetalj och kontoåtgärder

- `GET /api/admin/users/:id/detail` → `{user, age, adult,
  profile_completion, activation:{account_activated,email,sms,bankid_verified,age_verified},
  account:{status,account_blocked,blocked,account_blocked_at,account_block_reason,must_change_password,last_login_at,password_changed_at,created_at,terms_accepted_at,terms_version},
  level, calendar_summary, analysis, documents:[{id,original_name,doc_type,mime,size,created_at,download_url}],
  bookings, bookings_as_customer, bookings_as_worker, payments,
  earnings, balance:{available,pending,awaiting_confirmation,frozen_dispute,total_earned,total_paid_out,upcoming_jobs_amount},
  spending, complaints, reviews:{received,given}, addresses,
  recurring_bookings, support_tickets, application_messages,
  contact_warnings, identity_checks, gallery,
  notifications:{total,unread}, stats, audit_log}`.
  Aldrig lösenord/hash/hemligheter; bank/Swish endast maskerat.
  `earnings`/`balance` gäller arbetare, `spending` kund.
- `POST /api/admin/users/:id/send-password-reset` →
  `201 {ok, password_reset:{...som ovan}, user}`.
- `POST /api/admin/users/:id/temporary-password` →
  `201 {ok, temporary_password, must_change_password:true, note, user}`.
  Lösenordet visas endast en gång, lagras som hash och loggas aldrig.
- `POST /api/admin/users/:id/resend-activation` `{channel?:"email"|"sms"}`
  → `201 {ok, already_activated:false, channel, activation, email_verification|sms_verification, user}`
  eller `{ok, already_activated:true, ...}` om kontot redan är aktiverat.
- `POST /api/admin/users/:id/block` `{reason?}` /
  `POST /api/admin/users/:id/unblock` →
  `{ok, account_blocked, blocked, user}`. Admin-konton kan inte
  spärras/hanteras via dessa endpoints.

### Admin-auditlogg

Alla adminåtgärder mot användare, reklamationer och support loggas i
`admin_audit_log` (admin, åtgärd, mål, JSON-detaljer utan hemligheter):
`user.create`, `user.update` (inkl. e-post/telefon gammalt→nytt i
`details.changes`), `user.status_update`, `user.request_completion`,
`user.detail_view`, `user.send_password_reset`,
`user.temporary_password`, `user.resend_activation`, `user.block`,
`user.unblock`, `user.id_card_block`, `user.id_card_unblock`,
`user.delete`, `complaint.decide`, `support.reply`, `support.status`,
`support.sos_resolve`, `support.booking_message`, `booking.assign`,
`payment.payout`. Vid radering/anonymisering skrubbas tidigare
auditdetaljer om personen; själva `user.delete`-raden (utan
personuppgifter) behålls.

`GET /api/admin/audit-log?target_user_id=&admin_id=&action=&target_type=&limit=`
→ `{entries:[{id,admin_id,admin_name,action,target_type,target_id,target_user_id,target_user_name,details,created_at}], total, limit}`.

### Supportassistent och supportärenden

- `POST /api/support/assistant` (inloggad)
  `{message, booking_id?, escalate?, subject?}` – regelbaserad
  assistent (`supportAssistantAnswer` i `logic.js`) som svarar med
  användarens egen kontext om bokning, betalning/saldo, profil,
  reklamation, SOS, konto/lösenord och navigation →
  `{ok, answer, topic, category, suggested_actions:[{key,label,target}], escalate_recommended, escalate_requested, priority, escalated, ticket}`.
  Med `escalate:true` (eller "prata med en människa/admin") skapas ett
  ärende i `support_tickets`/`support_messages` och svaret är `201`
  med `ticket`. SOS ger `priority:"urgent"` och påminner om 112.
- `POST /api/support/tickets` `{message, category?, subject?, booking_id?, priority?}`
  skapar ärende manuellt; `GET /api/support/tickets` → `{tickets}` (egna);
  `GET /api/support/tickets/:id` → `{ticket}`;
  `POST /api/support/tickets/:id/messages` `{message}` svarar och
  öppnar ärendet igen. Ticket-form:
  `{id,user_id,booking_id,category,subject,status,priority,source,assigned_admin_id,created_at,updated_at,resolved_at,messages:[{id,ticket_id,sender_id,sender_role:"user"|"admin"|"assistant",sender_name,body,is_read,created_at}],booking,unread_for_admin,unread_for_user}`.
- Admin: `GET /api/admin/support/tickets?status=` →
  `{tickets (med user), statuses, categories}`;
  `GET /api/admin/support/tickets/:id`;
  `POST /api/admin/support/tickets/:id/reply` `{message, status?}`
  (standardstatus `waiting_user`);
  `POST|PUT /api/admin/support/tickets/:id/status`
  `{status:"open"|"in_progress"|"waiting_user"|"resolved"|"closed", priority?}`.
  Svar/status auditloggas och användaren notifieras.

### Reklamation: refund_pct-split (0–100 %)

Admin beslutar `refund_pct` = andelen av **arbetarens del** av
kundpriset som återbetalas till kunden. Arbetarens del är kundpriset
minus serviceavgiften, det vill säga arbetspriset efter serviceavgift
plus eventuellt materialtillägg. **Plattformen behåller alltid hela
serviceavgiften**, även vid `refund_pct=100`; återbetalningen tas helt
från arbetarens del, proportionellt inklusive materialtillägget.
Invariant: `refund_total + worker_amount + platform_amount = total_price`.
Exempel (samma som Space): kundpris 740 kr (arbete 600 + material 50 +
serviceavgift 90), arbetarens del 650 kr, `refund_pct=25` → kund 163,
arbetare 487, plattform 90. I kodversionens pris (749 kr = arbete 700 +
material 49, serviceavgift 105, arbetarens del 644) ger 40 % → kund
258, arbetare 386, plattform 105.

- `GET /api/admin/complaints/:id/refund-preview?pct=40`
  (alias `refund_pct`/`discount_pct`) →
  `{ok, complaint_id, booking_id, complaint_status, refund_pct, split,
  work_price, supplies_fee, total_price, worker_share_amount,
  work_refund_amount, material_refund_amount, refund_amount,
  refund_total, remaining_work_amount, worker_work_amount,
  material_to_worker_amount, worker_amount,
  platform_commission_amount, service_fee_amount, platform_amount,
  commission_pct, payment}` där `split` innehåller samma fält plus
  `labor_price`, `material_fee`, `customer_paid_total`,
  `worker_share_before_refund`, `supplies_refund_amount`,
  `customer_refund_total`, `supplies_to_worker_amount`,
  `worker_remaining_amount`, `service_fee_remaining_amount`,
  `material_refunded` och `rule`.
- `POST /api/admin/complaints/:id/decide` – bakåtkompatibelt
  `{resolution:"recleaning"|"discount"|"full_payout", discount_pct?, note?}`
  och nytt `{refund_pct:0..100, note?}` (utan `resolution` härleds den:
  0 = full utbetalning, >0 = prisavdrag). Svar:
  `{ok, resolution, refund_pct, refund_amount, refund_total,
  worker_amount, platform_commission_amount, split, complaint, booking, payment}`.
  Betalning (`worker_amount`/`commission_amount`/`refund_amount`,
  status `released`/`partially_refunded`), bokning
  (`worker_amount`/`commission_amount`, `dispute_status:"resolved"`)
  och reklamation (splitfälten + `discount_pct`/`refund_pct`) uppdateras,
  båda parter notifieras med beloppen och beslutet auditloggas.
  Omstädning håller betalningen som förut (`split:null`).

## Bokning steg för steg

Kundbokningen är en guide med sex korta skärmar: tjänst, datum/tid/timmar,
adress/insläpp, material/önskemål, städare och sammanfattning/pris.
"Boka direkt" från en städarprofil eller favorit låser den valda städaren,
visar den i alla steg och öppnar guiden på steg 1. Snabbokning använder
samma guide med snabbmatchning. Varje steg valideras separat, utkastet
bevaras fram och tillbaka, och lyckad bokning visas på en egen
bekräftelsesida.


## Enkla sidor: dagsplan, inkomstmål, problemcenter

- **Erbjudande (egen sida + popup):** exakt adress, restidskort
  (grön/gul/röd: föregående adress → nästa adress, avstånd, restid,
  buffert, ledig lucka, åk senast) och arbetarens egen del före
  skatt (serviceavgift redan dragen), skatt och kvar efter skatt.
  Kundens exakta pris visas aldrig för arbetaren. Knapparna är
  **Jag hinner – acceptera** (ett tryck) och
  **För tight – skicka vidare** (ingen påföljd).
- **Smart dagsplanering** (`GET /api/worker/day-plan?date=`): dagens
  rutt i ordning, lediga luckor och närliggande lediga uppdrag som
  passar i luckorna.
- **Inkomstmål** (`GET/PUT /api/worker/income-goal`): mål per månad,
  klart + accepterat, framsteg och ca antal uppdrag kvar.
- **Prisförslag** finns på sidan Pris & material.
- **Påminnelser:** app + e-post till accepterad arbetare 24 h, 2 h och
  30 min före start med adress, tid, restid och arvodesuppdelning.
- **Sjuk/sen skip:** ersättare söks automatiskt (erbjudande till
  närliggande arbetare) och admin varnas direkt. "Jag är sjuk" fungerar
  även mindre än 2 timmar före start.
- **Boka samma städare igen** med ett tryck på kundens startsida.
- **Admin problemcenter** (`GET /api/admin/problem-center`): bara
  reklamationer, SOS, sena skip och uppdrag utan städare. Admin landar
  där; kund/arbetare landar på enkla startsidor per roll.

## Månadslön den 27:e

- Släppta uppdrag (efter 48 timmars reklamationsfönster) samlas i
  arbetarens saldo och betalas ut en gång i månaden, precis som en
  vanlig lön: **lönedag den 27:e**, eller närmaste vardag före om
  27:e är lördag, söndag eller svensk bankhelgdag.
- **Brytdatum den 20:e:** släppt till saldot senast 20:e ingår i
  månadens lön den 27:e; släppt efter 20:e ingår i nästa månads lön.
  Sen reklamationslösning efter att en periods lön körts rullar
  vidare till nästa öppna period.
- **Arbetare – Saldo:** tjänat efter skatt stort, nästa lön 27:e
  och en liten rad med uppdrag/timmar denna månad. Egna sidor för
  lönespecifikationer och uppdragshistorik.
- **Lönespecifikationer** på egen sida per månad: arbetarens del
  före skatt, serviceavgiften som en enda månadstotal (redan
  dragen, aldrig per uppdrag), skatt och kvar efter skatt.
  Varje uppdragsrad visar bara netto efter skatt. Kundens total
  visas aldrig. Status samlas/klar/utbetald samt utskrift/PDF-vy.
  Notis i app + e-post när specifikationen är klar efter
  brytdatumet och när lönen betalats ut.
- **Admin – Lön den 27:e:** välj period, se arbetare och summor,
  kör förfallen lön, markera enskild arbetare betald (inte före
  lönedagen) och exportera CSV. Scheduler/lazy-process skapar
  lönespecar och notifierar efter brytdatum; själva utbetalningen
  körs av admin (testläge tills bankavtal kopplats).
- Skatt **32 %** dras automatiskt i beräkningarna; belopp i appen
  visas efter skatt; lönespecifikationen visar arbetarens del, månadens serviceavgift, skatt och netto.
- API: `GET /api/worker/payroll`, `GET /api/worker/payslips`,
  `GET /api/worker/payslips/:period`, `GET /api/payroll/calendar`,
  `GET /api/admin/payroll?period=YYYY-MM`,
  `POST /api/admin/payroll/process-due`,
  `POST /api/admin/payroll/:period/workers/:workerId/mark-paid`,
  `GET /api/admin/payroll/:period/export.csv`.

## Datumordning (Europe/Stockholm)

- Alla bokningsdatum/-tider är svensk lokaltid, oavsett serverns
  tidszon. Passerade datum går aldrig att boka: är det 26 december
  går 25 december inte, och idag går bara tider som fortfarande
  ligger framför oss. Servern svarar `400 PAST_DATE_TIME`.
- Samma regel gäller manuell bokning, snabbokning, återkommande
  start/återupptagning, boka igen med valt datum, accept av
  erbjudande, admin-tilldelning och arbetarens kalenderundantag
  (passerad dag, eller idag med passerad start-/sluttid).
  Kalendern i appen stänger passerade dagar och tider.
- Enkel ordning i profilerna: kunden ser **Kommande**, **Klara**
  och **Avbokade**; arbetaren ser **Kommande**, **Gjorda av dig**
  och **Avbokade / skip**. Kommande ligger närmast först, klara
  och avbokade med senaste datum först. Ett uppdrag arbetaren
  skippade ligger under Avbokade/skip med texten ”Skippad av dig”,
  även om någon annan senare gjorde det. Klara uppdrag märks
  tydligt ”Klart” för kunden och ”Gjort av dig” för arbetaren.
