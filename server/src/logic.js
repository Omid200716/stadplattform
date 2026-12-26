// Affärslogik: avstånd via postnummer, prisförslag och
// automatiserad ansökningsanalys för admin. Ren logik utan databasberoenden
// där det går, så den är lätt att testa och byta ut (t.ex. riktig geokodning).

const { db } = require('./db');

// ---------- Avstånd ----------
// Utan geokodning uppskattas avstånd från postnummer: samma postnummer = nära,
// skillnad i nummer ger grov distans. Byt mot riktig geokodning (lat/lng) vid lansering.
function normalizePostal(p) {
  const digits = String(p || '').replace(/\D/g, '');
  return digits.length >= 3 ? digits.slice(0, 5).padEnd(5, '0') : '';
}
function distanceKm(postalA, postalB) {
  const a = normalizePostal(postalA), b = normalizePostal(postalB);
  if (!a || !b) return null;
  if (a === b) return 1;
  const diff = Math.abs(Number(a) - Number(b));
  if (a.slice(0, 3) === b.slice(0, 3)) return Math.max(2, Math.round(diff / 8));   // samma område
  if (a.slice(0, 2) === b.slice(0, 2)) return Math.max(8, Math.round(diff / 25));  // samma stad/region
  if (a[0] === b[0]) return Math.max(40, Math.round(diff / 60));
  return Math.max(120, Math.round(diff / 45));
}

// Riktig avståndsberäkning när position finns (kundens geolocation +
// arbetarens arbetsområde). Faller tillbaka på postnummeruppskattning.
function haversineKm(lat1, lng1, lat2, lng2) {
  // null/'' får aldrig bli 0,0 (Gulf of Guinea) – det gav 6293 km
  // "avstånd" och stängde ute arbetare vid bokningar utan plats.
  if ([lat1, lng1, lat2, lng2].some(v => v === null || v === undefined || v === '')) return null;
  const nums = [lat1, lng1, lat2, lng2].map(Number);
  if (nums.some(n => !Number.isFinite(n))) return null;
  const [a1, o1, a2, o2] = nums;
  if (Math.abs(a1) > 90 || Math.abs(a2) > 90 || Math.abs(o1) > 180 || Math.abs(o2) > 180) return null;
  const rad = (d) => d * Math.PI / 180;
  const dLat = rad(a2 - a1), dLng = rad(o2 - o1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a1)) * Math.cos(rad(a2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(6371 * 2 * Math.asin(Math.sqrt(h)) * 10) / 10;
}
// from/to: {lat, lng, postal_code}. Returnerar {km, source: 'position'|'postal'|null}
function distanceBetween(from, to) {
  const geo = haversineKm(from?.lat, from?.lng, to?.lat, to?.lng);
  if (geo !== null) return { km: geo, source: 'position' };
  const postal = distanceKm(from?.postal_code, to?.postal_code);
  return { km: postal, source: postal === null ? null : 'postal' };
}
// Avrunda position till ~1 km innan den visas publikt (integritet).
function approxCoord(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}


// ---------- Geokodning fallback (utan Google-nyckel) ----------
// Ungefärliga centrumkoordinater för svenska städer + postnummerprefix.
// Används när GOOGLE_MAPS_API_KEY saknas; källan märks postal/city så
// admin ser att platsen är ungefärlig, inte exakt adressposition.
const CITY_COORDS = {
  'malmö': [55.6050, 13.0038], 'lund': [55.7047, 13.1910],
  'helsingborg': [56.0465, 12.6945], 'kristianstad': [56.0294, 14.1567],
  'ystad': [55.4295, 13.8204], 'trelleborg': [55.3754, 13.1569],
  'landskrona': [55.8703, 12.8302], 'göteborg': [57.7089, 11.9746],
  'stockholm': [59.3293, 18.0686], 'uppsala': [59.8586, 17.6389],
  'västerås': [59.6099, 16.5448], 'örebro': [59.2753, 15.2134],
  'linköping': [58.4108, 15.6214], 'norrköping': [58.5877, 16.1924],
  'jönköping': [57.7826, 14.1618], 'växjö': [56.8777, 14.8091],
  'kalmar': [56.6634, 16.3568], 'halmstad': [56.6745, 12.8578],
  'borås': [57.7210, 12.9401], 'eskilstuna': [59.3706, 16.5099],
  'gävle': [60.6749, 17.1413], 'sundsvall': [62.3908, 17.3069],
  'umeå': [63.8258, 20.2630], 'luleå': [65.5848, 22.1567],
  'karlstad': [59.3793, 13.5036], 'östersund': [63.1792, 14.6357],
  'trollhättan': [58.2837, 12.2858], 'södertälje': [59.1955, 17.6252],
};
// Postnummerprefix (2 siffror) -> ungefärligt centrum.
const POSTAL_PREFIX_COORDS = {
  '10': [59.33, 18.07], '11': [59.33, 18.07], '12': [59.28, 18.02],
  '13': [59.40, 17.95], '14': [59.37, 17.90], '15': [59.20, 17.63],
  '16': [59.37, 16.51], '17': [59.61, 16.54], '18': [59.44, 18.30],
  '19': [59.86, 17.64], '20': [55.61, 13.00], '21': [55.60, 13.00],
  '22': [55.70, 13.19], '23': [55.43, 13.82], '24': [55.87, 12.83],
  '25': [56.05, 12.69], '26': [56.13, 12.86], '27': [55.43, 13.16],
  '29': [56.03, 14.16], '30': [56.67, 12.86], '31': [56.67, 12.86],
  '33': [57.78, 14.16], '35': [56.88, 14.81], '39': [56.66, 16.36],
  '40': [57.71, 11.97], '41': [57.71, 11.97], '42': [57.71, 11.97],
  '43': [57.65, 12.00], '44': [58.28, 12.29], '50': [57.72, 12.94],
  '58': [58.41, 15.62], '60': [58.59, 16.19], '63': [59.37, 16.51],
  '70': [59.28, 15.21], '72': [59.61, 16.54], '75': [59.86, 17.64],
  '80': [60.67, 17.14], '85': [62.39, 17.31], '90': [63.83, 20.26],
  '97': [65.58, 22.16],
};
function fallbackGeocode({ address = '', postal_code = '', city = '' } = {}) {
  const postal = normalizePostal(postal_code);
  if (postal && POSTAL_PREFIX_COORDS[postal.slice(0, 2)]) {
    const [lat, lng] = POSTAL_PREFIX_COORDS[postal.slice(0, 2)];
    // Liten deterministisk förskjutning per postnummer så olika
    // postnummer i samma stad inte hamnar på exakt samma nål.
    const seed = Number(postal.slice(2)) || 0;
    return { lat: Math.round((lat + ((seed % 17) - 8) * 0.004) * 10000) / 10000,
      lng: Math.round((lng + ((seed % 13) - 6) * 0.006) * 10000) / 10000,
      source: 'postal', city: String(city || '') };
  }
  const key = String(city || '').trim().toLowerCase();
  if (key && CITY_COORDS[key]) {
    const [lat, lng] = CITY_COORDS[key];
    return { lat, lng, source: 'city', city: String(city) };
  }
  return null;
}
function nearestCity(lat, lng) {
  let best = null;
  for (const [name, [clat, clng]] of Object.entries(CITY_COORDS)) {
    const km = haversineKm(lat, lng, clat, clng);
    if (km !== null && (!best || km < best.km)) best = { city: name, km };
  }
  if (!best || best.km > 60) return '';
  return best.city.charAt(0).toUpperCase() + best.city.slice(1);
}
// Restidsuppskattning: fågelväg -> väg ca +30 %, snitt 32 km/h i stad.
function travelEstimate(km) {
  if (km === null || km === undefined || !Number.isFinite(Number(km))) return null;
  const roadKm = Math.round(Number(km) * 1.3 * 10) / 10;
  return { road_km: roadKm, minutes: Math.max(3, Math.round(roadKm / 32 * 60) + 4) };
}

// Snabbval admin kan kryssa i vid kompletteringsbegäran.
const COMPLETION_ITEMS = {
  cv: 'CV saknas – ladda upp ditt CV',
  id: 'ID-handling saknas – ladda upp giltig ID-handling',
  photo: 'Profilbild saknas – lägg till en tydlig profilbild',
  bank: 'Bank-/Swish-uppgifter saknas för utbetalning',
  experience: 'Beskriv din erfarenhet mer (år, typ av städning)',
  bio: 'Profiltexten är för kort – berätta mer om dig själv',
  skills: 'Färdigheter/språk saknas i profilen',
  sms: 'Kontot är inte aktiverat – bekräfta koden via e-post eller SMS (mobilnumret kan SMS-verifieras senare)',
  bankid: 'Verifiera dig med Mobilt BankID',
  address: 'Adress/postnummer saknas eller är ofullständig',
  price: 'Timpriset behöver ses över',
};

// ---------- Prisförslag ----------
// Plattformen föreslår ett rimligt timpris utifrån område,
// erfarenhet, betyg och efterfrågan. Arbetaren kan alltid sätta eget pris.
const AREA_BASE = { // kr/tim, ungefärlig marknadsnivå för hemstädning
  stockholm: 380, göteborg: 350, malmö: 330, uppsala: 350, lund: 330,
  helsingborg: 320, linköping: 320, örebro: 310, västerås: 320, umeå: 320,
};
function suggestPrice(worker) {
  const factors = [];
  const cityKey = String(worker.city || worker.area || '').trim().toLowerCase();
  let price = AREA_BASE[cityKey] || 320;
  factors.push({ label: `Baspris för ${worker.city || 'området'}`, effect: price });

  const exp = Number(worker.experience_years) || 0;
  const expBonus = Math.min(60, Math.round(exp * 8));
  if (expBonus) { price += expBonus; factors.push({ label: `Erfarenhet ${exp} år`, effect: expBonus }); }

  const rating = Number(worker.rating_avg) || 0;
  const count = Number(worker.rating_count) || 0;
  if (count >= 5 && rating >= 4.8) { price += 30; factors.push({ label: `Topprankad (${rating.toFixed(1).replace('.', ',')} av 5, ${count} recensioner)`, effect: 30 }); }
  else if (count >= 5 && rating >= 4.5) { price += 15; factors.push({ label: `Bra betyg (${rating.toFixed(1).replace('.', ',')} av 5)`, effect: 15 }); }
  else if (count >= 5 && rating > 0 && rating < 4.0) { price -= 20; factors.push({ label: `Lägre betyg (${rating.toFixed(1).replace('.', ',')} av 5) – lägre pris ger fler bokningar`, effect: -20 }); }
  else if (count === 0) { price -= 15; factors.push({ label: 'Ny på plattformen – introduktionspris ger första bokningarna', effect: -15 }); }

  // Efterfrågan: många väntande bokningar i arbetarens postnummerområde höjer förslaget.
  const prefix = normalizePostal(worker.postal_code).slice(0, 3);
  if (prefix) {
    const demand = db.prepare(
      "SELECT COUNT(*) c FROM bookings WHERE status='pending' AND substr(replace(postal_code,' ',''),1,3)=?"
    ).get(prefix).c;
    if (demand >= 3) { price += 20; factors.push({ label: `Hög efterfrågan i ditt område (${demand} väntande uppdrag)`, effect: 20 }); }
  }

  price = Math.max(220, Math.min(650, Math.round(price / 5) * 5));
  return {
    suggested_rate: price,
    range: { min: Math.round(price * 0.85 / 5) * 5, max: Math.round(price * 1.2 / 5) * 5 },
    factors,
    tip: 'Pris inom det rekommenderade spannet ger oftast flest bokningar. Lägre pris = fler uppdrag, högre pris = mer per uppdrag men färre bokningar.',
  };
}
function effectiveRate(worker, service) {
  if (worker && Number(worker.hourly_rate) > 0) return Number(worker.hourly_rate);
  if (worker) return suggestPrice(worker).suggested_rate;
  return service ? service.price_per_hour : 349;
}

// ---------- Badges ----------
function badgesFor(w) {
  const badges = [];
  const lvl = workerLevel(w);
  if (lvl.key !== 'bronze') badges.push({ key: 'level-' + lvl.key, label: `${lvl.name}-städare`, icon: 'award' });
  if (w.rating_count >= 20 && w.rating_avg >= 4.8) badges.push({ key: 'top-rated', label: 'Topprankad', icon: 'trophy' });
  else if (w.rating_count >= 5 && w.rating_avg >= 4.7) badges.push({ key: 'well-liked', label: 'Mycket omtyckt', icon: 'star' });
  if ((w.completed_jobs || 0) >= 50) badges.push({ key: 'experienced-pro', label: 'Erfaren proffs', icon: 'briefcase' });
  if (Number(w.experience_years) >= 5) badges.push({ key: 'experience-5', label: '5+ års erfarenhet', icon: 'graduation' });
  if (w.available) badges.push({ key: 'available-now', label: 'Tillgänglig nu', icon: 'dot' });
  if (!w.rating_count) badges.push({ key: 'new-worker', label: 'Ny städare', icon: 'sparkles' });
  return badges;
}

// ---------- Arbetarnivåer: Brons / Silver / Guld ----------
// Nivån räknas från verkliga slutförda jobb + betyg/recensioner.
// Guld visas först i katalogen; kraven för nästa nivå visas i profilen.
const WORKER_LEVELS = [
  { key: 'gold', name: 'Guld', icon: 'award', rank: 3, minJobs: 50, minRating: 4.7, minReviews: 25 },
  { key: 'silver', name: 'Silver', icon: 'award', rank: 2, minJobs: 20, minRating: 4.5, minReviews: 10 },
  { key: 'bronze', name: 'Brons', icon: 'award', rank: 1, minJobs: 0, minRating: 0, minReviews: 0 },
];
function workerLevel(w) {
  const jobs = Number(w?.completed_jobs) || 0;
  const rating = Number(w?.rating_avg) || 0;
  const reviews = Number(w?.rating_count) || 0;
  const meets = (l) => jobs >= l.minJobs && reviews >= l.minReviews &&
    (l.minReviews === 0 || rating >= l.minRating);
  const level = WORKER_LEVELS.find(meets) || WORKER_LEVELS[2];
  const next = WORKER_LEVELS.filter(l => l.rank === level.rank + 1)[0] || null;
  return {
    key: level.key, name: level.name, icon: level.icon, rank: level.rank,
    label: level.name,
    completed_jobs: jobs, rating_avg: rating, rating_count: reviews,
    requirements: { min_jobs: level.minJobs, min_rating: level.minRating, min_reviews: level.minReviews },
    next_level: next ? {
      key: next.key, name: next.name, icon: next.icon, label: next.name,
      min_jobs: next.minJobs, min_rating: next.minRating, min_reviews: next.minReviews,
      jobs_left: Math.max(0, next.minJobs - jobs),
      reviews_left: Math.max(0, next.minReviews - reviews),
      rating_needed: rating >= next.minRating ? 0 : next.minRating,
      text: [
        next.minJobs > jobs ? `${next.minJobs - jobs} jobb kvar` : null,
        next.minReviews > reviews ? `${next.minReviews - reviews} recensioner kvar` : null,
        rating < next.minRating ? `betyg minst ${String(next.minRating).replace('.', ',')} av 5 (nu ${rating ? String(rating).replace('.', ',') : '–'})` : null,
      ].filter(Boolean).join(' · ') || 'Kraven är uppfyllda',
    } : null,
  };
}

// ---------- Rättvis synlighet / rekommenderad rankning ----------
// 0-100 poäng. Feedback väger tungt men en enda recension kan inte
// dominera: betyget jämnas ut mot ett neutralt startvärde (Bayes), nya
// arbetare får introduktionspoäng + daglig rotation så de kan få sina
// första jobb, och avstånd/tillgänglighet avgör för den enskilda kunden.
function visibilityScore(w = {}, context = {}) {
  const clamp = (v, min, max) => Math.max(min, Math.min(max, Number.isFinite(Number(v)) ? Number(v) : min));
  const round1 = (v) => Math.round(v * 10) / 10;
  const ratingAvg = clamp(w.rating_avg, 0, 5);
  const ratingCount = Math.max(0, Number(w.rating_count) || 0);
  const completed = Math.max(0, Number(w.completed_jobs) || 0);
  const bayesianRating = (ratingAvg * ratingCount + 4.3 * 5) / (ratingCount + 5);
  const reliability = w.reliability_rate === null || w.reliability_rate === undefined
    ? null : clamp(w.reliability_rate, 0, 1);
  const response = w.avg_response_minutes === null || w.avg_response_minutes === undefined
    ? null : Math.max(0, Number(w.avg_response_minutes) || 0);
  const levelRank = clamp(w.level?.rank ?? w.level_rank ?? 1, 1, 3);
  const distance = context.distance_km ?? w.distance_km;
  const available = context.available ?? w.available_on_date ?? w.available;
  const accountAgeDays = w.account_age_days === null || w.account_age_days === undefined
    ? null : Math.max(0, Number(w.account_age_days) || 0);
  const isNew = completed < 5;
  const responsePoints = response === null ? 5
    : response <= 15 ? 10 : response <= 60 ? 8 : response <= 240 ? 6 : response <= 1440 ? 3 : 1;
  const distancePoints = distance === null || distance === undefined || !Number.isFinite(Number(distance)) ? 5
    : Number(distance) <= 2 ? 10 : Number(distance) <= 5 ? 8.5 : Number(distance) <= 10 ? 7
    : Number(distance) <= 20 ? 4.5 : Number(distance) <= 40 ? 2 : 0.5;
  // Introduktionsboost trappas av med jobb och kontots ålder (max 5 p).
  let newBoost = 0;
  if (isNew) {
    const jobFactor = 1 - completed / 5;
    const ageFactor = accountAgeDays === null ? 1 : accountAgeDays <= 90 ? 1 : accountAgeDays <= 180 ? 0.5 : 0.25;
    newBoost = 5 * jobFactor * ageFactor;
  }
  // Daglig rotation (0-2 p) bara för nya: olika nya arbetare lyfts olika
  // dagar i stället för att samma person alltid ligger överst/underst.
  let rotation = 0;
  if (isNew && w.id) {
    const day = context.rotation_day || new Date().toISOString().slice(0, 10);
    let hash = 0; const seed = `${day}:${w.id}`;
    for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
    rotation = (hash % 21) / 10;
  }
  const factors = [
    { key: 'rating', label: 'Betyg (feedback)', points: round1(bayesianRating / 5 * 25), max: 25,
      detail: ratingCount ? `${ratingAvg.toFixed(1).replace('.', ',')} av 5 från ${ratingCount} recensioner (utjämnat mot neutral start)` : 'Inga recensioner ännu – neutral start så nya inte straffas' },
    { key: 'reviews', label: 'Antal recensioner', points: round1(Math.min(10, Math.log1p(ratingCount) / Math.log1p(50) * 10)), max: 10,
      detail: `${ratingCount} recensioner` },
    { key: 'completed', label: 'Slutförda jobb', points: round1(Math.min(15, Math.log1p(completed) / Math.log1p(100) * 15)), max: 15,
      detail: `${completed} slutförda jobb` },
    { key: 'reliability', label: 'Pålitlighet', points: round1(reliability === null ? 10.5 : reliability * 15), max: 15,
      detail: reliability === null ? 'Ingen historik ännu – neutral start' : `${Math.round(reliability * 100)} % utan arbetaravbokning/reklamation` },
    { key: 'response', label: 'Svarstid', points: responsePoints, max: 10,
      detail: response === null ? 'Ingen svarstid uppmätt ännu – neutral start' : `Accepterar i snitt inom ${Math.round(response)} min` },
    { key: 'level', label: 'Nivå', points: [0, 2, 3.5, 5][levelRank], max: 5,
      detail: w.level?.name || ['','Brons','Silver','Guld'][levelRank] },
    { key: 'distance', label: 'Avstånd till kunden', points: distancePoints, max: 10,
      detail: distance === null || distance === undefined ? 'Avstånd okänt – neutralt' : `${distance} km bort` },
    { key: 'availability', label: 'Tillgänglighet', points: available === null || available === undefined ? 2.5 : available ? 5 : 0, max: 5,
      detail: available ? 'Tillgänglig för uppdrag' : 'Inte tillgänglig just nu' },
    { key: 'new_worker', label: 'Ny arbetare – introduktion & rotation', points: round1(newBoost + rotation), max: 7,
      detail: isNew ? 'Extra synlighet tills de första 5 jobben är gjorda, roteras dagligen' : 'Etablerad arbetare – ingen introduktionsboost' },
  ];
  const score = round1(Math.min(100, factors.reduce((sum, f) => sum + f.points, 0)));
  return { score, max: 100, is_new: isNew, bayesian_rating: Math.round(bayesianRating * 100) / 100,
    factors, explanation: 'Poängen bygger på betyg, recensioner, slutförda jobb, pålitlighet, svarstid, nivå, avstånd och tillgänglighet. Nya arbetare får introduktionspoäng och daglig rotation.' };
}

// ---------- Betalningsuppdelning för arbetarens saldo ----------
// Skatt 32 % dras automatiskt i alla beräkningar.
const WORKER_TAX_PCT = 32;
function estimatedTaxPct() { return WORKER_TAX_PCT; }
function paymentBreakdown(row = {}, taxPct = WORKER_TAX_PCT) {
  const pct = estimatedTaxPct(taxPct);
  const customerPaid = Math.max(0, Math.round(Number(row.customer_paid ?? row.payment_amount ?? row.price) || 0));
  const serviceFee = Math.max(0, Math.round(Number(row.commission_amount) || 0));
  const material = Math.max(0, Math.round(Number(row.supplies_fee) || 0));
  const refund = Math.max(0, Math.round(Number(row.refund_amount) || 0));
  const tip = Math.max(0, Math.round(Number(row.tip_amount) || 0));
  const workerGross = Math.max(0, Math.round(Number(row.worker_amount) || 0));
  // Kundens pris = arbetspris + material. Serviceavgiften dras från
  // arbetspriset: arbetarens brutto = arbetspris - avgift + material.
  const workPrice = Math.max(0, customerPaid - material);
  const workerTotalGross = workerGross + tip;
  const tax = Math.round(workerTotalGross * pct / 100);
  return {
    customer_paid: customerPaid, work_price: workPrice, material_amount: material,
    service_fee: serviceFee, refund_amount: refund, tip_amount: tip,
    worker_gross: workerGross, worker_total_gross: workerTotalGross,
    estimated_tax_pct: pct, estimated_tax: tax,
    estimated_net: workerTotalGross - tax,
    tax_is_estimate: false, tax_deducted: true,
    // Kontrollsummor: arbetspris + material = kundens betalning, och
    // avgift + arbetarens brutto + återbetalning = kundens betalning
    // (dricksen är separat och går oavkortat till arbetaren).
    check_total: serviceFee + workerGross + refund,
    check_expected: customerPaid,
    sums_match: workPrice + material === customerPaid &&
      serviceFee + workerGross + refund === customerPaid,
  };
}

// Arbetarens egen betalningsvy. Kundens exakta pris, arbetspris,
// material, återbetalning, dricksuppdelning och serviceavgiftens
// belopp lämnar aldrig servern till arbetaren: serviceavgiftens belopp
// + arbetarens del skulle avslöja kundpriset exakt. Arbetaren ser
// därför bara sin del före skatt (serviceavgift redan dragen),
// skatt 32 % och belopp efter skatt. Admin använder paymentBreakdown.
function workerPaymentBreakdown(row = {}, taxPct = WORKER_TAX_PCT) {
  const full = paymentBreakdown(row, taxPct);
  return {
    worker_gross: full.worker_gross,
    worker_total_gross: full.worker_total_gross,
    service_fee_deducted: true,
    estimated_tax_pct: full.estimated_tax_pct,
    estimated_tax: full.estimated_tax,
    estimated_net: full.estimated_net,
    tax_is_estimate: false,
    tax_deducted: true,
  };
}

// ---------- Månadslön den 27:e ----------
// Släppta uppdrag (efter 48h reklamationsfönster) samlas i saldo.
// Brytdatum den 20:e: släppt t.o.m. 20:e betalas den 27:e samma
// månad, släppt efter 20:e betalas den 27:e nästa månad. Är 27:e en
// helgdag/bankhelgdag flyttas lönedagen till närmaste vardag före.
const PAYROLL_CUTOFF_DAY = 20;
const PAYROLL_PAY_DAY = 27;
function payrollDateStr(y, m, d) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
function payrollAddDays(dateStr, days) {
  const d = new Date(dateStr + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function payrollAddMonths(period, months) {
  const [y, m] = String(period).split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + months, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
function isPayrollPeriod(v) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(v || ''))) return false;
  const y = Number(String(v).slice(0, 4));
  return y >= 2020 && y <= 2100;
}
// Svenska helgdagar + bankhelgdagar (julafton/nyårsafton) för lönedagen.
function swedishHolidays(year) {
  const set = new Set([
    payrollDateStr(year, 1, 1), payrollDateStr(year, 1, 6),
    payrollDateStr(year, 5, 1), payrollDateStr(year, 6, 6),
    payrollDateStr(year, 12, 24), payrollDateStr(year, 12, 25),
    payrollDateStr(year, 12, 26), payrollDateStr(year, 12, 31),
  ]);
  // Påskdagen (computus), långfredag, annandag påsk, Kristi
  // himmelsfärd (+39) och pingstdagen (+49).
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  const easter = payrollDateStr(year, month, day);
  set.add(payrollAddDays(easter, -2));
  set.add(payrollAddDays(easter, 1));
  set.add(payrollAddDays(easter, 39));
  set.add(payrollAddDays(easter, 49));
  // Midsommardagen: lördagen mellan 20–26 juni.
  for (let day2 = 20; day2 <= 26; day2++) {
    const s = payrollDateStr(year, 6, day2);
    if (new Date(s + 'T12:00:00Z').getUTCDay() === 6) set.add(s);
  }
  // Alla helgons dag: lördagen mellan 31 okt–6 nov.
  for (let off = 0; off <= 6; off++) {
    const s = payrollAddDays(payrollDateStr(year, 10, 31), off);
    if (new Date(s + 'T12:00:00Z').getUTCDay() === 6) set.add(s);
  }
  return set;
}
function isSwedishBankHoliday(dateStr) {
  return swedishHolidays(Number(String(dateStr).slice(0, 4))).has(dateStr);
}
function payrollPayDate(period) {
  if (!isPayrollPeriod(period)) return '';
  const [y, m] = period.split('-').map(Number);
  let date = payrollDateStr(y, m, PAYROLL_PAY_DAY);
  while (true) {
    const dow = new Date(date + 'T12:00:00Z').getUTCDay();
    if (dow !== 0 && dow !== 6 && !isSwedishBankHoliday(date)) return date;
    date = payrollAddDays(date, -1);
  }
}
function payrollPeriodForDate(dateStr) {
  const s = String(dateStr || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  const period = s.slice(0, 7);
  return Number(s.slice(8, 10)) <= PAYROLL_CUTOFF_DAY ? period : payrollAddMonths(period, 1);
}
function payrollPeriodWindow(period) {
  if (!isPayrollPeriod(period)) return null;
  const prev = payrollAddMonths(period, -1);
  return {
    period,
    start_date: `${prev}-${PAYROLL_CUTOFF_DAY + 1}`,
    cutoff_date: `${period}-${PAYROLL_CUTOFF_DAY}`,
    pay_date: payrollPayDate(period),
    nominal_pay_date: `${period}-${PAYROLL_PAY_DAY}`,
    pay_date_adjusted: payrollPayDate(period) !== `${period}-${PAYROLL_PAY_DAY}`,
  };
}
// Perioden vars lönedag är nästa (eller idag) sett från `today`.
function currentPayrollPeriod(today = new Date().toISOString().slice(0, 10)) {
  const period = String(today).slice(0, 7);
  return today <= payrollPayDate(period) ? period : payrollAddMonths(period, 1);
}

// ---------- Återkommande bokning, RUT, avbokning ----------
// Rabatt per intervall: varje vecka 10 %, varannan 5 %, var fjärde 3 %.
const RECURRING_DISCOUNTS = { 1: 10, 2: 5, 4: 3 };
const RECURRING_LABELS = { 1: 'Varje vecka', 2: 'Varannan vecka', 4: 'Var fjärde vecka' };
// Gratis avbokning fram till 24h före start. Senare (accepterat uppdrag):
// 50 % av priset i avgift, arbetaren får avgiften minus serviceavgift.
const CANCELLATION_FREE_HOURS = 24;
const LATE_CANCELLATION_FEE_PCT = 50;
// RUT: 50 % av arbetskostnaden för hushållsnära tjänster (om kunden har
// rätt till avdraget och företaget hanterar ansökan hos Skatteverket).
function rutCalculation(hours, hourlyRate) {
  const h = Math.max(0, Math.min(24, Number(hours) || 0));
  const rate = Math.max(0, Math.min(2000, Number(hourlyRate) || 0));
  const gross = Math.round(h * rate);
  const rut = Math.round(gross * 0.5);
  return {
    hours: h, hourly_rate: rate, gross_amount: gross,
    rut_amount: rut, net_amount: gross - rut,
    net_per_hour: h ? Math.round((gross - rut) / h) : 0,
    rut_pct: 50,
  };
}


// ---------- Ålder / 18-årsgräns ----------
function ageFromDob(dob, now = new Date()) {
  const m = String(dob || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const birth = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (Number.isNaN(birth.getTime()) || birth.toISOString().slice(0, 10) !== dob) return null;
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const beforeBirthday = now.getUTCMonth() < birth.getUTCMonth()
    || (now.getUTCMonth() === birth.getUTCMonth() && now.getUTCDate() < birth.getUTCDate());
  if (beforeBirthday) age--;
  return age;
}
const isAdultDob = (dob, now) => { const a = ageFromDob(dob, now); return a !== null && a >= 18; };
// Vuxen = BankID-åldersverifierad 18+, eller befintligt undantaget konto.
// Känd födelsedag under 18 blockerar alltid.
function userIsAdult(user) {
  if (!user || !['customer', 'worker'].includes(user.role)) return true;
  const age = ageFromDob(user.date_of_birth);
  if (age !== null) return age >= 18;
  return Boolean(user.age_verified || user.onboarding_exempt);
}

// ---------- Tvåstegsregistrering: steg 2-checklista ----------
// Steg 1 vid registrering är enkelt: namn, mobil, e-post, aktiveringskod (e-post/SMS), lösenord och
// villkor. Efter inloggning kompletteras profilen (steg 2) med checklista
// och progress %. Arbetaren är osynlig i katalogen och kan inte ta jobb,
// och kunden kan inte boka, förrän alla obligatoriska punkter är klara.
// Konton som fanns före funktionen (onboarding_exempt) låses inte ute.
function profileCompletion(user) {
  if (!user || !['customer', 'worker'].includes(user.role)) {
    return { role: user?.role || '', percent: 100, complete: true, required_complete: true,
      legacy_exempt: false, items: [], missing: [], missing_labels: [], next_step: null,
      completed_at: user?.profile_completed_at || '' };
  }
  const docs = user.id ? db.prepare('SELECT doc_type FROM documents WHERE user_id=?').all(user.id) : [];
  const savedAddress = db.prepare(
    "SELECT COUNT(*) c FROM addresses WHERE user_id=? AND TRIM(street)<>'' AND TRIM(postal_code)<>'' AND TRIM(city)<>''"
  ).get(user.id || 0).c > 0;
  const profileAddress = Boolean(String(user.address || '').trim() &&
    normalizePostal(user.postal_code) && String(user.city || '').trim());
  const hasBank = Boolean((user.bank_clearing && user.bank_account) || user.iban);
  const hasSwish = /^07\d{8}$/.test(String(user.swish_number || '').replace(/\D/g, '')
    .replace(/^0046/, '0').replace(/^46(?=\d{9}$)/, '0'));
  const items = [];
  const add = (key, label, done, hint) => items.push({ key, label, done: !!done, required: true, hint });
  add('activation', 'Konto aktiverat med e-post- eller SMS-kod',
    user.phone_verified || user.email_verified || user.bankid_verified,
    'Bekräfta den 6-siffriga koden som skickades till din e-post eller mobil. Mobilnumret ska finnas i profilen och kan SMS-verifieras senare.');
  if (user.role === 'worker') {
    add('photo', 'Profilbild', user.photo, 'Ladda upp en tydlig profilbild – kunderna ser vem som kommer.');
    add('cv', 'CV uppladdat', docs.some(d => d.doc_type === 'cv'),
      'Ladda upp ditt CV (PDF/JPG/PNG) under Dokument.');
    add('address', 'Adress, postnummer och stad/område',
      profileAddress && String(user.area || user.city || '').trim(),
      'Fyll i adress, postnummer, stad och området där du helst jobbar.');
    add('experience', 'Erfarenhet beskriven',
      Number(user.experience_years) > 0 && String(user.bio || '').trim().length >= 30,
      'Ange erfarenhet i år och skriv minst 30 tecken om dig själv.');
    add('skills', 'Färdigheter', String(user.skills || '').trim(),
      'Ange färdigheter, t.ex. Hemstädning, Kök, Badrum, Fönsterputs.');
    add('price', 'Timpris satt (220–650 kr)',
      Number(user.hourly_rate) >= 220 && Number(user.hourly_rate) <= 650,
      'Sätt ditt timpris – använd gärna prisförslaget i panelen.');
    add('payout', 'Bankkonto eller Swish för utbetalning', hasBank || hasSwish,
      'Lägg till bankkonto (clearing + kontonummer/IBAN) eller Swish-nummer. Visas alltid maskerat.');
  } else {
    add('address', 'Adress, postnummer och stad', profileAddress || savedAddress,
      'Fyll i din adress i profilen eller spara den under Adresser.');
    add('payment', 'Betalning/Swish sparad', hasSwish,
      'Spara ditt Swish-nummer för betalning i appen. Visas alltid maskerat.');
  }
  add('bankid', 'Identitet och ålder (18+) verifierade med Mobilt BankID', user.bankid_verified && userIsAdult(user) && (user.age_verified || user.onboarding_exempt),
    'Verifiera dig med Mobilt BankID. Du måste vara minst 18 år för att boka eller arbeta via Dclean.');
  const doneCount = items.filter(i => i.done).length;
  const percent = Math.round(doneCount / items.length * 100);
  const complete = doneCount === items.length;
  const legacyExempt = Boolean(user.onboarding_exempt);
  const missingItems = complete || legacyExempt ? [] : items.filter(i => !i.done);
  return {
    role: user.role,
    percent,
    complete,
    // Befintliga konton (legacy) får fortsätta även om checklistan inte är 100 %.
    required_complete: complete || legacyExempt,
    legacy_exempt: legacyExempt,
    items,
    missing: missingItems.map(i => i.key),
    missing_labels: missingItems.map(i => i.label),
    next_step: missingItems[0] || null,
    completed_at: user.profile_completed_at || '',
  };
}

// ---------- Automatiserad ansökningsanalys (AI-stöd för admin) ----------
// Räknar kompletthet och riskpoäng, ger rekommendation med motivering.
// Admin fattar alltid det slutliga beslutet – analysen godkänner aldrig själv.
function analyzeApplication(user) {
  const docs = db.prepare('SELECT id, original_name, doc_type FROM documents WHERE user_id=?').all(user.id);
  const isWorker = user.role === 'worker';
  const checklist = [];
  const add = (label, ok) => checklist.push({ label, ok: !!ok });

  add('Namn angivet', user.name && user.name.trim().length >= 2);
  add('E-post angiven', /.+@.+\..+/.test(user.email || ''));
  add('Telefonnummer angivet', (user.phone || '').replace(/\D/g, '').length >= 7);
  add('Konto aktiverat (e-post- eller SMS-kod)', !!(user.phone_verified || user.email_verified));
  add('Stad angiven', user.city);
  add('Postnummer angivet', normalizePostal(user.postal_code));
  if (isWorker) {
    add('Presentation (bio) minst 30 tecken', (user.bio || '').trim().length >= 30);
    add('Erfarenhet angiven', Number(user.experience_years) > 0);
    add('Språk angivna', user.languages);
    add('Färdigheter angivna', user.skills);
    add('CV uppladdat', docs.some(d => d.doc_type === 'cv') || docs.length > 0);
    add('ID-handling uppladdad', docs.some(d => d.doc_type === 'id'));
    add('Timpris inom rimligt spann (220–650 kr)', Number(user.hourly_rate) >= 220 && Number(user.hourly_rate) <= 650);
    add('Profilbild uppladdad', user.photo);
    add('Materialval angivet (egna medel/kundens/båda)', normalizeSuppliesMode(user.supplies_mode, '') !== '');
    add('Bankkonto eller Swish för utbetalning',
      (user.bank_clearing && user.bank_account) || user.iban || user.swish_number);
  } else {
    add('Adress angiven', user.address);
    add('Betalning/Swish sparad', user.swish_number);
  }
  add('Mobilt BankID verifierat', user.bankid_verified);
  add('Ålder 18+ verifierad', userIsAdult(user) && (user.age_verified || user.onboarding_exempt));
  add('Adress bekräftad på karta', user.address_confirmed_at || (user.address && user.lat != null));

  const done = checklist.filter(c => c.ok).length;
  const completeness = Math.round(done / checklist.length * 100);

  // Riskpoäng 0–100 (högre = mer att granska)
  let risk = 0; const reasons = [];
  const missing = checklist.filter(c => !c.ok).map(c => c.label);
  if (missing.length) { risk += missing.length * 8; reasons.push(`Saknas: ${missing.join(', ')}.`); }
  if (isWorker && docs.length === 0) { risk += 25; reasons.push('Inga dokument uppladdade – begär CV och ID innan godkännande.'); }
  if (!user.phone_verified && !user.email_verified) { risk += 20; reasons.push('Kontot är inte aktiverat ännu (varken e-post- eller SMS-kod bekräftad) – kan inte användas för bokning/jobb.'); }
  else if (!user.phone_verified) { risk += 5; reasons.push('Aktiverad via e-postkod; mobilnumret är ännu inte SMS-verifierat (kan verifieras senare).'); }
  // Dubbletter: samma telefon på annat konto
  if (user.phone) {
    const dup = db.prepare('SELECT COUNT(*) c FROM users WHERE phone=? AND id<>?').get(user.phone, user.id).c;
    if (dup > 0) { risk += 20; reasons.push('Telefonnumret används av ett annat konto – kontrollera dubbletter.'); }
  }
  // Tidigare nekad med samma e-post/telefon
  const rejectedBefore = db.prepare(
    "SELECT COUNT(*) c FROM users WHERE status='rejected' AND id<>? AND (email=? OR (phone<>'' AND phone=?))"
  ).get(user.id, user.email, user.phone || '').c;
  if (rejectedBefore > 0) { risk += 30; reasons.push('Tidigare nekad ansökan med samma e-post/telefon.'); }
  if (isWorker && user.hourly_rate && (user.hourly_rate < 180 || user.hourly_rate > 800)) {
    risk += 15; reasons.push(`Ovanligt timpris (${user.hourly_rate} kr) – kontrollera rimlighet.`);
  }
  // Identitet/ålder/dubbletter/varningar/historik (automatisk riskgranskning)
  const age = ageFromDob(user.date_of_birth);
  if (age !== null && age < 18) { risk += 100; reasons.push(`UNDER 18 ÅR (${age} år) – kontot får inte boka eller arbeta.`); }
  else if (!user.age_verified && !user.onboarding_exempt) { risk += 15; reasons.push('Ålder ännu inte BankID-verifierad (18-årsgräns).'); }
  if (user.identity_hash) {
    const dupId = db.prepare("SELECT COUNT(*) c FROM users WHERE identity_hash=? AND id<>?").get(user.identity_hash, user.id).c;
    if (dupId > 0) { risk += 50; reasons.push('Samma BankID-identitet finns på ett annat konto – ett konto per person.'); }
  } else if (!user.onboarding_exempt) { risk += 5; reasons.push('Ingen BankID-identitet kopplad ännu.'); }
  const warnings = db.prepare('SELECT COUNT(*) c FROM contact_warnings WHERE user_id=?').get(user.id).c;
  if (warnings > 0) { risk += Math.min(30, warnings * 10); reasons.push(`${warnings} stoppade försök att dela kontaktuppgifter utanför plattformen.`); }
  const history = {
    bookings_as_customer: db.prepare('SELECT COUNT(*) c FROM bookings WHERE customer_id=?').get(user.id).c,
    bookings_as_worker: db.prepare('SELECT COUNT(*) c FROM bookings WHERE worker_id=?').get(user.id).c,
    complaints: db.prepare('SELECT COUNT(*) c FROM complaints WHERE customer_id=? OR worker_id=?').get(user.id, user.id).c,
    open_complaints: db.prepare("SELECT COUNT(*) c FROM complaints WHERE status='open' AND (customer_id=? OR worker_id=?)").get(user.id, user.id).c,
    contact_warnings: warnings,
    sos_alerts: (() => { try { return db.prepare('SELECT COUNT(*) c FROM sos_alerts WHERE worker_id=?').get(user.id).c; } catch { return 0; } })(),
  };
  if (history.open_complaints > 0) { risk += 20; reasons.push(`${history.open_complaints} öppen reklamation/trygghetsgarantiärende.`); }
  if (history.sos_alerts > 0) reasons.push(`${history.sos_alerts} tidigare SOS-larm – kontrollera att ärendena är lösta.`);
  if (completeness === 100 && docs.length > 0) reasons.push('Komplett ansökan med dokument – redo för snabb granskning.');
  risk = Math.min(100, risk);

  let recommendation;
  if (completeness >= 85 && risk < 25) recommendation = 'approve';
  else if (risk >= 60 || completeness < 40) recommendation = 'reject';
  else recommendation = 'review';
  if (recommendation === 'approve') reasons.unshift('Rekommendation: godkänn – komplett profil och låg risk.');
  else if (recommendation === 'reject') reasons.unshift('Rekommendation: avslå eller begär komplettering – hög risk/ofullständig ansökan.');
  else reasons.unshift('Rekommendation: granska manuellt – vissa uppgifter saknas eller behöver kontrolleras.');

  return { completeness, risk_score: risk, recommendation, reasons, checklist, documents: docs, age, adult: userIsAdult(user), history, risk_flags: reasons,
    profile_completion: profileCompletion(user) };
}

// ---------- Anti-kringgående ----------
// Användarvillkor som kund och arbetare godkänner vid registrering.
// Bokningar som börjar på Dclean ska betalas via Dclean i 12 månader.
// Hinder-anledningar arbetaren kan välja när uppdraget pausas på plats.
const PAUSE_REASONS = {
  no_access: 'Kommer inte in (låst port/dörr, kod saknas)',
  customer_not_home: 'Kunden är inte hemma / svarar inte',
  missing_supplies: 'Städmaterial eller utrustning saknas på plats',
  equipment_problem: 'Utrustning fungerar inte (t.ex. dammsugare)',
  safety: 'Säkerhetsproblem på plats',
  illness: 'Sjukdom eller akut hinder',
  other: 'Annat hinder (beskriv nedan)',
};

// Rum som arbetaren påminns att fotografera före/efter (med kundens tillstånd).
const PHOTO_ROOMS = {
  kitchen: 'Kök',
  bathroom: 'Badrum',
  living_room: 'Vardagsrum',
  bedroom: 'Sovrum',
  hallway: 'Hall',
  other: 'Annat rum',
};
// De tre rum som alltid ska finnas med som påminnelse.
const PHOTO_REMINDER_ROOMS = ['kitchen', 'bathroom', 'living_room'];

// ---------- Material & utrustning ----------
// Städarna är självständiga: Dclean levererar inget material och har
// inget lager att hämta från. Varje arbetare anger i profilen om hen
// tar med egna medel/utrustning, använder kundens, eller erbjuder båda.
// Om städaren tar med eget kan ett fast tillägg per tillfälle tas ut;
// tillägget går oavkortat till städaren (ingen serviceavgift, inget RUT
// på material). Vid snabbokning (auto) används plattformens standardtillägg.
const SUPPLIES_MODES = {
  own: 'Tar med egna medel & utrustning',
  customer: 'Kunden tillhandahåller medel & utrustning',
  both: 'Egna medel eller kundens – kunden väljer',
};
const SUPPLIES_CHOICES = {
  worker: 'Städaren tar med egna medel & utrustning',
  customer: 'Kunden tillhandahåller medel & utrustning',
};
const SUPPLIES_FEE_DEFAULT = 49; // kr/tillfälle vid snabbokning (auto)
const SUPPLIES_FEE_MAX = 300;
function normalizeSuppliesMode(v, fallback = 'own') {
  return Object.prototype.hasOwnProperty.call(SUPPLIES_MODES, v) ? v : fallback;
}
function normalizeSuppliesChoice(v, fallback = 'customer') {
  return Object.prototype.hasOwnProperty.call(SUPPLIES_CHOICES, v) ? v : fallback;
}
// Kan arbetaren ta ett uppdrag med kundens materialval?
function suppliesCompatible(worker, choice) {
  const mode = normalizeSuppliesMode(worker?.supplies_mode);
  if (mode === 'both') return true;
  return (mode === 'own' && choice === 'worker') ||
    (mode === 'customer' && choice === 'customer');
}
// Checklista kunden går igenom före städningen, beroende på materialval.
const SUPPLIES_CHECKLISTS = {
  worker: [
    { key: 'tidy', label: 'Plocka undan lösa saker så städaren kommer åt ytor och golv' },
    { key: 'access', label: 'Se till att städaren kommer in (portkod/nyckel enligt överenskommelse i appen)' },
    { key: 'water_power', label: 'Vatten och el ska fungera – städaren behöver fylla/skölja och koppla in utrustning' },
    { key: 'sensitive', label: 'Berätta i chatten om känsliga ytor, allergier eller husdjur' },
    { key: 'worker_brings', label: 'Städaren tar med egna medel och utrustning – du behöver inte förbereda material' },
  ],
  customer: [
    { key: 'all_purpose', label: 'Allrengöring för kök och ytor finns hemma' },
    { key: 'bathroom_cleaner', label: 'Badrums-/kalkrengöring och toalettrengöring finns hemma' },
    { key: 'floor_cleaner', label: 'Golvmedel som passar dina golv finns hemma' },
    { key: 'cloths_mop', label: 'Rena trasor, svampar och mopp/skurhink är framställda' },
    { key: 'vacuum', label: 'Dammsugaren fungerar, har påse/filter och är lätt att hitta' },
    { key: 'trash_bags', label: 'Soppåsar finns och papperskorgar är tillgängliga' },
    { key: 'tidy', label: 'Plocka undan lösa saker så städaren kommer åt ytor och golv' },
    { key: 'sensitive', label: 'Berätta i chatten om känsliga ytor, allergier eller husdjur' },
  ],
};
function suppliesChecklist(choice, doneKeys = []) {
  const done = new Set(Array.isArray(doneKeys) ? doneKeys : []);
  return (SUPPLIES_CHECKLISTS[normalizeSuppliesChoice(choice)] || [])
    .map(item => ({ ...item, done: done.has(item.key) }));
}
function suppliesInfo(worker) {
  const mode = normalizeSuppliesMode(worker?.supplies_mode);
  return {
    mode,
    label: SUPPLIES_MODES[mode],
    brings_own: mode === 'own' || mode === 'both',
    uses_customer: mode === 'customer' || mode === 'both',
    fee: mode === 'customer' ? 0
      : Math.max(0, Math.min(SUPPLIES_FEE_MAX, Math.round(Number(worker?.supplies_fee) || 0))),
    note: String(worker?.supplies_note || ''),
  };
}

// ---------- Insläpp, försening & tidsjustering ----------
// Kunden väljer vid bokning hur städaren kommer in. Instruktioner för
// nyckel/kodlåda är hemliga: de visas bara för den accepterade städaren
// (betalningen hålls då av Dclean), kunden själv och admin.
const ENTRY_MODES = {
  home: 'Jag är hemma – släpper in städaren (ID-kontroll vid dörren)',
  keybox: 'Nyckel / kodlåda – instruktioner i appen',
  remote: 'Jag är inte hemma – fjärrverifiering i appen',
};
const ENTRY_MODE_SHORT = { home: 'Kunden hemma', keybox: 'Nyckel/kodlåda', remote: 'Fjärrverifiering' };
function normalizeEntryMode(v, fallback = 'home') {
  return Object.prototype.hasOwnProperty.call(ENTRY_MODES, v) ? v : fallback;
}
const NO_ACCESS_WAIT_MINUTES = 20;      // väntetid innan uppdraget kan avbrytas
const NO_ACCESS_FEE_PCT = 50;           // % av arbetspriset, som sen avbokning
const REMOTE_ADMIN_AFTER_MINUTES = 15;  // admin kan godkänna om kunden inte svarat
const DELAY_OPTIONS = [10, 20, 30];     // snabbknappar "Jag blir X min sen"
const EXTRA_TIME_OPTIONS = [30, 60, 90, 120];
const EARLY_FINISH_MIN_BILLED_MINUTES = 60; // minst 1 timme debiteras vid klart tidigare

const TERMS_VERSION = '2026-12-26.5';
const TERMS_TEXT = [
  'Registrering sker i två steg. Steg 1: namn, mobilnummer, e-post, aktiveringskod via e-post eller SMS, lösenord och godkända villkor. Mobilnumret ska finnas i profilen och kan SMS-verifieras senare om kontot aktiverades via e-post. Steg 2 efter inloggning: komplettera profilen enligt checklistan i appen (arbetare: profilbild, CV, adress/område, erfarenhet, färdigheter, timpris, bank/Swish och Mobilt BankID; kund: adress, betalning/Swish och Mobilt BankID). Arbetaren syns inte i katalogen och kan inte ta uppdrag, och kunden kan inte boka, förrän de obligatoriska punkterna är klara. Dclean skickar påminnelser tills profilen är komplett.',
  'Bokningar som inleds via Dclean ska genomföras och betalas via Dclean i 12 månader från första bokningen mellan kund och arbetare.',
  'Det är inte tillåtet att kringgå plattformen genom att avtala eller betala direkt utanför Dclean, eller att dela kontaktuppgifter i syfte att göra det.',
  'Vid brott mot villkoren kan Dclean stänga av kontot och kräva in den serviceavgift som skulle ha betalats för de kringgångna bokningarna.',
  'Betalningen godkänns och reserveras av kunden vid bokning och hålls av Dclean under arbetet. Kunden behöver inte bekräfta efter städningen: betalningen släpps automatiskt till arbetarens saldo 48 timmar efter slutfört arbete om kunden inte reklamerat. Kunden kan valfritt trycka Allt bra för att släppa betalningen tidigare. Feedback och dricks är alltid valfria och påverkar aldrig utbetalningen.',
  'Månadslön: släppta uppdrag samlas i arbetarens saldo och betalas ut en gång i månaden den 27:e, precis som en vanlig lön. Brytdatum är den 20:e: uppdrag som släppts till saldot senast den 20:e betalas den 27:e samma månad, uppdrag som släppts efter den 20:e betalas den 27:e nästa månad. Är den 27:e en lördag, söndag eller bankhelgdag betalas lönen närmaste vardag före. Arbetaren ser aldrig kundens exakta betalning, utan bara sin egen del: belopp före skatt med serviceavgiften redan dragen, skatt och belopp efter skatt, i erbjudanden, schema, saldo, historik, lönespecifikation, notiser och e-post. Skatt på 32 % dras automatiskt i beräkningarna och saldot visar belopp efter skatt.',
  'Varje arbetare har ett personligt Dclean-ID och digitalt ID-kort. Endast den arbetare som accepterat uppdraget får utföra det – att skicka en ersättare eller låna ut sitt konto/ID är förbjudet utan Dcleans skriftliga godkännande i förväg. Kunden kontrollerar ID-kortet (foto, namn, Dclean-ID och engångskod) vid dörren innan arbetet startar.',
  'Om en annan person än den bokade arbetaren dyker upp ska kunden inte släppa in personen, utan kontakta Dclean. Brott mot ersättarförbudet leder till avstängning av kontot och spärr av arbetar-ID:t.',
  'Under uppdraget följer kunden stegen live i appen (på väg, på plats, pågår, pausad, klar). Arbetaren kan frivilligt dela sin ungefärliga position under på-väg-fasen; delningen stoppas vid ankomst. Vid hinder på plats pausar arbetaren uppdraget med angiven anledning och kan kontakta admin direkt från uppdraget.',
  'Före/efter-bilder: kunden väljer vid bokning om arbetaren får fotografera resultatet (t.ex. kök, badrum och vardagsrum) före start och efter avslutat arbete. Kunden kan neka eller återkalla tillståndet i appen; utan tillstånd får inga bilder tas eller laddas upp. Bilderna är privata och syns bara för kunden, den tilldelade arbetaren och Dclean admin (t.ex. vid reklamation) – de visas aldrig publikt eller i marknadsföring utan särskilt samtycke. Personer, dokument och värdesaker ska inte fotograferas.',
  'Kommunikation mellan kund och arbetare sker i Dcleans chatt och samtal i appen, kopplade till bokningen. Chatten öppnas när arbetaren accepterat uppdraget och stängs efter avslutat arbete och reklamationsfönstret. Telefonnummer, e-postadresser och länkar får inte delas i chatten, och privata nummer visas aldrig – samtal kopplas via Dclean med dolda nummer. Dclean admin kan läsa chatten vid tvist eller reklamation.',
  'Återkommande bokning: kunden kan boka samma städare varje vecka (10 % rabatt), varannan vecka (5 %) eller var fjärde vecka (3 %). Varje tillfälle blir en egen bokning som betalas och hålls på samma sätt som en vanlig bokning. Kunden kan pausa serien, hoppa över nästa tillfälle eller avsluta serien när som helst i appen; redan genererade kommande tillfällen avbokas då utan avgift. Påminnelse skickas före varje tillfälle.',
  'Avbokning: gratis fram till 24 timmar före bokad starttid. Avbokar kunden senare ett uppdrag som städaren accepterat tas en avbokningsavgift på 50 % av priset; städaren får avgiften minus Dcleans serviceavgift som ersättning för den reserverade tiden och resten av priset återbetalas till kunden. Bokningar som ännu inte accepterats kan alltid avbokas gratis.',
  'Dricks: kunden kan valfritt och diskret efter feedback lämna dricks i appen. Dricksen går oavkortat till städaren (ingen serviceavgift) och betalas ut tillsammans med eller efter den ordinarie utbetalningen.',
  'Arbetarnivåer: städare delas in i Brons, Silver (minst 20 slutförda jobb, betyg minst 4,5 och minst 10 recensioner) och Guld (minst 50 jobb, betyg minst 4,7 och minst 25 recensioner). Guld-städare visas först i katalogen.',
  'Material och utrustning: städarna på Dclean är självständiga och ansvarar själva för sitt arbetsmaterial. Dclean levererar, lagerhåller och kör inte ut några medel eller utrustning, och städaren hämtar inget material från Dclean. I arbetarprofilen framgår om städaren tar med egna medel/utrustning, använder kundens, eller erbjuder båda alternativen. Vid bokning väljer kunden materialalternativ som städaren erbjuder; om städaren tar med eget material kan ett tillägg per tillfälle tillkomma, som visas före betalning och går oavkortat till städaren. Väljer kunden att tillhandahålla material ska medel, trasor/mopp och fungerande dammsugare finnas framställda enligt checklistan i appen före bokad starttid. Saknas överenskommet material på plats kan arbetet pausas eller begränsas, och kunden ansvarar för att checklistan är uppfylld.',
  'Insläpp: kunden väljer vid bokning hur städaren kommer in. (1) Kunden är hemma och kontrollerar städarens ID-kort vid dörren innan arbetet startar. (2) Nyckel/kodlåda: kunden lämnar instruktioner i appen som bara visas för den accepterade städaren efter att betalningen hålls av Dclean; städaren checkar in på plats och bekräftar insläppet i appen. Kunden ansvarar för att nyckel/kod fungerar och bör byta kod efter städningen. (3) Fjärrverifiering: städaren checkar in med position och foto vid dörren, och arbetet får starta först när kunden godkänt i appen; svarar kunden inte inom 15 minuter kan Dclean admin godkänna efter kontroll av incheckning och foto.',
  'Kommer städaren inte in (kunden är inte hemma, fel kod/nyckel eller instruktioner saknas) trycker städaren på ”Kommer inte in” i appen. Då startar en timer på 20 minuter och kunden och admin notifieras direkt; parterna ska försöka lösa det via chatt/samtal i appen. Har städaren fortfarande inte kommit in efter 20 minuter (och tidigast 20 minuter efter bokad starttid) kan uppdraget avbrytas. Kunden betalar då en avgift på 50 % av arbetspriset för städarens reserverade tid och resa; städaren får avgiften minus Dcleans serviceavgift och resten, inklusive eventuellt materialtillägg, återbetalas till kunden. Beror hindret på städaren eller Dclean tas ingen avgift ut – kontakta admin.',
  'Försening: den som blir sen ska meddela det direkt i appen med snabbknapparna ”10/20/30 min sen” eller i chatten, och trycka ”Jag är framme” vid ankomst. All kommunikation sker i appen – privata nummer byts aldrig. Blir kunden försenad till insläppet gäller reglerna för ”kommer inte in” ovan.',
  'Klart tidigare och extra tid: blir städningen klar före bokad tid kan städaren trycka ”Klart tidigare”. Kunden bekräftar i appen och priset justeras då till faktisk arbetstid (avrundat uppåt till närmaste 15 minuter, minst 1 timme; paustid räknas inte), med samma timpris, rabatt och serviceavgift som bokningen. Skillnaden återbetalas till kunden och materialtillägget ändras inte. Behövs mer tid kan städaren eller kunden begära extra tid (30–120 minuter) i appen; den andra parten godkänner prisökningen innan extra tid läggs till och beloppet hålls av Dclean på samma sätt som resten av betalningen. Utan godkännande i appen debiteras ingen extra tid.',
  'Åldersgräns och identitet: du måste vara minst 18 år för att boka städning eller arbeta via Dclean. Identitet och ålder verifieras med Mobilt BankID (i testläge simulerat). Ett konto per person – samma BankID-identitet får inte användas för flera kund- eller arbetarkonton. Personnummer lagras inte av Dclean; endast en skyddad identitetshash och födelsedatum för ålderskontroll sparas. Adressen bekräftas av användaren på karta (BankID ger namn och ålder, inte adress).',
  'Trygghetsgaranti: är kunden inte nöjd ska reklamation göras i appen inom 48 timmar efter slutfört arbete, med beskrivning och gärna bild. Utbetalningen fryses då och Dclean admin granskar före/efter-bilder (om tillstånd givits) och beslutar om omstädning, prisavdrag eller full utbetalning. Vid prisavdrag beräknas återbetalningsprocenten på arbetarens del av priset (arbetspris efter serviceavgift plus eventuellt materialtillägg); Dclean behåller alltid hela serviceavgiften, även vid 100 % prisavdrag. Vid akut fara ska alltid 112 ringas först; arbetarens SOS-knapp i appen larmar Dclean admin men ersätter inte nödnummer.',
  'Påminnelser: Dclean skickar viktiga påminnelser i appen 24 timmar, 2 timmar och 30 minuter före bokad städning, och e-post till accepterad arbetare, med tid, exakt adress, restid, arvode efter skatt samt materialchecklista.',
  'Schemaläggning och restid: en arbetare kan fylla sin dag och vecka med flera uppdrag, men aldrig två uppdrag samtidigt – överlapp blockeras alltid. Mellan uppdrag beräknar Dclean avstånd och uppskattad restid från föregående adress (eller hem/liveposition) och till nästa adress, plus en säkerhetsbuffert på normalt 30 minuter. Är luckan mindre än restid + buffert är övergången tight: restidskortet visas gult och arbetaren väljer "Jag hinner – acceptera" eller "För tight – skicka vidare". Väljer arbetaren att skicka vidare går erbjudandet utan påföljd vidare till närmare eller ledigare arbetare. Närmare och ledigare arbetare prioriteras vid snabbokning.',
  'Skip av uppdrag: har arbetaren accepterat ett uppdrag men inte kan arbeta den tiden kan uppdraget skippas i appen fram till 24 timmar före start utan påföljd; uppdraget öppnas då igen för andra närliggande arbetare och kunden och admin notifieras. Mellan 24 och 2 timmar före start kan uppdraget skippas med varning och pålitlighetspoäng som påverkar arbetarens synlighet. Mindre än 2 timmar före start går det inte att skippa i appen, utom vid sjukdom via \"Jag är sjuk\" – då söks ersättare automatiskt och admin varnas. Annars kontakta Dclean admin direkt (eller SOS vid akut fara). Admin kan alltid släppa eller omfördela ett uppdrag.',
  'Snabbokning: bokar kunden automatiskt utan att välja städare skickas uppdraget som erbjudande i appen och via e-post till alla granskade, behöriga arbetare nära adressen som inte överlappar tiden. Erbjudandet visar exakt adress, datum, tid, längd, tjänst, avstånd, uppskattad restid från föregående uppdrag/hem/liveposition och till nästa uppdrag, samt arbetarens ersättning. Att läsa erbjudandet reserverar ingenting; den arbetare som accepterar först får uppdraget och övriga får besked att det är taget. Erbjudandet gäller tills det accepteras eller går ut.',
  'RUT-avdrag: priser i appen visas före eventuellt RUT-avdrag. RUT kan ge 50 % av arbetskostnaden för hushållsnära tjänster om kunden har rätt till avdraget; kalkylatorn på startsidan är en uppskattning och ingen garanti.',
].join('\n');

// Upptäck telefonnummer/e-post/länkar i fritext (anteckningar, meddelanden, bio,
// recensioner) så kontakt inte flyttas utanför plattformen före bokning.
// Returnerar 'phone' | 'email' | 'link' | null. Vanliga tal (timmar, priser, datum,
// postnummer) ska inte trigga: telefon kräver svensk mobil-/fastnätform.
function detectContactInfo(text) {
  const s = String(text || '');
  if (!s.trim()) return null;
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(s)) return 'email';
  // Länkar/domäner (http, www, exempel.se, "exempel punkt se") stoppas så
  // kontakten inte flyttas till andra appar/sajter. Vanliga förkortningar
  // och klockslag ("kl. 10.30") triggar inte: domänen kräver bokstavs-TLD.
  if (/https?:\/\//i.test(s) || /\bwww\./i.test(s)) return 'link';
  if (/\b[a-z0-9][a-z0-9-]*\.(se|com|net|org|io|nu|info|me|co|app|online|site|eu|de|dk|no|fi)\b/i.test(s)) return 'link';
  if (/\b[a-z0-9-]+\s+(punkt|dot)\s+(se|com|net|org|io|nu)\b/i.test(s)) return 'link';
  // Normalisera vanliga sätt att skriva nummer: mellanslag, bindestreck,
  // parenteser, +46 / 0046 och utskrivna ord som "noll sju".
  const words = { noll: '0', ett: '1', en: '1', två: '2', tre: '3', fyra: '4', fem: '5', sex: '6', sju: '7', åtta: '8', nio: '9' };
  let t = s.toLowerCase();
  Object.entries(words).forEach(([w, d]) => { t = t.replace(new RegExp(`\\b${w}\\b`, 'g'), d); });
  const candidates = t.match(/\+?\d[\d\s\-().]{5,}\d/g) || [];
  for (const c of candidates) {
    let digits = c.replace(/\D/g, '');
    if (digits.startsWith('0046')) digits = '0' + digits.slice(4);
    else if (digits.startsWith('46') && digits.length >= 11) digits = '0' + digits.slice(2);
    // Svenskt mobilnummer 07X + 7 siffror, eller fast nät 0XX + 5–8 siffror
    if (/^07\d{8}$/.test(digits)) return 'phone';
    if (/^0\d{8,10}$/.test(digits) && digits.length >= 9) return 'phone';
  }
  return null;
}
const CONTACT_WARNING = 'Kontaktuppgifter (telefon/e-post) och länkar får inte delas i texten. ' +
  'All kontakt och betalning sker via Dclean – använd chatten och ring-knappen i appen, privata nummer visas aldrig.';


// ---------- Reklamation: återbetalningssplit (refund_pct 0–100) ----------
// Omids val (samma regel som Space): plattformen behåller ALLTID hela
// serviceavgiften. refund_pct beräknas på arbetarens del av kundpriset:
//   arbetarens del = kundpris - serviceavgift
//                  = (arbetspris - serviceavgift) + materialtillägg
// Återbetalningen tas alltså helt från arbetarens del, proportionellt
// inklusive materialtillägget. Även vid refund_pct=100 behåller Dclean
// serviceavgiften och kunden får tillbaka arbetarens hela del.
// Exempel (Space): kundpris 740 = arbete 600 + material 50 + avgift 90,
// arbetarens del 650; 25 % -> kund 163, arbetare 487, plattform 90.
// Invariant: refund_total + worker_amount + platform_amount = total_price.
function complaintRefundSplit(input = {}) {
  const suppliesFee = Math.max(0, Math.round(Number(
    input.supplies_fee ?? input.suppliesFee ?? 0) || 0));
  const commissionPct = Math.max(0, Math.min(100,
    Number(input.commission_pct ?? input.commissionPct ?? 15) || 0));
  const rawPct = Number(input.refund_pct ?? input.refundPct ?? input.pct ?? 0);
  const refundPct = Math.max(0, Math.min(100,
    Math.round((Number.isFinite(rawPct) ? rawPct : 0) * 100) / 100));

  // Kundpris: explicit total, annars arbete + material. I kodversionen är
  // booking.price = arbetspris + material (avgiften dras från arbetet);
  // i Space-exemplet ligger avgiften ovanpå. Båda ryms: serviceavgift och
  // arbetarens del tas från bokningen när de skickas med.
  const explicitTotal = Number(input.total_price ?? input.price ?? input.customer_paid_total);
  const explicitWork = Number(input.work_price ?? input.labor_price ?? input.laborPrice);
  const explicitFee = Number(input.service_fee_amount ?? input.commission_amount ??
    input.platform_commission_amount ?? input.serviceFeeAmount);
  const explicitWorkerShare = Number(input.worker_share_amount ?? input.worker_amount ??
    input.workerShareAmount);
  let workPrice = Number.isFinite(explicitWork) && explicitWork > 0
    ? Math.round(explicitWork)
    : Math.max(0, Math.round((Number.isFinite(explicitTotal) ? explicitTotal : 0) - suppliesFee));
  let totalPrice = Number.isFinite(explicitTotal) && explicitTotal > 0
    ? Math.round(explicitTotal) : workPrice + suppliesFee;
  let platformCommission = Number.isFinite(explicitFee) && explicitFee >= 0
    ? Math.round(explicitFee) : Math.round(workPrice * commissionPct / 100);
  platformCommission = Math.min(platformCommission, totalPrice);
  let workerShare = Number.isFinite(explicitWorkerShare) && explicitWorkerShare >= 0
    ? Math.round(explicitWorkerShare) : totalPrice - platformCommission;
  // Håll invarianten exakt även om indata avrundats olika.
  workerShare = Math.max(0, Math.min(workerShare, totalPrice - platformCommission));
  if (workerShare + platformCommission !== totalPrice) {
    workerShare = totalPrice - platformCommission;
  }
  // Arbetspris för visning: arbetarens arbetsdel + serviceavgift.
  const workerWorkShare = Math.max(0, workerShare - suppliesFee);
  if (!(Number.isFinite(explicitWork) && explicitWork > 0)) {
    workPrice = workerWorkShare + platformCommission;
  }

  const refundTotal = Math.round(workerShare * refundPct / 100);
  const workerAmount = workerShare - refundTotal;
  // Fördela återbetalningen proportionellt mellan arbete/material för
  // rapportering; summan är alltid refundTotal.
  const materialRefund = workerShare > 0
    ? Math.round(refundTotal * Math.min(suppliesFee, workerShare) / workerShare) : 0;
  const workRefund = refundTotal - materialRefund;
  const materialToWorker = Math.max(0, suppliesFee - materialRefund);
  const workerWorkAmount = Math.max(0, workerAmount - materialToWorker);
  const remainingWork = workerWorkShare - workRefund;

  return {
    refund_pct: refundPct,
    commission_pct: commissionPct,
    work_price: workPrice,
    labor_price: workPrice,
    supplies_fee: suppliesFee,
    material_fee: suppliesFee,
    total_price: totalPrice,
    customer_paid_total: totalPrice,
    worker_share_amount: workerShare,
    worker_share_before_refund: workerShare,
    work_refund_amount: workRefund,
    material_refund_amount: materialRefund,
    supplies_refund_amount: materialRefund,
    refund_amount: refundTotal,
    refund_total: refundTotal,
    customer_refund_total: refundTotal,
    remaining_work_amount: remainingWork,
    worker_work_amount: workerWorkAmount,
    material_to_worker_amount: materialToWorker,
    supplies_to_worker_amount: materialToWorker,
    worker_amount: workerAmount,
    worker_remaining_amount: workerAmount,
    // Plattformen behåller alltid hela serviceavgiften.
    platform_commission_amount: platformCommission,
    service_fee_amount: platformCommission,
    service_fee_remaining_amount: platformCommission,
    platform_amount: platformCommission,
    material_refunded: materialRefund > 0,
    rule: 'refund_pct beräknas på arbetarens del av kundpriset ' +
      '(arbetspris efter serviceavgift plus materialtillägg) och ' +
      'återbetalas till kunden. Dclean behåller alltid hela ' +
      'serviceavgiften, även vid refund_pct=100.',
  };
}

// ---------- Supportassistent (regelbaserad, med kontext) ----------
// Svarar på vanliga frågor om bokning, betalning, profil, reklamation,
// SOS och navigation utifrån användarens egna data (kontexten samlas i
// index.js). Assistenten ändrar aldrig något själv: den förklarar,
// pekar till rätt plats i appen och rekommenderar eskalering till admin
// (supportärende) när frågan kräver en människa.
const SUPPORT_CATEGORIES = ['booking', 'payment', 'profile', 'complaint',
  'sos', 'navigation', 'account', 'other'];
function supportAssistantAnswer(input = {}) {
  const message = String(input.message || '').trim();
  const text = ' ' + message.toLowerCase() + ' ';
  const role = input.role || 'customer';
  const ctx = input.context || {};
  const has = (...words) => words.some(w => text.includes(w));
  const escalateRequested = has('människa', 'riktig person', 'admin', 'supportärende',
    'skapa ärende', 'eskalera', 'human', 'talk to someone', 'real person', 'agent');

  let topic = 'other';
  if (has('sos', 'nödsituation', 'farlig', 'hotad', 'hotfull', 'rädd', 'emergency',
      'danger', 'unsafe', 'attackerad', 'våld')) topic = 'sos';
  else if (has('reklam', 'inte nöjd', 'missnöjd', 'dåligt städat', 'dålig städning',
      'complaint', 'complain', 'not satisfied', 'poor cleaning', 'trygghetsgaranti',
      'omstädning', 'återbetalning', 'refund', 'pengarna tillbaka')) topic = 'complaint';
  else if (has('betal', 'pengar', 'saldo', 'utbetalning', 'swish', 'faktura', 'pris',
      'kostar', 'dricks', 'payment', 'paid', 'payout', 'balance', 'earnings',
      'intjänat', 'lön', 'serviceavgift', 'provision')) topic = 'payment';
  else if (has('profil', 'komplettera', 'cv', 'dokument', 'bankid', 'aktiver',
      'verifier', 'adress', 'timpris', 'foto', 'profile', 'complete my', 'document',
      'verify', 'activation')) topic = 'profile';
  else if (has('lösenord', 'logga in', 'inloggning', 'konto', 'spärrad', 'blockerad',
      'password', 'login', 'log in', 'account', 'blocked')) topic = 'account';
  else if (has('bokning', 'boka', 'avboka', 'städa', 'städning', 'tid', 'försenad',
      'kommer inte in', 'nyckel', 'kodlåda', 'insläpp', 'booking', 'book', 'cancel',
      'cleaning', 'late', 'reschedule', 'ändra tid', 'extra tid', 'klart tidigare')) topic = 'booking';
  else if (has('var hittar', 'var finns', 'hur hittar', 'meny', 'naviger', 'flik',
      'sida', 'where is', 'where do i', 'how do i find', 'menu', 'tab')) topic = 'navigation';

  const actions = [];
  const act = (key, label, target) => actions.push({ key, label, target });
  let answer = '';
  let escalateRecommended = escalateRequested;

  if (topic === 'sos') {
    answer = 'Vid akut fara: ring alltid 112 först – Dcleans SOS ersätter inte nödnummer. ' +
      (role === 'worker'
        ? 'Tryck sedan på SOS-knappen i det pågående uppdraget: jobbet pausas och Dclean admin larmas direkt med din position. Gå till en säker plats om du kan.'
        : 'Kontakta Dclean admin direkt via supporten här, så hjälper vi dig och städaren. Du kan också skriva i bokningens chatt.');
    act('sos', role === 'worker' ? 'SOS-knappen i uppdraget' : 'Kontakta admin', 'support');
    escalateRecommended = true;
  } else if (topic === 'complaint') {
    const open = ctx.open_complaint;
    answer = (open
      ? `Du har en öppen reklamation (#${open.id}, bokning #${open.booking_id}) som admin granskar. Utbetalningen är fryst tills beslutet är fattat, och du får en notis när det är klart. `
      : '') +
      'Trygghetsgarantin: är du inte nöjd reklamerar du i appen inom 48 timmar efter slutfört arbete, ' +
      'med beskrivning och gärna bild (Mina bokningar → bokningen → Reklamera). Utbetalningen fryses då ' +
      'och admin beslutar om omstädning, prisavdrag (återbetalning i procent av arbetarens del; Dclean behåller alltid hela serviceavgiften) eller full utbetalning.';
    act('complaint', 'Reklamera under Mina bokningar', 'bookings');
    if (open) escalateRecommended = escalateRecommended || has('hur länge', 'väntat', 'status', 'när');
  } else if (topic === 'payment') {
    if (role === 'worker' && ctx.earnings) {
      const e = ctx.earnings;
      answer = `Lönen betalas ut den 27:e varje månad (vardagen före om 27:e är helg/bankhelgdag), ` +
        `nästa lönedag är ${e.next_payday || 'den 27:e'}. Brytdatum är den 20:e: släppt till saldot senast ` +
        `20:e betalas 27:e samma månad, efter 20:e den 27:e nästa månad. ` +
        `${e.balance_awaiting_confirmation} kr släpps till saldot efter 48 timmars reklamationsfönster, ` +
        `${e.balance_frozen_dispute} kr är fryst vid reklamation och totalt har du tjänat ${e.total_earned} kr ` +
        `(${e.total_paid_out} kr utbetalt). Kunden behöver inte bekräfta. Se löneperiod och lönespecifikation under Saldo & inkomster.`;
    } else {
      answer = 'Du godkänner och reserverar betalningen vid bokning. Efter städningen behöver du inte göra något: ' +
        'betalningen släpps automatiskt efter 48 timmar om du inte reklamerar. Reklamerar du fryses utbetalningen. ' +
        'Feedback och dricks är valfria och påverkar aldrig utbetalningen. Priset visas uppdelat vid bokning: ' +
        'arbetspris (timpris × timmar, varav serviceavgift) + eventuellt materialtillägg som går oavkortat till städaren.';
    }
    act('balance', role === 'worker' ? 'Konto → Saldo' : 'Mina bokningar', role === 'worker' ? 'balance' : 'bookings');
  } else if (topic === 'profile') {
    const pc = ctx.profile_completion;
    if (pc && !pc.required_complete) {
      answer = `Din profil är ${pc.percent} % komplett. Saknas: ${pc.missing_labels.join(', ')}. ` +
        (role === 'worker'
          ? 'Du syns i katalogen och kan ta uppdrag först när profilen är 100 % komplett och admin godkänt ansökan.'
          : 'Du kan boka städning först när profilen är 100 % komplett.') +
        ' Följ checklistan i din panel (Konto → Profil).';
    } else if (pc) {
      answer = 'Din profil är komplett. Du kan ändra uppgifter under Konto → Profil' +
        (role === 'worker' ? ', dokument och galleri under Konto → Dokument & galleri, och timpris/material under Konto → Pris & material.' : ' och adresser under Konto → Adress.');
    } else {
      answer = 'Profilen kompletteras i steg 2 efter inloggning – följ checklistan i panelen (Konto → Profil). ' +
        'Kontot aktiveras med koden via e-post eller SMS, och identitet/ålder (18+) verifieras med Mobilt BankID.';
    }
    act('profile', 'Konto → Profil', 'profile');
  } else if (topic === 'account') {
    answer = 'Glömt lösenordet? Använd "Glömt lösenord" på inloggningssidan – du får en 6-siffrig kod via e-post ' +
      'och väljer ett nytt lösenord. Har du fått ett tillfälligt lösenord av admin byter du det vid första ' +
      'inloggningen (Konto → Säkerhet). Är kontot spärrat eller kommer du ändå inte in, skapa ett supportärende ' +
      'här så hjälper admin dig.';
    act('password', 'Glömt lösenord / Konto → Säkerhet', 'account');
    if (has('spärrad', 'blockerad', 'blocked', 'kommer inte in', 'cannot log')) escalateRecommended = true;
  } else if (topic === 'booking') {
    const next = ctx.next_booking;
    const latest = ctx.latest_booking;
    const b = next || latest;
    answer = (b
      ? `Din ${next ? 'nästa' : 'senaste'} bokning är #${b.id} den ${b.date} kl. ${b.time} (${b.service_name || 'städning'}, status: ${b.status}). `
      : 'Du har inga bokningar ännu. ') +
      (role === 'worker'
        ? 'Lediga och accepterade uppdrag finns under Uppdrag. Markera "Jag är på väg", checka in på plats och starta efter kundens ID-verifiering. Blir du sen: använd förseningsknapparna i uppdraget så kunden får besked direkt.'
        : 'Du bokar via Hem → Välj städare själv eller Snabbokning (närmaste lediga). Avbokning är gratis fram till 24 timmar före start; senare kostar ett accepterat uppdrag 50 % av arbetspriset. Följ städningen live under Bokningar och chatta/ring städaren i appen – privata nummer visas aldrig.');
    act('bookings', role === 'worker' ? 'Uppdrag' : 'Bokningar', 'bookings');
  } else if (topic === 'navigation') {
    answer = role === 'worker'
      ? 'Bottenmenyn: Hem, Uppdrag (lediga/pågående jobb), Meddelanden, Kalender (veckoschema och blockerade dagar) och Konto (Profil, Pris & material, Saldo, Recensioner, ID-kort, Dokument & galleri, Säkerhet/BankID).'
      : role === 'admin'
        ? 'Adminpanelen har flikar för översikt, ansökningar, användare, bokningar/live-uppdrag, reklamationer, betalningar, support och inställningar.'
        : 'Bottenmenyn: Hem (boka), Städare (katalog), Bokningar (följ städningen live), Meddelanden och Konto (Profil, Adress, Betalning, Säkerhet/BankID).';
    act('home', 'Hem', 'home');
  } else {
    answer = 'Jag kan hjälpa till med bokningar, betalning/saldo, profilkomplettering, reklamation, ' +
      'konto/lösenord och var du hittar saker i appen. Beskriv gärna lite mer vad det gäller – ' +
      'eller skapa ett supportärende så svarar Dclean admin personligen.';
    escalateRecommended = true;
  }

  if (escalateRequested && topic !== 'sos') {
    answer += ' Jag skapar ett supportärende åt dig så att admin kan hjälpa dig personligen.';
  }
  return {
    topic,
    category: SUPPORT_CATEGORIES.includes(topic) ? topic : 'other',
    answer,
    suggested_actions: actions,
    escalate_requested: escalateRequested,
    escalate_recommended: escalateRecommended,
    priority: topic === 'sos' ? 'urgent' : 'normal',
  };
}

module.exports = { normalizePostal, distanceKm, haversineKm, distanceBetween, approxCoord,
  fallbackGeocode, nearestCity, travelEstimate, CITY_COORDS,
  WORKER_LEVELS, workerLevel, RECURRING_DISCOUNTS, RECURRING_LABELS,
  CANCELLATION_FREE_HOURS, LATE_CANCELLATION_FEE_PCT, rutCalculation,
  COMPLETION_ITEMS, PAUSE_REASONS, PHOTO_ROOMS, PHOTO_REMINDER_ROOMS, profileCompletion,
  SUPPLIES_MODES, SUPPLIES_CHOICES, SUPPLIES_FEE_DEFAULT, SUPPLIES_FEE_MAX, SUPPLIES_CHECKLISTS,
  normalizeSuppliesMode, normalizeSuppliesChoice, suppliesCompatible, suppliesChecklist, suppliesInfo,
  ENTRY_MODES, ENTRY_MODE_SHORT, normalizeEntryMode, NO_ACCESS_WAIT_MINUTES, NO_ACCESS_FEE_PCT,
  REMOTE_ADMIN_AFTER_MINUTES, DELAY_OPTIONS, EXTRA_TIME_OPTIONS, EARLY_FINISH_MIN_BILLED_MINUTES,
  suggestPrice, effectiveRate, badgesFor, analyzeApplication, visibilityScore, estimatedTaxPct, paymentBreakdown, workerPaymentBreakdown,
  PAYROLL_CUTOFF_DAY, PAYROLL_PAY_DAY, isPayrollPeriod, payrollAddMonths, swedishHolidays,
  isSwedishBankHoliday, payrollPayDate, payrollPeriodForDate, payrollPeriodWindow, currentPayrollPeriod,
  TERMS_VERSION, TERMS_TEXT, detectContactInfo, CONTACT_WARNING, ageFromDob, isAdultDob, userIsAdult, complaintRefundSplit,
  SUPPORT_CATEGORIES, supportAssistantAnswer };
