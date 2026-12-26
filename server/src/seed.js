const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { db } = require('./db');

// DEMO-DATA ENDAST FÖR TEST. Ta bort/byt alla demo-konton innan riktig lansering.
function seed() {
  const count = db.prepare('SELECT COUNT(*) c FROM users').get().c;
  if (count > 0) return;
  const hash = (p) => bcrypt.hashSync(p, 10);
  const ins = db.prepare(`INSERT INTO users(name,email,password_hash,role,status,phone,address,bio,available,
      rating_avg,rating_count,city,postal_code,area,experience_years,languages,skills,hourly_rate)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const seedDemoAdmin = process.env.SEED_DEMO_ADMIN === '1' || process.env.NODE_ENV !== 'production';
  const admin = seedDemoAdmin ? ins.run('Admin (demo)', 'admin@stad.se', hash('admin123'), 'admin', 'approved', '070-000 00 00', '', 'Plattformens administratör', 0, 0, 0, 'Malmö', '21145', 'Malmö', 0, 'Svenska', '', 0).lastInsertRowid : null;
  const anna = ins.run('Anna Kund (demo)', 'kund@demo.se', hash('kund123'), 'customer', 'approved', '070-111 22 33', 'Storgatan 1', '', 0, 0, 0, 'Malmö', '21145', 'Malmö', 0, 'Svenska', '', 0).lastInsertRowid;
  const sara = ins.run('Sara Städare (demo)', 'arbetare@demo.se', hash('arbet123'), 'worker', 'approved', '070-222 33 44', '', 'Erfaren hemstädare med 5 års erfarenhet. Noggrann, pålitlig och älskar att lämna ett skinande rent hem. Specialitet: kök och badrum.', 1, 4.9, 132, 'Malmö', '21145', 'Malmö centrum', 5, 'Svenska, Engelska', 'Hemstädning, Kök, Badrum, Fönsterputs', 360).lastInsertRowid;
  const erik = ins.run('Erik Ek (demo)', 'erik@demo.se', hash('arbet123'), 'worker', 'approved', '070-333 44 55', '', 'Noggrann och punktlig städare i Lund med omnejd. Jobbar gärna med storstädning och flyttstädning.', 1, 4.7, 58, 'Lund', '22100', 'Lund', 3, 'Svenska', 'Storstädning, Flyttstädning', 340).lastInsertRowid;
  const maja = ins.run('Maja Lind (demo)', 'maja@demo.se', hash('arbet123'), 'worker', 'approved', '070-444 55 66', '', 'Specialist på flyttstädning med besiktningsgaranti. Snabb, noggrann och alltid med eget material.', 1, 5.0, 21, 'Malmö', '21423', 'Malmö', 4, 'Svenska, Arabiska', 'Flyttstädning, Hemstädning', 380).lastInsertRowid;
  ins.run('Nils Ny (demo)', 'nils@demo.se', hash('arbet123'), 'worker', 'pending', '070-555 66 77', '', 'Ny ansökan, väntar på godkännande.', 1, 0, 0, 'Malmö', '21145', 'Malmö', 1, 'Svenska', 'Hemstädning', 0);
  // Demo-kontona är SMS-verifierade så testflödet kan köras direkt.
  // Riktiga nya registreringar måste alltid bekräfta SMS-koden först.
  db.prepare(`UPDATE users SET phone_verified=1, phone_verified_at=datetime('now'),
    phone_verified_number=REPLACE(REPLACE(phone,' ',''),'-','')`).run();
  // Demo-kontona fanns "före" tvåstegsregistreringen: de är undantagna
  // från steg-2-kravet så testflödet fungerar direkt (som befintliga konton).
  db.prepare(`UPDATE users SET bankid_verified=1, age_verified=1, date_of_birth='1990-01-01', onboarding_exempt=1,
    profile_completed_at=datetime('now') WHERE role IN ('customer','worker')`).run();
  // Ungefärliga arbetsområden (demo) för avståndssortering/kartvy.
  const setPos = db.prepare('UPDATE users SET lat=?, lng=?, headline=? WHERE id=?');
  setPos.run(55.6050, 13.0038, 'Hemstädningsexpert i Malmö centrum', sara);
  setPos.run(55.7047, 13.1910, 'Storstädning & flyttstädning i Lund', erik);
  setPos.run(55.5890, 13.0200, 'Flyttstädning med besiktningsgaranti', maja);
  // Materialval (demo): städarna är självständiga – Dclean levererar inget.
  const setSupplies = db.prepare('UPDATE users SET supplies_mode=?, supplies_fee=?, supplies_note=? WHERE id=?');
  setSupplies.run('both', 49, 'Tar med egna rengöringsmedel, trasor och mopp. Dammsugare använder jag gärna kundens.', sara);
  setSupplies.run('customer', 0, 'Använder kundens medel och dammsugare – ställ gärna fram allt enligt checklistan.', erik);
  setSupplies.run('own', 79, 'Kommer med komplett eget material och utrustning för flyttstädning.', maja);

  const svc = db.prepare('INSERT INTO services(name,description,price_per_hour,icon) VALUES(?,?,?,?)');
  const hem = svc.run('Hemstädning', 'Regelbunden städning av hemmet: kök, badrum, golv och dammtorkning.', 349, 'home').lastInsertRowid;
  svc.run('Storstädning', 'Grundlig genomgång av hela bostaden, inklusive ugn och kylskåp.', 449, 'sparkles');
  svc.run('Flyttstädning', 'Komplett flyttstädning med besiktningsgaranti.', 549, 'briefcase');
  svc.run('Fönsterputs', 'Putsning av fönster in- och utvändigt.', 399, 'image');
  svc.run('Kontorsstädning', 'Regelbunden städning av kontor och arbetsplatser, dagtid eller kvällstid.', 379, 'building');
  svc.run('Lokalstädning', 'Städning av butiker, lager och andra lokaler efter era öppettider.', 399, 'building');

  // Demo-adress + favorit för kunden
  db.prepare('INSERT INTO addresses(user_id,label,street,postal_code,city,is_default) VALUES(?,?,?,?,?,1)')
    .run(anna, 'Hem', 'Storgatan 1', '21145', 'Malmö');
  db.prepare('INSERT INTO favorites(customer_id,worker_id) VALUES(?,?)').run(anna, sara);

  // Historiska demo-bokningar + recensioner så profilerna ser levande ut
  const demoReviews = [
    [sara, 5, 'Fantastiskt noggrann! Köket skiner och Sara var trevlig och punktlig. Bokar igen!'],
    [sara, 5, 'Bästa städningen vi haft. Rekommenderas varmt.'],
    [sara, 4, 'Mycket bra jobb, lite sen men meddelade i förväg.'],
    [erik, 5, 'Flyttstädningen godkändes direkt vid besiktningen. Toppen!'],
    [erik, 4, 'Noggrann och effektiv.'],
    [maja, 5, 'Maja är otroligt duktig, hela lägenheten kändes ny.'],
  ];
  const insBooking = db.prepare(`INSERT INTO bookings(customer_id,worker_id,service_id,date,time,hours,address,
      status,price,commission_pct,commission_amount,worker_amount,mode,postal_code,city)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insPayment = db.prepare(`INSERT INTO payments(booking_id,amount,commission_amount,worker_amount,
      status,method,payout_status,payout_date) VALUES(?,?,?,?,?,'simulated','paid',date('now','-7 days'))`);
  const insReview = db.prepare('INSERT INTO reviews(booking_id,customer_id,worker_id,stars,text) VALUES(?,?,?,?,?)');
  demoReviews.forEach(([workerId, stars, text], i) => {
    const price = 698, commission = Math.round(price * 0.15);
    const bid = insBooking.run(anna, workerId, hem, '2026-12-0' + (i + 1), '10:00', 2, 'Storgatan 1',
      'reviewed', price, 15, commission, price - commission, 'manual', '21145', 'Malmö').lastInsertRowid;
    insPayment.run(bid, price, commission, price - commission, 'paid');
    insReview.run(bid, anna, workerId, stars, text);
  });
  console.log('Demo-data skapad (endast för test).');
}
// Admin-konto för Dclean. Användarnamn/lösenord sätts i server/.env
// (ADMIN_USERNAME / ADMIN_PASSWORD) – lösenordet sparas bara som bcrypt-hash.
// Vid varje start/deploy synkas det befintliga env-styrda adminkontot mot
// miljövariablerna: bytt ADMIN_PASSWORD i Render gäller direkt efter
// omstart, gamla lösenordet slutar fungera och gamla sessioner ogiltig-
// förklaras (auth_version ökas). Inloggning är skiftlägesokänslig.
function ensureAdmin() {
  const username = String(process.env.ADMIN_USERNAME || 'Omid2020').trim();
  // Render-genererade hemligheter har inga kantblanksteg; trimma så ett
  // oavsiktligt radbryt/blanksteg i miljövariabeln inte låser ute admin.
  const password = String(process.env.ADMIN_PASSWORD || '').trim();
  if (!username || !password) return; // sätt ADMIN_PASSWORD i .env för att aktivera kontot
  const syntheticEmail = username.toLowerCase() + '@dclean.local';
  const randomHash = () => bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), 10);

  // När riktig admin är konfigurerad ska demo-admin aldrig kunna logga in.
  db.prepare(`UPDATE users SET status='rejected', account_blocked=1,
      auth_version=COALESCE(auth_version,0)+1, password_hash=?
    WHERE LOWER(email)='admin@stad.se'
      AND (username IS NULL OR LOWER(username)<>LOWER(?))`)
    .run(randomHash(), username);

  // Hitta det kanoniska adminkontot. Ordningen spelar roll vid gamla
  // dubbletter (t.ex. Admin2026 och admin2026 som separata rader, eftersom
  // det unika indexet på username är skiftlägeskänsligt): exakt användar-
  // namn först, sedan adminroll, godkänd, äldsta raden.
  const candidates = db.prepare(`SELECT * FROM users
    WHERE LOWER(username)=LOWER(?) OR LOWER(email)=LOWER(?)
    ORDER BY CASE WHEN username=? THEN 0 ELSE 1 END,
      CASE WHEN role='admin' THEN 0 ELSE 1 END,
      CASE WHEN status='approved' THEN 0 ELSE 1 END, id`)
    .all(username, syntheticEmail, username);
  // Tidigare env-styrt konto (syntetisk @dclean.local-adress) ska döpas om
  // vid bytt ADMIN_USERNAME i stället för att ett andra adminkonto skapas
  // där gamla användarnamn/lösenord fortsätter fungera.
  const envManaged = db.prepare(`SELECT * FROM users
    WHERE role='admin' AND LOWER(email) LIKE '%@dclean.local'
    ORDER BY id`).all();
  let existing = candidates[0] || envManaged[0] || null;
  if (!existing) {
    // Enda adminkontot (utan demo-admin) är det befintliga: döp om det.
    const admins = db.prepare(`SELECT * FROM users
      WHERE role='admin' AND LOWER(email)<>'admin@stad.se' ORDER BY id`).all();
    if (admins.length === 1) existing = admins[0];
  }

  // Stäng av dubbletter som annars kan skymma det kanoniska kontot vid
  // skiftlägesokänslig inloggning eller behålla ett gammalt lösenord.
  const duplicateIds = new Set();
  [...candidates, ...envManaged].forEach(u => {
    if (!existing || u.id !== existing.id) duplicateIds.add(u.id);
  });
  duplicateIds.forEach(id => {
    db.prepare(`UPDATE users SET username=NULL,
        email=?, password_hash=?, status='rejected', account_blocked=1,
        account_blocked_at=datetime('now'),
        account_block_reason='Ersatt av konfigurerat adminkonto',
        auth_version=COALESCE(auth_version,0)+1
      WHERE id=?`)
      .run(`disabled-admin-${id}@dclean.invalid`, randomHash(), id);
  });

  if (existing) {
    const passwordChanged = !bcrypt.compareSync(password, existing.password_hash || '');
    // Behåll en riktig e-postadress; syntetisk adress följer användarnamnet.
    const email = /@dclean\.local$/i.test(existing.email || '')
      ? syntheticEmail : existing.email;
    db.prepare(`UPDATE users SET username=?, email=?, password_hash=?,
        role='admin', status='approved', account_blocked=0,
        account_blocked_at='', account_block_reason='',
        must_change_password=0,
        auth_version=COALESCE(auth_version,0)+?,
        password_changed_at=CASE WHEN ?=1 THEN datetime('now')
          ELSE password_changed_at END,
        phone_verified=1,
        phone_verified_at=COALESCE(NULLIF(phone_verified_at,''), datetime('now'))
      WHERE id=?`)
      .run(username, email,
        passwordChanged ? bcrypt.hashSync(password, 10) : existing.password_hash,
        passwordChanged ? 1 : 0, passwordChanged ? 1 : 0, existing.id);
    console.log('Admin-konto (' + username + ') är aktivt' +
      (passwordChanged ? ' (lösenord uppdaterat från miljövariabel).' : '.'));
  } else {
    db.prepare(`INSERT INTO users(name,email,username,password_hash,role,status,bio,city,area,
        phone_verified,phone_verified_at,password_changed_at)
      VALUES(?,?,?,?,?,?,?,?,?,1,datetime('now'),datetime('now'))`)
      .run('Omid Nikzad', syntheticEmail, username,
        bcrypt.hashSync(password, 10), 'admin', 'approved', 'Grundare av Dclean', 'Malmö', 'Malmö');
    console.log('Admin-konto (' + username + ') är aktivt.');
  }
}

// ---------- Admin-testkonton: Testa som kund / Testa som arbetare ----------
// Ett komplett kundkonto + ett komplett godkänt arbetarkonto så admin kan
// testa hela flödet kund -> arbetare -> admin med ett tryck, utan lösenord.
// Kontona har slumpmässigt lösenord som ingen känner till; inloggning sker
// bara via admin-endpointen (impersonation-token med återväg till admin).
// Vid skarp lansering: sätt DCLEAN_TEST_ACCOUNTS=0 (eller
// DCLEAN_LAUNCH_MODE=real) – då spärras kontona och knapparna försvinner.
function testAccountsEnabled() {
  if (String(process.env.DCLEAN_TEST_ACCOUNTS || '').trim() === '0') return false;
  if (String(process.env.DCLEAN_LAUNCH_MODE || '').trim().toLowerCase() === 'real') return false;
  return true;
}
const TEST_ACCOUNTS = {
  customer: { username: 'testkund', email: 'testkund@dclean.local',
    name: 'Testkund (test)', phone: '070-000 00 01', swish: '0700000001' },
  worker: { username: 'testarbetare', email: 'testarbetare@dclean.local',
    name: 'Testarbetare (test)', phone: '070-000 00 02', swish: '0700000002' },
};
function ensureTestAccountFiles() {
  // Profilbild + CV så arbetarprofilen är genuint 100 % komplett.
  try {
    const photoDir = path.join(__dirname, '..', 'uploads', 'photos');
    fs.mkdirSync(photoDir, { recursive: true });
    const photoPath = path.join(photoDir, 'test-worker.jpg');
    const iconPath = path.join(__dirname, '..', '..', 'client', 'public', 'dclean-icon.jpg');
    if (!fs.existsSync(photoPath) && fs.existsSync(iconPath)) fs.copyFileSync(iconPath, photoPath);
    const uploadDir = path.join(__dirname, '..', 'uploads');
    fs.mkdirSync(uploadDir, { recursive: true });
    const cvPath = path.join(uploadDir, 'test-worker-cv.pdf');
    if (!fs.existsSync(cvPath))
      fs.writeFileSync(cvPath, '%PDF-1.4\n% Dclean testarbetare CV (testkonto)\n');
  } catch (e) { console.warn('Testkonto-filer:', e.message); }
}
function ensureTestAccounts() {
  if (!testAccountsEnabled()) {
    // Skarp lansering: spärra testkontona och ogiltigförklara sessioner.
    try {
      db.prepare(`UPDATE users SET account_blocked=1,
          account_blocked_at=datetime('now'),
          account_block_reason='Testkonto avstängt vid lansering',
          auth_version=COALESCE(auth_version,0)+1
        WHERE COALESCE(is_test_account,0)=1 AND COALESCE(account_blocked,0)=0`).run();
    } catch {}
    return null;
  }
  ensureTestAccountFiles();
  const weekly = JSON.stringify(Object.fromEntries([0,1,2,3,4,5,6]
    .map(d => [String(d), { enabled: true, start: '00:00', end: '23:59' }])));
  const out = {};
  for (const [role, spec] of Object.entries(TEST_ACCOUNTS)) {
    let user = db.prepare('SELECT * FROM users WHERE LOWER(email)=LOWER(?) OR LOWER(username)=LOWER(?) ORDER BY id')
      .get(spec.email, spec.username);
    if (!user) {
      const id = db.prepare(`INSERT INTO users(name,email,username,password_hash,role,status,phone,address,bio,available,
          city,postal_code,area,experience_years,languages,skills,hourly_rate,headline,is_test_account)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)`)
        .run(spec.name, spec.email, spec.username,
          bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), 10), role, 'approved',
          spec.phone, 'Testgatan 1', role === 'worker'
            ? 'Testarbetare för Dclean: noggrann hemstädning i Malmö med eget material eller kundens, enligt bokningen.'
            : 'Testkund för Dclean.',
          role === 'worker' ? 1 : 0, 'Malmö', '21134', 'Malmö',
          role === 'worker' ? 5 : 0, 'Svenska, Engelska',
          role === 'worker' ? 'Hemstädning, Kök, Badrum, Fönsterputs' : '',
          role === 'worker' ? 350 : 0,
          role === 'worker' ? 'Hemstädning i Malmö (testkonto)' : '').lastInsertRowid;
      user = db.prepare('SELECT * FROM users WHERE id=?').get(id);
    }
    // Återställ alltid till komplett/godkänt/aktivt läge vid start och vid
    // varje testinloggning, så testflödet aldrig fastnar på profilkrav,
    // pausad tillgänglighet eller blockerad kalender.
    db.prepare(`UPDATE users SET name=?, email=?, username=?, role=?, status='approved',
        phone=?, address='Testgatan 1', city='Malmö', postal_code='21134', area='Malmö',
        available=?, is_test_account=1, account_blocked=0, account_blocked_at='',
        account_block_reason='', must_change_password=0,
        phone_verified=1, phone_verified_at=COALESCE(NULLIF(phone_verified_at,''), datetime('now')),
        phone_verified_number=?, email_verified=1,
        email_verified_at=COALESCE(NULLIF(email_verified_at,''), datetime('now')),
        email_verified_address=?, bankid_verified=1,
        bankid_verified_at=COALESCE(NULLIF(bankid_verified_at,''), datetime('now')),
        age_verified=1, age_verified_at=COALESCE(NULLIF(age_verified_at,''), datetime('now')),
        date_of_birth='1990-01-01', onboarding_exempt=1,
        profile_completed_at=COALESCE(NULLIF(profile_completed_at,''), datetime('now')),
        address_confirmed_at=COALESCE(NULLIF(address_confirmed_at,''), datetime('now')),
        swish_number=?, lat=55.6050, lng=13.0038, location_source='test',
        location_updated_at=datetime('now'),
        terms_accepted_at=COALESCE(NULLIF(terms_accepted_at,''), datetime('now'))
      WHERE id=?`)
      .run(spec.name, spec.email, spec.username, role, spec.phone,
        role === 'worker' ? 1 : 0, spec.swish, spec.email, spec.swish, user.id);
    if (role === 'worker') {
      db.prepare(`UPDATE users SET bio=?, experience_years=5,
          languages='Svenska, Engelska', skills='Hemstädning, Kök, Badrum, Fönsterputs',
          hourly_rate=350, headline='Hemstädning i Malmö (testkonto)',
          photo='test-worker.jpg', supplies_mode='both', supplies_fee=49,
          supplies_note='Tar med egna medel eller använder kundens – enligt bokningen.',
          weekly_schedule=?, id_card_status='active', id_card_blocked_at='',
          id_card_block_reason='', rating_avg=CASE WHEN rating_count>0 THEN rating_avg ELSE 5.0 END
        WHERE id=?`)
        .run('Testarbetare för Dclean: noggrann hemstädning i Malmö med eget material eller kundens, enligt bokningen.',
          weekly, user.id);
      db.prepare('DELETE FROM worker_availability_exceptions WHERE worker_id=?').run(user.id);
      if (!db.prepare("SELECT id FROM documents WHERE user_id=? AND doc_type='cv'").get(user.id)) {
        db.prepare(`INSERT INTO documents(user_id,filename,original_name,mime,size,doc_type)
          VALUES(?,?,?,?,?, 'cv')`)
          .run(user.id, 'test-worker-cv.pdf', 'Testarbetare CV.pdf', 'application/pdf', 64);
      }
    }
    if (!db.prepare('SELECT id FROM addresses WHERE user_id=?').get(user.id)) {
      db.prepare(`INSERT INTO addresses(user_id,label,street,postal_code,city,is_default,lat,lng,location_source)
        VALUES(?,'Hem','Testgatan 1','21134','Malmö',1,55.6050,13.0038,'test')`).run(user.id);
    } else {
      db.prepare(`UPDATE addresses SET street='Testgatan 1', postal_code='21134', city='Malmö',
          is_default=1, lat=55.6050, lng=13.0038 WHERE user_id=?`).run(user.id);
    }
    out[role] = db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
  }
  return out;
}

// Se till att bastjänsterna finns även i en äldre databas.
function ensureServices() {
  const base = [
    ['Hemstädning', 'Regelbunden städning av hemmet: kök, badrum, golv och dammtorkning.', 349, 'home'],
    ['Kontorsstädning', 'Regelbunden städning av kontor och arbetsplatser, dagtid eller kvällstid.', 379, 'building'],
    ['Lokalstädning', 'Städning av butiker, lager och andra lokaler efter era öppettider.', 399, 'building'],
  ];
  const ins = db.prepare('INSERT INTO services(name,description,price_per_hour,icon) VALUES(?,?,?,?)');
  base.forEach(([name, desc, price, icon]) => {
    if (!db.prepare('SELECT id FROM services WHERE name=?').get(name)) ins.run(name, desc, price, icon);
  });
}
if (require.main === module) { seed(); ensureServices(); ensureAdmin(); ensureTestAccounts(); }
module.exports = { seed, ensureAdmin, ensureServices, testAccountsEnabled, ensureTestAccounts, TEST_ACCOUNTS };
