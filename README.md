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
- **Konto:** registrering med profilbild, sparade adresser, favoriter,
  bokningshistorik och bankuppgifter för återbetalning (visas maskerade).
- **Betalning efter slutfört arbete:** pengarna hålls av DCleaning och
  släpps till städaren först när jobbet är klart. Priset visas uppdelat:
  timpris × timmar, varav serviceavgift.

## Arbetarpanel

- **Registrering med profilbild, CV och dokument** (CV/ID/certifikat).
  Kontot blir aktivt först efter admin-godkännande.
- **Detaljerad profil:** det kunden ser (bild, presentation, betyg,
  recensioner, erfarenhet, språk, färdigheter, område, timpris) + det admin
  behöver (telefon, postnummer, dokument, bankuppgifter).
- **Prisförslag:** DCleaning föreslår ett rimligt timpris utifrån område,
  erfarenhet, betyg och efterfrågan. Städaren sätter alltid eget pris.
- **Saldo & utbetalningar:** tillgängligt saldo, väntande belopp, totalt
  intjänat och kommande utbetalningar till bankkontot (clearing/kontonr
  eller IBAN, alltid maskerat i gränssnittet). Serviceavgift standard 15 %.

## Adminpanel

- **Ansökningsgranskning med automatiserad analys:** kompletthet, riskpoäng,
  checklista och rekommendation godkänn/granska/avslå. Admin kan öppna
  CV/dokument och fattar alltid beslutet själv.
- Statistik, användare, bokningar, betalningar (hållen → släppt → utbetald)
  med städarens maskerade bankkonto och knapp för test-utbetalning,
  recensioner, serviceavgift och tjänstehantering.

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
| Säkerhet | JWT, bcrypt, rollbehörighet i backend, maskerade bankuppgifter |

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

**Testa hela flödet:** registrera en ny kund med profilbild → boka en
städare → registrera en ny arbetare med profilbild och CV → logga in som
admin, granska ansökan och dokument, godkänn → arbetaren lägger in
bankuppgifter, accepterar uppdraget, markerar klart → betalningen släpps →
admin markerar test-utbetalning som betald.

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
│   ├── uploads/         Dokument (CV/ID) och profilbilder
│   └── .env.example     Mall för miljövariabler
└── README.md
```
