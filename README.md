# DCleaning – snabb & smidig städning

**DCleaning** kopplar kunder med granskade städare för **hem, kontor och
lokal**. Kunden väljer sin egen städare bland profiler med betyg och
recensioner – eller låter DCleaning skicka den närmaste lediga direkt.
Städare bestämmer sina egna tider, sätter sitt timpris och får betalt efter
varje slutfört jobb.

Idén och plattformen skapades av **Omid Nikzad**, systemutvecklare.

Tre paneler: **kund**, **arbetare** och **admin**. Allt på svenska,
responsivt för mobil, surfplatta och dator.

> ⚠️ **Testversion.** Betalningar och bankutbetalningar körs i testläge
> tills riktiga avtal kopplas (se nedan). Demo-kontona är endast för test –
> ta bort dem innan riktig lansering.

## Startsidan

Professionell marknadsföringssida med DCleaning-logo: snabb och billig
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
  efteråt skickas en **6-siffrig SMS-kod** till mobilen som bekräftas i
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
  erfarenhet, språk, färdigheter och **nivåbadge (🥉 Brons / 🥈 Silver /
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
  **SMS-kod**; i steg 2 kompletteras adress, betalning/Swish och Mobilt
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
- **Dricks:** efter slutfört arbete kan kunden ge dricks (50/100/200 kr
  eller eget belopp 10–2 000 kr) som går **oavkortat till städaren**.
- **Avbokningsregler:** **gratis fram till 24 timmar före start** (och
  alltid om uppdraget ännu inte accepterats). Sen avbokning av ett
  accepterat uppdrag kostar **50 % av priset**; städaren får avgiften
  minus serviceavgift som ersättning och resten återbetalas. Appen visar
  exakt avgift/återbetalning innan kunden bekräftar avbokningen.
- **Betalningsskydd:** pengarna hålls av DCleaning under jobbet. Efter
  slutfört arbete har kunden **48 timmar** att bekräfta att hen är nöjd
  (pengarna släpps direkt) eller **reklamera** med beskrivning och bild
  (utbetalningen fryses tills admin beslutat). Säger kunden inget på 48
  timmar släpps betalningen automatiskt till städaren. Priset visas
  uppdelat: timpris × timmar, varav serviceavgift.

## Arbetarpanel

- **Registrering i två steg:** steg 1 är namn, mobil, lösenord, villkor
  och **SMS-kod**; i steg 2 kompletteras profilbild, CV, adress/område,
  erfarenhet, färdigheter, timpris, bank/Swish och Mobilt BankID enligt
  checklistan med progress %. Arbetaren syns inte i katalogen och kan
  inte ta uppdrag förrän profilen är 100 % komplett **och** admin
  godkänt ansökan.
- **Detaljerad profil:** det kunden ser (stor bild, rubrik, presentation,
  statistik, betyg, all kundfeedback, erfarenheter, färdighetstaggar, språk,
  område, timpris) + det admin behöver (telefon, postnummer, dokument,
  bankuppgifter). Arbetaren kan ladda upp **jobbgalleribilder** (max 24,
  med bildtext) som visas på profilen och som omslag på städarkortet, och
  spara sitt **arbetsområde via position** så kunder ser ungefärligt
  avstånd.
- **Prisförslag:** DCleaning föreslår ett rimligt timpris utifrån område,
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
- **Saldo & utbetalningar:** tillgängligt saldo (inklusive släppt dricks
  och sen avbokningsersättning), belopp som väntar på
  kundbekräftelse (48h), fryst belopp vid reklamation, totalt intjänat och
  kommande utbetalningar till bankkontot (clearing/kontonr eller IBAN,
  alltid maskerat i gränssnittet). Serviceavgift standard 15 %.

## Adminpanel

- **Ansökningsgranskning med automatiserad analys:** kompletthet, riskpoäng,
  checklista (inklusive SMS-verifieringsstatus) och rekommendation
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

## Anti-kringgående

- **Användarvillkor vid registrering** (kund och arbetare måste godkänna,
  version + tidpunkt sparas): bokningar som inleds via DCleaning ska
  genomföras och betalas via DCleaning i **12 månader**; vid brott kan
  kontot stängas av och serviceavgiften krävas in. Villkorstexten hämtas
  från `GET /api/terms`.
- **Kontaktuppgifter dolda:** lediga uppdrag visar bara område/postnummer
  – ingen exakt adress, anteckning eller telefon/e-post. Privata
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

Varje registrerad arbetare får direkt ett **unikt DCleaning-ID**
(`DC-ÅÅÅÅ-XXXX`, t.ex. `DC-2026-0005`) som aldrig ändras. Syftet är att
arbetaren inte ska kunna skicka en annan person i sitt ställe:

- **Digitalt ID-kort i arbetarpanelen** (fliken ”Mitt ID-kort”): foto,
  namn, arbetar-ID, betyg, BankID-/SMS-status och en **QR-kod med
  roterande 6-siffrig engångskod** som byter var 30:e sekund. En
  skärmdump av kortet kan därför inte återanvändas av en ersättare.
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
  DCleanings skriftliga godkännande i förväg – brott leder till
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
- **Ring-knapp i testläge:** simulerad samtalsskärm i appen (ringer →
  svara/avvisa → pågående med timer → lägg på). Samtal loggas i
  `booking_calls`; ringande samtal utan svar markeras missade efter
  60 sekunder. I testläge kan uppringaren simulera svar för att testa
  ensam (`simulate: true`, markeras i loggen). **Inget riktigt samtal
  kopplas och inga nummer visas.**

API: `GET/POST /api/bookings/:id/chat`,
`GET /api/bookings/:id/chat/images/:messageId`,
`POST /api/bookings/:id/chat/call`,
`POST /api/bookings/:id/chat/call/:callId/answer|decline|end`.
Bokningsobjektet innehåller `chat` (öppen/stängd + anledning +
stängningstid) och `chat_unread`. `GET /api/config` visar
`voiceProvider`/`voiceTestMode`.

### Riktiga samtal via Twilio Voice (dolda nummer)

Testläget byts mot riktiga samtal först när DCleaning har företag,
Twilio-konto och avtal. Principen är **nummer-maskering (proxy)** så
kund och arbetare aldrig ser varandras privata nummer:

1. Skapa Twilio-konto, köp ett svenskt nummer (kräver
   adress-/identitetsverifiering hos Twilio) som blir DCleanings
   proxy-nummer, och skapa en TwiML App för Voice.
2. Sätt i `server/.env`: `VOICE_PROVIDER=twilio`,
   `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` (samma konto som SMS),
   `TWILIO_VOICE_NUMBER` (proxy-numret, E.164) och
   `TWILIO_TWIML_APP_SID`. Lägg aldrig nycklar i koden/GitHub.
3. Backend skapar då antingen (a) en **Voice Access Token** (JWT) åt
   den inloggade användaren så samtalet går app-till-app via Twilio
   Voice SDK, eller (b) ett **proxy-samtal** där Twilio ringer båda
   parter från proxy-numret och kopplar ihop dem. Alternativ (a)
   rekommenderas: numren lämnar aldrig servern, samtalet sker i appen
   och kan begränsas till bokningar där chatten är öppen.
4. Webhooks från Twilio (status: ringing/answered/completed) uppdaterar
   `booking_calls` med varaktighet; validera Twilios signatur
   (`X-Twilio-Signature`) på alla webhooks.
5. Kostnad: per minut + nummerhyra hos Twilio – budgetera och sätt
   samtalsgräns per bokning. Inspelning av samtal kräver tydlig
   information/samtycke (GDPR) och är avstängt som standard.

Tills detta är kopplat ska `VOICE_PROVIDER=test` användas och
samtalsskärmen märkas som testläge i appen, precis som nu.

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
  slutförda jobb i databasen, visas som badge på kort/profil, **Guld
  sorteras först** som standard i katalogen, och profilen/arbetarpanelen
  visar kraven för nästa nivå (jobb/recensioner/betyg kvar).
  API: `level` på `GET /api/workers(/:id)`, `GET /api/worker/level`
  och i `GET /api/worker/income`.
- **RUT-kalkylator:** på startsidan (reglage för timmar/timpris +
  tillfällen per månad) och som API `GET /api/rut-calculator?hours=3&rate=349`
  → pris före RUT, RUT-belopp (50 %) och pris efter RUT. Priser i appen
  visas före RUT; kalkylatorn är en uppskattning – RUT kräver att
  kunden har rätt till avdraget och att företaget hanterar ansökan.
- **Dricks:** `POST /api/bookings/:id/tip` efter slutfört arbete
  (10–2 000 kr, en gång per bokning). Dricksen lagras i `tips` + som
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

## SMS-kodaktivering

Nya kund- och arbetarkonton aktiveras med en **6-siffrig SMS-kod** till
mobilnumret som anges vid registrering:

- Koden gäller som standard i **10 minuter**, tål max **5 felaktiga
  försök** och kan skickas om efter **60 sekunders** nedkylning.
  Inställningar: `SMS_CODE_TTL_SECONDS`, `SMS_CODE_MAX_ATTEMPTS` och
  `SMS_RESEND_COOLDOWN_SECONDS` i `server/.env`.
- Kunden kan komplettera profilen direkt men **inte boka** förrän koden
  bekräftats och steg 2 är 100 % klart. Arbetaren kan ladda upp
  CV/dokument men **inte se eller acceptera uppdrag** förrän mobilen är
  verifierad, steg 2 är klart och admin godkänt ansökan. Endast
  godkända städare med komplett profil syns i katalogen.
- Byter användaren mobilnummer i profilen nollställs verifieringen och en
  ny kod krävs.
- Koden lagras aldrig i klartext i databasen – endast som HMAC-hash
  (`sms_verifications`), med status, försök och utgångstid.
- Admin ser SMS-verifieringsstatus i ansökningsgranskningen,
  användarlistan och översikten (antal konton utan verifiering).
- Befintliga konton i en äldre databas markeras som verifierade vid
  migrationen så ingen låses ute; demo-kontona är verifierade för test.
  Alla nya registreringar måste verifiera.

### Testläge (standard)

`SMS_PROVIDER=test` skickar **ingen riktig SMS**. Koden visas som tydligt
märkt testkod direkt i appen efter registrering (och loggas på servern),
så hela flödet kan testas lokalt utan leverantör.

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
ELKS_FROM=DCleaning               # godkänt avsändarnamn/nummer hos 46elks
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
  Betalningen hålls av DCleaning tills arbetet är slutfört, precis som kort.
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
  i BankID-appen → verifierad identitet tillbaka till DCleaning).

Sätt `SWISH_TEST_MODE=0` / `BANKID_TEST_MODE=0` först när avtal och
nycklar/certifikat är på plats – tills dess vägrar servern låtsas vara skarp.

## Position & karta (Google Maps)

Kartvyn och avståndssorteringen fungerar **utan API-nyckel**: kundens
position hämtas med webbläsarens geolocation (kräver kundens tillstånd och
HTTPS i skarp drift), städaren sparar sitt arbetsområde i profilen, och
avstånd räknas med haversine. Utan position faller systemet tillbaka på
postnummeruppskattning.

Vill ni senare ha riktig karta med gator, vägbeskrivning och adress-sök
kopplas **Google Maps Platform** in:

1. Skapa projekt i Google Cloud Console och aktivera *Maps JavaScript API*,
   *Geocoding API* och ev. *Places API* (kräver faktureringskonto).
2. Skapa en API-nyckel och begränsa den till er domän (HTTP referrers).
3. Sätt `GOOGLE_MAPS_API_KEY` i `server/.env` (se `.env.example`) och ladda
   Maps JS i frontend med nyckeln; byt då den enkla nålkartan mot Google
   Maps-markörer och använd Geocoding för att översätta adress/postnummer
   till koordinater vid bokning.
4. Behåll integritetsregeln: visa bara ungefärligt område för städare,
   aldrig exakt hemadress, före bekräftad bokning.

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
| Databas | SQLite (inbyggd i Node) + valfri Firebase-spegling |
| Realtid | Socket.IO-notifikationer |
| Betalning | Testläge; Stripe förberett |
| Säkerhet | JWT, bcrypt, SMS-kodaktivering, rollbehörighet i backend, maskerade bankuppgifter |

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
| Admin (DCleaning) | användarnamn `Omid2020` | sätts i `server/.env` |
| Admin (demo) | `admin@stad.se` | `admin123` |
| Kund | `kund@demo.se` | `kund123` |
| Arbetare (Sara, Malmö) | `arbetare@demo.se` | `arbet123` |
| Arbetare som väntar på godkännande (Nils) | `nils@demo.se` | `arbet123` |

**Testa hela flödet:** registrera en ny kund i steg 1 (namn, mobil,
lösenord, villkor), bekräfta SMS-testkoden och komplettera steg 2 till
100 % (adress, Swish, BankID-test) → boka en städare → registrera en ny
arbetare i steg 1, bekräfta SMS-testkoden, komplettera steg 2 till 100 %
(profilbild, CV, adress/område, erfarenhet, färdigheter, timpris,
bank/Swish, BankID-test) → logga in som admin, granska ansökan
(kompletteringsgrad + SMS-status) och dokument, godkänn → arbetaren
accepterar uppdraget (först då syns adress/kontakt), markerar klart →
kunden bekräftar nöjdhet eller
reklamerar inom 48h → admin beslutar vid reklamation och markerar
test-utbetalning som betald. Auto-släppningen efter 48h kan testas med
`DCLEANING_ALLOW_TIME_SIMULATION=1` + `POST /api/admin/payments/process-due`
med `simulate_now` (endast test, aldrig i drift).

> Databasen ligger i `server/data.sqlite` – radera filen för att börja om
> (demo-data skapas igen vid nästa start).

## Ladda upp på GitHub

```bash
cd stadplattform
git init
git add .
git commit -m "DCleaning – kund, arbetare och adminpanel"
git branch -M main
git remote add origin https://github.com/DITT-ANVÄNDARNAMN/dcleaning.git
git push -u origin main
```

`.gitignore` utesluter `node_modules`, databas, uppladdade dokument/bilder
och `.env`. Lägg **aldrig** lösenord eller API-nycklar i koden.

## Deploy (publicera på riktigt)

En liten VPS eller Railway/Render:

1. `cd client && npm install && npm run build`
2. Miljövariabler: `PORT`, `JWT_SECRET`, `ADMIN_PASSWORD`, ev. Stripe/Firebase.
3. `cd server && npm install && npm start` bakom nginx/Caddy med HTTPS + domän.
4. Backup på `server/data.sqlite` och `server/uploads/`.
5. **Ta bort demo-kontona** och byt alla lösenord innan lansering.

## Projektstruktur

```
stadplattform/
├── client/              React-frontend (Vite)
│   ├── public/favicon.svg   DCleaning-logo
│   ├── src/App.jsx      Startsida, katalog, kund-/arbetar-/adminpanel
│   └── src/Chat.jsx     Chatt + samtalsskärm (bokningskopplat)
├── server/
│   ├── src/index.js     REST API, auth, bokningar, betalningar, Socket.IO
│   ├── src/logic.js     Avstånd, prisförslag, ansökningsanalys
│   ├── src/db.js        Databasschema + migrationer (SQLite)
│   ├── src/seed.js      Demo-data, tjänster och admin-konto (via .env)
│   ├── src/firebase.js  Valfri Firebase-spegling (Firestore)
│   ├── src/sweden-payments.js  Swish & Mobilt BankID (testläge)
│   ├── src/sms.js       SMS-kodaktivering (test/Twilio/46elks)
│   ├── src/chat.js      Chatt/samtal kund–arbetare (test/Twilio Voice)
│   ├── uploads/         Dokument (CV/ID) och profilbilder
│   └── .env.example     Mall för miljövariabler
└── README.md
```
