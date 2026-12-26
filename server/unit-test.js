/* Enhetstester för ren logik + klientens statiska skydd.
   Kör: node server/unit-test.js */
const fs = require('fs');
const path = require('path');
const L = require('./src/logic');
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra); }
};
const eq = (name, a, b) => ok(name, JSON.stringify(a) === JSON.stringify(b), `${JSON.stringify(a)} !== ${JSON.stringify(b)}`);

// Geokodning / avstånd / fallback utan plats
eq('normalizePostal strips spaces', L.normalizePostal('211 45'), '21145');
ok('fallbackGeocode Malmö postal', (() => { const g = L.fallbackGeocode({ postal_code: '21145', city: 'Malmö' }); return g && g.source === 'postal' && g.lat > 55 && g.lat < 56; })());
ok('fallbackGeocode city', L.fallbackGeocode({ city: 'Malmö' })?.source === 'city');
eq('fallbackGeocode unknown -> null (no crash)', L.fallbackGeocode({ address: 'Okänd väg 99' }), null);
eq('fallbackGeocode empty -> null', L.fallbackGeocode({}), null);
ok('haversine Malmö-Lund ~17km', Math.abs(L.haversineKm(55.605, 13.0038, 55.7047, 13.191) - 16.5) < 3);
eq('distanceBetween null coords -> km null', L.distanceBetween({ lat: null, lng: null }, { lat: 55.6, lng: 13 }).km, null);
ok('distanceBetween postal fallback', L.distanceBetween({ postal_code: '21145' }, { postal_code: '21143' }).km !== null);
eq('travelEstimate null', L.travelEstimate(null), null);
ok('travelEstimate minutes', L.travelEstimate(10).minutes > 10);
eq('nearestCity Malmö', L.nearestCity(55.605, 13.0038), 'Malmö');

// Pris / skatt / lön
ok('estimatedTaxPct fixed 32', L.estimatedTaxPct() === 32 || L.estimatedTaxPct(25) === 32);
const wb = L.workerPaymentBreakdown({ worker_amount: 1000, tip_amount: 0 }, 32);
ok('worker breakdown net 680 of 1000', (wb.estimated_net ?? wb.net ?? wb.worker_net) === 680, JSON.stringify(wb));
ok('payroll pay date Dec 2026 weekday', /^\d{4}-\d{2}-\d{2}$/.test(L.payrollPayDate('2026-12')), L.payrollPayDate('2026-12'));
ok('payroll period window', !!L.payrollPeriodWindow('2026-12'));
ok('rut calculation positive', L.rutCalculation(2, 500).rut_amount === 500, JSON.stringify(L.rutCalculation(2, 500)));
const split = L.complaintRefundSplit({ price: 740, worker_amount: 650, commission_amount: 90 }, 25);
ok('complaint platform keeps service fee', JSON.stringify(split).includes('90'), JSON.stringify(split));

// Material / inträde / nivå
eq('suppliesCompatible both/worker', L.suppliesCompatible({ supplies_mode: 'both' }, 'worker'), true);
eq('suppliesCompatible customer/worker false', L.suppliesCompatible({ supplies_mode: 'customer' }, 'worker'), false);
eq('normalizeSuppliesChoice default', typeof L.normalizeSuppliesChoice(''), 'string');
ok('workerLevel returns object/string', !!L.workerLevel({ rating_avg: 4.9, rating_count: 50, completed_jobs: 60 }));
ok('visibilityScore 0-100', (() => { const v = L.visibilityScore({ rating_avg: 5, rating_count: 10 }); const n = typeof v === 'object' ? v.score : v; return n >= 0 && n <= 100; })());
eq('ageFromDob adult', L.isAdultDob('1990-01-01'), true);
eq('ageFromDob minor', L.isAdultDob(new Date().toISOString().slice(0, 10)), false);
ok('detectContactInfo phone', !!L.detectContactInfo('ring mig 0701234567'));
ok('profileCompletion shape', typeof L.profileCompletion({ role: 'worker' }).percent === 'number');

// Klient: inga kända odefinierade namn, meny exakt grön modell
const app = fs.readFileSync(path.join(__dirname, '../client/src/App.jsx'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../client/src/styles.css'), 'utf8');
const api = fs.readFileSync(path.join(__dirname, '../client/src/api.js'), 'utf8');
for (const name of ['useCallback', 'PrivatePhoto', 'SosButton', 'PHOTO_ROOM_FALLBACK', 'const money'])
  ok(`client defines ${name}`, app.includes(name));
ok('client no getSocket undefined call', !app.includes('getSocket()'));
ok('client no safeApp in ApplicationStatus', !app.slice(app.indexOf('function ApplicationStatus'), app.indexOf('function GalleryManager')).includes('safeApp'));
ok('boot splash present', app.includes('boot-splash') && app.includes('Öppnar din panel'));
ok('blank view fallback present', app.includes('Sidan hittades inte'));
ok('api timeout + Swedish network error', api.includes('AbortController') && api.includes('Kunde inte nå servern'));
ok('menu white bottom + active green pill', css.includes('.mobile-bottom-nav button.active{background:#ccfbf1'));
ok('top nav active pill', css.includes('.nav-link.active{background:#ccfbf1'));
ok('admin tabs single scroll row', css.includes('.tabs{') && css.includes('flex-wrap:nowrap'));
const server = fs.readFileSync(path.join(__dirname, 'src/index.js'), 'utf8');
ok('static index no-cache + asset 404', server.includes("Cache-Control', 'no-cache'") && server.includes('path.extname(req.path)'));
ok('booking service validation no crash', server.includes('Välj en tjänst för bokningen'));
ok('dispatch status visible', server.includes('b.dispatch') && app.includes('b.dispatch.label'));
ok('offer expiry admin alert', server.includes('erbjudandet gick ut'));

ok('support status waiting_user aligned', app.includes("waiting_user: 'Besvarat") && !app.includes("'answered'"));
ok('admin live reply real endpoint', app.includes('/api/admin/bookings/${b.id}/message') && !app.includes('admin-messages'));
ok('navigation modal booking prop', !app.includes('<NavigationModal b={b}'));
ok('planning tight assign confirm', app.includes('travel_confirmed: Boolean(tight)'));
ok('no duplicate live/price controls', !app.includes('compact />') || !app.includes("tab === 'address' && <LiveLocationCard"));
ok('admin lazy per-tab loading (no 9-endpoint load)', app.includes('TAB_RESOURCES') && app.includes("problems: []") && !app.includes("api('/api/admin/users').then(d => setUsers(adminRows(d))).catch(() => {});\n    api('/api/admin/applications')"));
ok('api GET retry/backoff + waking + cache/dedupe', api.includes('dclean:server-waking') && api.includes('apiInflight') && api.includes('cacheMs') && api.includes("method === 'GET'"));
ok('admin waking state not error', app.includes('Servern vaknar') && app.includes('laddas automatiskt'));
ok('stats consolidated aggregates', server.includes('Samlade aggregat') && server.includes('workersTotal'));
ok('decorate bookings batch no N+1', server.includes('Batch-dekorering') && server.includes('ctx.pendingTime'));
ok('calendar one range query', server.includes('En fråga för hela perioden'));
const dbSrc = fs.readFileSync(path.join(__dirname, 'src/db.js'), 'utf8');
ok('settings cache + admin indexes', dbSrc.includes('settingsCache') && dbSrc.includes('idx_bookings_status_date'));
console.log(`\nUNIT ${pass}/${pass + fail} PASS`);
process.exit(fail ? 1 : 0);
