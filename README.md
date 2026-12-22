# 🧹 Städplattformen – Airbnb/Uber för städning

En komplett digital städplattform med tre paneler: **kund**, **arbetare** och **admin**.
Allt på svenska, responsivt för mobil, surfplatta och dator.

> ⚠️ **Testversion.** Betalningar är simulerade tills Stripe kopplas, och
> demo-kontona nedan är **endast för test** – ta bort dem innan riktig lansering.

## Steg 1 – Kundpanel (Airbnb/Uber-stil)

- **Arbetarkatalog:** se alla godkända städares profiler med betyg, antal
  slutförda jobb, timpris, avstånd (via postnummer), erfarenhet, språk och
  färdigheter. Sortera på närmast, bäst betyg eller lägst pris; sök på
  namn/stad/färdighet.
- **Arbetarprofil:** klicka på en städare och läs **alla kundrecensioner** med
  betygsfördelning innan du bokar.
- **Två sätt att boka:**
  - *Välj städare själv* – bokningen går bara till den valda städaren, pris =
    städarens timpris × timmar.
  - *Snabbast möjligt (auto)* – bokningen skickas till godkända, tillgängliga
    städare sorterade närmast din adress; första som accepterar får jobbet.
- **Kundprofil:** sparade adresser, bokningshistorik, favoriter (❤️).
- **Betalning efter slutfört arbete:** pengarna hålls av plattformen och
  släpps till städaren först när jobbet är klart (Airbnb-modell). Priset
  visas uppdelat: timpris × timmar, varav plattformens serviceavgift.

## Steg 2 – Arbetarpanel

- **Detaljerad profil:** det kunden ser (presentation, betyg, recensioner,
  erfarenhet, språk, färdigheter, område, timpris) + det admin behöver
  (telefon, postnummer, dokument).
- **Registrering med CV/dokument:** ladda upp CV, ID-handling och certifikat.
  Kontot blir aktivt **först efter admin-godkännande** – innan dess syns inga
  uppdrag.
- **Prisförslag (Airbnb-stil):** plattformen föreslår ett rimligt timpris
  utifrån område, erfarenhet, betyg och efterfrågan, med förklaring per
  faktor och rekommenderat spann. Arbetaren sätter alltid eget pris.
- **Saldo & utbetalningar:** tillgängligt saldo, väntande belopp, totalt
  intjänat, kommande utbetalningar med datum (3 dagar efter slutfört jobb),
  bokningshistorik och recensioner. Plattformen tar serviceavgift/provision
  (standard 15 %, ställs in av admin).

## Steg 3 – Adminpanel med automatisering

- **Ansökningsgranskning med AI-stöd:** varje ansökan (arbetare och kund)
  analyseras automatiskt – kompletthetskontroll, riskpoäng, checklista
  (profil, CV, ID, dubbletter, tidigare nekade ansökningar, prisrimlighet)
  och en rekommendation *godkänn / granska / avslå* med motivering.
  **Admin fattar alltid beslutet själv** – systemet godkänner aldrig automatiskt.
- Godkänn/avslå med anteckning som skickas till användaren.
- Statistik (kunder, arbetare, bokningar auto/manuell, omsättning, provision,
  hållna belopp, utbetalningar som väntar), alla bokningar, betalningar med
  status (hållen → släppt → utbetald) och knapp för att markera utbetalning,
  recensioner, provisionsinställning och tjänstehantering.

## Teknik

| Del | Teknik |
|---|---|
| Frontend | React + Vite |
| Backend | Node.js + Express, REST API |
| Databas | SQLite (inbyggd i Node, ingen extra installation) |
| Realtid | Socket.IO-notifikationer |
| Betalning | Simulerad i test; Stripe förberett |
| Säkerhet | JWT, bcrypt, rollbehörighet i backend |

## Kom igång (testa lokalt)

Krav: **Node.js 22 eller nyare** (https://nodejs.org).

```bash
cd server
npm install
npm start
```

Öppna **http://localhost:4000**. Backend serverar den färdigbyggda frontend
(`client/dist`). Demo-data skapas automatiskt första gången.

Utveckling med hot reload (två terminaler):

```bash
cd server && npm install && npm run dev     # backend :4000
cd client && npm install && npm run dev     # frontend :5173
```

Ändrar du frontend-koden: bygg om med `cd client && npm run build`.

## Demo-konton (endast test!)

| Roll | E-post | Lösenord |
|---|---|---|
| Admin | `admin@stad.se` | `admin123` |
| Kund | `kund@demo.se` | `kund123` |
| Arbetare (Sara, Malmö) | `arbetare@demo.se` | `arbet123` |
| Arbetare (Erik, Maja) | `erik@demo.se`, `maja@demo.se` | `arbet123` |
| Arbetare som väntar på godkännande (Nils) | `nils@demo.se` | `arbet123` |

**Testa hela flödet:** logga in som kund → bläddra bland städare, läs
recensioner → boka Sara manuellt (eller auto) → logga in som Sara, acceptera,
börja, markera klar → se betalningen släppas i hennes saldo → betygsätt som
kund. Logga in som admin → Ansökningar → se AI-analysen av Nils ansökan →
godkänn → markera utbetalning som betald under Betalningar.

> Databasen ligger i `server/data.sqlite` – radera filen för att börja om
> från noll (demo-data skapas igen vid nästa start).

## Ladda upp på GitHub

Projektet är redo för GitHub (`.gitignore` utesluter `node_modules`,
databas, uppladdade dokument och `.env`):

```bash
cd stadplattform
git init
git add .
git commit -m "Städplattformen – kund, arbetare och adminpanel"
git branch -M main
git remote add origin https://github.com/DITT-ANVÄNDARNAMN/stadplattform.git
git push -u origin main
```

Skapa först ett tomt repo på github.com (utan README), kopiera dess URL och
använd den i `git remote add origin`. Lägg **aldrig** API-nycklar eller
lösenord i koden – de hör hemma i `server/.env` (som är gitignore:ad).

Obs: GitHub Pages kan bara visa statiska sidor, så den här appen (med
backend + databas) körs lokalt eller på en server – se Deploy nedan.

## Riktiga betalningar med Stripe (nästa steg)

Utan Stripe-nycklar körs **simulerade testbetalningar** – tydligt märkt i
gränssnittet, inga riktiga pengar dras. För riktiga betalningar:

1. Skapa konto på https://stripe.com, hämta testnycklar (Developers → API keys).
2. Kopiera `server/.env.example` till `server/.env`, fyll i
   `STRIPE_SECRET_KEY=sk_test_...` och en egen `JWT_SECRET`.
3. Starta om servern – bokningar skapar då Stripe PaymentIntents.

För skarp drift i Sverige krävs företag, live-aktiverat Stripe-konto och
Stripe Connect för utbetalningar till arbetare. Datamodellen är förberedd:
varje betalning sparar belopp, serviceavgift, arbetarens del och
utbetalningsstatus (held → released → paid).

## Deploy (publicera på riktigt)

En liten VPS (Hetzner/DigitalOcean) eller Railway/Render:

1. `cd client && npm install && npm run build`
2. Miljövariabler: `PORT`, `JWT_SECRET` (lång slumpsträng), `STRIPE_SECRET_KEY`.
3. `cd server && npm install && npm start` bakom nginx/Caddy med HTTPS + domän.
4. Backup på `server/data.sqlite` och `server/uploads/`.
5. **Ta bort demo-kontona** och byt alla lösenord innan lansering.

## Projektstruktur

```
stadplattform/
├── client/              React-frontend (Vite)
│   └── src/App.jsx      Startsida, katalog, kund-/arbetar-/adminpanel
├── server/
│   ├── src/index.js     REST API, auth, bokningar, betalningar, Socket.IO
│   ├── src/logic.js     Avstånd, prisförslag, ansökningsanalys (AI-stöd)
│   ├── src/db.js        Databasschema + migrationer (SQLite)
│   ├── src/seed.js      Demo-konton (endast test) och tjänster
│   ├── uploads/         Arbetarnas dokument (CV/ID)
│   └── .env.example     Mall för miljövariabler
└── README.md
```
