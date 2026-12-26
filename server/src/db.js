// Databasval:
// - DATABASE_URL satt (t.ex. Supabase Postgres i testdeploy på Render):
//   samma synkrona API mot Postgres via pg-bridge.js. Data överlever
//   omstarter/omdeploy, till skillnad från Render gratisplans disk.
// - Annars: lokal SQLite-fil (standard lokalt, ingen konfiguration krävs).
const path = require('path');
const fs = require('fs');

function databaseUrlFromParts() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const password = process.env.SUPABASE_DB_PASSWORD || '';
  const host = process.env.SUPABASE_DB_HOST || '';
  const user = process.env.SUPABASE_DB_USER || '';
  if (!password || !host || !user) return '';
  const port = process.env.SUPABASE_DB_PORT || '5432';
  const database = process.env.SUPABASE_DB_NAME || 'postgres';
  return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${encodeURIComponent(database)}`;
}

const DATABASE_URL = databaseUrlFromParts();
const usingPostgres = Boolean(DATABASE_URL);
let db;
if (usingPostgres) {
  db = require('./pg-bridge').createPostgresDb(DATABASE_URL);
  console.log('Databas: Postgres via DATABASE_URL (Supabase/Render-testdeploy).');
} else {
  const { DatabaseSync } = require('node:sqlite');
  const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data.sqlite');
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
}

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','customer','worker')),
  status TEXT NOT NULL DEFAULT 'approved' CHECK(status IN ('pending','approved','rejected')),
  phone TEXT DEFAULT '',
  address TEXT DEFAULT '',
  bio TEXT DEFAULT '',
  available INTEGER NOT NULL DEFAULT 1,
  rating_avg REAL NOT NULL DEFAULT 0,
  rating_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  price_per_hour INTEGER NOT NULL,
  icon TEXT DEFAULT 'home',
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES users(id),
  worker_id INTEGER REFERENCES users(id),
  service_id INTEGER NOT NULL REFERENCES services(id),
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  hours REAL NOT NULL DEFAULT 2,
  address TEXT NOT NULL,
  notes TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending','accepted','in_progress','completed','reviewed','cancelled')),
  price INTEGER NOT NULL,
  commission_pct REAL NOT NULL DEFAULT 15,
  commission_amount INTEGER NOT NULL DEFAULT 0,
  worker_amount INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  amount INTEGER NOT NULL,
  commission_amount INTEGER NOT NULL DEFAULT 0,
  worker_amount INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'simulated_paid',
  method TEXT NOT NULL DEFAULT 'simulated',
  stripe_id TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL UNIQUE REFERENCES bookings(id),
  customer_id INTEGER NOT NULL REFERENCES users(id),
  worker_id INTEGER NOT NULL REFERENCES users(id),
  stars INTEGER NOT NULL CHECK(stars BETWEEN 1 AND 5),
  text TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  body TEXT DEFAULT '',
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  filename TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime TEXT DEFAULT '',
  size INTEGER DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT OR IGNORE INTO settings(key,value) VALUES ('commission_pct','15');
`);

// ---------- Migrationer (nya fält/tabeller, säkra att köra om) ----------
function tableColumns(table) {
  return usingPostgres
    ? db.prepare(
        'SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ?')
        .all(table).map(c => c.name)
    : db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
}
function addColumn(table, column, definition) {
  if (!tableColumns(table).includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    return true;
  }
  return false;
}
// Utökad profil (kund + arbetare)
addColumn('users', 'city', "TEXT DEFAULT ''");
addColumn('users', 'postal_code', "TEXT DEFAULT ''");
addColumn('users', 'area', "TEXT DEFAULT ''");               // arbetsområde
addColumn('users', 'experience_years', 'REAL DEFAULT 0');
addColumn('users', 'languages', "TEXT DEFAULT ''");
addColumn('users', 'skills', "TEXT DEFAULT ''");
addColumn('users', 'hourly_rate', 'INTEGER DEFAULT 0');        // arbetarens eget timpris (0 = använd förslag/tjänstepris)
addColumn('users', 'admin_note', "TEXT DEFAULT ''");
// Bokning: läge (manuell/auto), postnummer för avstånd, vald arbetare
addColumn('bookings', 'mode', "TEXT NOT NULL DEFAULT 'auto'");
addColumn('bookings', 'postal_code', "TEXT DEFAULT ''");
addColumn('bookings', 'city', "TEXT DEFAULT ''");
addColumn('bookings', 'requested_worker_id', 'INTEGER');
// Betalning: hålls tills arbetet är slutfört, släpps sedan, betalas ut till arbetaren
addColumn('payments', 'payout_status', "TEXT NOT NULL DEFAULT 'held'"); // held|released|paid|refunded
addColumn('payments', 'payout_date', "TEXT DEFAULT ''");
addColumn('payments', 'released_at', "TEXT DEFAULT ''");
addColumn('documents', 'doc_type', "TEXT DEFAULT 'other'");    // cv|id|certificate|other
// Dclean: användarnamn (admin), profilbild och bankuppgifter för utbetalning
addColumn('users', 'username', 'TEXT');
addColumn('users', 'photo', "TEXT DEFAULT ''");               // filnamn i uploads/photos
addColumn('users', 'bank_holder', "TEXT DEFAULT ''");
addColumn('users', 'bank_clearing', "TEXT DEFAULT ''");
addColumn('users', 'bank_account', "TEXT DEFAULT ''");
addColumn('users', 'iban', "TEXT DEFAULT ''");
addColumn('payments', 'payout_method', "TEXT DEFAULT ''");    // t.ex. test_bank_transfer
addColumn('payments', 'paid_at', "TEXT DEFAULT ''");
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username) WHERE username IS NOT NULL');
// Swish + Mobilt BankID (testläge; riktig koppling via avtal/leverantör)
addColumn('users', 'bankid_verified', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'bankid_verified_at', "TEXT DEFAULT ''");
addColumn('users', 'swish_number', "TEXT DEFAULT ''");
addColumn('payments', 'swish_reference', "TEXT DEFAULT ''");
addColumn('payments', 'swish_status', "TEXT DEFAULT ''");
db.exec(`CREATE TABLE IF NOT EXISTS identity_verifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL DEFAULT 'bankid_test',
  status TEXT NOT NULL DEFAULT 'pending',
  reference TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT DEFAULT ''
)`);

// Anti-kringgående: godkända användarvillkor + logg över försök att dela
// kontaktuppgifter utanför plattformen (telefon/e-post i textfält).
addColumn('users', 'terms_accepted_at', "TEXT DEFAULT ''");
addColumn('users', 'terms_version', "TEXT DEFAULT ''");
db.exec(`CREATE TABLE IF NOT EXISTS contact_warnings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  booking_id INTEGER REFERENCES bookings(id),
  field TEXT NOT NULL DEFAULT '',
  detected_type TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
// Reklamation + betalningsskydd: efter slutfört arbete väntar betalningen
// på kundens bekräftelse i 48h. Reklamation fryser utbetalningen tills
// admin beslutat; tystnad i 48h släpper automatiskt till arbetaren.
addColumn('bookings', 'completed_at', "TEXT DEFAULT ''");
addColumn('bookings', 'confirmation_deadline', "TEXT DEFAULT ''");
addColumn('bookings', 'customer_confirmed_at', "TEXT DEFAULT ''");
addColumn('bookings', 'dispute_status', "TEXT NOT NULL DEFAULT 'none'"); // none|open|resolved
addColumn('payments', 'refund_amount', 'INTEGER NOT NULL DEFAULT 0');
addColumn('payments', 'frozen_at', "TEXT DEFAULT ''");
db.exec(`CREATE TABLE IF NOT EXISTS complaints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  customer_id INTEGER NOT NULL REFERENCES users(id),
  worker_id INTEGER REFERENCES users(id),
  description TEXT NOT NULL,
  photo TEXT DEFAULT '',
  photo_original_name TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')),
  resolution TEXT DEFAULT '' CHECK(resolution IN ('','recleaning','discount','full_payout')),
  discount_pct REAL NOT NULL DEFAULT 0,
  refund_amount INTEGER NOT NULL DEFAULT 0,
  admin_note TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT DEFAULT '',
  resolved_by INTEGER REFERENCES users(id)
)`);

// SMS-kodaktivering: nya kund-/arbetarkonton måste verifiera mobilnumret
// med en 6-siffrig kod innan kunden kan boka eller arbetaren ta jobb.
// Koden lagras endast som HMAC-hash, med giltighetstid och försöksgräns.
const smsColumnsAdded = addColumn('users', 'phone_verified', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'phone_verified_at', "TEXT DEFAULT ''");
addColumn('users', 'phone_verified_number', "TEXT DEFAULT ''");
if (smsColumnsAdded) {
  // Befintliga konton i en äldre databas låses inte ute av migrationen.
  // Nya registreringar får alltid phone_verified=0 tills koden bekräftats.
  db.exec(`UPDATE users
    SET phone_verified=1,
        phone_verified_at=COALESCE(NULLIF(phone_verified_at,''), datetime('now')),
        phone_verified_number=COALESCE(NULLIF(phone_verified_number,''), phone)
    WHERE role IN ('admin','customer','worker')`);
}
db.exec(`CREATE TABLE IF NOT EXISTS sms_verifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  phone TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'test',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending','verified','expired','locked','superseded','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  verified_at TEXT DEFAULT ''
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_sms_verifications_user ON sms_verifications(user_id, id DESC)');

// E-postaktivering: alternativ till SMS-kod vid registrering. Kontot räknas
// som aktiverat när antingen e-post- eller SMS-koden bekräftats; mobilnumret
// krävs fortfarande i profilen och kan SMS-verifieras senare. Koden lagras
// endast som HMAC-hash, med giltighetstid och försöksgräns.
const emailColumnsAdded = addColumn('users', 'email_verified', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'email_verified_at', "TEXT DEFAULT ''");
addColumn('users', 'email_verified_address', "TEXT DEFAULT ''");
if (emailColumnsAdded) {
  // Befintliga konton i en äldre databas låses inte ute av migrationen.
  // Nya registreringar får alltid email_verified=0 tills koden bekräftats.
  db.exec(`UPDATE users
    SET email_verified=1,
        email_verified_at=COALESCE(NULLIF(email_verified_at,''), datetime('now')),
        email_verified_address=COALESCE(NULLIF(email_verified_address,''), email)
    WHERE role IN ('admin','customer','worker')`);
}
db.exec(`CREATE TABLE IF NOT EXISTS email_verifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'test',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending','verified','expired','locked','superseded','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  verified_at TEXT DEFAULT ''
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_email_verifications_user ON email_verifications(user_id, id DESC)');

// Kompletteringsflöde: admin kan begära komplettering (meddelande +
// snabbval på vad som saknas) eller avslå med motivering. Personen får
// notis + meddelande i appen, kompletterar och skickar in igen till kön.
addColumn('users', 'completion_message', "TEXT DEFAULT ''");
addColumn('users', 'completion_items', "TEXT DEFAULT '[]'");   // JSON-lista, t.ex. ["cv","id"]
addColumn('users', 'completion_requested_at', "TEXT DEFAULT ''");
addColumn('users', 'resubmitted_at', "TEXT DEFAULT ''");
addColumn('users', 'application_round', 'INTEGER NOT NULL DEFAULT 1');
db.exec(`CREATE TABLE IF NOT EXISTS application_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  admin_id INTEGER REFERENCES users(id),
  type TEXT NOT NULL CHECK(type IN ('completion_request','rejection','approval','resubmission')),
  message TEXT DEFAULT '',
  items TEXT DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_application_messages_user ON application_messages(user_id, id DESC)');

// Position: arbetarens ungefärliga arbetsområde + kundens position vid
// bokning, för avståndssortering "närmaste städare" (haversine).
// Exakt arbetarposition exponeras aldrig publikt (avrundas ~1 km).
addColumn('users', 'lat', 'REAL');
addColumn('users', 'lng', 'REAL');
addColumn('bookings', 'lat', 'REAL');
addColumn('bookings', 'lng', 'REAL');
// Rubrik på arbetarprofilen (t.ex. "Hemstädningsexpert i Malmö")
addColumn('users', 'headline', "TEXT DEFAULT ''");
// Jobbgalleri: bilder från utförda jobb som visas på arbetarprofilen.
db.exec(`CREATE TABLE IF NOT EXISTS worker_gallery (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  filename TEXT NOT NULL,
  original_name TEXT DEFAULT '',
  caption TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_worker_gallery_user ON worker_gallery(user_id, id DESC)');

db.exec(`
CREATE TABLE IF NOT EXISTS favorites (
  customer_id INTEGER NOT NULL REFERENCES users(id),
  worker_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (customer_id, worker_id)
);
CREATE TABLE IF NOT EXISTS addresses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  label TEXT DEFAULT 'Hem',
  street TEXT NOT NULL,
  postal_code TEXT DEFAULT '',
  city TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// Arbetar-ID: varje registrerad arbetare får ett unikt Dclean-ID
// (DC-ÅÅÅÅ-XXXX) som visas på det digitala ID-kortet och i kundens
// bokning, så kunden kan kontrollera att rätt person kommer till dörren.
// Admin kan spärra ett ID (t.ex. om arbetaren skickat en ersättare).
addColumn('users', 'worker_code', 'TEXT');
addColumn('users', 'worker_code_issued_at', "TEXT DEFAULT ''");
addColumn('users', 'id_card_status', "TEXT NOT NULL DEFAULT 'active'"); // active|blocked
addColumn('users', 'id_card_blocked_at', "TEXT DEFAULT ''");
addColumn('users', 'id_card_block_reason', "TEXT DEFAULT ''");
addColumn('users', 'id_card_secret', "TEXT DEFAULT ''"); // hemlighet för roterande engångskod, exponeras aldrig
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_worker_code ON users(worker_code) WHERE worker_code IS NOT NULL');
// Incheckning + identitetsverifiering vid dörren per bokning.
addColumn('bookings', 'checkin_at', "TEXT DEFAULT ''");
addColumn('bookings', 'checkin_lat', 'REAL');
addColumn('bookings', 'checkin_lng', 'REAL');
addColumn('bookings', 'checkin_distance_m', 'INTEGER');
addColumn('bookings', 'identity_verified_at', "TEXT DEFAULT ''");
addColumn('bookings', 'identity_verified_by', 'INTEGER');
addColumn('bookings', 'identity_method', "TEXT DEFAULT ''"); // qr|code|admin
db.exec(`CREATE TABLE IF NOT EXISTS identity_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  worker_id INTEGER REFERENCES users(id),
  worker_code TEXT DEFAULT '',
  checked_by INTEGER REFERENCES users(id),
  method TEXT NOT NULL DEFAULT 'code',
  result TEXT NOT NULL CHECK(result IN ('verified','rejected')),
  reason TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);

const crypto = require('crypto');
// Tilldela Dclean-ID om arbetaren saknar ett. Numret är löpande per år
// och ändras aldrig, även om kontot spärras eller godkänns senare.
function assignWorkerCode(userId) {
  const user = db.prepare('SELECT id, role, worker_code, created_at FROM users WHERE id=?').get(userId);
  if (!user || user.role !== 'worker') return null;
  if (user.worker_code) return user.worker_code;
  const year = String(user.created_at || '').slice(0, 4) || String(new Date().getFullYear());
  for (let attempt = 0; attempt < 50; attempt++) {
    const count = db.prepare(
      "SELECT COUNT(*) c FROM users WHERE worker_code LIKE ?").get(`DC-${year}-%`).c;
    const code = `DC-${year}-${String(count + 1 + attempt).padStart(4, '0')}`;
    try {
      db.prepare(`UPDATE users SET worker_code=?, worker_code_issued_at=datetime('now'),
        id_card_secret=CASE WHEN id_card_secret='' THEN ? ELSE id_card_secret END
        WHERE id=? AND (worker_code IS NULL OR worker_code='')`)
        .run(code, crypto.randomBytes(24).toString('hex'), userId);
      const fresh = db.prepare('SELECT worker_code FROM users WHERE id=?').get(userId);
      if (fresh?.worker_code) return fresh.worker_code;
    } catch (e) {
      if (!String(e.message).includes('UNIQUE')) throw e;
    }
  }
  throw new Error('Kunde inte skapa unikt arbetar-ID');
}
// Befintliga arbetare i äldre databas får ID vid uppstart.
db.prepare("SELECT id FROM users WHERE role='worker' AND (worker_code IS NULL OR worker_code='')")
  .all().forEach(u => assignWorkerCode(u.id));
// Arbetare utan hemlighet (äldre rader) får en för engångskoden.
db.prepare("SELECT id FROM users WHERE role='worker' AND id_card_secret=''").all()
  .forEach(u => db.prepare('UPDATE users SET id_card_secret=? WHERE id=?')
    .run(crypto.randomBytes(24).toString('hex'), u.id));

// Live-uppdrag (som matleverans): arbetaren markerar På väg (med ETA och
// frivillig ungefärlig position), checkar in, startar efter ID-verifiering,
// kan pausa vid hinder och kontakta admin direkt från uppdraget. Kunden
// följer stegen live; admin har översikt över pågående/pausade uppdrag.
// live_phase kompletterar status: ''|on_the_way|arrived|in_progress|paused|completed
addColumn('bookings', 'live_phase', "TEXT NOT NULL DEFAULT ''");
addColumn('bookings', 'on_the_way_at', "TEXT DEFAULT ''");
addColumn('bookings', 'eta_minutes', 'INTEGER');
addColumn('bookings', 'live_lat', 'REAL');              // ungefärlig (~1 km), endast med tillstånd
addColumn('bookings', 'live_lng', 'REAL');
addColumn('bookings', 'live_location_at', "TEXT DEFAULT ''");
addColumn('bookings', 'live_location_consent', 'INTEGER NOT NULL DEFAULT 0');
addColumn('bookings', 'started_at', "TEXT DEFAULT ''");
addColumn('bookings', 'paused_at', "TEXT DEFAULT ''");
addColumn('bookings', 'pause_reason', "TEXT DEFAULT ''");
addColumn('bookings', 'pause_note', "TEXT DEFAULT ''");
addColumn('bookings', 'total_paused_seconds', 'INTEGER NOT NULL DEFAULT 0');
// Guidat uppdragsflöde steg för steg (arbetare): före-bilder klara ->
// städning pågår -> städaren markerar städningen klar -> efter-bilder ->
// avslut/prisbekräftelse -> sammanfattning. Markörerna gör att steget
// överlever omladdning och speglas live till kund/admin.
addColumn('bookings', 'job_before_photos_done_at', "TEXT DEFAULT ''");
addColumn('bookings', 'job_before_photos_skipped', 'INTEGER NOT NULL DEFAULT 0');
addColumn('bookings', 'job_cleaning_done_at', "TEXT DEFAULT ''");
addColumn('bookings', 'job_after_photos_done_at', "TEXT DEFAULT ''");
addColumn('bookings', 'job_after_photos_skipped', 'INTEGER NOT NULL DEFAULT 0');
db.exec(`CREATE TABLE IF NOT EXISTS booking_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  actor_id INTEGER REFERENCES users(id),
  type TEXT NOT NULL,
  message TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_booking_events_booking ON booking_events(booking_id, id)');
// Meddelanden mellan arbetare/kund och admin, kopplade till uppdraget.
db.exec(`CREATE TABLE IF NOT EXISTS booking_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  sender_id INTEGER NOT NULL REFERENCES users(id),
  sender_role TEXT NOT NULL CHECK(sender_role IN ('admin','customer','worker')),
  recipient_id INTEGER REFERENCES users(id),
  body TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_booking_messages_booking ON booking_messages(booking_id, id DESC)');

// Före/efter-bilder: arbetaren dokumenterar resultatet (kök, badrum,
// vardagsrum …) före start och efter avslutat arbete. Kunden ger
// fototillstånd vid bokning och kan neka; utan tillstånd blockeras
// uppladdning. Bilderna är privata: bara kunden, den tilldelade
// arbetaren och admin (t.ex. vid reklamation) kan se dem – aldrig
// publikt och aldrig i arbetarens offentliga galleri.
addColumn('bookings', 'photo_consent', 'INTEGER NOT NULL DEFAULT 0');
addColumn('bookings', 'photo_consent_at', "TEXT DEFAULT ''");
db.exec(`CREATE TABLE IF NOT EXISTS booking_photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  worker_id INTEGER NOT NULL REFERENCES users(id),
  phase TEXT NOT NULL CHECK(phase IN ('before','after')),
  room TEXT NOT NULL DEFAULT 'other',
  filename TEXT NOT NULL,
  original_name TEXT DEFAULT '',
  caption TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_booking_photos_booking ON booking_photos(booking_id, phase, id)');

// Kommunikation i appen: chatt mellan kund och accepterad arbetare,
// kopplad till bokningen. Öppnas efter accept/betalning och stängs efter
// avslutat arbete + reklamationsfönstret (48h, eller tills öppen
// reklamation är avgjord). Text + bilder; telefon/e-post/länkar stoppas.
// Admin kan läsa chatten vid tvist (öppen reklamation). Samtal sker
// genom appen med WebRTC (signalering via Socket.IO, se chat.js);
// testläge simulerar samtalsskärmen. Privata nummer används aldrig.
addColumn('booking_messages', 'channel', "TEXT NOT NULL DEFAULT 'admin'"); // admin|chat
addColumn('booking_messages', 'image', "TEXT DEFAULT ''");                  // filnamn i uploads/chat
addColumn('booking_messages', 'image_original_name', "TEXT DEFAULT ''");
db.exec('CREATE INDEX IF NOT EXISTS idx_booking_messages_channel ON booking_messages(booking_id, channel, id)');
db.exec(`CREATE TABLE IF NOT EXISTS booking_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  caller_id INTEGER NOT NULL REFERENCES users(id),
  callee_id INTEGER NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL DEFAULT 'test',
  status TEXT NOT NULL DEFAULT 'ringing'
    CHECK(status IN ('ringing','answered','ended','declined','missed')),
  simulated_answer INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  answered_at TEXT DEFAULT '',
  ended_at TEXT DEFAULT '',
  duration_seconds INTEGER NOT NULL DEFAULT 0
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_booking_calls_booking ON booking_calls(booking_id, id DESC)');
addColumn('booking_calls', 'connection_state', "TEXT NOT NULL DEFAULT ''"); // ''|connected (WebRTC-media uppe)

// Återkommande bokning, dricks och avbokningsregler.
// Serien genererar vanliga bokningar (med rabatt) i förväg; kunden kan
// pausa, hoppa över nästa tillfälle eller avsluta serien. Dricks går
// oavkortat till arbetaren som egen betalningsrad. Sen avbokning
// (<24h, accepterat uppdrag) ger avgift där arbetaren får ersättning.
addColumn('bookings', 'recurring_id', 'INTEGER');
addColumn('bookings', 'base_price', 'INTEGER NOT NULL DEFAULT 0');
addColumn('bookings', 'discount_pct', 'REAL NOT NULL DEFAULT 0');
addColumn('bookings', 'discount_amount', 'INTEGER NOT NULL DEFAULT 0');
addColumn('bookings', 'tip_amount', 'INTEGER NOT NULL DEFAULT 0');
addColumn('bookings', 'reminder_sent_at', "TEXT DEFAULT ''");
addColumn('bookings', 'cancelled_at', "TEXT DEFAULT ''");
addColumn('bookings', 'cancelled_by', 'INTEGER');
addColumn('bookings', 'cancellation_fee', 'INTEGER NOT NULL DEFAULT 0');
addColumn('bookings', 'cancellation_worker_amount', 'INTEGER NOT NULL DEFAULT 0');
addColumn('bookings', 'cancellation_platform_amount', 'INTEGER NOT NULL DEFAULT 0');
addColumn('bookings', 'cancellation_refund', 'INTEGER NOT NULL DEFAULT 0');
addColumn('payments', 'tip_amount', 'INTEGER NOT NULL DEFAULT 0');
addColumn('payments', 'cancellation_fee', 'INTEGER NOT NULL DEFAULT 0');
db.exec(`CREATE TABLE IF NOT EXISTS recurring_bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES users(id),
  worker_id INTEGER NOT NULL REFERENCES users(id),
  service_id INTEGER NOT NULL REFERENCES services(id),
  interval_weeks INTEGER NOT NULL CHECK(interval_weeks IN (1,2,4)),
  start_date TEXT NOT NULL,
  next_date TEXT NOT NULL,
  time TEXT NOT NULL,
  hours REAL NOT NULL DEFAULT 2,
  address TEXT NOT NULL,
  postal_code TEXT DEFAULT '',
  city TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  lat REAL,
  lng REAL,
  photo_consent INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'simulated',
  discount_pct REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','ended')),
  last_generated_date TEXT DEFAULT '',
  paused_at TEXT DEFAULT '',
  ended_at TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_recurring_customer ON recurring_bookings(customer_id, status, next_date)');
db.exec('CREATE INDEX IF NOT EXISTS idx_recurring_worker ON recurring_bookings(worker_id, status, next_date)');
db.exec('CREATE INDEX IF NOT EXISTS idx_bookings_recurring ON bookings(recurring_id, date)');
db.exec(`CREATE TABLE IF NOT EXISTS tips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL UNIQUE REFERENCES bookings(id),
  customer_id INTEGER NOT NULL REFERENCES users(id),
  worker_id INTEGER NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL,
  payment_id INTEGER REFERENCES payments(id),
  status TEXT NOT NULL DEFAULT 'released',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);

// Tvåstegsregistrering: steg 1 är enkelt (namn, mobil, SMS-kod,
// lösenord, villkor). Steg 2 kompletteras efter inloggning med checklista
// och progress %. Nya konton kan inte boka/ta jobb förrän de obligatoriska
// punkterna är klara. Konton som redan fanns när funktionen infördes
// markeras som undantagna (legacy) så ingen låses ute av migrationen;
// demo-kontona i seed.js markeras på samma sätt.
const onboardingColumnsAdded = addColumn('users', 'onboarding_exempt', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'profile_completed_at', "TEXT DEFAULT ''");
addColumn('users', 'profile_reminder_last_at', "TEXT DEFAULT ''");
if (onboardingColumnsAdded) {
  db.exec(`UPDATE users
    SET onboarding_exempt=1,
        profile_completed_at=COALESCE(NULLIF(profile_completed_at,''), datetime('now'))
    WHERE role IN ('customer','worker')`);
}

// Material & utrustning: städarna är självständiga och Dclean levererar
// inget material. Arbetaren anger i profilen om hen tar med egna
// medel/utrustning ('own'), använder kundens ('customer') eller erbjuder
// båda ('both'), plus ev. fast tillägg per tillfälle och vad som ingår.
// Bokningen sparar kundens val + tillägget som snapshot, och kundens
// förberedelse-checklista (JSON med avbockade punkter).
addColumn('users', 'supplies_mode', "TEXT NOT NULL DEFAULT 'own'");
addColumn('users', 'supplies_fee', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'supplies_note', "TEXT DEFAULT ''");
addColumn('bookings', 'supplies_choice', "TEXT NOT NULL DEFAULT 'customer'"); // worker|customer
addColumn('bookings', 'supplies_fee', 'INTEGER NOT NULL DEFAULT 0');
addColumn('bookings', 'supplies_note', "TEXT DEFAULT ''");
addColumn('bookings', 'supplies_checklist_done', "TEXT NOT NULL DEFAULT '[]'");
addColumn('recurring_bookings', 'supplies_choice', "TEXT NOT NULL DEFAULT 'customer'");
addColumn('recurring_bookings', 'supplies_fee', 'INTEGER NOT NULL DEFAULT 0');
addColumn('recurring_bookings', 'supplies_note', "TEXT DEFAULT ''");
addColumn('payments', 'supplies_fee', 'INTEGER NOT NULL DEFAULT 0');

// Settings läses väldigt ofta (schedulingConfig m.fl.) och varje läsning
// är en synkron Postgres-rundresa på Render/Supabase. Cache i minnet,
// invalideras vid setSetting.
const settingsCache = new Map();
function getSetting(key, fallback) {
  if (settingsCache.has(key)) return settingsCache.get(key);
  const row = db.prepare('SELECT value FROM settings WHERE key=?').get(key);
  const value = row ? row.value : fallback;
  settingsCache.set(key, value);
  return value;
}
function setSetting(key, value) {
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(key, String(value));
  settingsCache.set(key, String(value));
}


// Insläpp, försening & tidsjustering:
// - entry_mode: home (kund hemma, ID vid dörren) | keybox (nyckel/kodlåda,
//   instruktioner visas bara för accepterad städare efter betalning) |
//   remote (fjärrverifiering: incheckning med position + foto, kundens
//   godkännande i appen, admin efter 15 min utan svar).
// - no_access_*: "Kommer inte in"-timer (20 min) med ersättning enligt
//   villkoren om uppdraget avbryts.
// - *_delay_*: snabbknappar för försening + "Jag är framme".
// - booking_time_requests: "Klart tidigare" (prisjustering till faktisk
//   tid efter kundens bekräftelse) och extra tid (motparten godkänner
//   prisökningen innan den läggs till).
addColumn('bookings', 'entry_mode', "TEXT NOT NULL DEFAULT 'home'");
addColumn('bookings', 'entry_instructions', "TEXT DEFAULT ''");
addColumn('bookings', 'entry_confirmed_at', "TEXT DEFAULT ''"); // keybox: städaren bekräftade insläpp
addColumn('bookings', 'remote_requested_at', "TEXT DEFAULT ''");
addColumn('bookings', 'remote_photo', "TEXT DEFAULT ''");       // filnamn i uploads/entry-photos (privat)
addColumn('bookings', 'remote_photo_original_name', "TEXT DEFAULT ''");
addColumn('bookings', 'remote_lat', 'REAL');
addColumn('bookings', 'remote_lng', 'REAL');
addColumn('bookings', 'remote_distance_m', 'INTEGER');
addColumn('bookings', 'remote_approved_at', "TEXT DEFAULT ''");
addColumn('bookings', 'remote_approved_by', 'INTEGER');
addColumn('bookings', 'remote_rejected_at', "TEXT DEFAULT ''");
addColumn('bookings', 'remote_reject_note', "TEXT DEFAULT ''");
addColumn('bookings', 'no_access_at', "TEXT DEFAULT ''");
addColumn('bookings', 'no_access_note', "TEXT DEFAULT ''");
addColumn('bookings', 'no_access_resolved_at', "TEXT DEFAULT ''");
addColumn('bookings', 'cancellation_reason', "TEXT DEFAULT ''"); // ''|customer_cancel|no_access
addColumn('bookings', 'worker_delay_minutes', 'INTEGER NOT NULL DEFAULT 0');
addColumn('bookings', 'worker_delay_at', "TEXT DEFAULT ''");
addColumn('bookings', 'worker_delay_note', "TEXT DEFAULT ''");
addColumn('bookings', 'customer_delay_minutes', 'INTEGER NOT NULL DEFAULT 0');
addColumn('bookings', 'customer_delay_at', "TEXT DEFAULT ''");
addColumn('bookings', 'customer_delay_note', "TEXT DEFAULT ''");
addColumn('bookings', 'worker_arrived_notice_at', "TEXT DEFAULT ''");
addColumn('bookings', 'customer_arrived_notice_at', "TEXT DEFAULT ''");
addColumn('bookings', 'hourly_rate_snapshot', 'INTEGER NOT NULL DEFAULT 0');
addColumn('bookings', 'original_hours', 'REAL NOT NULL DEFAULT 0');
addColumn('bookings', 'actual_worked_minutes', 'INTEGER');
addColumn('bookings', 'price_adjustment_amount', 'INTEGER NOT NULL DEFAULT 0'); // + extra tid, - klart tidigare
addColumn('recurring_bookings', 'entry_mode', "TEXT NOT NULL DEFAULT 'home'");
addColumn('recurring_bookings', 'entry_instructions', "TEXT DEFAULT ''");
db.exec(`CREATE TABLE IF NOT EXISTS booking_time_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  type TEXT NOT NULL CHECK(type IN ('early_finish','extra_time')),
  requested_by INTEGER NOT NULL REFERENCES users(id),
  requested_role TEXT NOT NULL CHECK(requested_role IN ('customer','worker')),
  minutes INTEGER NOT NULL,             -- extra_time: extra minuter; early_finish: faktiska minuter
  billed_minutes INTEGER NOT NULL DEFAULT 0, -- early_finish: debiterade minuter efter avrundning
  price_delta INTEGER NOT NULL DEFAULT 0,    -- + dyrare, - billigare (kr, inkl. material oförändrat)
  note TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  decided_at TEXT DEFAULT '',
  decided_by INTEGER REFERENCES users(id)
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_time_requests_booking ON booking_time_requests(booking_id, status, id DESC)');

// Arbetarkalender: veckoschema (JSON på användaren, tomt = alla dagar
// 08:00-18:00) + datumundantag som öppnar/blockerar enskilda dagar.
// Tabellen är kompatibel med SQLite och Postgres via pg-bridge.
addColumn('users', 'weekly_schedule', "TEXT DEFAULT ''");
db.exec(`CREATE TABLE IF NOT EXISTS worker_availability_exceptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  worker_id INTEGER NOT NULL REFERENCES users(id),
  date TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('available','blocked')),
  start_time TEXT DEFAULT '',
  end_time TEXT DEFAULT '',
  note TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(worker_id, date)
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_worker_availability_date ON worker_availability_exceptions(worker_id, date)');


// Adressplats + liveposition (adminplanering/närmaste bokning).
// Sparad adress geokodas vid sparande (Google om nyckel finns, annars
// postnummer/stad-fallback). Liveposition är frivillig (opt-in) och
// exakt position visas bara för admin + accepterade bokningsparter.
addColumn('users', 'location_source', "TEXT DEFAULT ''"); // google|postal|city|browser
addColumn('users', 'location_updated_at', "TEXT DEFAULT ''");
addColumn('users', 'live_lat', 'REAL');
addColumn('users', 'live_lng', 'REAL');
addColumn('users', 'live_city', "TEXT DEFAULT ''");
addColumn('users', 'live_location_at', "TEXT DEFAULT ''");
addColumn('users', 'live_sharing', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'live_consent_at', "TEXT DEFAULT ''");
addColumn('users', 'live_reminder_snoozed_until', "TEXT DEFAULT ''");
addColumn('addresses', 'lat', 'REAL');
addColumn('addresses', 'lng', 'REAL');
addColumn('addresses', 'location_source', "TEXT DEFAULT ''");
addColumn('addresses', 'location_updated_at', "TEXT DEFAULT ''");
addColumn('bookings', 'accepted_at', "TEXT DEFAULT ''"); // svarstid för synlighetsalgoritmen
addColumn('bookings', 'location_source', "TEXT DEFAULT ''");
addColumn('bookings', 'location_updated_at', "TEXT DEFAULT ''");
addColumn('recurring_bookings', 'location_source', "TEXT DEFAULT ''");
addColumn('recurring_bookings', 'location_updated_at', "TEXT DEFAULT ''");


// ---------- BankID-identitet, 18-årsgräns, SOS, påminnelser ----------
// Personnummer lagras ALDRIG. Endast HMAC-hash av leverantörens
// identitetsnyckel (testläge: simulerad testidentitet) + födelsedatum
// för ålderskontroll. Ett konto per identitet via unikt index.
addColumn('users', 'identity_hash', "TEXT DEFAULT ''");
addColumn('users', 'identity_provider', "TEXT DEFAULT ''");
addColumn('users', 'date_of_birth', "TEXT DEFAULT ''");
addColumn('users', 'age_verified', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'age_verified_at', "TEXT DEFAULT ''");
addColumn('users', 'address_confirmed_at', "TEXT DEFAULT ''");
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_identity_hash ON users(identity_hash) WHERE identity_hash <> ''");
db.exec(`CREATE TABLE IF NOT EXISTS bankid_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'customer',
  purpose TEXT NOT NULL DEFAULT 'login',
  status TEXT NOT NULL DEFAULT 'pending',
  identity_hash TEXT DEFAULT '',
  identity_name TEXT DEFAULT '',
  date_of_birth TEXT DEFAULT '',
  user_id INTEGER REFERENCES users(id),
  expires_at TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT DEFAULT ''
)`);
db.exec(`CREATE TABLE IF NOT EXISTS sos_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  worker_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')),
  note TEXT DEFAULT '',
  lat REAL, lng REAL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT DEFAULT '',
  resolved_by INTEGER REFERENCES users(id)
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_sos_status ON sos_alerts(status, id DESC)');
db.exec(`CREATE TABLE IF NOT EXISTS booking_reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  recipient_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL,
  sent_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(booking_id, recipient_id, kind)
)`);
addColumn('complaints', 'guarantee_outcome', "TEXT DEFAULT ''");


// ---------- Konto: inloggning, lösenord, spärr, support, audit ----------
// status (pending/approved/rejected) är ansökningsstatus och rörs inte:
// en kontospärr är separat (account_blocked) så ett godkänt konto kan
// spärras/avspärras utan att ansökningshistoriken förstörs.
// must_change_password sätts när admin ger ett tillfälligt lösenord och
// rensas när användaren själv byter lösenord (change/reset-password).
addColumn('users', 'last_login_at', "TEXT DEFAULT ''");
addColumn('users', 'must_change_password', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'password_changed_at', "TEXT DEFAULT ''");
// Ökas vid lösenordsbyte så gamla JWT-sessioner slutar gälla direkt.
addColumn('users', 'auth_version', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'account_blocked', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'account_blocked_at', "TEXT DEFAULT ''");
addColumn('users', 'account_block_reason', "TEXT DEFAULT ''");
// Lösenordsåterställning via e-postkod. Koden lagras endast som
// HMAC-hash (se email.js), med giltighetstid och försöksgräns –
// samma mönster som email_verifications/sms_verifications.
db.exec(`CREATE TABLE IF NOT EXISTS password_resets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'test',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending','used','expired','locked','superseded','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  requested_by TEXT NOT NULL DEFAULT 'self' CHECK(requested_by IN ('self','admin')),
  requested_by_admin_id INTEGER REFERENCES users(id),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  used_at TEXT DEFAULT ''
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id, id DESC)');
// Admin-auditlogg: vem gjorde vad mot vilket konto/ärende. details är
// JSON utan hemligheter (lösenord/koder/hashes loggas aldrig).
// target_user_id har medvetet ingen FK så loggen överlever att kontot
// tas bort/anonymiseras (detaljer skrubbas då i delete-endpointen).
db.exec(`CREATE TABLE IF NOT EXISTS admin_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT 'user',
  target_id INTEGER,
  target_user_id INTEGER,
  details TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_admin_audit_target ON admin_audit_log(target_user_id, id DESC)');
db.exec('CREATE INDEX IF NOT EXISTS idx_admin_audit_admin ON admin_audit_log(admin_id, id DESC)');
// Support: regelbaserad assistent i appen + ärenden (tickets) som
// eskaleras till admin. Meddelanden från användare, assistent och admin.
db.exec(`CREATE TABLE IF NOT EXISTS support_tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  booking_id INTEGER REFERENCES bookings(id),
  category TEXT NOT NULL DEFAULT 'other',
  subject TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open'
    CHECK(status IN ('open','in_progress','waiting_user','resolved','closed')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('normal','high','urgent')),
  source TEXT NOT NULL DEFAULT 'manual' CHECK(source IN ('manual','assistant','escalation')),
  assigned_admin_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT DEFAULT ''
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_support_tickets_user ON support_tickets(user_id, id DESC)');
db.exec('CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON support_tickets(status, id DESC)');
db.exec(`CREATE TABLE IF NOT EXISTS support_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id INTEGER NOT NULL REFERENCES support_tickets(id),
  sender_id INTEGER REFERENCES users(id),
  sender_role TEXT NOT NULL CHECK(sender_role IN ('user','admin','assistant')),
  body TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_support_messages_ticket ON support_messages(ticket_id, id)');
// Reklamationssplit vid beslut (refund_pct av arbetarens del, plattformen behåller hela serviceavgiften; se logic.js
// complaintRefundSplit): sparas på reklamationen så beslutet kan visas
// exakt i efterhand. discount_pct/refund_amount behålls för kompatibilitet.
addColumn('complaints', 'refund_pct', 'REAL NOT NULL DEFAULT 0');
addColumn('complaints', 'work_refund_amount', 'INTEGER NOT NULL DEFAULT 0');
addColumn('complaints', 'material_refund_amount', 'INTEGER NOT NULL DEFAULT 0');
addColumn('complaints', 'remaining_work_amount', 'INTEGER NOT NULL DEFAULT 0');
addColumn('complaints', 'worker_remaining_amount', 'INTEGER NOT NULL DEFAULT 0');
addColumn('complaints', 'platform_commission_amount', 'INTEGER NOT NULL DEFAULT 0');
addColumn('complaints', 'material_to_worker_amount', 'INTEGER NOT NULL DEFAULT 0');

// ---------- Schemaläggning: erbjudanden, skip, e-postkö ----------
// Snabbokning skickas som erbjudande (booking_offers) till alla behöriga
// närliggande arbetare. Att läsa erbjudandet reserverar ingenting –
// första accept vinner atomärt. Skip av accepterat uppdrag loggas i
// booking_skips (pålitlighetspoäng vid sen skip). E-post till arbetare
// köas i email_outbox och skickas via Brevo/Resend om konfigurerat,
// annars loggas den som testutskick.
addColumn('bookings', 'offer_round', 'INTEGER NOT NULL DEFAULT 0');
addColumn('bookings', 'offer_expires_at', "TEXT DEFAULT ''");
addColumn('bookings', 'skipped_count', 'INTEGER NOT NULL DEFAULT 0');
addColumn('bookings', 'last_skipped_by', 'INTEGER');
addColumn('bookings', 'last_skipped_at', "TEXT DEFAULT ''");
addColumn('users', 'reliability_penalty_points', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'late_skip_count', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'skip_count', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'monthly_income_goal', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'is_test_account', 'INTEGER NOT NULL DEFAULT 0'); // admin-testkonto (kund/arbetare), stängs av vid skarp lansering
db.exec(`CREATE TABLE IF NOT EXISTS booking_offers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  worker_id INTEGER NOT NULL REFERENCES users(id),
  round INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'sent'
    CHECK(status IN ('sent','seen','accepted','taken','expired','withdrawn','declined')),
  distance_km REAL,
  distance_source TEXT DEFAULT '',
  email_status TEXT NOT NULL DEFAULT 'queued'
    CHECK(email_status IN ('queued','sent','test','failed','skipped')),
  email_error TEXT DEFAULT '',
  expires_at TEXT DEFAULT '',
  sent_at TEXT NOT NULL DEFAULT (datetime('now')),
  seen_at TEXT DEFAULT '',
  responded_at TEXT DEFAULT '',
  UNIQUE(booking_id, worker_id, round)
)`);
addColumn('booking_offers', 'priority_score', 'INTEGER NOT NULL DEFAULT 0');
addColumn('booking_offers', 'travel_json', "TEXT DEFAULT ''");
addColumn('booking_offers', 'response', "TEXT DEFAULT ''");
addColumn('booking_offers', 'decline_reason', "TEXT DEFAULT ''");
db.exec('CREATE INDEX IF NOT EXISTS idx_booking_offers_booking ON booking_offers(booking_id, round, status)');
db.exec('CREATE INDEX IF NOT EXISTS idx_booking_offers_worker ON booking_offers(worker_id, status, id DESC)');
// OBS: kolumnen heter skip_window, inte "window" – WINDOW är ett
// reserverat ord i Postgres, så en okvoterad window-kolumn gör att
// CREATE/INSERT/SELECT mot booking_skips kraschar på Supabase/Render
// (SQLite accepterar den, vilket dolde felet lokalt).
db.exec(`CREATE TABLE IF NOT EXISTS booking_skips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  worker_id INTEGER NOT NULL REFERENCES users(id),
  skipped_by INTEGER REFERENCES users(id),
  skipped_by_role TEXT NOT NULL DEFAULT 'worker',
  skip_window TEXT NOT NULL DEFAULT 'free' CHECK(skip_window IN ('free','late','admin')),
  hours_before REAL,
  penalty_points INTEGER NOT NULL DEFAULT 0,
  reason TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
// Migration för databaser skapade före omdöpningen (SQLite lokalt, eller
// Postgres där tabellen hann skapas med kvoterad "window"-kolumn):
// döp om på plats så data, NOT NULL, DEFAULT och CHECK följer med.
// Den gamla kolumnen refereras kvoterad ("window") – det är den enda
// platsen i kodbasen där det reserverade namnet får förekomma, och bara
// tills migrationen kört klart. Säker att köra om (idempotent).
(function migrateBookingSkipsWindow() {
  const cols = tableColumns('booking_skips');
  const hasOld = cols.includes('window');
  const hasNew = cols.includes('skip_window');
  if (hasOld && !hasNew) {
    db.exec('ALTER TABLE booking_skips RENAME COLUMN "window" TO skip_window');
  } else if (hasOld && hasNew) {
    // Båda finns (delvis körd/manuell migration): den nya kolumnen kan
    // ha fått defaultvärdet 'free' på gamla rader, så kopiera över
    // gamla värden där nya kolumnen saknas eller bara har default.
    // Ett aktivt skrivet nytt värde (late/admin) vinner alltid.
    db.exec(`UPDATE booking_skips SET skip_window = "window"
      WHERE (skip_window IS NULL OR skip_window = '' OR skip_window = 'free')
        AND "window" IS NOT NULL AND "window" <> '' AND "window" <> 'free'`);
    db.exec('ALTER TABLE booking_skips DROP COLUMN "window"');
  } else if (!hasNew) {
    addColumn('booking_skips', 'skip_window',
      "TEXT NOT NULL DEFAULT 'free' CHECK(skip_window IN ('free','late','admin'))");
  }
})();
db.exec('CREATE INDEX IF NOT EXISTS idx_booking_skips_worker ON booking_skips(worker_id, id DESC)');
db.exec('CREATE INDEX IF NOT EXISTS idx_booking_skips_booking ON booking_skips(booking_id, id DESC)');
db.exec(`CREATE TABLE IF NOT EXISTS email_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  booking_id INTEGER REFERENCES bookings(id),
  kind TEXT NOT NULL DEFAULT 'job_offer',
  to_email TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK(status IN ('queued','sent','test','failed','skipped')),
  provider TEXT DEFAULT '',
  error TEXT DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  sent_at TEXT DEFAULT ''
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_email_outbox_status ON email_outbox(status, id)');
db.exec("INSERT OR IGNORE INTO settings(key,value) VALUES ('travel_buffer_minutes','30')");

// ---------- Månadslön den 27:e (brytdatum 20:e) ----------
// Släppta betalningar får en löneperiod (YYYY-MM = utbetalningsmånad).
// Perioden fryses på betalningen när lönen körs/markeras betald, så
// lönespecifikationen alltid stämmer i efterhand. payslips är en
// rad per arbetare och period med summor, status och notisspår.
addColumn('payments', 'payroll_period', "TEXT DEFAULT ''");
addColumn('payments', 'payroll_assigned_at', "TEXT DEFAULT ''");
db.exec(`CREATE TABLE IF NOT EXISTS payslips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  worker_id INTEGER NOT NULL REFERENCES users(id),
  period TEXT NOT NULL,
  pay_date TEXT NOT NULL DEFAULT '',
  cutoff_date TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending','ready','paid')),
  jobs INTEGER NOT NULL DEFAULT 0,
  customer_paid INTEGER NOT NULL DEFAULT 0,
  work_price INTEGER NOT NULL DEFAULT 0,
  material_amount INTEGER NOT NULL DEFAULT 0,
  service_fee INTEGER NOT NULL DEFAULT 0,
  refund_amount INTEGER NOT NULL DEFAULT 0,
  tip_amount INTEGER NOT NULL DEFAULT 0,
  worker_gross INTEGER NOT NULL DEFAULT 0,
  worker_total_gross INTEGER NOT NULL DEFAULT 0,
  estimated_tax_pct REAL NOT NULL DEFAULT 32,
  estimated_tax INTEGER NOT NULL DEFAULT 0,
  estimated_net INTEGER NOT NULL DEFAULT 0,
  notified_at TEXT DEFAULT '',
  paid_at TEXT DEFAULT '',
  paid_by_admin_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(worker_id, period)
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_payslips_period ON payslips(period, status)');
db.exec('CREATE INDEX IF NOT EXISTS idx_payments_payroll ON payments(payroll_period, payout_status)');

// Index för admin-/listfrågor (status/roll/datum) – utan dem blir varje
// adminladdning fulla tabellskanningar mot Supabase.
for (const idx of [
  'CREATE INDEX IF NOT EXISTS idx_users_role_status ON users(role, status)',
  'CREATE INDEX IF NOT EXISTS idx_bookings_status_date ON bookings(status, date, time)',
  'CREATE INDEX IF NOT EXISTS idx_bookings_worker_status ON bookings(worker_id, status, date)',
  'CREATE INDEX IF NOT EXISTS idx_bookings_customer_date ON bookings(customer_id, date, time)',
  'CREATE INDEX IF NOT EXISTS idx_payments_payout_status ON payments(payout_status)',
  'CREATE INDEX IF NOT EXISTS idx_complaints_status_id ON complaints(status, id DESC)',
  'CREATE INDEX IF NOT EXISTS idx_reviews_worker ON reviews(worker_id, id DESC)',
  'CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, is_read, id DESC)',
  'CREATE INDEX IF NOT EXISTS idx_booking_offers_status_expires ON booking_offers(status, expires_at)',
]) { try { db.exec(idx); } catch { /* index är optimering, aldrig startblockerare */ } }

module.exports = { db, getSetting, setSetting, assignWorkerCode, usingPostgres };
