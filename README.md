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
bestäm egna tider) och ”Om oss”.

## Kundpanel

- **Städarkatalog:** godkända städares profiler med profilbild, betyg, antal
  slutförda jobb, timpris, avstånd (via postnummer), erfarenhet, språk och
  färdigheter. Sortera på närmast, bäst betyg eller lägst pris.
- **Städarprofil:** läs alla kundrecensioner med betygsfördelning innan bokning.
- **Två sätt att boka:** välj städare själv (pris = städarens timpris) eller
  ”Snabbast möjligt” (närmaste lediga städare, första som accepterar får jobbet).
- **Konto:** registrering med mobilnummer och **SMS-kodaktivering**,
  profilbild, sparade adresser, favoriter, bokningshistorik och
  bankuppgifter för återbetalning (visas maskerade). Kunden kan inte boka
  förrän mobilnumret verifierats med den 6-siffriga koden.
- **Betalningsskydd:** pengarna hålls av DCleaning under jobbet. Efter
  slutfört arbete har kunden **48 timmar** att bekräfta att hen är nöjd
  (pengarna släpps direkt) eller **reklamera** med beskrivning och bild
  (utbetalningen fryses tills admin beslutat). Säger kunden inget på 48
  timmar släpps betalningen automatiskt till städaren. Priset visas
  uppdelat: timpris × timmar, varav serviceavgift.

## Arbetarpanel

- **Registrering med mobilnummer, SMS-kodaktivering, profilbild, CV och
  dokument** (CV/ID/certifikat). Arbetaren kan inte ta uppdrag förrän
  mobilnumret SMS-verifierats **och** admin godkänt ansökan.
- **Detaljerad profil:** det kunden ser (bild, presentation, betyg,
  recensioner, erfarenhet, språk, färdigheter, område, timpris) + det admin
  behöver (telefon, postnummer, dokument, bankuppgifter).
- **Prisförslag:** DCleaning föreslår ett rimligt timpris utifrån område,
  erfarenhet, betyg och efterfrågan. Städaren sätter alltid eget pris.
- **Saldo & utbetalningar:** tillgängligt saldo, belopp som väntar på
  kundbekräftelse (48h), fryst belopp vid reklamation, totalt intjänat och
  kommande utbetalningar till bankkontot (clearing/kontonr eller IBAN,
  alltid maskerat i gränssnittet). Serviceavgift standard 15 %.

## Adminpanel

- **Ansökningsgranskning med automatiserad analys:** kompletthet, riskpoäng,
  checklista (inklusive SMS-verifieringsstatus) och rekommendation
  godkänn/granska/avslå. Admin kan öppna CV/dokument och fattar alltid
  beslutet själv. SMS-status syns även i användarlistan och översikten.
- **Reklamationskö:** kundens beskrivning och bild, fryst belopp och beslut
  med ett klick – **omstädning** (jobbet görs om, pengarna hålls tills nytt
  slutförande + 48h), **prisavdrag** i procent (återbetalas till kunden,
  resten släpps till städaren) eller **full utbetalning**. Beslutet
  meddelas båda parter.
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
- **Kontaktuppgifter dolda** tills bokningen är bekräftad (accepterad) och
  betald: lediga uppdrag visar bara område/postnummer – ingen exakt adress,
  anteckning eller telefon/e-post. Efter accept ser kund och städare
  varandras kontaktuppgifter.
- **Detektering i fritext:** telefonnummer/e-post i bokningsanteckningar,
  profiltext (bio), adressanteckningar, recensioner och reklamationer
  blockeras med varning och loggas (`contact_warnings`, syns i admin).
  Även utskrivna siffror (”noll sju…”) och +46-format upptäcks.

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
  bekräftats. Arbetaren kan ladda upp CV/dokument men **inte se eller
  acceptera uppdrag** förrän mobilen är verifierad och admin godkänt
  ansökan. Endast godkända + SMS-verifierade städare syns i katalogen.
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

- **Mobilt BankID vid registrering/profil:** kund och arbetare kan verifiera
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

**Testa hela flödet:** registrera en ny kund med profilbild (godkänn
villkoren), aktivera med testkoden som visas i appen → boka en städare →
registrera en ny arbetare med profilbild och CV, aktivera med SMS-testkoden
→ logga in som admin, granska ansökan (inklusive SMS-status) och dokument,
godkänn →
arbetaren lägger in bankuppgifter, accepterar uppdraget (först då syns
adress/kontakt), markerar klart → kunden bekräftar nöjdhet eller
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
│   └── src/App.jsx      Startsida, katalog, kund-/arbetar-/adminpanel
├── server/
│   ├── src/index.js     REST API, auth, bokningar, betalningar, Socket.IO
│   ├── src/logic.js     Avstånd, prisförslag, ansökningsanalys
│   ├── src/db.js        Databasschema + migrationer (SQLite)
│   ├── src/seed.js      Demo-data, tjänster och admin-konto (via .env)
│   ├── src/firebase.js  Valfri Firebase-spegling (Firestore)
│   ├── src/sweden-payments.js  Swish & Mobilt BankID (testläge)
│   ├── src/sms.js       SMS-kodaktivering (test/Twilio/46elks)
│   ├── uploads/         Dokument (CV/ID) och profilbilder
│   └── .env.example     Mall för miljövariabler
└── README.md
```
