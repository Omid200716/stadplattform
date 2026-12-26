require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const express = require('express');
const cors = require('cors');
const http = require('http');
const path = require('path');
const fs = require('fs');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const { Server } = require('socket.io');
const { db, getSetting, setSetting, assignWorkerCode } = require('./db');
const crypto = require('crypto');
const { seed, ensureAdmin, ensureServices, testAccountsEnabled, ensureTestAccounts } = require('./seed');
const { firebaseEnabled, mirrorUser } = require('./firebase');
const { bankIdTestMode, swishTestMode, normalizeSwishNumber, isValidSwishNumber,
  maskSwish, startBankIdSession, createSwishPayment } = require('./sweden-payments');
const { distanceKm, distanceBetween, approxCoord, fallbackGeocode, nearestCity, travelEstimate, haversineKm, COMPLETION_ITEMS, suggestPrice, effectiveRate,
  badgesFor, analyzeApplication, TERMS_VERSION, TERMS_TEXT, detectContactInfo, CONTACT_WARNING, PAUSE_REASONS,
  PHOTO_ROOMS, PHOTO_REMINDER_ROOMS, workerLevel, RECURRING_DISCOUNTS, RECURRING_LABELS,
  CANCELLATION_FREE_HOURS, LATE_CANCELLATION_FEE_PCT, rutCalculation, profileCompletion,
  SUPPLIES_MODES, SUPPLIES_CHOICES, SUPPLIES_FEE_DEFAULT, SUPPLIES_FEE_MAX, SUPPLIES_CHECKLISTS,
  normalizeSuppliesMode, normalizeSuppliesChoice, suppliesCompatible, suppliesChecklist, suppliesInfo,
  ENTRY_MODES, ENTRY_MODE_SHORT, normalizeEntryMode, NO_ACCESS_WAIT_MINUTES, NO_ACCESS_FEE_PCT,
  REMOTE_ADMIN_AFTER_MINUTES, DELAY_OPTIONS, EXTRA_TIME_OPTIONS, EARLY_FINISH_MIN_BILLED_MINUTES,
  ageFromDob, isAdultDob, userIsAdult, complaintRefundSplit, visibilityScore, estimatedTaxPct, paymentBreakdown, workerPaymentBreakdown,
  PAYROLL_CUTOFF_DAY, isPayrollPeriod, payrollAddMonths, payrollPayDate, payrollPeriodForDate,
  payrollPeriodWindow, currentPayrollPeriod,
  SUPPORT_CATEGORIES, supportAssistantAnswer } = require('./logic');
const { smsProvider, smsTestMode, smsCodeTtlSeconds, smsMaxAttempts,
  smsResendCooldownSeconds, normalizeSwedishMobile, isValidSwedishMobile,
  maskMobile, generateSmsCode, hashSmsCode, smsCodeMatches, sendSmsCode } = require('./sms');
const { emailProvider, emailTestMode, emailCodeTtlSeconds, emailMaxAttempts,
  emailResendCooldownSeconds, passwordResetCodeTtlSeconds,
  passwordResetMaxAttempts, passwordResetResendCooldownSeconds,
  normalizeEmail, isValidEmail, maskEmail, generateEmailCode, hashEmailCode,
  emailCodeMatches, sendEmailCode, sendEmailMessage, hashPasswordResetCode,
  passwordResetCodeMatches, sendPasswordResetCode } = require('./email');
const { registerChatRoutes, chatState, voiceProvider, voiceTestMode, voiceConfig } = require('./chat');

seed();
ensureServices();
ensureAdmin();
ensureTestAccounts();
// Demo-/befintliga arbetare som skapats efter migrationen får sitt Dclean-ID.
db.prepare("SELECT id FROM users WHERE role= 'worker'").all().forEach(u => assignWorkerCode(u.id));

const PORT = process.env.PORT || 4000;
const JWT_SECRET = process.env.JWT_SECRET || process.env.SESSION_SECRET || 'dclean-dev-secret-change-me';
const STRIPE_KEY = process.env.STRIPE_SECRET_KEY || '';
let stripe = null;
if (STRIPE_KEY) { try { stripe = require('stripe')(STRIPE_KEY); } catch (e) { console.warn('Stripe init fel: ', e.message); } }

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*'} });
app.use(cors());
app.use(express.json());

// ---------- Realtid ----------
io.use((socket, next) => {
  try {
    const payload = jwt.verify(socket.handshake.auth.token, JWT_SECRET);
    const user = db.prepare('SELECT * FROM users WHERE id=?').get(payload.id);
    if (!user || user.account_blocked ||
        Number(payload.av || 0) !== Number(user.auth_version || 0))
      return next(new Error('unauthorized'));
    socket.userId = user.id;
    next();
  } catch { next(new Error('unauthorized')); }
});
io.on('connection', (socket) => socket.join('user: '+ socket.userId));

// Säkerhetsnät: arbetaren ska aldrig se kundens exakta pris eller
// serviceavgiftens belopp per uppdrag i notiser (även gamla notiser).
function redactWorkerText(text = '') {
  return String(text || '')
    .replace(/kunder(?:na)? betalade:?\s*-?\d[\d\s]*kr/gi, 'din del visas i appen')
    .replace(/kunden betalar:?\s*-?\d[\d\s]*kr/gi, 'din del visas i appen')
    .replace(/serviceavgift(?:en)?\s*[:]?\s*-?\d[\d\s]*kr/gi, 'serviceavgift redan dragen')
    .replace(/nytt pris\s*-?\d[\d\s]*kr/gi, 'uppdaterad tid')
    .replace(/priset (?:ökar|sänks|justeras)[^.]*\d[\d\s]*kr/gi, 'tiden uppdateras');
}
function notify(userId, title, body = '') {
  try {
    const recipient = db.prepare('SELECT role FROM users WHERE id=?').get(userId);
    if (recipient?.role === 'worker') body = redactWorkerText(body);
  } catch { /* notisen ska ändå skickas */ }
  const info = db.prepare('INSERT INTO notifications(user_id,title,body) VALUES(?,?,?)').run(userId, title, body);
  const note = db.prepare('SELECT * FROM notifications WHERE id=? ').get(info.lastInsertRowid);
  io.to('user: '+ userId).emit('notification', note);
  return note;
}

// ---------- Anti-kringgående & betalningsskydd ----------
// Blockera telefon/e-post i fritext och logga försöket (admin ser antal).
function contactViolation(userId, field, text, bookingId = null) {
  const type = detectContactInfo(text);
  if (!type) return null;
  db.prepare('INSERT INTO contact_warnings(user_id,booking_id,field,detected_type) VALUES(?,?,?,?)')
    .run(userId || null, bookingId, field, type);
  return type;
}
// ---------- Material & utrustning ----------
// Städarna är självständiga: Dclean levererar inget material. Arbetaren
// anger i profilen egna medel/kundens/båda + ev. tillägg per tillfälle.
// Tillägget går oavkortat till städaren (ingen serviceavgift, inget RUT).
function parseSuppliesInput(b, current = {}) {
  const mode = normalizeSuppliesMode(b?.supplies_mode ?? b?.suppliesMode ?? current.supplies_mode);
  let fee = Math.round(Number(b?.supplies_fee ?? b?.suppliesFee ?? current.supplies_fee) || 0);
  fee = Math.max(0, Math.min(SUPPLIES_FEE_MAX, fee));
  if (mode === 'customer') fee = 0;
  const note = String(b?.supplies_note ?? b?.suppliesNote ?? current.supplies_note ?? '').slice(0, 300);
  return { supplies_mode: mode, supplies_fee: fee, supplies_note: note };
}
function suppliesChoiceFrom(b, fallback = 'customer') {
  return normalizeSuppliesChoice(b?.suppliesChoice ?? b?.supplies_choice, fallback);
}
// Prisuppdelning: arbetspris (rabatt/serviceavgift/RUT på arbetet) +
// materialtillägg (oavkortat till städaren) = totalt kundpris.
function priceBreakdown(laborPrice, suppliesFee = 0, discountPct = 0, commissionPct = null) {
  const base = Math.round(Number(laborPrice) || 0);
  const discountAmount = Math.round(base * (Number(discountPct) || 0) / 100);
  const labor = base - discountAmount;
  const fee = Math.max(0, Math.round(Number(suppliesFee) || 0));
  const pct = commissionPct === null || commissionPct === undefined
    ? Number(getSetting('commission_pct', 15)) : Number(commissionPct);
  const commission = Math.round(labor * pct / 100);
  return { base_price: base, discount_amount: discountAmount, labor_price: labor,
    supplies_fee: fee, price: labor + fee, commission_pct: pct,
    commission_amount: commission, worker_amount: labor - commission + fee };
}
function suppliesPayload(row) {
  const choice = normalizeSuppliesChoice(row?.supplies_choice);
  const done = safeJsonList(row?.supplies_checklist_done);
  const checklist = suppliesChecklist(choice, done);
  return {
    choice, label: SUPPLIES_CHOICES[choice],
    fee: Math.max(0, Math.round(Number(row?.supplies_fee) || 0)),
    note: row?.supplies_note || '',
    checklist,
    checklist_done: checklist.filter(i => i.done).map(i => i.key),
    checklist_done_count: checklist.filter(i => i.done).length,
    checklist_total: checklist.length,
    checklist_complete: checklist.every(i => i.done),
  };
}

// ---------- Insläpp, försening & tidsjustering ----------
// Kunden väljer insläpp vid bokning: hemma (ID vid dörren), nyckel/kodlåda
// (hemliga instruktioner, bara accepterad städare efter betalning) eller
// fjärrverifiering (incheckning med position + foto, kundens godkännande,
// admin efter 15 min utan svar). "Kommer inte in" startar en 20-minuters
// timer; därefter kan uppdraget avbrytas med ersättning enligt villkoren.
function parseEntryInput(b, current = {}) {
  const mode = normalizeEntryMode(b?.entryMode ?? b?.entry_mode ?? current.entry_mode);
  const instructions = String(b?.entryInstructions ?? b?.entry_instructions ??
    current.entry_instructions ?? '').trim().slice(0, 1000);
  return { entry_mode: mode, entry_instructions: mode === 'keybox'? instructions : ''};
}
function entryValidationError(entry) {
  if (entry.entry_mode === 'keybox'&& entry.entry_instructions.length < 5)
    return'Skriv instruktioner för nyckel/kodlåda (var nyckeln finns / koden och hur städaren kommer in). Instruktionerna visas bara för den accepterade städaren.';
  return null;
}
function noAccessDeadline(b) {
  const reported = parseDbTime(b.no_access_at);
  if (!reported || b.no_access_resolved_at) return null;
  let deadline = new Date(reported.getTime() + NO_ACCESS_WAIT_MINUTES * 60000);
  const start = bookingStartAt(b);
  if (start) {
    const fromStart = new Date(start.getTime() + NO_ACCESS_WAIT_MINUTES * 60000);
    if (fromStart > deadline) deadline = fromStart;
  }
  return deadline;
}
function entryPayload(b, viewer, { isAdmin, isCustomer, isAssignedWorker, confirmed }) {
  const mode = normalizeEntryMode(b.entry_mode);
  // Nyckel/kod-instruktioner: bara kunden, admin och den accepterade
  // städaren (betalningen hålls då). Aldrig för lediga uppdrag.
  const instructionsVisible = Boolean(isAdmin || isCustomer || (isAssignedWorker && confirmed));
  const requested = parseDbTime(b.remote_requested_at);
  const adminCanApproveAt = requested && !b.remote_approved_at && !b.remote_rejected_at
    ? new Date(requested.getTime() + REMOTE_ADMIN_AFTER_MINUTES * 60000) : null;
  return {
    mode, label: ENTRY_MODES[mode], short_label: ENTRY_MODE_SHORT[mode],
    instructions: instructionsVisible ? (b.entry_instructions || '') : '',
    instructions_visible: instructionsVisible,
    confirmed_at: b.entry_confirmed_at || '',
    remote: {
      requested_at: b.remote_requested_at || '',
      has_photo: Boolean(b.remote_photo),
      photo_url: b.remote_photo && (isAdmin || isCustomer || isAssignedWorker)
        ?`/api/bookings/${b.id}/remote-photo`: '',
      distance_m: b.remote_distance_m ?? null,
      approved_at: b.remote_approved_at || '',
      approved_by: b.remote_approved_by || null,
      rejected_at: b.remote_rejected_at || '',
      reject_note: b.remote_reject_note || '',
      pending: Boolean(b.remote_requested_at && !b.remote_approved_at && !b.remote_rejected_at),
      admin_can_approve_at: adminCanApproveAt ? adminCanApproveAt.toISOString() : '',
      admin_can_approve_now: Boolean(adminCanApproveAt && Date.now() >= adminCanApproveAt.getTime()),
      admin_after_minutes: REMOTE_ADMIN_AFTER_MINUTES,
    },
  };
}
function delayPayload(b) {
  const start = bookingStartAt(b);
  return {
    options: DELAY_OPTIONS,
    worker: { minutes: Number(b.worker_delay_minutes) || 0, at: b.worker_delay_at || '',
      note: b.worker_delay_note || '', arrived_notice_at: b.worker_arrived_notice_at || '',
      expected_arrival_at: start && b.worker_delay_minutes && !b.checkin_at
        ? new Date(start.getTime() + Number(b.worker_delay_minutes) * 60000).toISOString() : ''},
    customer: { minutes: Number(b.customer_delay_minutes) || 0, at: b.customer_delay_at || '',
      note: b.customer_delay_note || '', arrived_notice_at: b.customer_arrived_notice_at || '',
      expected_home_at: start && b.customer_delay_minutes && !b.customer_arrived_notice_at
        ? new Date(start.getTime() + Number(b.customer_delay_minutes) * 60000).toISOString() : ''},
  };
}
function noAccessPayload(b) {
  const deadline = noAccessDeadline(b);
  const laborPrice = Math.max(0, (Number(b.price) || 0) - (Number(b.supplies_fee) || 0));
  const fee = Math.round(laborPrice * NO_ACCESS_FEE_PCT / 100);
  const platform = Math.round(fee * (Number(b.commission_pct) || 15) / 100);
  return {
    active: Boolean(deadline && b.status === 'accepted'),
    reported_at: b.no_access_at || '', note: b.no_access_note || '',
    resolved_at: b.no_access_resolved_at || '',
    wait_minutes: NO_ACCESS_WAIT_MINUTES,
    deadline_at: deadline ? deadline.toISOString() : '',
    seconds_left: deadline ? Math.max(0, Math.round((deadline.getTime() - Date.now()) / 1000)) : null,
    can_cancel_now: Boolean(deadline && Date.now() >= deadline.getTime() && b.status === 'accepted'),
    fee_pct: NO_ACCESS_FEE_PCT, fee_if_cancel: fee,
    worker_compensation_if_cancel: fee - platform,
    refund_if_cancel: (Number(b.price) || 0) - fee,
  };
}
function timeRequestRow(r) {
  if (!r) return null;
  return { ...r, minutes: Number(r.minutes) || 0, billed_minutes: Number(r.billed_minutes) || 0,
    price_delta: Number(r.price_delta) || 0 };
}
function timeRequestForViewer(row, viewer) {
  const r = timeRequestRow(row);
  if (r && viewer?.role === 'worker') delete r.price_delta;
  return r;
}
function pendingTimeRequest(bookingId) {
  return timeRequestRow(db.prepare(
    "SELECT * FROM booking_time_requests WHERE booking_id=? AND status= 'pending'ORDER BY id DESC LIMIT 1")
    .get(bookingId));
}
function latestTimeRequest(bookingId) {
  return timeRequestRow(db.prepare(
'SELECT * FROM booking_time_requests WHERE booking_id=? ORDER BY id DESC LIMIT 1').get(bookingId));
}
// Faktisk arbetstid exklusive pauser (sekunder), null om ej startad.
function workedSeconds(b, now = new Date()) {
  const started = parseDbTime(b.started_at);
  if (!started) return null;
  const completed = parseDbTime(b.completed_at);
  const cleaningDone = parseDbTime(b.job_cleaning_done_at);
  const end = ['completed', 'reviewed'].includes(b.status) && completed ? completed
    : cleaningDone && b.status === 'in_progress' ? cleaningDone : now;
  const pausedAt = parseDbTime(b.paused_at);
  const currentPause = b.live_phase === 'paused'&& pausedAt
    ? Math.max(0, (now - pausedAt) / 1000) : 0;
  return Math.max(0, Math.round((end - started) / 1000 -
    (Number(b.total_paused_seconds) || 0) - currentPause));
}
// Pris för ny planerad tid med bokningens timpris/rabatt/serviceavgift.
// Materialtillägget ändras aldrig vid tidsjustering.
function priceForHours(b, newHours) {
  const rate = Number(b.hourly_rate_snapshot) > 0 ? Number(b.hourly_rate_snapshot)
    : Math.round((Number(b.base_price) || Math.max(0, b.price - (Number(b.supplies_fee) || 0))) /
        (Number(b.original_hours) || Number(b.hours) || 1));
  return { rate, calc: priceBreakdown(Math.round(rate * newHours),
    Number(b.supplies_fee) || 0, Number(b.discount_pct) || 0, Number(b.commission_pct) || 15) };
}
// Tillämpa ny prisuppdelning på bokning + huvudbetalning (testläge:
// beloppet som hålls justeras; skillnaden återbetalas/dras extra).
function applyPriceCalc(b, calc, newHours) {
  const delta = calc.price - (Number(b.price) || 0);
  db.prepare(`UPDATE bookings SET hours=?, price=?, base_price=?, discount_amount=?,
      commission_amount=?, worker_amount=?,
      price_adjustment_amount=COALESCE(price_adjustment_amount,0)+? WHERE id=?`)
    .run(newHours, calc.price, calc.base_price, calc.discount_amount,
      calc.commission_amount, calc.worker_amount, delta, b.id);
  const pay = db.prepare('SELECT * FROM payments WHERE booking_id=? ORDER BY id LIMIT 1').get(b.id);
  if (pay) {
    db.prepare(`UPDATE payments SET amount=?, commission_amount=?, worker_amount=?,
        refund_amount=COALESCE(refund_amount,0)+? WHERE id=?`)
      .run(calc.price, calc.commission_amount, calc.worker_amount,
        delta < 0 ? -delta : 0, pay.id);
  }
  return delta;
}
// Systemmeddelande i kund–arbetare-chatten (försening/framme/insläpp),
// så allt syns i livechatten. Privata nummer delas aldrig.
function insertChatSystemMessage(b, sender, body) {
  if (!b.worker_id || !['accepted', 'in_progress'].includes(b.status)) return null;
  const recipientId = sender.id === b.customer_id ? b.worker_id : b.customer_id;
  const info = db.prepare(`INSERT INTO booking_messages
      (booking_id,sender_id,sender_role,recipient_id,body,channel)
    VALUES(?,?,?,?,?, 'chat')`).run(b.id, sender.id, sender.role, recipientId, body);
  io.to('user: '+ recipientId).emit('booking-chat', { booking_id: b.id,
    message: { id: info.lastInsertRowid, booking_id: b.id, sender_id: sender.id,
      sender_role: sender.role, sender_name: sender.name, recipient_id: recipientId,
      body, has_image: false, image_url: '', is_read: false,
      created_at: sqlTime(new Date()) } });
  return info.lastInsertRowid;
}
// Avsluta uppdrag (används av /complete och godkänt "Klart tidigare"):
// betalningen reserverades vid bokning och släpps automatiskt efter
// 48h reklamationsfönster – kunden behöver aldrig bekräfta.
function finishBooking(booking, actor, eventMessage) {
  const now = new Date();
  const deadline = new Date(now.getTime() + CONFIRM_WINDOW_MS);
  db.prepare(`UPDATE booking_time_requests SET status= 'cancelled', decided_at=datetime('now')
    WHERE booking_id=? AND status= 'pending'`).run(booking.id);
  db.prepare(`UPDATE bookings SET status= 'completed', live_phase= 'completed',
      completed_at=?, confirmation_deadline=?, customer_confirmed_at= '', dispute_status= 'none',
      live_location_consent=0, live_lat=NULL, live_lng=NULL WHERE id=?`)
    .run(sqlTime(now), sqlTime(deadline), booking.id);
  db.prepare(`UPDATE payments SET status= 'awaiting_confirmation', payout_status= 'awaiting_confirmation',
      payout_date=? WHERE booking_id=? AND payout_status= 'held'`)
    .run(sqlTime(deadline).slice(0, 10), booking.id);
  recordEvent(booking.id, actor.id, 'completed', eventMessage);
  const fresh = db.prepare('SELECT * FROM bookings WHERE id=? ').get(booking.id);
  notify(fresh.customer_id, 'Städningen är klar',
'Städningen är klar. Du behöver inte göra något. Reklamera inom 48h om något är fel');
  if (fresh.worker_id) notify(fresh.worker_id, 'Jobbet klart – lön den 27:e',
`${fresh.worker_amount} kr släpps till ditt saldo ${sqlTime(deadline).slice(0,10)} efter 48 timmar, om kunden inte reklamerar, och betalas ut med månadslönen den 27:e (brytdatum den 20:e). Kunden behöver inte bekräfta.`);
  return fresh;
}
// Avbryt p.g.a. "kommer inte in" efter timern: 50 % av arbetspriset i
// avgift (städaren får avgiften minus serviceavgift), resten inklusive
// materialtillägget återbetalas till kunden.
function cancelForNoAccess(booking, actor) {
  const laborPrice = Math.max(0, booking.price - (Number(booking.supplies_fee) || 0));
  const fee = Math.round(laborPrice * NO_ACCESS_FEE_PCT / 100);
  const platformAmount = Math.round(fee * (Number(booking.commission_pct) || 15) / 100);
  const workerComp = fee - platformAmount;
  const refund = booking.price - fee;
  db.prepare(`UPDATE bookings SET status= 'cancelled', live_phase= 'cancelled',
      live_location_consent=0, live_lat=NULL, live_lng=NULL,
      cancelled_at=datetime('now'), cancelled_by=?, cancellation_reason= 'no_access',
      cancellation_fee=?, cancellation_worker_amount=?,
      cancellation_platform_amount=?, cancellation_refund=? WHERE id=?`)
    .run(actor.id, fee, workerComp, platformAmount, refund, booking.id);
  const pay = db.prepare('SELECT * FROM payments WHERE booking_id=? ORDER BY id LIMIT 1').get(booking.id);
  if (pay) {
    if (fee > 0) db.prepare(`UPDATE payments SET status= 'partially_refunded', payout_status= 'released',
        refund_amount=?, cancellation_fee=?, commission_amount=?, worker_amount=?,
        payout_date=?, released_at=datetime('now') WHERE id=?`)
      .run(refund, fee, platformAmount, workerComp, todayStr(), pay.id);
    else db.prepare(`UPDATE payments SET status= 'refunded', payout_status= 'refunded',
        refund_amount=amount WHERE id=?`).run(pay.id);
  }
  recordEvent(booking.id, actor.id, 'no_access_cancelled',
`Uppdraget avbröts efter ${NO_ACCESS_WAIT_MINUTES} min utan insläpp: avgift ${fee} kr, städaren får ${workerComp} kr, ${refund} kr återbetalas`);
  if (booking.worker_id) notify(booking.worker_id, 'Uppdrag avbrutet – kom inte in',
`Bokning #${booking.id} avbröts efter väntetiden utan insläpp. Du får ${workerComp} kr i ersättning för reserverad tid och resa.`);
  notify(booking.customer_id, 'Städningen avbröts – städaren kom inte in',
`Städaren väntade ${NO_ACCESS_WAIT_MINUTES} minuter utan att komma in (bokning #${booking.id}).`+
`Avgift ${fee} kr (${NO_ACCESS_FEE_PCT} % av arbetspriset), ${refund} kr återbetalas till dig (testläge).`+
'Berodde hindret på städaren eller Dclean? Kontakta admin så rättar vi det.');
  notifyAdmins('Uppdrag avbrutet – kom inte in',
`Bokning #${booking.id}: avgift ${fee} kr, städaren får ${workerComp} kr, ${refund} kr återbetalas.`);
  return { fee, worker_compensation: workerComp, platform_amount: platformAmount, refund };
}

const CONFIRM_WINDOW_MS = 48 * 3600 * 1000;
function sqlTime(date) { return date.toISOString().slice(0, 19).replace('T', ' '); }
// Släpp betalningar automatiskt när 48h reklamationsfönster gått utan
// reklamation. Ingen kundbekräftelse krävs någonsin.
//`now`kan simuleras i test (se admin-endpointen nedan).
function processDueConfirmations(now = new Date()) {
  const due = db.prepare(`SELECT b.id, b.worker_id, b.worker_amount, b.customer_id
    FROM bookings b JOIN payments p ON p.booking_id=b.id
    WHERE b.status IN ('completed', 'reviewed') AND b.dispute_status<>'open'
      AND b.confirmation_deadline<>''AND b.confirmation_deadline<=?
      AND p.payout_status= 'awaiting_confirmation'`).all(sqlTime(now));
  due.forEach(b => {
    db.prepare(`UPDATE payments SET status= 'released', payout_status= 'released',
      released_at=?, payout_date=? WHERE booking_id=? AND payout_status= 'awaiting_confirmation'`)
      .run(sqlTime(now), sqlTime(now).slice(0, 10), b.id);
    if (b.worker_id) {
      const period = payrollPeriodForDate(sqlTime(now).slice(0, 10));
      notify(b.worker_id, 'Betalning släppt till saldot',
`48 timmar har gått utan reklamation – ${b.worker_amount} kr för bokning #${b.id} har släppts till ditt saldo och betalas ut med månadslönen ${payrollPayDate(period)} (brytdatum den 20:e).`);
    }
    notify(b.customer_id, 'Betalningen har släppts',
`Reklamationstiden på 48 timmar har gått ut utan reklamation, så betalningen för bokning #${b.id} har släppts automatiskt till städarens saldo. Du behövde inte göra något.`);
  });
  return due.length;
}
setInterval(() => { try { processDueConfirmations(); processPayrollDue(); }
  catch (e) { console.warn('Auto-släppning/lön fel: ', e.message); } }, 60 * 1000).unref?.();

// ---------- Datum, återkommande bokning & påminnelser ----------
// Alla bokningsdatum/-tider är svensk lokaltid (Europe/Stockholm),
// oavsett var servern körs. Idag får bara framtida tider bokas:
// är det 26 dec kl 10:00 går 25 dec aldrig, och inte heller 26 dec 09:00.
const APP_TIME_ZONE = 'Europe/Stockholm';
const stockholmPartsFmt = new Intl.DateTimeFormat('sv-SE', {
  timeZone: APP_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
function stockholmParts(now = new Date()) {
  const parts = {};
  for (const part of stockholmPartsFmt.formatToParts(now)) parts[part.type] = part.value;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
    hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second),
  };
}
function todayStr(now = new Date()) { return stockholmParts(now).date; }
function nowTimeStr(now = new Date()) { return stockholmParts(now).time; }
// Väggtid i Stockholm -> exakt tidpunkt (hanterar sommar-/vintertid).
function stockholmDateTimeToUtc(dateStr, timeStr = '10:00') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) return null;
  const time = /^([01]\d|2[0-3]):([0-5]\d)$/.test(String(timeStr || '')) ? timeStr : '10:00';
  const [y, mo, d] = dateStr.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  let utc = Date.UTC(y, mo - 1, d, h, mi, 0);
  for (let i = 0; i < 3; i++) {
    const seen = stockholmParts(new Date(utc));
    const seenUtc = Date.UTC(
      Number(seen.date.slice(0, 4)), Number(seen.date.slice(5, 7)) - 1,
      Number(seen.date.slice(8, 10)), seen.hour, seen.minute, seen.second);
    const diff = Date.UTC(y, mo - 1, d, h, mi, 0) - seenUtc;
    if (!diff) break;
    utc += diff;
  }
  const result = new Date(utc);
  return Number.isNaN(result.getTime()) ? null : result;
}
function bookingStartAt(b) {
  if (!b?.date) return null;
  return stockholmDateTimeToUtc(b.date, b.time || '10:00');
}
function dateOnly(d) { return d.toISOString().slice(0, 10); }
function addDays(dateStr, days) {
  const d = new Date(dateStr +'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return dateOnly(d);
}
// Null om datum+tiden ligger i framtiden, annars felobjekt för API:t.
function pastSlotError(date, time, now = new Date()) {
  const start = stockholmDateTimeToUtc(date, time);
  if (!start) return { error: 'Ogiltigt datum eller tid', code: 'INVALID_DATE_TIME' };
  if (start.getTime() > now.getTime()) return null;
  const today = todayStr(now);
  return {
    error: date < today
      ? 'Datumet har redan passerat. Välj idag eller ett senare datum.'
      : 'Tiden har redan passerat idag. Välj en senare tid.',
    code: 'PAST_DATE_TIME', today, now_time: nowTimeStr(now), time_zone: APP_TIME_ZONE,
  };
}
const isFutureSlot = (date, time, now = new Date()) => !pastSlotError(date, time, now);
// ---------- Arbetarkalender (veckoschema + blockerade dagar) ----------
// Veckoschemat lagras som JSON: {"1":{enabled,start,end},..., "0":{...}}
// där nyckeln är JS-veckodag (0=söndag). Tomt schema = alla dagar
// 08:00-18:00 för befintliga arbetare. Datumundantag vinner alltid över
// veckoschemat. users.available är huvudströmbrytaren (pausad = inga jobb).
const WEEKDAY_LABELS = ['Söndag', 'Måndag', 'Tisdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lördag'];
function isValidDateStr(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v || ''))) return false;
  const d = new Date(v +'T12:00:00Z');
  return !Number.isNaN(d.getTime()) && dateOnly(d) === v;
}
function isValidTimeStr(v) {
  const m = String(v || '').match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  return Boolean(m);
}
function timeToMinutes(v) {
  if (!isValidTimeStr(v)) return null;
  const [h, m] = v.split(':').map(Number);
  return h * 60 + m;
}
function minutesToTime(mins) {
  const m = Math.max(0, Math.min(24 * 60, Math.round(mins)));
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
}
function defaultWeeklySchedule() {
  const out = {};
  for (let d = 0; d <= 6; d++) out[String(d)] = { enabled: true, start: '08:00', end: '18:00'};
  return out;
}
function normalizeWeeklySchedule(input) {
  const base = defaultWeeklySchedule();
  let raw = input;
  if (typeof raw === 'string') {
    if (!raw.trim()) return base;
    try { raw = JSON.parse(raw); } catch { return base; }
  }
  if (!raw || typeof raw !== 'object') return base;
  // Acceptera även lista [{weekday,enabled,start,end}] från klienten.
  const byDay = {};
  if (Array.isArray(raw)) raw.forEach(r => { byDay[String(r.weekday ?? r.day)] = r; });
  else Object.assign(byDay, raw);
  for (let d = 0; d <= 6; d++) {
    const r = byDay[String(d)];
    if (!r || typeof r !== 'object') continue;
    const start = isValidTimeStr(r.start) ? r.start : base[String(d)].start;
    const end = isValidTimeStr(r.end) ? r.end : base[String(d)].end;
    base[String(d)] = {
      enabled: r.enabled === undefined ? base[String(d)].enabled : Boolean(r.enabled),
      start, end: timeToMinutes(end) > timeToMinutes(start) ? end : base[String(d)].end,
    };
  }
  return base;
}
function validateWeeklySchedule(input) {
  let raw = input;
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { return'Veckoschemat är ogiltigt'; }
  }
  const entries = Array.isArray(raw)
    ? raw.map(r => [String(r.weekday ?? r.day), r])
    : Object.entries(raw || {});
  for (const [day, r] of entries) {
    if (!/^[0-6]$/.test(day) || !r || typeof r !== 'object')
      return'Veckoschemat innehåller en ogiltig veckodag';
    if (r.start !== undefined && !isValidTimeStr(r.start)) return'Ogiltig starttid i veckoschemat';
    if (r.end !== undefined && !isValidTimeStr(r.end)) return'Ogiltig sluttid i veckoschemat';
    if (r.start && r.end && timeToMinutes(r.end) <= timeToMinutes(r.start))
      return'Sluttiden måste vara efter starttiden i veckoschemat';
  }
  return null;
}
function weekdayOf(dateStr) { return new Date(dateStr +'T12:00:00Z').getUTCDay(); }
function availabilityException(workerId, date) {
  return db.prepare('SELECT * FROM worker_availability_exceptions WHERE worker_id=? AND date=? ')
    .get(workerId, date) || null;
}
function workerDayWindow(worker, date) {
  const weekly = normalizeWeeklySchedule(worker?.weekly_schedule);
  const weekday = weekdayOf(date);
  const rule = weekly[String(weekday)] || { enabled: true, start: '08:00', end: '18:00'};
  const ex = availabilityException(worker.id, date);
  if (ex?.status === 'blocked')
    return { date, weekday, status: 'blocked', source: 'exception', enabled: false,
      start: '', end: '', exception: ex, weekly: rule };
  if (ex?.status === 'available') {
    const start = isValidTimeStr(ex.start_time) ? ex.start_time : (rule.start || '08:00');
    const end = isValidTimeStr(ex.end_time) && timeToMinutes(ex.end_time) > timeToMinutes(start)
      ? ex.end_time : (rule.end && timeToMinutes(rule.end) > timeToMinutes(start) ? rule.end : '18:00');
    return { date, weekday, status: 'available', source: 'exception', enabled: true,
      start, end, exception: ex, weekly: rule };
  }
  return { date, weekday, status: rule.enabled ? 'available': 'blocked',
    source: 'weekly', enabled: Boolean(rule.enabled),
    start: rule.enabled ? rule.start : '', end: rule.enabled ? rule.end : '',
    exception: null, weekly: rule };
}
function workerBookingsOn(workerId, date, { includeRequested = false } = {}) {
  const statuses = includeRequested
    ? "status IN ('accepted', 'in_progress') OR (status= 'pending'AND requested_worker_id=?)"
    : "status IN ('accepted', 'in_progress')";
  const sql =`SELECT id, date, time, hours, status, service_id, customer_id, worker_id, requested_worker_id, address, postal_code, city, lat, lng
    FROM bookings WHERE date=? AND ((worker_id=? AND status IN ('accepted', 'in_progress'))
      ${includeRequested ? "OR (status= 'pending'AND requested_worker_id=?)" : ''})
    ORDER BY time, id`;
  const args = includeRequested ? [date, workerId, workerId] : [date, workerId];
  return db.prepare(sql).all(...args);
}

// ---------- Schemaläggning: restid mellan adresser ----------
// Arbetaren kan fylla dagen/veckan. Endast verkligt överlapp är omöjligt
// och blockeras alltid. Mellan uppdrag beräknas avstånd/restid från
// föregående adress (eller hem/färsk liveposition) och till nästa adress.
// Är luckan mindre än uppskattad restid + säkerhetsbuffert (standard
// 30 min) är övergången "tight": arbetaren måste uttryckligen svara
// "Jag hinner – acceptera" vid accept, annars går erbjudandet vidare till
// närmare/ledigare arbetare. Exakt adress visas för granskade arbetare.
function schedulingConfig() {
  const num = (env, setting, fallback, min, max) => {
    const raw = process.env[env] !== undefined ? process.env[env] : getSetting(setting, fallback);
    const n = Number(raw);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };
  return {
    travel_buffer_minutes: Math.round(num('TRAVEL_BUFFER_MINUTES', 'travel_buffer_minutes', 30, 0, 240)),
    quick_offer_radius_km: num('QUICK_OFFER_RADIUS_KM', 'quick_offer_radius_km', 25, 1, 200),
    quick_offer_ttl_minutes: Math.round(num('QUICK_OFFER_TTL_MINUTES', 'quick_offer_ttl_minutes', 120, 5, 10080)),
    skip_free_hours: 24,
    skip_admin_only_hours: 2,
    late_skip_penalty_points: 5,
  };
}
function bookingMinutes(b) {
  const start = timeToMinutes(b.time);
  if (start === null) return null;
  return { start, end: start + Math.round((Number(b.hours) || 0) * 60) };
}
function exactAddressText(x = {}) {
  return [x.address, x.postal_code, x.city].filter(Boolean).join(', ');
}
function locationOf(x = {}) {
  if (x.lat != null && x.lng != null && Number.isFinite(Number(x.lat)) && Number.isFinite(Number(x.lng)))
    return { lat: Number(x.lat), lng: Number(x.lng), postal_code: x.postal_code || '',
      source: x.location_source || x.source || 'saved' };
  const geo = fallbackGeocode({ address: x.address || '', postal_code: x.postal_code || '',
    city: x.city || '' });
  return geo ? { ...geo, postal_code: x.postal_code || '' }
    : { lat: null, lng: null, postal_code: x.postal_code || '', source: '' };
}
function dateDiffDays(a, b) {
  return Math.round((Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / 86400000);
}
function travelLeg({ kind, from, to, gapMinutes = null, buffer, fromLabel, toLabel }) {
  const dist = distanceBetween(locationOf(from), locationOf(to));
  const estimate = travelEstimate(dist.km);
  const travelMinutes = estimate?.minutes ?? null;
  const required = travelMinutes === null ? null : travelMinutes + buffer;
  const slack = gapMinutes === null || required === null ? null : gapMinutes - required;
  const tight = gapMinutes !== null && (required === null
    ? gapMinutes < buffer : gapMinutes < required);
  return {
    kind, from_label: fromLabel, to_label: toLabel,
    from_address: exactAddressText(from), to_address: exactAddressText(to),
    gap_minutes: gapMinutes, distance_km: dist.km, distance_source: dist.source,
    road_km: estimate?.road_km ?? null, travel_minutes: travelMinutes,
    buffer_minutes: buffer, required_minutes: required, slack_minutes: slack,
    tight, unknown: travelMinutes === null,
  };
}
// Full reseplan för ett tänkt uppdrag hos en arbetare.
function travelAssessment(worker, date, time, hours, excludeBookingId = null, candidate = {}) {
  const buffer = schedulingConfig().travel_buffer_minutes;
  const start = timeToMinutes(time);
  const duration = Math.round((Number(hours) || 0) * 60);
  const end = start === null ? null : start + duration;
  const target = { address: candidate.address || '', postal_code: candidate.postal_code || '',
    city: candidate.city || '', lat: candidate.lat ?? null, lng: candidate.lng ?? null,
    location_source: candidate.location_source || '' };
  if (!worker || start === null || !isValidDateStr(date))
    return { status: 'unknown', tight: false, requires_confirmation: false,
      buffer_minutes: buffer, legs: [], priority_score: 0,
      question: '', label: 'Restiden kunde inte beräknas.' };
  const rows = db.prepare(`SELECT id, date, time, hours, status, address, postal_code, city, lat, lng
      FROM bookings WHERE worker_id=? AND status IN ('accepted','in_progress')
      AND date BETWEEN ? AND ? ORDER BY date, time, id`)
    .all(worker.id, addDays(date, -1), addDays(date, 1))
    .filter(b => !excludeBookingId || Number(b.id) !== Number(excludeBookingId))
    .map(b => {
      const bm = bookingMinutes(b);
      const offset = dateDiffDays(b.date, date) * 1440;
      return bm ? { ...b, abs_start: offset + bm.start, abs_end: offset + bm.end } : null;
    }).filter(Boolean);
  const overlap = rows.find(b => start < b.abs_end && b.abs_start < end) || null;
  const prev = rows.filter(b => b.abs_end <= start)
    .sort((a, b) => b.abs_end - a.abs_end)[0] || null;
  const next = rows.filter(b => b.abs_start >= end)
    .sort((a, b) => a.abs_start - b.abs_start)[0] || null;
  const legs = [];
  if (prev) {
    legs.push({ ...travelLeg({ kind: 'previous_job', from: prev, to: target,
        gapMinutes: start - prev.abs_end, buffer,
        fromLabel: `Föregående uppdrag kl ${prev.time}`, toLabel: 'Detta uppdrag' }),
      booking_id: prev.id, date: prev.date, time: prev.time,
      end_time: minutesToTime(((prev.abs_end % 1440) + 1440) % 1440) });
  } else {
    const pos = workerPosition(worker);
    const home = { address: worker.address || '', postal_code: worker.postal_code || '',
      city: worker.city || '', lat: pos.lat, lng: pos.lng, location_source: pos.source };
    const leg = travelLeg({ kind: pos.source === 'live' ? 'live_position' : 'home',
      from: home, to: target, gapMinutes: null, buffer,
      fromLabel: pos.source === 'live' ? 'Din liveposition' : 'Hemifrån',
      toLabel: 'Detta uppdrag' });
    // Samma dag: om tiden fram till start är mindre än restid+buffert
    // måste arbetaren bekräfta att hen hinner fram.
    if (date === todayStr()) {
      const nowParts = stockholmParts();
      const untilStart = start - (nowParts.hour * 60 + nowParts.minute);
      leg.gap_minutes = untilStart;
      leg.slack_minutes = leg.required_minutes === null ? null : untilStart - leg.required_minutes;
      leg.tight = leg.required_minutes === null ? untilStart < buffer : untilStart < leg.required_minutes;
    }
    leg.leave_by_time = leg.required_minutes === null ? ''
      : minutesToTime(start - leg.required_minutes);
    legs.push(leg);
  }
  if (next) {
    legs.push({ ...travelLeg({ kind: 'next_job', from: target, to: next,
        gapMinutes: next.abs_start - end, buffer,
        fromLabel: 'Detta uppdrag', toLabel: `Nästa uppdrag kl ${next.time}` }),
      booking_id: next.id, date: next.date, time: next.time,
      end_time: minutesToTime(((next.abs_end % 1440) + 1440) % 1440) });
  } else {
    const home = { address: worker.address || '', postal_code: worker.postal_code || '',
      city: worker.city || '', lat: worker.lat ?? null, lng: worker.lng ?? null };
    legs.push(travelLeg({ kind: 'home_after', from: target, to: home,
      gapMinutes: null, buffer, fromLabel: 'Detta uppdrag', toLabel: 'Hem' }));
  }
  const tightLegs = legs.filter(l => l.tight);
  const totalTravel = legs.reduce((sum, l) => sum + (l.travel_minutes || 0), 0);
  const totalDistance = legs.reduce((sum, l) => sum + (l.distance_km || 0), 0);
  const freeAround = !prev && !next;
  // Prioritet: ledig runt uppdraget och kort resa först, tight sist.
  const priority = Math.max(0, Math.round(100
    - tightLegs.length * 35
    - Math.min(35, totalTravel * 0.5)
    - Math.min(20, totalDistance)
    + (freeAround ? 15 : 0)
    - (overlap ? 100 : 0)));
  const worst = tightLegs.sort((a, b) => (a.slack_minutes ?? -999) - (b.slack_minutes ?? -999))[0];
  const question = worst
    ? `Restidskort: ${worst.from_address || worst.from_label} → ${worst.to_address || worst.to_label}: ` +
      `ca ${worst.distance_km ?? '?'} km, uppskattad restid ${worst.travel_minutes ?? '?'} min + ${buffer} min buffert, ` +
      `ledig lucka ${worst.gap_minutes} min. Tryck "Jag hinner – acceptera" eller "För tight – skicka vidare".`
    : '';
  return {
    status: overlap ? 'overlap' : tightLegs.length ? 'tight' : 'comfortable',
    card_status: overlap ? 'red' : tightLegs.length ? 'yellow' : 'green',
    accept_label: 'Jag hinner – acceptera',
    decline_label: 'För tight – skicka vidare',
    tight: tightLegs.length > 0,
    requires_confirmation: !overlap && tightLegs.length > 0,
    buffer_minutes: buffer, legs,
    previous_booking_id: prev?.id || null, next_booking_id: next?.id || null,
    free_around: freeAround, total_travel_minutes: totalTravel,
    total_distance_km: Math.round(totalDistance * 10) / 10,
    priority_score: priority, question,
    label: overlap ? 'Uppdraget överlappar ett annat uppdrag.'
      : tightLegs.length ? question
      : `Restiden räcker: ca ${totalTravel} min resa totalt inklusive ${buffer} min buffert per övergång.`,
  };
}
// Endast verkligt överlapp är en hård konflikt. Tight restid hanteras
// med arbetarens uttryckliga bekräftelse, inte med blockering.
function slotConflict(workerId, date, time, hours, excludeBookingId = null) {
  const start = timeToMinutes(time);
  if (start === null) return null;
  const end = start + Math.round((Number(hours) || 0) * 60);
  for (const b of workerBookingsOn(workerId, date)) {
    if (excludeBookingId && Number(b.id) === Number(excludeBookingId)) continue;
    const bm = bookingMinutes(b);
    if (bm && start < bm.end && bm.start < end)
      return { booking: b, kind: 'overlap', ...bm };
  }
  return null;
}
// Nästa bekväma starttid samma dag (restid + buffert ryms), för feltext
// och planering. Tight tider kan fortfarande accepteras med bekräftelse.
function nextAvailableSlot(worker, date, time, hours, excludeBookingId = null, candidate = {}) {
  const win = workerDayWindow(worker, date);
  if (!win.enabled) return null;
  const winStart = timeToMinutes(win.start), winEnd = timeToMinutes(win.end);
  const duration = Math.round((Number(hours) || 0) * 60);
  const buffer = schedulingConfig().travel_buffer_minutes;
  const requested = timeToMinutes(time);
  const candidates = new Set([winStart]);
  if (requested !== null) candidates.add(requested);
  workerBookingsOn(worker.id, date).forEach(b => {
    if (excludeBookingId && Number(b.id) === Number(excludeBookingId)) return;
    const bm = bookingMinutes(b);
    if (!bm) return;
    const leg = travelLeg({ kind: 'previous_job', from: b, to: candidate,
      gapMinutes: null, buffer, fromLabel: '', toLabel: '' });
    candidates.add(bm.end + (leg.required_minutes ?? buffer));
  });
  const sorted = [...candidates].filter(c => c !== null && c >= winStart).sort((a, b) => a - b);
  for (const cand of sorted) {
    if (requested !== null && cand < requested) continue;
    if (cand + duration > winEnd) continue;
    if (slotConflict(worker.id, date, minutesToTime(cand), hours, excludeBookingId)) continue;
    const plan = travelAssessment(worker, date, minutesToTime(cand), hours,
      excludeBookingId, candidate);
    if (!plan.tight)
      return { date, time: minutesToTime(cand), end_time: minutesToTime(cand + duration) };
  }
  return null;
}
function slotOverlapsBooking(workerId, date, time, hours, excludeBookingId = null) {
  const conflict = slotConflict(workerId, date, time, hours, excludeBookingId);
  return conflict ? conflict.booking : null;
}
// Kan arbetaren ta ett uppdrag exakt då? Returnerar skäl + fönster.
function workerAvailabilityForSlot(worker, date, time, hours, excludeBookingId = null, candidate = {}, now = new Date(), options = {}) {
  const base = { date, time, hours: Number(hours) || 0, available: false, reason: '', label: ''};
  if (!worker || worker.role !== 'worker')
    return { ...base, reason: 'not_worker', label: 'Ingen städare vald'};
  if (!isValidDateStr(date) || !isValidTimeStr(time) || !(Number(hours) > 0))
    return { ...base, reason: 'invalid', label: 'Ogiltigt datum eller tid'};
  const win = workerDayWindow(worker, date);
  const out = { ...base, window: { start: win.start, end: win.end, source: win.source,
    weekday: win.weekday, weekday_label: WEEKDAY_LABELS[win.weekday] } };
  // allowPast används bara för extra tid på ett redan accepterat/
  // pågående uppdrag vars starttid naturligt har passerat.
  const pastError = options.allowPast ? null : pastSlotError(date, time, now);
  if (pastError)
    return { ...out, reason: 'past', code: pastError.code, label: pastError.error };
  if (!worker.available)
    return { ...out, reason: 'master_off', label: `${worker.name} är pausad och tar inga nya uppdrag just nu`};
  if (!win.enabled)
    return { ...out, reason: win.source === 'exception'? 'blocked': 'outside_schedule',
      label: win.source === 'exception'
        ?`${worker.name} har blockerat ${date} i sin kalender`
        : `${worker.name} jobbar inte på ${WEEKDAY_LABELS[win.weekday].toLowerCase()}ar enligt sitt veckoschema`};
  const start = timeToMinutes(time);
  const end = start + Math.round(Number(hours) * 60);
  if (start < timeToMinutes(win.start) || end > timeToMinutes(win.end))
    return { ...out, reason: 'outside_schedule',
      label: `${worker.name} jobbar ${win.start}-${win.end} den dagen – välj en tid inom arbetstiden`};
  const conflict = slotConflict(worker.id, date, time, hours, excludeBookingId);
  const travelPlan = travelAssessment(worker, date, time, hours, excludeBookingId, candidate);
  if (conflict) {
    const next = nextAvailableSlot(worker, date, time, hours, excludeBookingId, candidate);
    const nextText = next ? ` Nästa bekväma start den dagen är kl ${next.time}.`
      : ' Det finns ingen bekväm ledig tid kvar den dagen för ett så långt uppdrag.';
    return { ...out,
      reason: 'booked_overlap',
      conflicting_booking_id: conflict.booking.id,
      conflicting_time: conflict.booking.time,
      conflicting_end_time: minutesToTime(conflict.end),
      travel_buffer_minutes: schedulingConfig().travel_buffer_minutes,
      travel_plan: travelPlan, requires_travel_confirmation: false,
      next_available: next,
      label: `${worker.name} är redan bokad ${date} kl ${conflict.booking.time}-${minutesToTime(conflict.end)} (${conflict.booking.hours} tim). Överlapp går aldrig.${nextText}` };
  }
  return { ...out, available: true,
    reason: travelPlan.tight ? 'available_tight' : 'available',
    travel_buffer_minutes: schedulingConfig().travel_buffer_minutes,
    travel_plan: travelPlan,
    requires_travel_confirmation: travelPlan.requires_confirmation,
    priority_score: travelPlan.priority_score,
    end_time: minutesToTime(end),
    label: travelPlan.tight
      ? `${worker.name} kan ta uppdraget ${date} kl ${time} om hen bekräftar: ${travelPlan.question}`
      : `${worker.name} är ledig ${date} kl ${time}`};
}
// Ledig någon gång under dagen (för katalogfilter på datum)?
function workerAvailableOnDate(worker, date) {
  if (!worker?.available || !isValidDateStr(date) || date < todayStr()) return false;
  const win = workerDayWindow(worker, date);
  if (!win.enabled) return false;
  const winStart = timeToMinutes(win.start), winEnd = timeToMinutes(win.end);
  const booked = workerBookingsOn(worker.id, date)
    .map(b => [timeToMinutes(b.time), timeToMinutes(b.time) + Math.round((Number(b.hours) || 0) * 60)])
    .filter(([a, b]) => a !== null && b > a).sort((a, b) => a[0] - b[0]);
  // Idag räknas bara tid som fortfarande ligger framför oss.
  const nowParts = stockholmParts();
  let cursor = date === todayStr()
    ? Math.max(winStart, nowParts.hour * 60 + nowParts.minute + 1) : winStart;
  for (const [a, b] of booked) {
    if (a - cursor >= 60) return true; // minst en ledig timme; restid bedöms per adress
    cursor = Math.max(cursor, b);
  }
  return winEnd - cursor >= 60;
}
function calendarRange(from, to) {
  const start = isValidDateStr(from) ? from : todayStr();
  let end = isValidDateStr(to) ? to : addDays(start, 41);
  if (end < start) end = start;
  const days = [];
  let d = start;
  while (d <= end && days.length < 92) { days.push(d); d = addDays(d, 1); }
  return { from: start, to: days[days.length - 1] || start, days };
}
function workerCalendarPayload(worker, from, to, { includeRequested = false } = {}) {
  const range = calendarRange(from, to);
  const exceptions = db.prepare(
'SELECT * FROM worker_availability_exceptions WHERE worker_id=? AND date BETWEEN ? AND ? ORDER BY date')
    .all(worker.id, range.from, range.to);
  const exByDate = new Map(exceptions.map(e => [e.date, e]));
  // En fråga för hela perioden (tidigare en fråga per dag = 60 synkrona
  // Postgres-rundresor per arbetare i adminlistan).
  const rangeBookings = db.prepare(`SELECT id, date, time, hours, status
      FROM bookings WHERE date BETWEEN ? AND ?
        AND ((worker_id=? AND status IN ('accepted', 'in_progress'))
        ${includeRequested ? "OR (status='pending' AND requested_worker_id=?)" : ''})
      ORDER BY date, time, id`)
    .all(range.from, range.to, worker.id, ...(includeRequested ? [worker.id] : []));
  const bookingsByDate = new Map();
  for (const bk of rangeBookings) {
    if (!bookingsByDate.has(bk.date)) bookingsByDate.set(bk.date, []);
    bookingsByDate.get(bk.date).push(bk);
  }
  const travelBuffer = schedulingConfig().travel_buffer_minutes;
  const days = range.days.map(date => {
    const win = workerDayWindow(worker, date);
    const bookings = (bookingsByDate.get(date) || []).map(b => ({
      id: b.id, date: b.date, time: b.time, hours: Number(b.hours) || 0, status: b.status,
      end_time: minutesToTime((timeToMinutes(b.time) || 0) + Math.round((Number(b.hours) || 0) * 60)),
      buffer_end_time: minutesToTime((timeToMinutes(b.time) || 0)
        + Math.round((Number(b.hours) || 0) * 60) + travelBuffer),
      travel_buffer_minutes: travelBuffer,
    }));
    const accepted = bookings.filter(b => ['accepted', 'in_progress'].includes(b.status));
    const past = date < todayStr();
    const todayWindowPassed = date === todayStr() && win.enabled &&
      !isFutureSlot(date, win.end);
    const status = past ? 'past'
      : accepted.length ? 'booked'
      : todayWindowPassed ? 'past'
      : !worker.available ? 'blocked'
      : win.enabled ? 'available': 'blocked';
    return {
      date, weekday: win.weekday, weekday_label: WEEKDAY_LABELS[win.weekday],
      status, is_today: date === todayStr(), is_past: past,
      master_available: Boolean(worker.available),
      window_start: win.start, window_end: win.end, source: win.source,
      exception_status: exByDate.get(date)?.status || '',
      note: exByDate.get(date)?.note || '',
      bookings,
      available_for_booking: Boolean(worker.available && win.enabled && !past && !todayWindowPassed),
      is_past_time: Boolean(past || todayWindowPassed),
    };
  });
  return {
    worker_id: worker.id, worker_name: worker.name, master_available: Boolean(worker.available),
    weekly_schedule: normalizeWeeklySchedule(worker.weekly_schedule),
    from: range.from, to: range.to, days,
    exceptions: exceptions.map(e => ({ date: e.date, status: e.status,
      start_time: e.start_time || '', end_time: e.end_time || '', note: e.note || ''})),
  };
}
function workerCalendarSummary(worker) {
  const from = todayStr(), to = addDays(from, 59);
  const cal = workerCalendarPayload(worker, from, to);
  return {
    master_available: Boolean(worker.available),
    weekly_schedule: cal.weekly_schedule,
    blocked_upcoming: cal.days.filter(d => d.status === 'blocked').map(d => d.date),
    booked_upcoming: cal.days.filter(d => d.status === 'booked')
      .map(d => ({ date: d.date, bookings: d.bookings })),
    available_days_next_30: cal.days.slice(0, 30).filter(d => d.available_for_booking).length,
    blocked_days_next_30: cal.days.slice(0, 30).filter(d => d.status === 'blocked').length,
  };
}
function recurringConflicts(worker, startDate, intervalWeeks, time, hours, count = 6, candidate = {}) {
  const conflicts = [];
  let date = startDate;
  for (let i = 0; i < count; i++) {
    const check = workerAvailabilityForSlot(worker, date, time, hours, null, candidate);
    if (!check.available) conflicts.push({ date, reason: check.reason, label: check.label });
    date = addDays(date, intervalWeeks * 7);
  }
  return conflicts;
}

// Kommande tillfällen för en serie (även sådana som ännu inte genererats
// som bokningar), med koppling till genererad bokning om den finns.
function recurringOccurrences(series, count = 6) {
  const byDate = new Map();
  // Redan genererade kommande tillfällen (next_date pekar på nästa
  // ogenererade, så det närmaste tillfället kan ligga före next_date).
  db.prepare(`SELECT id, date, status FROM bookings WHERE recurring_id=?
      AND date>=? AND status IN ('pending', 'accepted', 'in_progress') ORDER BY date, id`)
    .all(series.id, todayStr())
    .forEach(bk => byDate.set(bk.date, { date: bk.date, time: series.time,
      booking_id: bk.id, booking_status: bk.status, generated: true }));
  let date = series.next_date;
  for (let i = 0; i < count + 2 && date; i++) {
    if (!byDate.has(date)) {
      const booking = db.prepare(
'SELECT id, status FROM bookings WHERE recurring_id=? AND date=? ORDER BY id DESC LIMIT 1')
        .get(series.id, date);
      byDate.set(date, { date, time: series.time, booking_id: booking?.id || null,
        booking_status: booking?.status || null, generated: Boolean(booking) });
    }
    date = addDays(date, series.interval_weeks * 7);
  }
  const worker = db.prepare('SELECT * FROM users WHERE id=? ').get(series.worker_id);
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(0, count)
    .map(o => {
      if (!worker || o.generated) return { ...o, calendar_status: o.generated ? 'booked': 'unknown'};
      const check = workerAvailabilityForSlot(worker, o.date, series.time, series.hours, null, series);
      return { ...o, calendar_status: check.available ? 'available': check.reason,
        calendar_label: check.label };
    });
}
function recurringPayload(series, viewer = null) {
  const worker = db.prepare('SELECT name, worker_code, photo FROM users WHERE id=? ').get(series.worker_id);
  const service = db.prepare('SELECT name, icon, price_per_hour FROM services WHERE id=? ').get(series.service_id);
  const customer = db.prepare('SELECT name FROM users WHERE id=? ').get(series.customer_id);
  return {
    ...series,
    interval_label: RECURRING_LABELS[series.interval_weeks] || '',
    worker_name: worker?.name || '', worker_code: worker?.worker_code || '',
    worker_photo_url: worker?.photo ? '/uploads/photos/'+ worker.photo : '',
    service_name: service?.name || '', service_icon: service?.icon || 'home',
    customer_name: customer?.name || '',
    supplies: suppliesPayload(series),
    entry_mode: normalizeEntryMode(series.entry_mode),
    entry_label: ENTRY_MODES[normalizeEntryMode(series.entry_mode)],
    // Instruktioner bara för kunden/admin i serievyn; städaren ser dem
    // i den accepterade bokningen när betalningen hålls.
    entry_instructions: viewer && (viewer.role === 'admin'|| viewer.id === series.customer_id)
      ? (series.entry_instructions || '') : '',
    worker_supplies: worker ? suppliesInfo(db.prepare('SELECT supplies_mode,supplies_fee,supplies_note FROM users WHERE id=? ').get(series.worker_id) || {}) : null,
    upcoming: series.status === 'ended'? [] : recurringOccurrences(series),
  };
}
function recurringPayloadForViewer(series, viewer = null) {
  const payload = recurringPayload(series, viewer);
  if (viewer?.role === 'worker') {
    delete payload.discount_pct;
    delete payload.supplies_fee;
    if (payload.supplies) delete payload.supplies.fee;
    if (payload.worker_supplies) delete payload.worker_supplies.fee;
  }
  return payload;
}
// Skapa en vanlig bokning för ett tillfälle i serien (rabatt tillämpas,
// betalningen hålls som vanligt, städaren får förfrågan + påminnelse).
async function generateRecurringBooking(series, date) {
  const existing = db.prepare(
    "SELECT id FROM bookings WHERE recurring_id=? AND date=? AND status<>'cancelled'").get(series.id, date);
  if (existing) return existing.id;
  const worker = db.prepare('SELECT * FROM users WHERE id=? ').get(series.worker_id);
  const service = db.prepare('SELECT * FROM services WHERE id=? ').get(series.service_id);
  const customer = db.prepare('SELECT * FROM users WHERE id=? ').get(series.customer_id);
  if (!worker || !service || !customer) return null;
  const calendarCheck = workerAvailabilityForSlot(worker, date, series.time, series.hours, null, series);
  if (!calendarCheck.available) return null;
  const rate = effectiveRate(worker, service);
  const suppliesChoice = normalizeSuppliesChoice(series.supplies_choice);
  const suppliesFee = suppliesChoice === 'worker'? Math.round(Number(series.supplies_fee) || 0) : 0;
  const calc = priceBreakdown(Math.round(rate * series.hours), suppliesFee, series.discount_pct);
  const { base_price: basePrice, discount_amount: discountAmount, price,
    commission_pct: pct, commission_amount: commission, worker_amount: workerAmount } = calc;
  const entry = parseEntryInput(series);
  const info = db.prepare(`INSERT INTO bookings(customer_id,service_id,date,time,hours,address,notes,price,
      commission_pct,commission_amount,worker_amount,mode,postal_code,city,requested_worker_id,lat,lng,
      photo_consent,photo_consent_at,recurring_id,base_price,discount_pct,discount_amount,
      supplies_choice,supplies_fee,supplies_note,entry_mode,entry_instructions,
      hourly_rate_snapshot,original_hours)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(series.customer_id, series.service_id, date, series.time, series.hours, series.address,
      series.notes || '', price, pct, commission, workerAmount, 'manual', series.postal_code || '',
      series.city || '', series.worker_id, series.lat, series.lng,
      series.photo_consent ? 1 : 0, series.photo_consent ? sqlTime(new Date()) : '',
      series.id, basePrice, series.discount_pct, discountAmount,
      suppliesChoice, suppliesFee, series.supplies_note || '',
      entry.entry_mode, entry.entry_instructions, rate, series.hours);
  const bookingId = info.lastInsertRowid;
  let method = 'simulated', swishRef = '', swishStatus = '';
  if (series.payment_method === 'swish'&& isValidSwishNumber(customer.swish_number || customer.phone)
      && swishTestMode()) {
    const sw = createSwishPayment(bookingId, price, customer.swish_number || customer.phone);
    method = 'swish_test'; swishRef = sw.reference; swishStatus = sw.status;
  }
  db.prepare(`INSERT INTO payments(booking_id,amount,commission_amount,worker_amount,status,method,payout_status,swish_reference,swish_status,supplies_fee)
    VALUES(?,?,?,?, 'held',?, 'held',?,?,?)`)
    .run(bookingId, price, commission, workerAmount, method, swishRef, swishStatus, suppliesFee);
  await dispatchManualOffer(bookingId, series.worker_id);
  notify(series.customer_id, 'Nästa återkommande städning är bokad',
`${service.name} med ${worker.name} ${date} kl ${series.time}. Pris ${price} kr efter ${series.discount_pct} % återkommande-rabatt på arbetet (ordinarie ${basePrice} kr)`+
    (suppliesFee ?`, inkl. ${suppliesFee} kr materialtillägg`: '') +
`. Material: ${SUPPLIES_CHOICES[suppliesChoice]}. Gå igenom förberedelse-checklistan i bokningen före städningen. Betalningen hålls tills arbetet är klart.`);
  return bookingId;
}
// Generera tillfällen som ligger inom 7 dagar och skicka påminnelser
// 24h före start (kund + städare). Körs varje minut + vid listning.
async function processRecurringAndReminders(now = new Date()) {
  let generated = 0, reminders = 0;
  const horizon = addDays(todayStr(now), 7);
  const seriesList = db.prepare(
    "SELECT * FROM recurring_bookings WHERE status= 'active'AND next_date<=?").all(horizon);
  for (const series of seriesList) {
    let guard = 0;
    while (series.next_date <= horizon && guard++ < 12) {
      // Hoppa över tillfällen som redan passerat (t.ex. efter paus).
      if (isFutureSlot(series.next_date, series.time, now)) {
        const worker = db.prepare('SELECT * FROM users WHERE id=? ').get(series.worker_id);
        const check = worker
          ? workerAvailabilityForSlot(worker, series.next_date, series.time, series.hours, null, series, now) : null;
        if (check && !check.available) {
          notify(series.customer_id, 'Återkommande tillfälle kunde inte bokas',
`${series.next_date} kl ${series.time} hoppades över: ${check.label}. Välj en annan tid eller städare i appen.`);
          notify(series.worker_id, 'Återkommande tillfälle hoppades över',
`${series.next_date} kl ${series.time} bokades inte eftersom dagen är blockerad/upptagen i din kalender.`);
        } else if (await generateRecurringBooking(series, series.next_date)) generated++;
        series.last_generated_date = series.next_date;
      }
      series.next_date = addDays(series.next_date, series.interval_weeks * 7);
    }
    db.prepare(`UPDATE recurring_bookings SET next_date=?, last_generated_date=?, updated_at=datetime('now')
      WHERE id=?`).run(series.next_date, series.last_generated_date || '', series.id);
  }
  // Automatiska påminnelser 24h och 2h före start till kund + arbetare
  // med tid, adress (arbetare: exakt adress vid accepterat uppdrag) och
  // materialchecklista. booking_reminders hindrar dubbletter.
  const soon = db.prepare(`SELECT b.*, s.name service_name, w.name worker_name, c.name customer_name
    FROM bookings b JOIN services s ON s.id=b.service_id
    LEFT JOIN users w ON w.id=b.worker_id
    JOIN users c ON c.id=b.customer_id
    WHERE b.status IN ('pending', 'accepted')
      AND b.date BETWEEN ? AND ?`).all(todayStr(now), addDays(todayStr(now), 2));
  soon.forEach(b => {
    const start = bookingStartAt(b);
    if (!start || start < now) return;
    const hoursUntil = (start - now) / 3600000;
    const kinds = [];
    if (hoursUntil <= 24) kinds.push('24h');
    if (hoursUntil <= 2) kinds.push('2h');
    if (hoursUntil <= 0.5) kinds.push('30m');
    if (!kinds.length) return;
    const sup = suppliesPayload(b);
    const checklistText = sup.checklist.map(i => `${i.done ? '✓' : '•'} ${i.label}`).join('; ');
    const addressText = [b.address, b.postal_code, b.city].filter(Boolean).join(', ');
    kinds.forEach(kind => {
      const when = kind === '30m' ? 'om ca 30 minuter' : kind === '2h' ? 'om ca 2 timmar' : 'imorgon';
      const send = (recipientId, title, body) => {
        if (!recipientId) return;
        const info = db.prepare(`INSERT OR IGNORE INTO booking_reminders(booking_id,recipient_id,kind)
          VALUES(?,?,?)`).run(b.id, recipientId, kind);
        if (info.changes > 0) { notify(recipientId, title, body); reminders++; }
      };
      // Legacy: gammal 24h-påminnelse redan skickad före tabellen fanns.
      if (kind === '24h' && b.reminder_sent_at) {
        db.prepare(`INSERT OR IGNORE INTO booking_reminders(booking_id,recipient_id,kind) VALUES(?,?,?)`)
          .run(b.id, b.customer_id, kind);
        if (b.worker_id) db.prepare(`INSERT OR IGNORE INTO booking_reminders(booking_id,recipient_id,kind) VALUES(?,?,?)`)
          .run(b.id, b.worker_id, kind);
        return;
      }
      send(b.customer_id, `Påminnelse: städning ${when}`,
        `${b.service_name} ${b.date} kl ${b.time} (${b.hours} tim)${b.worker_name ? ' med ' + b.worker_name : ''} på ${addressText}. ` +
        `Material: ${sup.label}. Checklista ${sup.checklist_done_count}/${sup.checklist_total}: ${checklistText}. ` +
        (sup.choice === 'customer'
          ? 'Ställ fram medel, trasor/mopp och fungerande dammsugare enligt checklistan.'
          : 'Städaren tar med eget material – plocka undan och se till att hen kommer in.'));
      const workerId = b.worker_id || b.requested_worker_id;
      if (workerId) {
        const workerRow = db.prepare('SELECT * FROM users WHERE id=?').get(workerId);
        const plan = workerRow ? travelAssessment(workerRow, b.date, b.time, b.hours, b.id, b) : null;
        const bd = offerPayBreakdown(b);
        const travelText = plan ? ` Restid ca ${plan.total_travel_minutes} min totalt` +
          (plan.legs?.[0]?.leave_by_time ? `, åk senast ${plan.legs[0].leave_by_time}` : '') + '.' : '';
        const body = `${b.service_name} ${b.date} kl ${b.time} (${b.hours} tim) hos ${b.customer_name}, ${addressText}.` +
          travelText +
          ` Din del är ${bd.worker_total_gross} kr före skatt (serviceavgift redan dragen), ` +
          `skatt (32 %) -${bd.estimated_tax} kr, du får ${bd.estimated_net} kr efter skatt. Material: ${sup.label}. ` +
          `Kundens checklista ${sup.checklist_done_count}/${sup.checklist_total}. ` +
          'Använd "Öppna i Google Maps" eller "Karta i Dclean" i uppdraget.';
        const before = reminders;
        send(workerId, `Påminnelse: uppdrag ${when}`, body);
        // E-post till accepterad arbetare (samma viktiga info), en gång per kind.
        if (reminders > before && b.worker_id && workerRow && isValidEmail(workerRow.email)) {
          const subject = `Påminnelse: uppdrag ${when} – ${addressText}`;
          const info = db.prepare(`INSERT INTO email_outbox(user_id,booking_id,kind,to_email,subject,body,status)
            VALUES(?,?,?, ?,?,?, 'queued')`)
            .run(workerId, b.id, 'job_reminder_' + kind, workerRow.email, subject,
              `Hej ${workerRow.name}!\n\n${body}\n\nÖppna Dclean-appen för uppdraget steg för steg.\n\n/Dclean`);
          // Skicka direkt om möjligt; annars ligger den i kön (testläge loggas).
          sendEmailMessage({ to: workerRow.email, subject,
            text: `Hej ${workerRow.name}!\n\n${body}\n\nÖppna Dclean-appen för uppdraget steg för steg.\n\n/Dclean` })
            .then(sent => db.prepare(`UPDATE email_outbox SET status=?, provider=?, attempts=attempts+1,
                sent_at=datetime('now') WHERE id=?`)
              .run(sent.test_mode ? 'test' : 'sent', sent.provider, info.lastInsertRowid))
            .catch(e => db.prepare(`UPDATE email_outbox SET status='failed', error=?, attempts=attempts+1
                WHERE id=?`).run(String(e.message || e).slice(0, 300), info.lastInsertRowid));
        }
      }
    });
    if (kinds.includes('24h') && !b.reminder_sent_at)
      db.prepare("UPDATE bookings SET reminder_sent_at=datetime('now') WHERE id=?").run(b.id);
  });
  return { generated, reminders };
}
setInterval(() => { processRecurringAndReminders().catch(e => console.warn('Återkommande/påminnelser fel: ', e.message)); }, 60 * 1000).unref?.();

// ---------- Live-uppdrag ----------
// Faser kunden följer live, som i matleveransappar.
const LIVE_PHASE_LABEL = {
  booked: 'Bokad', on_the_way: 'På väg', arrived: 'På plats',
  in_progress: 'Städning pågår', paused: 'Pausad – hinder på plats',
  no_access: 'Kommer inte in – väntar på insläpp',
  completed: 'Klar', cancelled: 'Avbokad',
};
function parseDbTime(v) {
  if (!v) return null;
  const d = new Date(String(v).replace('', 'T') + (String(v).includes('T') ? '': 'Z'));
  return Number.isNaN(d.getTime()) ? null : d;
}
function livePhaseOf(b) {
  if (b.status === 'cancelled') return'cancelled';
  if (['completed', 'reviewed'].includes(b.status)) return'completed';
  if (b.live_phase) return b.live_phase;
  if (b.status === 'in_progress') return'in_progress';
  if (b.status === 'accepted'&& b.checkin_at) return'arrived';
  return'booked';
}
// Beräknad live-info: ETA, avstånd, förfluten/kvarvarande tid och progress.
// Paustid räknas bort från arbetstiden så progressen stämmer vid hinder.
function liveInfo(b, canSeeLocation) {
  const now = new Date();
  const phase = livePhaseOf(b);
  const plannedSeconds = Math.round((Number(b.hours) || 0) * 3600);
  const started = parseDbTime(b.started_at);
  const completed = parseDbTime(b.completed_at);
  const pausedAt = parseDbTime(b.paused_at);
  const currentPause = phase === 'paused'&& pausedAt ? Math.max(0, (now - pausedAt) / 1000) : 0;
  const totalPaused = (Number(b.total_paused_seconds) || 0) + currentPause;
  let elapsed = null;
  if (started) {
    const end = phase === 'completed'&& completed ? completed : now;
    elapsed = Math.max(0, Math.round((end - started) / 1000 - totalPaused));
  }
  const etaBase = parseDbTime(b.live_location_at) || parseDbTime(b.on_the_way_at);
  const etaAt = phase === 'on_the_way'&& etaBase && b.eta_minutes
    ? new Date(etaBase.getTime() + Number(b.eta_minutes) * 60000) : null;
  const distance = phase === 'on_the_way'&& b.live_lat != null && b.lat != null
    ? distanceBetween({ lat: b.live_lat, lng: b.live_lng }, b).km : null;
  return {
    phase, label: LIVE_PHASE_LABEL[phase] || phase,
    on_the_way_at: b.on_the_way_at || '', eta_minutes: b.eta_minutes ?? null,
    eta_at: etaAt ? etaAt.toISOString() : '',
    distance_km: distance,
    location: canSeeLocation && phase === 'on_the_way'&& b.live_location_consent && b.live_lat != null
      ? { lat: approxCoord(b.live_lat), lng: approxCoord(b.live_lng), updated_at: b.live_location_at || ''} : null,
    location_shared: Boolean(b.live_location_consent),
    started_at: b.started_at || '', paused_at: b.paused_at || '',
    pause_reason: b.pause_reason || '',
    pause_reason_label: PAUSE_REASONS[b.pause_reason] || '',
    pause_note: b.pause_note || '',
    total_paused_seconds: Math.round(totalPaused),
    planned_seconds: plannedSeconds,
    elapsed_seconds: elapsed,
    remaining_seconds: elapsed === null ? plannedSeconds : Math.max(0, plannedSeconds - elapsed),
    progress_pct: elapsed === null || !plannedSeconds ? 0
      : Math.min(100, Math.round(elapsed / plannedSeconds * 100)),
    expected_end_at: started && phase !== 'completed'
      ? new Date(started.getTime() + (plannedSeconds + totalPaused) * 1000).toISOString() : '',
    server_now: now.toISOString(),
  };
}

// Guidat uppdragsflöde: exakt ett aktuellt steg, tidigare klara med
// bock, framtida låsta. Samma steg speglas till arbetare, kund och admin.
const JOB_FLOW_STEPS = [
  ['accepted', 'Uppdrag accepterat'],
  ['on_the_way', 'På väg'],
  ['arrived', 'Framme och insläpp'],
  ['before_photos', 'Före-bilder'],
  ['cleaning', 'Städning pågår'],
  ['after_photos', 'Efter-bilder'],
  ['finish', 'Klart med städningen'],
  ['summary', 'Sammanfattning'],
];
function bookingPhotoCount(bookingId, phase) {
  try {
    return db.prepare('SELECT COUNT(*) c FROM booking_photos WHERE booking_id=? AND phase=?')
      .get(bookingId, phase).c;
  } catch { return 0; }
}
function earlyFinishPreview(b) {
  if (b.status !== 'in_progress' || !b.started_at) return null;
  const worked = workedSeconds(b);
  const actualMinutes = Math.max(1, Math.round((worked || 0) / 60));
  const billedMinutes = Math.max(EARLY_FINISH_MIN_BILLED_MINUTES, Math.ceil(actualMinutes / 15) * 15);
  const plannedMinutes = Math.round((Number(b.hours) || 0) * 60);
  if (!plannedMinutes || billedMinutes >= plannedMinutes) return null;
  const calc = priceForHours(b, billedMinutes / 60).calc;
  return {
    actual_minutes: actualMinutes, billed_minutes: billedMinutes,
    planned_minutes: plannedMinutes, current_price: Number(b.price) || 0,
    new_price: calc.price, price_delta: calc.price - (Number(b.price) || 0),
    refund_amount: Math.max(0, (Number(b.price) || 0) - calc.price),
    worker_amount: calc.worker_amount, commission_amount: calc.commission_amount,
  };
}
function jobFlow(b) {
  const phase = livePhaseOf(b);
  let current = 1;
  if (b.status === 'cancelled') current = 8;
  else if (['completed', 'reviewed'].includes(b.status)) current = 8;
  else if (b.status === 'in_progress') {
    if (!b.job_cleaning_done_at) current = 5;
    else if (!b.job_after_photos_done_at) current = 6;
    else current = 7;
  } else if (b.status === 'accepted') {
    if (b.identity_verified_at) current = 4;
    else if (b.checkin_at || phase === 'arrived' || phase === 'no_access' ||
      (b.remote_requested_at && !b.remote_approved_at && !b.remote_rejected_at)) current = 3;
    else if (b.on_the_way_at || phase === 'on_the_way') current = 2;
    else current = 1;
  }
  const beforeCount = b.photo_counts?.before ?? bookingPhotoCount(b.id, 'before');
  const afterCount = b.photo_counts?.after ?? bookingPhotoCount(b.id, 'after');
  return {
    current_step: current,
    current_key: JOB_FLOW_STEPS[current - 1][0],
    total_steps: JOB_FLOW_STEPS.length,
    paused: phase === 'paused',
    steps: JOB_FLOW_STEPS.map(([key, label], i) => ({
      number: i + 1, key, label,
      state: i + 1 < current ? 'done' : i + 1 === current ? 'current' : 'locked',
    })),
    before_photos: {
      count: beforeCount, consent: Boolean(b.photo_consent),
      done_at: b.job_before_photos_done_at || '', skipped: Boolean(b.job_before_photos_skipped),
    },
    after_photos: {
      count: afterCount, consent: Boolean(b.photo_consent),
      done_at: b.job_after_photos_done_at || '', skipped: Boolean(b.job_after_photos_skipped),
    },
    cleaning_done_at: b.job_cleaning_done_at || '',
    early_finish: earlyFinishPreview(b),
  };
}
function recordEvent(bookingId, actorId, type, message = '') {
  db.prepare('INSERT INTO booking_events(booking_id,actor_id,type,message) VALUES(?,?,?,?)')
    .run(bookingId, actorId || null, type, message);
}
function adminIds() { return db.prepare("SELECT id FROM users WHERE role= 'admin'").all().map(a => a.id); }
function notifyAdmins(title, body = '') { adminIds().forEach(id => notify(id, title, body)); }
// Skicka live-uppdatering via Socket.IO till kund, arbetare och admin.
function emitLive(bookingId) {
  try {
    const row = db.prepare(bookingSelect +'WHERE b.id=? ').get(bookingId);
    if (!row) return;
    const recipients = [...new Set([row.customer_id, row.worker_id, ...adminIds()].filter(Boolean))];
    recipients.forEach(uid => {
      const viewer = db.prepare('SELECT id, role FROM users WHERE id=? ').get(uid);
      io.to('user: '+ uid).emit('booking-live', { booking: decorateBooking(row, viewer) });
    });
  } catch (e) { console.warn('Live-emit fel: ', e.message); }
}
function estimateEtaMinutes(fromLat, fromLng, booking, provided) {
  const p = Number(provided);
  if (Number.isFinite(p) && p > 0) return Math.max(1, Math.min(180, Math.round(p)));
  if (fromLat !== null && fromLng !== null && booking.lat != null && booking.lng != null) {
    const km = distanceBetween({ lat: fromLat, lng: fromLng }, booking).km;
    if (km !== null) return Math.max(2, Math.min(180, Math.round(km / 30 * 60) + 5)); // ~30 km/h i stad + marginal
  }
  return null;
}

// Kontaktuppgifter (telefon/e-post/anteckningar/insläppskoder) visas
// först när bokningen är bekräftad. Exakt uppdragsadress visas däremot
// för granskade (godkända + aktiverade) arbetare redan i erbjudandet,
// så de kan bedöma restiden till nästa adress innan de accepterar.
function decorateBooking(row, viewer, ctx = null) {
  if (!row) return row;
  const b = { ...row };
  const confirmed = ['accepted', 'in_progress', 'completed', 'reviewed'].includes(b.status) && b.worker_id;
  const isAdmin = viewer?.role === 'admin';
  const isCustomer = viewer?.id === b.customer_id;
  const isAssignedWorker = viewer?.id === b.worker_id && confirmed;
  b.contact_visible = Boolean(isAdmin || (confirmed && (isCustomer || isAssignedWorker)));
  b.worker_photo_url = b.worker_photo ? '/uploads/photos/'+ b.worker_photo : '';
  delete b.worker_photo;
  b.identity_verified = Boolean(b.identity_verified_at);
  b.checked_in = Boolean(b.checkin_at);
  b.photo_consent = Boolean(b.photo_consent);
  b.supplies_fee = Math.max(0, Math.round(Number(b.supplies_fee) || 0));
  b.supplies = suppliesPayload(b);
  // Insläpp/försening/tidsjustering. Nyckel/kod-instruktioner och
  // fjärrverifieringsfoto exponeras bara för behöriga (se entryPayload).
  b.entry = entryPayload(b, viewer, { isAdmin, isCustomer, isAssignedWorker, confirmed });
  b.entry_mode = b.entry.mode;
  b.entry_instructions = b.entry.instructions;
  delete b.remote_photo; delete b.remote_photo_original_name;
  delete b.remote_lat; delete b.remote_lng;
  b.delay = delayPayload(b);
  b.no_access = noAccessPayload(b);
  b.time_request = ctx ? (ctx.pendingTime.get(b.id) || null) : pendingTimeRequest(b.id);
  b.latest_time_request = ctx ? (ctx.latestTime.get(b.id) || null) : latestTimeRequest(b.id);
  b.original_hours = Number(b.original_hours) > 0 ? Number(b.original_hours) : Number(b.hours) || 0;
  b.hourly_rate_snapshot = Number(b.hourly_rate_snapshot) || 0;
  b.price_adjustment_amount = Number(b.price_adjustment_amount) || 0;
  b.actual_worked_minutes = b.actual_worked_minutes ?? null;
  b.labor_price = Math.max(0, (Number(b.price) || 0) - b.supplies_fee);
  b.photo_counts = { before: Number(b.before_photos) || 0, after: Number(b.after_photos) || 0 };
  b.quality = { before_photos: b.photo_counts.before, after_photos: b.photo_counts.after,
    photo_consent: Boolean(b.photo_consent),
    complete: b.photo_counts.before > 0 && b.photo_counts.after > 0,
    reminder_rooms: PHOTO_REMINDER_ROOMS };
  b.guarantee = { name: 'Dclean Trygghetsgaranti', complaint_window_hours: 48,
    deadline: b.confirmation_deadline || '',
    outcomes: ['recleaning', 'discount', 'full_payout'],
    text: 'Inte nöjd? Reklamera i appen inom 48 timmar med beskrivning och bild. Utbetalningen fryses och admin beslutar om omstädning, prisavdrag eller full utbetalning.' };
  b.payment_auto = {
    confirmation_required: false,
    complaint_window_hours: 48,
    complaint_deadline: b.confirmation_deadline || '',
    auto_release_at: b.confirmation_deadline || '',
    auto_release_date: b.confirmation_deadline ? String(b.confirmation_deadline).slice(0, 10) : '',
    payroll_period: payrollPeriodForDate(String(
      b.confirmation_deadline || b.released_at || b.date || '').slice(0, 10)),
    auto_payout_date: payrollPayDate(payrollPeriodForDate(String(
      b.confirmation_deadline || b.released_at || b.date || '').slice(0, 10))),
    payroll_day: 27, cutoff_day: PAYROLL_CUTOFF_DAY,
    optional_early_release: b.payment_status === 'awaiting_confirmation' && b.dispute_status !== 'open',
    feedback_optional: true,
    tip_optional: true,
    text: 'Du behöver inte göra något. Betalningen släpps till arbetarens saldo efter 48 timmar om ingen reklamation görs och betalas ut med månadslönen den 27:e (brytdatum den 20:e).',
  };
  try {
    const sos = ctx ? ctx.sos.get(b.id)
      : db.prepare("SELECT * FROM sos_alerts WHERE booking_id=? AND status='open' ORDER BY id DESC LIMIT 1").get(b.id);
    b.sos = sos ? { active: true, id: sos.id, created_at: sos.created_at,
      note: (isAdmin || isAssignedWorker) ? sos.note : '' } : { active: false };
  } catch { b.sos = { active: false }; }
  delete b.before_photos; delete b.after_photos;
  if (!isAdmin) {
    delete b.customer_phone; delete b.customer_email;
    delete b.worker_phone; delete b.worker_email;
  }
  // Chatt mellan kund och accepterad arbetare (öppnas efter accept,
  // stängs efter avslutat + reklamationsfönstret) + olästa meddelanden.
  b.chat = chatState(b);
  b.chat_unread = (isCustomer || isAssignedWorker)
    ? (ctx ? (ctx.chatUnread.get(b.id) || 0)
      : db.prepare(`SELECT COUNT(*) c FROM booking_messages
          WHERE booking_id=? AND channel= 'chat'AND recipient_id=? AND is_read=0`)
          .get(b.id, viewer.id).c)
    : 0;
  // Granskad arbetare ser exakt adress + reseplan före accept.
  let vettedWorker = null;
  if (viewer?.role === 'worker') {
    const row = ctx && 'vettedWorker' in ctx ? ctx.vettedWorker
      : db.prepare('SELECT * FROM users WHERE id=?').get(viewer.id);
    if (row && row.status === 'approved' && accountActivated(row)
        && row.id_card_status !== 'blocked') vettedWorker = row;
  }
  b.exact_address_visible = Boolean(isAdmin || isCustomer || isAssignedWorker || vettedWorker);
  if (vettedWorker && ['pending', 'accepted', 'in_progress'].includes(b.status)
      && (!b.worker_id || b.worker_id === vettedWorker.id
        || b.requested_worker_id === vettedWorker.id || b.mode === 'auto')) {
    b.travel_plan = travelAssessment(vettedWorker, b.date, b.time, b.hours, b.id, b);
    b.requires_travel_confirmation = b.travel_plan.requires_confirmation;
  }
  if (!isAdmin && !isCustomer && !isAssignedWorker) {
    b.notes = '';
    b.customer_name = String(b.customer_name || '').split(' ')[0];
    if (!vettedWorker) {
      b.address = '';
      delete b.lat; delete b.lng;
    }
  }
  // Avbokningspolicy: gratis >24h före start, annars 50 % avgift om
  // städaren accepterat (arbetaren får avgiften minus serviceavgift).
  const startAt = bookingStartAt(b);
  const hoursUntil = startAt ? (startAt - new Date()) / 3600000 : null;
  // Avbokningsavgiften räknas på arbetspriset – materialtillägget
  // återbetalas alltid helt eftersom inget material förbrukats.
  const lateFee = ['accepted'].includes(b.status) && hoursUntil !== null && hoursUntil < CANCELLATION_FREE_HOURS
    ? Math.round(b.labor_price * LATE_CANCELLATION_FEE_PCT / 100) : 0;
  b.cancellation = {
    free_until: startAt ? new Date(startAt.getTime() - CANCELLATION_FREE_HOURS * 3600000).toISOString() : '',
    free_hours: CANCELLATION_FREE_HOURS,
    late_fee_pct: LATE_CANCELLATION_FEE_PCT,
    fee_if_cancel_now: lateFee,
    refund_if_cancel_now: b.price - lateFee,
    worker_compensation_if_cancel_now: lateFee
      ? lateFee - Math.round(lateFee * (Number(b.commission_pct) || 15) / 100) : 0,
    is_late: lateFee > 0,
  };
  b.skip = skipPayload(b, viewer);
  try {
    const offers = ctx ? (ctx.offers.get(b.id) || [])
      : db.prepare(`SELECT status, COUNT(*) c FROM booking_offers
          WHERE booking_id=? GROUP BY status`).all(b.id);
    const counts = {}; offers.forEach(o => { counts[o.status] = o.c; });
    b.offers = { round: Number(b.offer_round) || 0, expires_at: b.offer_expires_at || '',
      sent: (counts.sent || 0) + (counts.seen || 0) + (counts.accepted || 0)
        + (counts.taken || 0) + (counts.expired || 0),
      seen: counts.seen || 0, accepted: counts.accepted || 0,
      taken: counts.taken || 0, expired: counts.expired || 0,
      waiting: (counts.sent || 0) + (counts.seen || 0) };
  } catch { b.offers = null; }
  b.is_recurring = Boolean(b.recurring_id);
  // Synlig matchningsstatus med skäl – ingen bokning ska vara tyst osynlig.
  b.dispatch = (() => {
    const hasLocation = b.lat != null && b.lng != null;
    const base = { location_known: hasLocation,
      location_source: b.location_source || (hasLocation ? 'saved' : ''),
      offers_sent: b.offers?.sent || 0, offers_waiting: b.offers?.waiting || 0,
      offers_expired: b.offers?.expired || 0, expires_at: b.offer_expires_at || '' };
    if (b.status === 'cancelled') return { ...base, state: 'cancelled', label: 'Avbokad' };
    if (b.worker_id) return { ...base, state: 'assigned', label: 'Städare accepterad' };
    if (base.offers_waiting > 0) return { ...base, state: 'waiting',
      label: `Väntar på städare – skickad till ${base.offers_waiting} arbetare` };
    if (base.offers_sent > 0) return { ...base, state: 'expired',
      label: 'Erbjudandet har gått ut utan accept – admin har fått besked' };
    return { ...base, state: 'unassigned',
      label: hasLocation
        ? 'Ingen behörig städare nådd ännu – admin har fått besked'
        : 'Adressen kunde inte placeras på kartan – admin hjälper till att matcha' };
  })();
  // Enkel ordning i profilerna: Kommande / Klara (kund) eller
  // Gjorda av dig (arbetare) / Avbokade. Ett uppdrag arbetaren
  // skippade räknas som Avbokade/skip för hen, även om någon annan
  // senare gjorde det.
  const skippedByViewer = viewer?.role === 'worker' && Boolean(b.skipped_by_me) &&
    b.worker_id !== viewer.id;
  b.skipped_by_me = Boolean(b.skipped_by_me);
  b.is_past = Boolean(bookingStartAt(b) && bookingStartAt(b).getTime() <= Date.now());
  if (b.status === 'cancelled' || skippedByViewer) {
    b.viewer_group = 'cancelled';
    b.viewer_group_label = skippedByViewer ? 'Skippad av dig' : 'Avbokad';
  } else if (['completed', 'reviewed'].includes(b.status)) {
    b.viewer_group = 'completed';
    b.viewer_group_label = viewer?.role === 'worker' ? 'Gjort av dig' : 'Klart';
  } else {
    b.viewer_group = 'upcoming';
    b.viewer_group_label = 'Kommande';
  }
  b.done_label = b.viewer_group === 'completed' ? b.viewer_group_label : '';
  b.tip_amount = Number(b.tip_amount) || 0;
  // Live-info + integritet: exakt position lämnar aldrig servern.
  const canSeeLocation = Boolean(isAdmin || isCustomer || isAssignedWorker);
  b.live = liveInfo(b, canSeeLocation);
  b.job_flow = jobFlow(b);
  b.live_lat = b.live.location ? b.live.location.lat : null;
  b.live_lng = b.live.location ? b.live.location.lng : null;
  if (b.checkin_lat != null) b.checkin_lat = approxCoord(b.checkin_lat);
  if (b.checkin_lng != null) b.checkin_lng = approxCoord(b.checkin_lng);
  if (viewer?.role === 'worker') {
    // Arbetaren ser bara sin egen del, aldrig kundens exakta pris.
    // Fält som ensamma eller tillsammans avslöjar kundpriset tas bort.
    b.pay_breakdown = workerPaymentBreakdown(
      { worker_amount: b.worker_amount, tip_amount: 0 });
    for (const key of ['price', 'base_price', 'labor_price', 'discount_pct',
      'discount_amount', 'commission_pct', 'commission_amount', 'supplies_fee',
      'hourly_rate_snapshot', 'price_adjustment_amount', 'tip_amount',
      'cancellation_fee', 'cancellation_platform_amount', 'cancellation_refund',
      'refund_amount']) delete b[key];
    if (b.supplies) delete b.supplies.fee;
    if (b.cancellation) {
      delete b.cancellation.fee_if_cancel_now;
      delete b.cancellation.refund_if_cancel_now;
    }
    if (b.time_request) delete b.time_request.price_delta;
    if (b.job_flow?.early_finish) {
      const e = b.job_flow.early_finish;
      b.job_flow.early_finish = {
        actual_minutes: e.actual_minutes, billed_minutes: e.billed_minutes,
        planned_minutes: e.planned_minutes, worker_amount: e.worker_amount,
      };
    }
  }
  return b;
}
// Batch-dekorering: 5 frågor totalt i stället för ~5 frågor PER bokning
// (N+1 mot synkron Postgres var en huvudorsak till admin-timeout).
const decorateBookings = (rows, viewer) => {
  if (!rows.length) return [];
  const ids = [...new Set(rows.map(r => r.id))];
  const ph = ids.map(() => '?').join(',');
  const ctx = { pendingTime: new Map(), latestTime: new Map(), sos: new Map(),
    offers: new Map(), chatUnread: new Map() };
  try {
    for (const tr of db.prepare(
      `SELECT * FROM booking_time_requests WHERE booking_id IN (${ph}) ORDER BY id DESC`).all(...ids)) {
      if (!ctx.latestTime.has(tr.booking_id)) ctx.latestTime.set(tr.booking_id, timeRequestRow(tr));
      if (tr.status === 'pending' && !ctx.pendingTime.has(tr.booking_id))
        ctx.pendingTime.set(tr.booking_id, timeRequestRow(tr));
    }
    for (const sos of db.prepare(
      `SELECT * FROM sos_alerts WHERE booking_id IN (${ph}) AND status='open' ORDER BY id DESC`).all(...ids))
      if (!ctx.sos.has(sos.booking_id)) ctx.sos.set(sos.booking_id, sos);
    for (const o of db.prepare(
      `SELECT booking_id, status, COUNT(*) c FROM booking_offers WHERE booking_id IN (${ph})
       GROUP BY booking_id, status`).all(...ids)) {
      if (!ctx.offers.has(o.booking_id)) ctx.offers.set(o.booking_id, []);
      ctx.offers.get(o.booking_id).push(o);
    }
    if (viewer?.id) for (const m of db.prepare(
      `SELECT booking_id, COUNT(*) c FROM booking_messages
       WHERE booking_id IN (${ph}) AND channel='chat' AND recipient_id=? AND is_read=0
       GROUP BY booking_id`).all(...ids, viewer.id))
      ctx.chatUnread.set(m.booking_id, Number(m.c) || 0);
  } catch { /* dekorering får aldrig fälla listan */ }
  if (viewer?.role === 'worker') {
    const row = db.prepare('SELECT * FROM users WHERE id=?').get(viewer.id);
    ctx.vettedWorker = (row && row.status === 'approved' && accountActivated(row)
      && row.id_card_status !== 'blocked') ? row : null;
  }
  return rows.map(r => decorateBooking(r, viewer, ctx));
};

// ---------- Auth ----------
function maskBank(u) {
  const acct = (u.bank_account || '').replace(/\D/g, '');
  const iban = (u.iban || '').replace(/\s/g, '');
  if (iban) return'IBAN ••••'+ iban.slice(-4);
  if (acct) return (u.bank_clearing ? u.bank_clearing +'-': '') +'••••'+ acct.slice(-4);
  return'';
}
function safeJsonList(v) { try { const x = JSON.parse(v || '[]'); return Array.isArray(x) ? x : []; } catch { return []; } }
function publicUser(u) {
  if (!u) return null;
  const { password_hash, auth_version, bank_account, iban, swish_number, phone_verified_number, id_card_secret, live_lat, live_lng, identity_hash, ...rest } = u;
  return {
    ...rest,
    photo_url: u.photo ? '/uploads/photos/'+ u.photo : '',
    bank_masked: maskBank(u),
    has_bank: Boolean(maskBank(u)),
    swish_masked: maskSwish(u.swish_number),
    has_swish: Boolean(u.swish_number),
    bankid_verified: Boolean(u.bankid_verified),
    last_login_at: u.last_login_at || '',
    must_change_password: Boolean(u.must_change_password),
    account_blocked: Boolean(u.account_blocked),
    blocked: Boolean(u.account_blocked),
    account_blocked_at: u.account_blocked_at || '',
    account_block_reason: u.account_block_reason || '',
    age_verified: Boolean(u.age_verified), age: ageFromDob(u.date_of_birth),
    adult: userIsAdult(u), identity_linked: Boolean(u.identity_hash),
    address_confirmed: Boolean(u.address_confirmed_at),
    phone_verified: Boolean(u.phone_verified),
    phone_masked: maskMobile(u.phone),
    email_verified: Boolean(u.email_verified),
    email_masked: maskEmail(u.email),
    has_email: isValidEmail(u.email),
    account_activated: Boolean(u.phone_verified || u.email_verified || u.bankid_verified),
    activation_required: ['customer', 'worker'].includes(u.role) && !u.phone_verified && !u.email_verified && !u.bankid_verified,
    sms_verification_required: ['customer', 'worker'].includes(u.role) && !u.phone_verified && !u.email_verified && !u.bankid_verified,
    onboarding_exempt: Boolean(u.onboarding_exempt),
    is_test_account: Boolean(u.is_test_account),
    profile_completion: profileCompletion(u),
    needs_completion: Boolean(u.completion_requested_at) && u.status === 'pending',
    id_card_blocked: u.id_card_status === 'blocked',
    completion_items: safeJsonList(u.completion_items),
    supplies_mode: normalizeSuppliesMode(u.supplies_mode),
    supplies_fee: Math.max(0, Math.round(Number(u.supplies_fee) || 0)),
    supplies_note: u.supplies_note || '',
    supplies: u.role === 'worker'? suppliesInfo(u) : null,
    weekly_schedule: u.role === 'worker'? normalizeWeeklySchedule(u.weekly_schedule) : null,
    // Sparad plats (adressens position) + liveposition-status. Exakta
    // livekoordinater lämnar bara servern via adminplanering/bokning.
    saved_location: u.lat != null && u.lng != null ? {
      lat: approxCoord(u.lat), lng: approxCoord(u.lng),
      address: u.address || '', postal_code: u.postal_code || '', city: u.city || '',
      source: u.location_source || '', updated_at: u.location_updated_at || '',
    } : null,
    live_location: {
      sharing: Boolean(u.live_sharing),
      city: u.live_city || '', last_seen_at: u.live_location_at || '',
      consent_at: u.live_consent_at || '',
    },
  };
}
function bearerToken(req) {
  const header = String(req.headers.authorization || '').trim();
  const m = header.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : '';
}
function auth(req, res, next) {
  const token = bearerToken(req);
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const user = db.prepare('SELECT * FROM users WHERE id=? ').get(payload.id);
    if (!user) return res.status(401).json({ error: 'Användaren finns inte'});
    // Lösenordsbyte (även ADMIN_PASSWORD-rotation vid deploy) ogiltig-
    // förklarar alla sessioner som utfärdats före bytet.
    if (Number(payload.av || 0) !== Number(user.auth_version || 0))
      return res.status(401).json({ error: 'Sessionen har gått ut. Logga in igen.',
        code: 'SESSION_EXPIRED' });
    if (user.account_blocked)
      return res.status(403).json({ error: 'Kontot är spärrat av Dclean admin. Kontakta Dclean om du tror att det är ett misstag.',
        code: 'ACCOUNT_BLOCKED', account_blocked: true,
        account_block_reason: user.account_block_reason || '' });
    req.user = user;
    // Admin-testinloggning: token bär imp_by (admin-id) så klienten kan
    // växla testkund/testarbetare och alltid ta sig tillbaka till admin
    // utan lösenord. Vanliga sessioner har aldrig imp_by.
    req.impersonatedBy = Number(payload.imp_by) || null;
    req.testSession = Boolean(payload.imp_by && user.is_test_account);
    next();
  } catch { return res.status(401).json({ error: 'Ogiltig eller saknad inloggning'}); }
}
function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Du har inte behörighet för detta'});
    next();
  };
}
// ---------- Admin-auditlogg ----------
// Varje adminåtgärd mot användare/reklamation/support loggas: vem, vad,
// vilket konto/ärende och detaljer (JSON). Hemligheter (lösenord, koder,
// hashar, tokens) filtreras alltid bort innan loggning.
function sanitizeAuditDetails(value) {
  if (Array.isArray(value)) return value.map(sanitizeAuditDetails);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (/password|passwd|secret|token|code_hash|hash|temporary/i.test(k)) continue;
      out[k] = sanitizeAuditDetails(v);
    }
    return out;
  }
  return value;
}
function auditAdmin(req, action, { targetType = 'user', targetId = null,
    targetUserId = null, details = {} } = {}) {
  try {
    db.prepare(`INSERT INTO admin_audit_log(admin_id,action,target_type,target_id,target_user_id,details)
      VALUES(?,?,?,?,?,?)`)
      .run(req.user?.id || null, action, targetType,
        targetId === null || targetId === undefined ? null : Number(targetId),
        targetUserId === null || targetUserId === undefined ? null : Number(targetUserId),
        JSON.stringify(sanitizeAuditDetails(details || {})));
  } catch (e) { console.warn('Auditlogg fel:', e.message); }
}
function auditEntryPayload(row) {
  let details = {};
  try { details = JSON.parse(row.details || '{}'); } catch { details = {}; }
  return { ...row, details };
}
function validCoord(v, max) {
  const n = Number(v);
  return (v === ''|| v === null || v === undefined || !Number.isFinite(n) || Math.abs(n) > max) ? null : n;
}

// ---------- Adressplats & liveposition ----------
// När adress/postnummer/stad sparas geokodas platsen samtidigt:
// Google Geocoding om GOOGLE_MAPS_API_KEY finns, annars svensk
// postnummer/stad-fallback (källan sparas så ungefärlighet syns).
async function geocodeAddress({ address = '', postal_code = '', city = '' } = {}) {
  const query = [address, postal_code, city, 'Sverige'].filter(Boolean).join(', ');
  const key = process.env.GOOGLE_MAPS_API_KEY || '';
  if (key && query.replace(/Sverige|,|\s/g, '')) {
    try {
      const url = 'https://maps.googleapis.com/maps/api/geocode/json?address='
        + encodeURIComponent(query) + '&region=se&language=sv&key=' + encodeURIComponent(key);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4000);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      const data = await res.json().catch(() => ({}));
      const hit = data?.results?.[0];
      const loc = hit?.geometry?.location;
      if (data?.status === 'OK' && loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lng)) {
        const cityComp = (hit.address_components || []).find(c => c.types?.includes('locality'));
        return { lat: loc.lat, lng: loc.lng, source: 'google',
          city: cityComp?.long_name || String(city || ''),
          formatted_address: hit.formatted_address || '' };
      }
    } catch (e) { console.warn('Google-geokodning misslyckades, använder fallback:', e.message); }
  }
  return fallbackGeocode({ address, postal_code, city });
}
function storeUserLocation(userId, geo) {
  if (!geo) return null;
  db.prepare(`UPDATE users SET lat=?, lng=?, location_source=?,
      location_updated_at=datetime('now') WHERE id=?`)
    .run(geo.lat, geo.lng, geo.source || '', userId);
  return geo;
}
async function geocodeAndStoreUser(userId, addr, browserPos = null) {
  if (browserPos && browserPos.lat !== null && browserPos.lng !== null) {
    return storeUserLocation(userId, { lat: browserPos.lat, lng: browserPos.lng, source: 'browser' });
  }
  if (!addr.address && !addr.postal_code && !addr.city) return null;
  return storeUserLocation(userId, await geocodeAddress(addr));
}
function liveFresh(u, maxMinutes = 15) {
  if (!u?.live_sharing || u.live_lat == null || !u.live_location_at) return false;
  const t = Date.parse(String(u.live_location_at).replace(' ', 'T') + 'Z');
  return Number.isFinite(t) && Date.now() - t <= maxMinutes * 60000;
}
// Arbetarens bästa position för planering: färsk liveposition först,
// annars sparad adressplats.
function workerPosition(w) {
  if (liveFresh(w)) return { lat: w.live_lat, lng: w.live_lng, source: 'live',
    city: w.live_city || w.city || '', last_seen_at: w.live_location_at };
  if (w.lat != null && w.lng != null) return { lat: w.lat, lng: w.lng,
    source: w.location_source || 'saved', city: w.city || '',
    last_seen_at: w.location_updated_at || '' };
  return { lat: null, lng: null, source: '', city: w.city || '', last_seen_at: '' };
}

function signToken(user, extra = {}) {
  return jwt.sign({ id: user.id, role: user.role, av: Number(user.auth_version || 0), ...extra },
    JWT_SECRET, { expiresIn: '7d'});
}

// ---------- Kontoaktivering med kod (e-post eller SMS) ----------
// Kund kan inte boka och arbetare kan inte ta jobb förrän kontot aktiverats
// med en 6-siffrig kod – via e-post (Resend/Brevo) eller SMS (Twilio/46elks).
// Mobilnumret krävs alltid i profilen, men SMS-verifieringen kan göras
// senare om kontot aktiverades via e-post. I testläge returneras koden som
// testkod; med riktig leverantör skickas den endast via e-post/SMS.
function accountActivated(user) {
  return Boolean(user && (user.phone_verified || user.email_verified || user.bankid_verified));
}
function smsRequired(user) {
  return ['customer', 'worker'].includes(user?.role) && !accountActivated(user);
}
function requireSmsVerified(actionText) {
  return (req, res, next) => {
    if (smsRequired(req.user)) {
      return res.status(403).json({
        error: `Aktivera kontot med koden som skickades till din e-post eller mobil innan du kan ${actionText}.`,
        code: 'ACTIVATION_REQUIRED',
        phone_masked: maskMobile(req.user.phone),
        email_masked: maskEmail(req.user.email),
      });
    }
    next();
  };
}

// ---------- Tvåstegsregistrering (steg 2 efter inloggning) ----------
// Steg 1: namn, mobil, SMS-kod, lösenord, villkor. Steg 2: checklista med
// progress % i panelen. Arbetare osynlig/kan inte ta jobb och kund kan inte
// boka förrän obligatoriskt är klart. Befintliga konton är undantagna.
function refreshProfileCompletion(userId) {
  const user = db.prepare('SELECT * FROM users WHERE id=? ').get(userId);
  if (!user) return { user: null, profile_completion: null };
  const pc = profileCompletion(user);
  if (pc.complete && !user.profile_completed_at) {
    db.prepare("UPDATE users SET profile_completed_at=datetime('now') WHERE id=?").run(user.id);
    notify(user.id, 'Profilen är 100 % komplett!',
      user.role === 'worker'
        ? 'Alla obligatoriska uppgifter är klara. När admin godkänt ansökan syns du i katalogen och kan ta uppdrag.'
        : 'Alla obligatoriska uppgifter är klara – nu kan du boka städning.');
  } else if (!pc.complete && user.profile_completed_at && !user.onboarding_exempt) {
    db.prepare("UPDATE users SET profile_completed_at= ''WHERE id=?").run(user.id);
  }
  const fresh = db.prepare('SELECT * FROM users WHERE id=? ').get(userId);
  return { user: fresh, profile_completion: profileCompletion(fresh) };
}
function sendProfileReminder(user, { force = false } = {}) {
  if (!user || !['customer', 'worker'].includes(user.role) || user.onboarding_exempt) return false;
  const pc = profileCompletion(user);
  if (pc.required_complete) return false;
  if (!force && user.profile_reminder_last_at) {
    const last = Date.parse(String(user.profile_reminder_last_at).replace('', 'T') +'Z');
    if (Number.isFinite(last) && Date.now() - last < 24 * 3600 * 1000) return false;
  }
  notify(user.id, `Komplettera din profil (${pc.percent} % klart)`,
'Steg 2 återstår innan du kan'+ (user.role === 'worker'? 'synas i katalogen och ta uppdrag': 'boka städning') +
'. Saknas: '+ pc.missing_labels.join(', ') +'. Öppna din panel och följ checklistan.');
  db.prepare("UPDATE users SET profile_reminder_last_at=datetime('now') WHERE id=?").run(user.id);
  return true;
}
function processProfileReminders({ force = false } = {}) {
  const rows = db.prepare(`SELECT * FROM users
    WHERE role IN ('customer', 'worker') AND COALESCE(onboarding_exempt,0)=0`).all();
  let sent = 0;
  rows.forEach(u => { if (sendProfileReminder(u, { force })) sent++; });
  return sent;
}
setInterval(() => { try { processProfileReminders(); } catch (e) { console.warn('Profilpåminnelser fel: ', e.message); } }, 6 * 3600 * 1000).unref?.();
function requireProfileComplete(actionText) {
  return (req, res, next) => {
    const pc = profileCompletion(req.user);
    if (!pc.required_complete) {
      return res.status(403).json({
        error: `Komplettera din profil (steg 2, ${pc.percent} % klart) innan du kan ${actionText}. Saknas: ${pc.missing_labels.join(', ')}.`,
        code: 'PROFILE_INCOMPLETE',
        profile_completion: pc,
      });
    }
    next();
  };
}
// 18-årsgräns på servern: känd ålder under 18 blockerar alltid;
// annars krävs BankID-åldersverifiering (befintliga undantagna konton ok).
function requireAdult(actionText) {
  return (req, res, next) => {
    const age = ageFromDob(req.user.date_of_birth);
    if (age !== null && age < 18)
      return res.status(403).json({ error: 'Du måste vara minst 18 år för att boka städning eller arbeta via Dclean.', code: 'UNDER_18', age });
    if (!userIsAdult(req.user) || (!req.user.age_verified && !req.user.onboarding_exempt))
      return res.status(403).json({
        error: `Verifiera identitet och ålder (18+) med Mobilt BankID innan du kan ${actionText}.`,
        code: 'AGE_VERIFICATION_REQUIRED' });
    next();
  };
}
// Godkänd + aktiverad (e-post/SMS/BankID) + 18+ + steg 2 klart + ID ej spärrat = synlig/bokbar.
function workerReady(w) {
  return Boolean(w && w.role === 'worker'&& w.status === 'approved'&& accountActivated(w) &&
    !w.account_blocked && w.id_card_status !== 'blocked' && userIsAdult(w) && profileCompletion(w).required_complete);
}


// Varför får arbetaren (inte) uppdrag? Tydliga skäl i stället för tyst
// tom lista – visas i arbetarens Lediga uppdrag och för admin.
function workerEligibility(w, booking = null) {
  const reasons = [];
  if (!w || w.role !== 'worker') reasons.push({ code: 'not_worker', label: 'Kontot är inte ett arbetarkonto.' });
  else {
    if (w.status !== 'approved') reasons.push({ code: 'not_approved',
      label: 'Ansökan är inte godkänd av admin ännu – du får inga uppdrag förrän admin godkänt dig.' });
    if (!accountActivated(w)) reasons.push({ code: 'not_activated',
      label: 'Kontot är inte aktiverat med e-post-/SMS-kod.' });
    if (w.account_blocked) reasons.push({ code: 'blocked', label: 'Kontot är spärrat av admin.' });
    if (w.id_card_status === 'blocked') reasons.push({ code: 'id_blocked', label: 'Ditt Dclean-ID är spärrat av admin.' });
    if (!userIsAdult(w) || (!w.age_verified && !w.onboarding_exempt))
      reasons.push({ code: 'age', label: 'Identitet och ålder (18+) är inte verifierade med Mobilt BankID.' });
    const pc = profileCompletion(w);
    if (!pc.required_complete) reasons.push({ code: 'profile_incomplete',
      label: `Profilen är ${pc.percent} % komplett. Saknas: ${pc.missing_labels.join(', ')}.`,
      missing: pc.missing, missing_labels: pc.missing_labels, percent: pc.percent });
    if (!w.available) reasons.push({ code: 'paused',
      label: 'Du är pausad (Tillgänglig för nya uppdrag är av) – slå på den på startsidan.' });
    if (booking) {
      if (!suppliesCompatible(w, normalizeSuppliesChoice(booking.supplies_choice)))
        reasons.push({ code: 'supplies', label: 'Materialvalet i bokningen passar inte din profil (egna medel/kundens).' });
      const avail = workerAvailabilityForSlot(w, booking.date, booking.time, booking.hours, booking.id, booking);
      if (!avail.available) reasons.push({ code: avail.reason || 'unavailable', label: avail.label });
      const dist = distanceBetween({ lat: booking.lat, lng: booking.lng, postal_code: booking.postal_code },
        workerPosition(w));
      const radius = schedulingConfig().quick_offer_radius_km;
      if (dist.km !== null && dist.km > radius)
        reasons.push({ code: 'distance', label: `Adressen är ca ${dist.km} km bort, utanför erbjudanderadien ${radius} km.` });
    }
  }
  return { ready: workerReady(w), can_receive_offers: reasons.length === 0, reasons };
}


// ---------- Erbjudanden (snabbokning), skip och schema ----------
// Snabbokning = erbjudande till ALLA behöriga arbetare nära adressen som
// inte överlappar tiden (kalender + material). Popup/notis i appen +
// e-post via kön (Brevo om konfigurerat, annars testlogg) visar exakt
// adress och reseplan från föregående/nästa uppdrag eller hem/live.
// Närmare/ledigare arbetare prioriteras; tight restid kräver
// "Jag hinner – acceptera" vid accept. Att läsa reserverar INGENTING.
function offerExpiresAt(booking, now = new Date()) {
  const ttl = schedulingConfig().quick_offer_ttl_minutes;
  let expiry = new Date(now.getTime() + ttl * 60000);
  const start = bookingStartAt(booking);
  if (start && start < expiry) expiry = start;
  return expiry;
}
function expireStaleOffers(now = new Date()) {
  try {
    const stale = db.prepare(`SELECT DISTINCT booking_id FROM booking_offers
      WHERE status IN ('sent','seen') AND expires_at<>'' AND expires_at<=?`)
      .all(sqlTime(now));
    const res = db.prepare(`UPDATE booking_offers SET status='expired'
      WHERE status IN ('sent','seen') AND expires_at<>'' AND expires_at<=?`)
      .run(sqlTime(now));
    // Bokning utan väntande erbjudanden ska aldrig bli tyst osynlig:
    // admin larmas för manuell tilldelning, kunden ser statusen.
    for (const { booking_id } of stale) {
      const b = db.prepare(`SELECT * FROM bookings WHERE id=? AND status='pending'
        AND worker_id IS NULL`).get(booking_id);
      if (!b) continue;
      const waiting = db.prepare(`SELECT COUNT(*) c FROM booking_offers
        WHERE booking_id=? AND status IN ('sent','seen')`).get(booking_id).c;
      if (waiting > 0) continue;
      notifyAdmins('Bokning utan städare – erbjudandet gick ut',
        `Bokning #${b.id} ${b.date} kl ${b.time} (${b.address || ''}) fick ingen accept ` +
        'innan erbjudandet gick ut. Tilldela manuellt i Planering eller skicka nya erbjudanden.');
      notify(b.customer_id, 'Vi letar fortfarande städare',
        `Din bokning ${b.date} kl ${b.time} väntar fortfarande på en städare. ` +
        'Admin har fått besked och hjälper till – du behöver inte göra något.');
      recordEvent(b.id, null, 'offers_expired', 'Erbjudanden gick ut utan accept – admin larmad');
    }
    return res.changes || 0;
  } catch { return 0; }
}
setInterval(() => { try { expireStaleOffers(); } catch {} }, 60 * 1000).unref?.();

function eligibleWorkersForBooking(booking, { excludeWorkerIds = [] } = {}) {
  const cfg = schedulingConfig();
  const exclude = new Set(excludeWorkerIds.map(Number));
  const from = { lat: booking.lat, lng: booking.lng, postal_code: booking.postal_code };
  const candidates = db.prepare(`SELECT * FROM users WHERE role='worker' AND status='approved'
      AND (phone_verified=1 OR email_verified=1 OR bankid_verified=1)
      AND available=1 AND COALESCE(id_card_status,'active')<>'blocked'`).all()
    .filter(w => !exclude.has(w.id) && workerReady(w)
      && suppliesCompatible(w, normalizeSuppliesChoice(booking.supplies_choice)))
    .map(w => {
      const availability = workerAvailabilityForSlot(w, booking.date, booking.time,
        booking.hours, booking.id, booking);
      return { worker: w, availability, travel_plan: availability.travel_plan,
        distance: distanceBetween(from, workerPosition(w)) };
    })
    .filter(x => x.availability.available);
  const byPriority = (a, b) => Number(a.travel_plan.tight) - Number(b.travel_plan.tight)
    || b.travel_plan.priority_score - a.travel_plan.priority_score
    || (a.distance.km ?? 9999) - (b.distance.km ?? 9999)
    || a.worker.id - b.worker.id;
  const nearby = candidates
    .filter(({ distance }) => distance.km === null || distance.km <= cfg.quick_offer_radius_km)
    .sort(byPriority);
  if (nearby.length) return nearby;
  // Ingen behörig inom radien: bokningen får aldrig bli osynlig. Skicka
  // till de 5 närmaste behöriga ändå (restidskortet visar avståndet och
  // arbetaren kan skicka vidare utan påföljd).
  return candidates.sort(byPriority).slice(0, 5)
    .map(x => ({ ...x, distance_fallback: true }));
}
function offerPayBreakdown(booking, taxPct = 30) {
  // Bara arbetarens egen del – aldrig kundens exakta pris.
  return workerPaymentBreakdown({ worker_amount: booking.worker_amount, tip_amount: 0 },
    estimatedTaxPct(taxPct));
}
function offerAreaText(booking) {
  return [booking.city, booking.postal_code].filter(Boolean).join(' ') || 'nära dig';
}
async function queueOfferEmail(worker, booking, serviceName, distanceKmValue, expiresAt, travelPlan = null) {
  const area = offerAreaText(booking);
  const subject = `Nytt städuppdrag ${booking.date} kl ${booking.time} – ${exactAddressText(booking) || area}`;
  const lines = [
    `Hej ${worker.name}!`,
    '',
    `Ett nytt uppdrag nära dig väntar i Dclean. Först att acceptera får uppdraget – att läsa mejlet reserverar ingenting.`,
    '',
    `Tjänst: ${serviceName}`,
    `Adress: ${exactAddressText(booking) || area}`,
    `Datum och tid: ${booking.date} kl ${booking.time}, ${booking.hours} tim`,
    distanceKmValue !== null && distanceKmValue !== undefined
      ? `Avstånd: ca ${String(distanceKmValue).replace('.', ',')} km` : null,
    `Du får efter skatt: ${offerPayBreakdown(booking).estimated_net} kr efter slutfört arbete`,
    (() => { const bd = offerPayBreakdown(booking); return [
      `Din del före skatt: ${bd.worker_total_gross} kr (serviceavgift redan dragen)`,
      `Skatt (${bd.estimated_tax_pct} %): -${bd.estimated_tax} kr`,
      `Du får efter skatt: ${bd.estimated_net} kr`,
    ].join('\n'); })(),
    `Material: ${SUPPLIES_CHOICES[normalizeSuppliesChoice(booking.supplies_choice)]}`,
    ...(travelPlan?.legs || []).map(l =>
      `Resa ${l.from_label} → ${l.to_label}: ${l.from_address || ''} → ${l.to_address || ''}, ` +
      `ca ${l.distance_km ?? '?'} km, uppskattad restid ${l.travel_minutes ?? '?'} min + ${l.buffer_minutes} min buffert` +
      (l.gap_minutes !== null && l.gap_minutes !== undefined ? `, lucka ${l.gap_minutes} min` : '') +
      (l.tight ? ' – TIGHT övergång.' : '.')),
    travelPlan?.requires_confirmation
      ? `${travelPlan.question} Tryck "Jag hinner – acceptera" i appen, eller "För tight – skicka vidare" så går uppdraget till närmare/ledigare arbetare.`
      : 'Restiden räcker enligt uppskattningen.',
    `Erbjudandet gäller till: ${expiresAt.toISOString().slice(0, 16).replace('T', ' ')}`,
    '',
    'Öppna Dclean-appen, gå till Lediga uppdrag och tryck Acceptera om tiden passar. Är det för tight, tryck "För tight – skicka vidare" – det ger ingen påföljd.',
    '',
    '/Dclean',
  ].filter(l => l !== null);
  const body = lines.join('\n');
  const info = db.prepare(`INSERT INTO email_outbox(user_id,booking_id,kind,to_email,subject,body,status)
    VALUES(?,?, 'job_offer',?,?,?, 'queued')`)
    .run(worker.id, booking.id, worker.email || '', subject, body);
  const outboxId = info.lastInsertRowid;
  if (!isValidEmail(worker.email)) {
    db.prepare(`UPDATE email_outbox SET status='skipped', error='Ingen giltig e-postadress' WHERE id=?`)
      .run(outboxId);
    return { outbox_id: outboxId, status: 'skipped' };
  }
  try {
    const sent = await sendEmailMessage({ to: worker.email, subject, text: body });
    const status = sent.test_mode ? 'test' : 'sent';
    db.prepare(`UPDATE email_outbox SET status=?, provider=?, attempts=attempts+1,
        sent_at=datetime('now') WHERE id=?`).run(status, sent.provider, outboxId);
    return { outbox_id: outboxId, status };
  } catch (e) {
    db.prepare(`UPDATE email_outbox SET status='failed', provider=?, error=?, attempts=attempts+1
      WHERE id=?`).run(emailProvider(), String(e.message || e).slice(0, 300), outboxId);
    return { outbox_id: outboxId, status: 'failed', error: e.message };
  }
}
// Skicka erbjudande till alla behöriga närliggande arbetare. Returnerar
// listan med erbjudanden (arbetare, avstånd, e-poststatus).
// Skapa ett erbjudande till en arbetare: rad i booking_offers + notis +
// popup (socket) + e-post. Används av snabbokning OCH manuell bokning –
// tidigare fick manuell bokning bara en notis, ingen erbjudanderad, och
// syntes därför inte i arbetarens uppdragslista.
async function createJobOffer(booking, worker, { round, expiresAt, distance, travelPlan,
    serviceName, manual = false, distanceFallback = false }) {
  const info = db.prepare(`INSERT OR IGNORE INTO booking_offers
      (booking_id,worker_id,round,status,distance_km,distance_source,expires_at,
       priority_score,travel_json)
      VALUES(?,?,?, 'sent',?,?,?,?,?)`)
    .run(booking.id, worker.id, round, distance.km, distance.source || '',
      sqlTime(expiresAt), travelPlan.priority_score, JSON.stringify(travelPlan));
  let offerId = info.lastInsertRowid;
  if (!info.changes) {
    const existing = db.prepare(`SELECT id FROM booking_offers
      WHERE booking_id=? AND worker_id=? AND round=?`).get(booking.id, worker.id, round);
    if (!existing) return null;
    offerId = existing.id;
  }
  const area = offerAreaText(booking);
  const note = notify(worker.id, manual ? 'Personlig bokningsförfrågan!'
      : travelPlan.tight ? 'Nytt uppdrag – kontrollera restiden' : 'Nytt städuppdrag nära dig!',
    `${manual ? 'En kund valde dig: ' : ''}${serviceName} ${booking.date} kl ${booking.time}, ${booking.hours} tim, ${exactAddressText(booking) || area}.` +
    (distance.km !== null ? ` Ca ${String(distance.km).replace('.', ',')} km från dig.` : '') +
    (distanceFallback ? ' Lite längre bort än vanligt – skicka vidare utan påföljd om det inte passar.' : '') +
    ` Du får ${booking.worker_amount} kr före skatt (serviceavgift redan dragen).` +
    (manual ? ' Acceptera i appen under Lediga uppdrag eller Mina uppdrag.'
      : ' Först att acceptera får uppdraget – att läsa notisen reserverar ingenting.') +
    ` Material: ${SUPPLIES_CHOICES[normalizeSuppliesChoice(booking.supplies_choice)]}.` +
    (travelPlan.requires_confirmation
      ? ` ${travelPlan.question} Tryck "Jag hinner – acceptera" – eller "För tight – skicka vidare" utan påföljd.`
      : ` Restid ca ${travelPlan.total_travel_minutes} min totalt.`));
  io.to('user: ' + worker.id).emit('job-offer', {
    offer_id: offerId, booking_id: booking.id, round, manual,
    service_name: serviceName, date: booking.date, time: booking.time,
    hours: booking.hours, area, address: booking.address || '',
    exact_address: exactAddressText(booking),
    postal_code: booking.postal_code || '',
    city: booking.city || '', distance_km: distance.km,
    travel_plan: travelPlan, priority_score: travelPlan.priority_score,
    worker_amount: booking.worker_amount, pay_breakdown: offerPayBreakdown(booking),
    expires_at: sqlTime(expiresAt),
    notification_id: note?.id || null,
  });
  const email = await queueOfferEmail(worker, booking, serviceName, distance.km, expiresAt, travelPlan);
  db.prepare('UPDATE booking_offers SET email_status=?, email_error=? WHERE id=?')
    .run(email.status, email.error || '', offerId);
  return { offer_id: offerId, worker_id: worker.id, worker_name: worker.name,
    distance_km: distance.km, distance_fallback: Boolean(distanceFallback),
    email_status: email.status, round,
    priority_score: travelPlan.priority_score, travel_plan: travelPlan,
    expires_at: sqlTime(expiresAt) };
}
async function dispatchJobOffers(bookingId, { excludeWorkerIds = [], reason = 'quick_booking' } = {}) {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=?').get(bookingId);
  if (!booking || booking.status !== 'pending' || booking.worker_id) return [];
  const service = db.prepare('SELECT name FROM services WHERE id=?').get(booking.service_id);
  const serviceName = service?.name || 'Städning';
  const round = (Number(booking.offer_round) || 0) + 1;
  const expiresAt = offerExpiresAt(booking);
  db.prepare('UPDATE bookings SET offer_round=?, offer_expires_at=? WHERE id=?')
    .run(round, sqlTime(expiresAt), booking.id);
  const eligible = eligibleWorkersForBooking(booking, { excludeWorkerIds });
  const offers = [];
  for (const x of eligible) {
    const offer = await createJobOffer(booking, x.worker, { round, expiresAt,
      distance: x.distance, travelPlan: x.travel_plan, serviceName,
      distanceFallback: x.distance_fallback });
    if (offer) offers.push(offer);
  }
  recordEvent(booking.id, null, 'offers_sent',
    `Erbjudande skickat till ${offers.length} arbetare (${reason}, omgång ${round})`);
  return offers;
}
// Manuell bokning / boka igen / återkommande: vald arbetare får riktigt
// erbjudande (popup + notis + mejl + synlig i Lediga/Mina uppdrag).
async function dispatchManualOffer(bookingId, workerId) {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=?').get(bookingId);
  const worker = db.prepare('SELECT * FROM users WHERE id=?').get(workerId);
  if (!booking || !worker || booking.status !== 'pending' || booking.worker_id) return null;
  const service = db.prepare('SELECT name FROM services WHERE id=?').get(booking.service_id);
  const round = (Number(booking.offer_round) || 0) + 1;
  const expiresAt = offerExpiresAt(booking);
  db.prepare('UPDATE bookings SET offer_round=?, offer_expires_at=? WHERE id=?')
    .run(round, sqlTime(expiresAt), booking.id);
  const availability = workerAvailabilityForSlot(worker, booking.date, booking.time,
    booking.hours, booking.id, booking);
  const travelPlan = availability.travel_plan || travelAssessment(worker, booking.date,
    booking.time, booking.hours, booking.id, booking);
  const distance = distanceBetween(
    { lat: booking.lat, lng: booking.lng, postal_code: booking.postal_code },
    workerPosition(worker));
  const offer = await createJobOffer(booking, worker, { round, expiresAt, distance,
    travelPlan, serviceName: service?.name || 'Städning', manual: true });
  recordEvent(booking.id, null, 'offers_sent',
    `Personlig förfrågan skickad till ${worker.name} (manuell bokning, omgång ${round})`);
  return offer;
}
function markOffersTaken(bookingId, winnerWorkerId) {
  const others = db.prepare(`SELECT * FROM booking_offers
    WHERE booking_id=? AND status IN ('sent','seen') AND worker_id<>?`)
    .all(bookingId, winnerWorkerId);
  db.prepare(`UPDATE booking_offers SET status='accepted', responded_at=datetime('now')
    WHERE booking_id=? AND worker_id=? AND status IN ('sent','seen')`)
    .run(bookingId, winnerWorkerId);
  db.prepare(`UPDATE booking_offers SET status='taken', responded_at=datetime('now')
    WHERE booking_id=? AND status IN ('sent','seen') AND worker_id<>?`)
    .run(bookingId, winnerWorkerId);
  const booking = db.prepare('SELECT date,time FROM bookings WHERE id=?').get(bookingId);
  others.forEach(o => {
    notify(o.worker_id, 'Uppdraget är taget',
      `Uppdraget ${booking?.date || ''} kl ${booking?.time || ''} accepterades av en annan arbetare. Nya uppdrag dyker upp under Lediga uppdrag.`);
    io.to('user: ' + o.worker_id).emit('job-offer-taken', { booking_id: bookingId, offer_id: o.id });
  });
  return others.length;
}
// Skip-fönster: >24h gratis, 24-2h varning/pålitlighetspoäng,
// <2h bara admin/SOS (går inte att skippa i appen).
function skipWindowFor(booking, now = new Date()) {
  const start = bookingStartAt(booking);
  const hoursBefore = start ? (start - now) / 3600000 : null;
  const cfg = schedulingConfig();
  const skipWindow = hoursBefore === null ? 'admin_only'
    : hoursBefore > cfg.skip_free_hours ? 'free'
    : hoursBefore >= cfg.skip_admin_only_hours ? 'late' : 'admin_only';
  // skip_window är det nya fältnamnet (window är reserverat i Postgres);
  // window behålls som alias så äldre klienter fortsätter fungera.
  return { skip_window: skipWindow, window: skipWindow, hours_before: hoursBefore === null ? null
      : Math.round(hoursBefore * 10) / 10,
    free_until: start ? new Date(start.getTime() - cfg.skip_free_hours * 3600000).toISOString() : '',
    admin_only_from: start ? new Date(start.getTime() - cfg.skip_admin_only_hours * 3600000).toISOString() : '',
    penalty_points: skipWindow === 'late' ? cfg.late_skip_penalty_points : 0 };
}
// booking_skips-rader: exponera skip_window (nytt namn) plus window som
// alias för äldre klienter. Kolumnen i databasen heter bara skip_window.
const withSkipWindowAlias = rows => (Array.isArray(rows) ? rows : [])
  .filter(r => r && typeof r === 'object')
  .map(r => ({ ...r, window: r.skip_window || r.window || null }));
function skipPayload(booking, viewer) {
  if (!booking || booking.status !== 'accepted' || !booking.worker_id) return null;
  const info = skipWindowFor(booking);
  return { ...info,
    can_skip: Boolean(viewer && viewer.id === booking.worker_id && info.skip_window !== 'admin_only'),
    label: info.skip_window === 'free'
      ? 'Du kan skippa uppdraget gratis fram till 24 timmar före start. Det öppnas då för andra arbetare.'
      : info.skip_window === 'late'
        ? 'Skip nu (24–2 timmar före start) ger varning och pålitlighetspoäng som påverkar din synlighet.'
        : 'Mindre än 2 timmar till start: uppdraget kan inte skippas i appen. Kontakta admin direkt, eller SOS vid akut fara.' };
}
// Släpp ett accepterat uppdrag tillbaka till poolen och skicka nya
// erbjudanden till närliggande arbetare (inte den som skippade).
async function releaseBookingToPool(booking, { actor, skipWindow, reason = '' }) {
  const previousWorkerId = booking.worker_id;
  db.prepare(`UPDATE bookings SET worker_id=NULL, requested_worker_id=NULL, mode='auto',
      status='pending', live_phase='', on_the_way_at='', eta_minutes=NULL,
      checkin_at='', identity_verified_at='', accepted_at='',
      skipped_count=COALESCE(skipped_count,0)+1, last_skipped_by=?, last_skipped_at=datetime('now')
    WHERE id=?`).run(previousWorkerId, booking.id);
  db.prepare(`UPDATE booking_offers SET status='withdrawn'
    WHERE booking_id=? AND status IN ('sent','seen')`).run(booking.id);
  recordEvent(booking.id, actor?.id || null, 'job_skipped',
    `${actor?.name || 'Admin'} släppte uppdraget (${skipWindow})${reason ? ': ' + reason : ''} – öppnat för andra arbetare`);
  notify(booking.customer_id, 'Din städare har ändrats – vi hittar en ny',
    `Städningen ${booking.date} kl ${booking.time} ligger kvar med samma pris och tid. ` +
    'Uppdraget har skickats till andra närliggande städare och du får besked så fort någon accepterar. Du behöver inte göra något.');
  notifyAdmins('Uppdrag skippades – ny matchning pågår',
    `Bokning #${booking.id} ${booking.date} kl ${booking.time} släpptes (${skipWindow})` +
    `${reason ? ' – ' + reason : ''}. Nya erbjudanden skickas till närliggande arbetare.`);
  const offers = await dispatchJobOffers(booking.id,
    { excludeWorkerIds: previousWorkerId ? [previousWorkerId] : [], reason: 'skip_reopen' });
  emitLive(booking.id);
  return offers;
}

// Bokade timmar + arvode per dag/vecka/månad. Accepterade/pågående
// uppdrag är bara planerade: det beräknade arvodet räknas INTE in i
// saldot. Först när uppdraget är klart och betalningen släppts
// (released/paid) hamnar arvodet i saldot/lönen.
function bookedHoursSummary(workerId, anchorDate = '') {
  const anchor = isValidDateStr(anchorDate) ? anchorDate : todayStr();
  const dow = weekdayOf(anchor);
  const weekFrom = addDays(anchor, -((dow + 6) % 7));
  const monthFrom = anchor.slice(0, 8) + '01';
  const monthEndDate = new Date(monthFrom + 'T12:00:00Z');
  monthEndDate.setUTCMonth(monthEndDate.getUTCMonth() + 1);
  monthEndDate.setUTCDate(0);
  const periods = [
    { key: 'day', from: anchor, to: anchor },
    { key: 'week', from: weekFrom, to: addDays(weekFrom, 6) },
    { key: 'month', from: monthFrom, to: dateOnly(monthEndDate) },
  ];
  const from = periods.reduce((min, x) => x.from < min ? x.from : min, anchor);
  const to = periods.reduce((max, x) => x.to > max ? x.to : max, anchor);
  const rows = db.prepare(`SELECT b.id, b.date, b.hours, b.status, b.tip_amount,
      COALESCE(p.worker_amount, b.worker_amount) AS worker_amount,
      p.payout_status
    FROM bookings b
    LEFT JOIN payments p ON p.id=(SELECT MIN(p2.id) FROM payments p2 WHERE p2.booking_id=b.id)
    WHERE b.worker_id=? AND b.date BETWEEN ? AND ?
      AND b.status IN ('accepted','in_progress','completed','reviewed')
    ORDER BY b.date, b.time, b.id`).all(workerId, from, to);
  const roundHours = minutes => Math.round(minutes / 60 * 100) / 100;
  const summarize = period => {
    const list = rows.filter(r => r.date >= period.from && r.date <= period.to);
    const booked = list.filter(r => ['accepted', 'in_progress'].includes(r.status));
    const completed = list.filter(r => ['completed', 'reviewed'].includes(r.status));
    const released = completed.filter(r => ['released', 'paid'].includes(r.payout_status));
    const pendingRelease = completed.filter(r => !['released', 'paid'].includes(r.payout_status));
    const minutes = jobs => jobs.reduce((sum, r) =>
      sum + Math.round((Number(r.hours) || 0) * 60), 0);
    const fee = jobs => jobs.reduce((sum, r) =>
      sum + (Number(r.worker_amount) || 0) + (Number(r.tip_amount) || 0), 0);
    const bookedMinutes = minutes(booked);
    const completedMinutes = minutes(completed);
    const totalMinutes = bookedMinutes + completedMinutes;
    const balanceFee = fee(released);
    return {
      ...period,
      jobs: list.length,
      hours: roundHours(totalMinutes),
      booked_minutes: bookedMinutes,
      booked_jobs: booked.length,
      booked_hours: roundHours(bookedMinutes),
      completed_jobs: completed.length,
      completed_minutes: completedMinutes,
      completed_hours: roundHours(completedMinutes),
      // Kommande arvode är bara en uppskattning tills jobbet är klart.
      estimated_fee_upcoming: booked.reduce((sum, r) =>
        sum + (Number(r.worker_amount) || 0), 0),
      completed_fee: fee(completed),
      pending_release_fee: fee(pendingRelease),
      // Endast klart + släppt arvode har kommit in i saldot.
      balance_fee: balanceFee,
      released_fee: balanceFee,
      paid_fee: fee(completed.filter(r => r.payout_status === 'paid')),
      fee_in_balance_only_when_completed_released: true,
    };
  };
  const out = { anchor_date: anchor };
  periods.forEach(period => { out[period.key] = summarize(period); });
  return out;
}

// Arbetarens schema: dag/vecka/månad med uppdrag, lediga luckor
// (restidsbuffert inräknad) och inkomst per dag/vecka.
function workerSchedulePayload(worker, { view = 'week', date = '' } = {}) {
  const anchor = isValidDateStr(date) ? date : todayStr();
  let from, to;
  if (view === 'day') { from = anchor; to = anchor; }
  else if (view === 'month') {
    from = anchor.slice(0, 8) + '01';
    const d = new Date(from + 'T12:00:00Z');
    d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0);
    to = dateOnly(d);
  } else {
    view = 'week';
    const dow = weekdayOf(anchor); // 0=söndag
    from = addDays(anchor, -((dow + 6) % 7)); // måndag
    to = addDays(from, 6);
  }
  const buffer = schedulingConfig().travel_buffer_minutes;
  const cal = workerCalendarPayload(worker, from, to, { includeRequested: true });
  const rows = db.prepare(bookingSelect + `WHERE b.worker_id=? AND b.date BETWEEN ? AND ?
      AND b.status IN ('accepted','in_progress','completed','reviewed')
      ORDER BY b.date, b.time, b.id`).all(worker.id, from, to);
  const byDate = new Map();
  rows.forEach(r => {
    if (!byDate.has(r.date)) byDate.set(r.date, []);
    byDate.get(r.date).push(r);
  });
  const days = cal.days.map(day => {
    const jobs = (byDate.get(day.date) || []).map(r => {
      const b = decorateBooking(r, worker);
      const bm = bookingMinutes(r);
      return { id: r.id, date: r.date, time: r.time, hours: Number(r.hours) || 0,
        end_time: bm ? minutesToTime(bm.end) : '',
        buffer_end_time: bm ? minutesToTime(bm.end + buffer) : '',
        status: r.status, service_name: r.service_name || '',
        customer_name: r.customer_name || '', address: r.address || '',
        exact_address: exactAddressText(r), city: r.city || '',
        postal_code: r.postal_code || '',
        travel_plan: travelAssessment(worker, r.date, r.time, r.hours, r.id, r),
        worker_amount: Number(r.worker_amount) || 0,
        job_flow: b.job_flow, skip: skipPayload(r, worker) };
    });
    // Lediga luckor inom arbetstiden. Restid bedöms per adresspar;
    // tight lucka kan fyllas efter arbetarens "Jag hinner – acceptera".
    const gaps = [];
    if (day.window_start && day.window_end && !day.is_past) {
      const winStart = timeToMinutes(day.window_start), winEnd = timeToMinutes(day.window_end);
      const busy = jobs.filter(j => ['accepted', 'in_progress'].includes(j.status))
        .map(j => ({ start: timeToMinutes(j.time),
          end: timeToMinutes(j.end_time) }))
        .sort((a, b) => a.start - b.start);
      let cursor = winStart;
      busy.forEach(seg => {
        if (seg.start > cursor) gaps.push({ start: minutesToTime(cursor),
          end: minutesToTime(Math.min(seg.start, winEnd)),
          minutes: Math.min(seg.start, winEnd) - cursor });
        cursor = Math.max(cursor, seg.end);
      });
      if (winEnd > cursor) gaps.push({ start: minutesToTime(cursor),
        end: minutesToTime(winEnd), minutes: winEnd - cursor });
    }
    const earnings = jobs.reduce((sum, j) => sum + j.worker_amount, 0);
    const bookedJobs = jobs.filter(j => ['accepted', 'in_progress'].includes(j.status));
    const completedJobs = jobs.filter(j => ['completed', 'reviewed'].includes(j.status));
    const minutesOf = list => list.reduce((sum, j) => sum + Math.round(j.hours * 60), 0);
    return { ...day, jobs, gaps: gaps.filter(g => g.minutes > 0),
      job_count: jobs.length, earnings,
      booked_jobs: bookedJobs.length, booked_minutes: minutesOf(bookedJobs),
      booked_hours: Math.round(minutesOf(bookedJobs) / 60 * 100) / 100,
      completed_jobs: completedJobs.length,
      completed_minutes: minutesOf(completedJobs),
      completed_hours: Math.round(minutesOf(completedJobs) / 60 * 100) / 100,
      estimated_fee_upcoming: bookedJobs.reduce((sum, j) => sum + j.worker_amount, 0) };
  });
  const weeks = [];
  days.forEach(day => {
    const dow = weekdayOf(day.date);
    const monday = addDays(day.date, -((dow + 6) % 7));
    let week = weeks.find(w => w.from === monday);
    if (!week) { week = { from: monday, to: addDays(monday, 6), job_count: 0, earnings: 0,
      booked_jobs: 0, booked_minutes: 0, completed_jobs: 0, completed_minutes: 0,
      estimated_fee_upcoming: 0 }; weeks.push(week); }
    week.job_count += day.job_count; week.earnings += day.earnings;
    week.booked_jobs += day.booked_jobs; week.booked_minutes += day.booked_minutes;
    week.completed_jobs += day.completed_jobs;
    week.completed_minutes += day.completed_minutes;
    week.estimated_fee_upcoming += day.estimated_fee_upcoming;
  });
  weeks.forEach(week => {
    week.booked_hours = Math.round(week.booked_minutes / 60 * 100) / 100;
    week.completed_hours = Math.round(week.completed_minutes / 60 * 100) / 100;
    week.hours = Math.round((week.booked_minutes + week.completed_minutes) / 60 * 100) / 100;
  });
  return { view, date: anchor, from, to, travel_buffer_minutes: buffer,
    master_available: Boolean(worker.available),
    weekly_schedule: cal.weekly_schedule, days, weeks,
    booked_hours_summary: bookedHoursSummary(worker.id, anchor),
    totals: { job_count: days.reduce((s, d) => s + d.job_count, 0),
      earnings: days.reduce((s, d) => s + d.earnings, 0),
      booked_jobs: days.reduce((s, d) => s + d.booked_jobs, 0),
      booked_minutes: days.reduce((s, d) => s + d.booked_minutes, 0),
      booked_hours: Math.round(days.reduce((s, d) => s + d.booked_minutes, 0) / 60 * 100) / 100,
      completed_jobs: days.reduce((s, d) => s + d.completed_jobs, 0),
      completed_minutes: days.reduce((s, d) => s + d.completed_minutes, 0),
      completed_hours: Math.round(days.reduce((s, d) => s + d.completed_minutes, 0) / 60 * 100) / 100,
      estimated_fee_upcoming: days.reduce((s, d) => s + d.estimated_fee_upcoming, 0) } };
}

function smsStatusPayload(user) {
  const latest = db.prepare(
'SELECT * FROM sms_verifications WHERE user_id=? ORDER BY id DESC LIMIT 1').get(user.id);
  const cooldown = smsResendCooldownSeconds();
  let retryAfter = 0;
  if (latest && cooldown > 0) {
    const createdMs = Date.parse(String(latest.created_at).replace('', 'T') +'Z');
    if (Number.isFinite(createdMs)) {
      retryAfter = Math.max(0, Math.ceil((createdMs + cooldown * 1000 - Date.now()) / 1000));
    }
  }
  return {
    required: smsRequired(user),
    phone_verified: Boolean(user.phone_verified),
    phone_verified_at: user.phone_verified_at || '',
    phone_masked: maskMobile(user.phone),
    provider: smsProvider(),
    test_mode: smsTestMode(),
    code_ttl_seconds: smsCodeTtlSeconds(),
    max_attempts: smsMaxAttempts(),
    resend_cooldown_seconds: cooldown,
    retry_after_seconds: retryAfter,
    latest_status: latest?.status || '',
    expires_at: latest?.status === 'pending'? latest.expires_at : '',
    attempts_left: latest?.status === 'pending'
      ? Math.max(0, latest.max_attempts - latest.attempts) : null,
  };
}
async function issueSmsCode(user, { enforceCooldown = true } = {}) {
  const phone = normalizeSwedishMobile(user.phone);
  if (!isValidSwedishMobile(phone)) {
    const err = new Error('Ange ett giltigt svenskt mobilnummer (07X…) för SMS-koden');
    err.status = 400;
    throw err;
  }
  const latest = db.prepare(
'SELECT * FROM sms_verifications WHERE user_id=? ORDER BY id DESC LIMIT 1').get(user.id);
  const cooldown = smsResendCooldownSeconds();
  if (enforceCooldown && latest && cooldown > 0) {
    const createdMs = Date.parse(String(latest.created_at).replace('', 'T') +'Z');
    const retryAfter = Number.isFinite(createdMs)
      ? Math.ceil((createdMs + cooldown * 1000 - Date.now()) / 1000) : 0;
    if (retryAfter > 0) {
      const err = new Error(`Vänta ${retryAfter} sekunder innan du begär en ny SMS-kod.`);
      err.status = 429;
      err.retry_after_seconds = retryAfter;
      throw err;
    }
  }

  const code = generateSmsCode();
  const expiresAt = sqlTime(new Date(Date.now() + smsCodeTtlSeconds() * 1000));
  db.prepare(`UPDATE sms_verifications SET status= 'superseded'
    WHERE user_id=? AND status= 'pending'`).run(user.id);
  const info = db.prepare(`INSERT INTO sms_verifications
      (user_id,phone,code_hash,provider,status,attempts,max_attempts,expires_at)
    VALUES(?,?,?,?, 'pending',0,?,?)`)
    .run(user.id, phone, hashSmsCode(user.id, phone, code), smsProvider(),
      smsMaxAttempts(), expiresAt);
  try {
    const delivery = await sendSmsCode(phone, code);
    return {
      sent: true,
      provider: delivery.provider,
      test_mode: delivery.test_mode,
      phone_masked: maskMobile(phone),
      expires_at: expiresAt,
      code_ttl_seconds: smsCodeTtlSeconds(),
      max_attempts: smsMaxAttempts(),
      resend_cooldown_seconds: cooldown,
      // Endast i testläge: gör det möjligt att testa utan SMS-leverantör.
      ...(delivery.test_mode ? { test_code: code } : {}),
    };
  } catch (e) {
    db.prepare("UPDATE sms_verifications SET status= 'failed'WHERE id=?").run(info.lastInsertRowid);
    e.status = e.status || 502;
    throw e;
  }
}

function emailStatusPayload(user) {
  const latest = db.prepare(
'SELECT * FROM email_verifications WHERE user_id=? ORDER BY id DESC LIMIT 1').get(user.id);
  const cooldown = emailResendCooldownSeconds();
  let retryAfter = 0;
  if (latest && cooldown > 0) {
    const createdMs = Date.parse(String(latest.created_at).replace('', 'T') +'Z');
    if (Number.isFinite(createdMs)) {
      retryAfter = Math.max(0, Math.ceil((createdMs + cooldown * 1000 - Date.now()) / 1000));
    }
  }
  return {
    required: smsRequired(user),
    email_verified: Boolean(user.email_verified),
    email_verified_at: user.email_verified_at || '',
    email_masked: maskEmail(user.email),
    has_email: isValidEmail(user.email),
    account_activated: accountActivated(user),
    provider: emailProvider(),
    test_mode: emailTestMode(),
    code_ttl_seconds: emailCodeTtlSeconds(),
    max_attempts: emailMaxAttempts(),
    resend_cooldown_seconds: cooldown,
    retry_after_seconds: retryAfter,
    latest_status: latest?.status || '',
    expires_at: latest?.status === 'pending'? latest.expires_at : '',
    attempts_left: latest?.status === 'pending'
      ? Math.max(0, latest.max_attempts - latest.attempts) : null,
  };
}
async function issueEmailCode(user, { enforceCooldown = true } = {}) {
  const email = normalizeEmail(user.email);
  if (!isValidEmail(email)) {
    const err = new Error('Ange en riktig e-postadress för e-postkoden (eller aktivera med SMS-kod i stället)');
    err.status = 400;
    throw err;
  }
  const latest = db.prepare(
'SELECT * FROM email_verifications WHERE user_id=? ORDER BY id DESC LIMIT 1').get(user.id);
  const cooldown = emailResendCooldownSeconds();
  if (enforceCooldown && latest && cooldown > 0) {
    const createdMs = Date.parse(String(latest.created_at).replace('', 'T') +'Z');
    const retryAfter = Number.isFinite(createdMs)
      ? Math.ceil((createdMs + cooldown * 1000 - Date.now()) / 1000) : 0;
    if (retryAfter > 0) {
      const err = new Error(`Vänta ${retryAfter} sekunder innan du begär en ny e-postkod.`);
      err.status = 429;
      err.retry_after_seconds = retryAfter;
      throw err;
    }
  }

  const code = generateEmailCode();
  const expiresAt = sqlTime(new Date(Date.now() + emailCodeTtlSeconds() * 1000));
  db.prepare(`UPDATE email_verifications SET status= 'superseded'
    WHERE user_id=? AND status= 'pending'`).run(user.id);
  const info = db.prepare(`INSERT INTO email_verifications
      (user_id,email,code_hash,provider,status,attempts,max_attempts,expires_at)
    VALUES(?,?,?,?, 'pending',0,?,?)`)
    .run(user.id, email, hashEmailCode(user.id, email, code), emailProvider(),
      emailMaxAttempts(), expiresAt);
  try {
    const delivery = await sendEmailCode(email, code, user.name);
    return {
      sent: true,
      provider: delivery.provider,
      test_mode: delivery.test_mode,
      email_masked: maskEmail(email),
      expires_at: expiresAt,
      code_ttl_seconds: emailCodeTtlSeconds(),
      max_attempts: emailMaxAttempts(),
      resend_cooldown_seconds: cooldown,
      // Endast i testläge: gör det möjligt att testa utan e-postleverantör.
      ...(delivery.test_mode ? { test_code: code } : {}),
    };
  } catch (e) {
    db.prepare("UPDATE email_verifications SET status= 'failed'WHERE id=?").run(info.lastInsertRowid);
    e.status = e.status || 502;
    throw e;
  }
}


// ---------- Lösenord: glömt, återställ, byt ----------
// Återställningskod via e-post (hashad i password_resets, giltighetstid
// och försöksgräns som aktiveringskoderna). Testkod returneras endast
// i testläge; med riktig e-postleverantör skickas koden bara via mejl.
function findUserByIdentifier(identifier) {
  const id = String(identifier || '').trim();
  if (!id) return null;
  // E-post och användarnamn är skiftlägesokänsliga: Admin2026,
  // admin2026 och ADMIN2026 ska hitta samma konto (även i Postgres).
  let user = db.prepare(`SELECT * FROM users
    WHERE LOWER(email)=LOWER(?) OR LOWER(username)=LOWER(?)
    ORDER BY CASE WHEN LOWER(username)=LOWER(?) THEN 0 ELSE 1 END,
      CASE WHEN role='admin' THEN 0 ELSE 1 END,
      CASE WHEN COALESCE(account_blocked,0)=0 THEN 0 ELSE 1 END,
      CASE WHEN status='approved' THEN 0 ELSE 1 END, id`)
    .get(id, id, id);
  if (!user && isValidSwedishMobile(id)) {
    const normalized = normalizeSwedishMobile(id);
    const matches = db.prepare("SELECT * FROM users WHERE role IN ('customer','worker')").all()
      .filter(u => normalizeSwedishMobile(u.phone) === normalized);
    if (matches.length === 1) user = matches[0];
  }
  return user || null;
}
async function issuePasswordReset(user, { enforceCooldown = true,
    requestedBy = 'self', adminId = null } = {}) {
  const email = normalizeEmail(user.email);
  if (!isValidEmail(email)) {
    const err = new Error('Kontot har ingen riktig e-postadress för lösenordskod. Kontakta Dclean admin.');
    err.status = 400; err.code = 'NO_EMAIL';
    throw err;
  }
  const latest = db.prepare(
    'SELECT * FROM password_resets WHERE user_id=? ORDER BY id DESC LIMIT 1').get(user.id);
  const cooldown = passwordResetResendCooldownSeconds();
  if (enforceCooldown && latest && cooldown > 0) {
    const createdMs = Date.parse(String(latest.created_at).replace(' ', 'T') + 'Z');
    const retryAfter = Number.isFinite(createdMs)
      ? Math.ceil((createdMs + cooldown * 1000 - Date.now()) / 1000) : 0;
    if (retryAfter > 0) {
      const err = new Error(`Vänta ${retryAfter} sekunder innan du begär en ny lösenordskod.`);
      err.status = 429; err.code = 'PASSWORD_RESET_COOLDOWN';
      err.retry_after_seconds = retryAfter;
      throw err;
    }
  }
  const code = generateEmailCode();
  const expiresAt = sqlTime(new Date(Date.now() + passwordResetCodeTtlSeconds() * 1000));
  db.prepare("UPDATE password_resets SET status='superseded' WHERE user_id=? AND status='pending'")
    .run(user.id);
  const info = db.prepare(`INSERT INTO password_resets
      (user_id,email,code_hash,provider,status,attempts,max_attempts,requested_by,requested_by_admin_id,expires_at)
    VALUES(?,?,?,?,'pending',0,?,?,?,?)`)
    .run(user.id, email, hashPasswordResetCode(user.id, email, code), emailProvider(),
      passwordResetMaxAttempts(), requestedBy, adminId, expiresAt);
  try {
    const delivery = await sendPasswordResetCode(email, code, user.name);
    return {
      sent: true,
      provider: delivery.provider,
      test_mode: delivery.test_mode,
      email_masked: maskEmail(email),
      expires_at: expiresAt,
      code_ttl_seconds: passwordResetCodeTtlSeconds(),
      max_attempts: passwordResetMaxAttempts(),
      resend_cooldown_seconds: cooldown,
      // Endast i testläge: gör det möjligt att testa utan e-postleverantör.
      ...(delivery.test_mode ? { test_code: code } : {}),
    };
  } catch (e) {
    db.prepare("UPDATE password_resets SET status='failed' WHERE id=?").run(info.lastInsertRowid);
    e.status = e.status || 502;
    throw e;
  }
}
function newPasswordError(password) {
  if (!password || String(password).length < 6)
    return 'Lösenordet måste vara minst 6 tecken';
  return null;
}
function applyNewPassword(userId, password) {
  db.prepare(`UPDATE users SET password_hash=?, must_change_password=0,
      auth_version=COALESCE(auth_version,0)+1,
      password_changed_at=datetime('now') WHERE id=?`)
    .run(bcrypt.hashSync(String(password), 10), userId);
  db.prepare("UPDATE password_resets SET status='superseded' WHERE user_id=? AND status='pending'")
    .run(userId);
}

app.post('/api/auth/register', async (req, res) => {
  const b = req.body || {};
  const { name, password, role, phone } = b;
  // Steg 1 är enkelt: namn, mobil, lösenord och villkor (+ aktiveringskod
  // direkt efteråt, via e-post eller SMS). Mobilnumret krävs alltid i
  // profilen; SMS-verifieringen kan göras senare om kontot aktiveras via
  // e-post. Utan e-post loggar man in med mobilnumret och aktiverar via SMS.
  // Allt annat (bild, CV, adress, betalning, BankID …) är steg 2 i panelen.
  const email = normalizeEmail(b.email);
  const activationMethod = ['email', 'sms'].includes(b.activation_method)
    ? b.activation_method : (email ? 'email': 'sms');
  if (!name || !String(name).trim() || !password) return res.status(400).json({ error: 'Namn och lösenord krävs'});
  if (email && !isValidEmail(email)) return res.status(400).json({ error: 'E-postadressen verkar felaktig'});
  if (activationMethod === 'email'&& !isValidEmail(email))
    return res.status(400).json({ error: 'Ange en riktig e-postadress för e-postaktivering, eller välj SMS-kod i stället'});
  if (!['customer', 'worker'].includes(role)) return res.status(400).json({ error: 'Rollen måste vara kund eller arbetare'});
  if (password.length < 6) return res.status(400).json({ error: 'Lösenordet måste vara minst 6 tecken'});
  if (b.accept_terms !== true)
    return res.status(400).json({ error: 'Du måste godkänna användarvillkoren (bokningar via Dclean i 12 månader) för att skapa konto'});
  if (detectContactInfo(b.bio) || detectContactInfo(b.supplies_note ?? b.suppliesNote))
    return res.status(400).json({ error: CONTACT_WARNING });
  if (!isValidSwedishMobile(phone))
    return res.status(400).json({ error: 'Mobilnummer krävs i profilen och ska vara ett svenskt nummer (07X…)'});
  if (b.swish_number && !isValidSwishNumber(b.swish_number))
    return res.status(400).json({ error: 'Swish-numret ska vara ett svenskt mobilnummer (07X…)'});
  const normalizedPhone = normalizeSwedishMobile(phone);
  const accountEmail = email ||`${normalizedPhone}@dclean.local`;
  const exists = db.prepare('SELECT id FROM users WHERE email=? ').get(accountEmail);
  if (exists) return res.status(409).json({ error: 'E-postadressen används redan'});
  const phoneTaken = db.prepare("SELECT phone FROM users WHERE role IN ('customer', 'worker')").all()
    .some(u => normalizeSwedishMobile(u.phone) === normalizedPhone);
  if (phoneTaken) return res.status(409).json({ error: 'Mobilnumret används redan – logga in med mobilnummer och lösenord i stället'});
  // Arbetare måste godkännas av admin innan kontot blir aktivt.
  const status = role === 'worker'? 'pending': 'approved';
  const info = db.prepare(`INSERT INTO users(name,email,password_hash,role,status,phone,address,bio,
      city,postal_code,area,experience_years,languages,skills,hourly_rate)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(String(name).trim(), accountEmail, bcrypt.hashSync(password, 10), role, status, normalizedPhone,
      b.address || '', b.bio || '', b.city || '', b.postal_code || '', b.area || b.city || '',
      Number(b.experience_years) || 0, b.languages || '', b.skills || '',
      Math.max(0, Math.min(2000, Number(b.hourly_rate) || 0)));
  if (role === 'worker') {
    const sup = parseSuppliesInput(b);
    db.prepare('UPDATE users SET supplies_mode=?, supplies_fee=?, supplies_note=? WHERE id=? ')
      .run(sup.supplies_mode, sup.supplies_fee, sup.supplies_note, info.lastInsertRowid);
  }
  if (b.headline || b.lat !== undefined || b.lng !== undefined) {
    db.prepare('UPDATE users SET headline=?, lat=?, lng=? WHERE id=? ')
      .run(String(b.headline || '').slice(0, 120), validCoord(b.lat, 90), validCoord(b.lng, 180), info.lastInsertRowid);
  }
  if (b.swish_number) {
    db.prepare('UPDATE users SET swish_number=? WHERE id=? ')
      .run(normalizeSwishNumber(b.swish_number), info.lastInsertRowid);
  }
  if (b.bank_holder || b.bank_clearing || b.bank_account || b.iban) {
    db.prepare('UPDATE users SET bank_holder=?, bank_clearing=?, bank_account=?, iban=? WHERE id=? ')
      .run(b.bank_holder || '', String(b.bank_clearing || '').replace(/\D/g, ''),
        String(b.bank_account || '').replace(/\D/g, ''), String(b.iban || '').replace(/\s/g, '').toUpperCase(),
        info.lastInsertRowid);
  }
  await geocodeAndStoreUser(info.lastInsertRowid,
    { address: b.address || '', postal_code: b.postal_code || '', city: b.city || '' },
    { lat: validCoord(b.lat, 90), lng: validCoord(b.lng, 180) });
  db.prepare("UPDATE users SET terms_accepted_at=datetime('now'), terms_version=? WHERE id=?")
    .run(TERMS_VERSION, info.lastInsertRowid);
  // Unikt Dclean-ID direkt vid registrering (visas på ID-kortet och i bokningar).
  if (role === 'worker') assignWorkerCode(info.lastInsertRowid);
  const user = db.prepare('SELECT * FROM users WHERE id=? ').get(info.lastInsertRowid);
  mirrorUser(user);
  if (role === 'worker') {
    const pcAtRegister = profileCompletion(user);
    db.prepare("SELECT id FROM users WHERE role= 'admin'").all()
      .forEach(a => notify(a.id, 'Ny arbetareansökan',
`${name} har registrerat sig (steg 1 klart, profil ${pcAtRegister.percent} % komplett) och väntar på godkännande.`));
  }
  let smsVerification = null;
  let emailVerification = null;
  try {
    if (activationMethod === 'email') {
      emailVerification = { required: true, ...(await issueEmailCode(user, { enforceCooldown: false })) };
    } else {
      smsVerification = { required: true, ...(await issueSmsCode(user, { enforceCooldown: false })) };
    }
  } catch (e) {
    // Kontot finns, men det är inte aktiverat. Användaren kan begära en ny
    // kod (e-post eller SMS) direkt i appen när leverantören rättats.
    console.warn('Aktiveringskod kunde inte skickas vid registrering: ', e.message);
    if (activationMethod === 'email') {
      emailVerification = {
        required: true, sent: false, provider: emailProvider(), test_mode: emailTestMode(),
        email_masked: maskEmail(user.email), error: e.message,
      };
    } else {
      smsVerification = {
        required: true, sent: false, provider: smsProvider(), test_mode: smsTestMode(),
        phone_masked: maskMobile(user.phone), error: e.message,
      };
    }
  }
  sendProfileReminder(user, { force: true });
  const freshUser = db.prepare('SELECT * FROM users WHERE id=? ').get(user.id);
  res.status(201).json({
    token: signToken(freshUser), user: publicUser(freshUser),
    activation_method: activationMethod,
    sms_verification: smsVerification || smsStatusPayload(freshUser),
    email_verification: emailVerification || emailStatusPayload(freshUser),
    profile_completion: profileCompletion(freshUser),
    onboarding: { step: 1, next_step: 'activation_and_profile',
      message: activationMethod === 'email'
        ? 'Steg 1 klart. Bekräfta koden som skickades till din e-post och komplettera sedan profilen (steg 2) i din panel. Mobilnumret kan SMS-verifieras senare.'
        : 'Steg 1 klart. Bekräfta SMS-koden och komplettera sedan profilen (steg 2) i din panel.'},
  });
});

app.post('/api/auth/login', (req, res) => {
  const { email, identifier, password } = req.body || {};
  const user = findUserByIdentifier(identifier || email || '');
  if (!user || !bcrypt.compareSync(password || '', user.password_hash))
    return res.status(401).json({
      error: 'Inloggningen stämmer inte. Kund/arbetare: använd mobilnumret eller e-postadressen från registreringen. Admin: använd admin-användarnamnet. Kontrollera lösenordet och försök igen.',
      code: 'INVALID_CREDENTIALS',
    });
  if (user.account_blocked)
    return res.status(403).json({ error: 'Kontot är spärrat av Dclean admin. Kontakta Dclean om du tror att det är ett misstag.',
      code: 'ACCOUNT_BLOCKED', account_blocked: true, blocked: true,
      account_block_reason: user.account_block_reason || '',
      must_change_password: Boolean(user.must_change_password) });
  db.prepare("UPDATE users SET last_login_at=datetime('now') WHERE id=?").run(user.id);
  sendProfileReminder(user); // påminnelse tills steg 2 är klart (max 1/dygn)
  const fresh = db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
  res.json({ token: signToken(fresh), user: publicUser(fresh),
    must_change_password: Boolean(fresh.must_change_password),
    last_login_at: fresh.last_login_at || '',
    profile_completion: profileCompletion(fresh) });
});


// ---------- Admin-testinloggning: Testa som kund / arbetare ----------
// Bara admin kan starta. Token för testkontot bär imp_by=<admin-id>;
// växling mellan testkund/testarbetare och återväg till admin sker med
// den token, helt utan lösenord. Stängs av med DCLEAN_TEST_ACCOUNTS=0
// eller DCLEAN_LAUNCH_MODE=real vid skarp lansering.
function testSessionPayload(admin, role) {
  const accounts = ensureTestAccounts();
  const user = accounts?.[role];
  if (!user) return null;
  assignWorkerCode(user.id);
  const fresh = db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
  return { token: signToken(fresh, { imp_by: admin.id, test_session: true }),
    user: publicUser(fresh), profile_completion: profileCompletion(fresh),
    impersonation: { by_admin_id: admin.id, can_return: true, role },
    test_accounts_enabled: true };
}
app.post('/api/admin/test-accounts/:role/session', auth, requireRole('admin'), (req, res) => {
  if (!testAccountsEnabled())
    return res.status(403).json({ error: 'Testkonton är avstängda (skarp drift).', code: 'TEST_ACCOUNTS_DISABLED' });
  const role = req.params.role;
  if (!['customer', 'worker'].includes(role))
    return res.status(400).json({ error: 'Välj kund eller arbetare.' });
  const payload = testSessionPayload(req.user, role);
  if (!payload) return res.status(500).json({ error: 'Testkontot kunde inte skapas.' });
  auditAdmin(req, 'test_account_session', { targetUserId: payload.user.id, details: { role } });
  res.json(payload);
});
app.post('/api/test-session/switch', auth, (req, res) => {
  if (!testAccountsEnabled() || !req.testSession)
    return res.status(403).json({ error: 'Ingen aktiv testinloggning.', code: 'NO_TEST_SESSION' });
  const role = req.body?.role;
  if (!['customer', 'worker'].includes(role))
    return res.status(400).json({ error: 'Välj kund eller arbetare.' });
  const admin = db.prepare("SELECT * FROM users WHERE id=? AND role='admin' AND status='approved' AND COALESCE(account_blocked,0)=0")
    .get(req.impersonatedBy);
  if (!admin) return res.status(403).json({ error: 'Adminsessionen gäller inte längre. Logga in som admin igen.' });
  const payload = testSessionPayload(admin, role);
  if (!payload) return res.status(500).json({ error: 'Testkontot kunde inte skapas.' });
  res.json(payload);
});
app.post('/api/test-session/return-to-admin', auth, (req, res) => {
  if (!req.testSession)
    return res.status(403).json({ error: 'Ingen aktiv testinloggning.', code: 'NO_TEST_SESSION' });
  const admin = db.prepare("SELECT * FROM users WHERE id=? AND role='admin' AND status='approved' AND COALESCE(account_blocked,0)=0")
    .get(req.impersonatedBy);
  if (!admin) return res.status(403).json({ error: 'Adminsessionen gäller inte längre. Logga in som admin igen.' });
  res.json({ token: signToken(admin), user: publicUser(admin),
    profile_completion: profileCompletion(admin), impersonation: null,
    test_accounts_enabled: testAccountsEnabled() });
});

// Glömt lösenord: skickar 6-siffrig kod till kontots e-post. Svaret är
// generiskt (avslöjar inte om kontot finns); testkod endast i testläge.
app.post('/api/auth/forgot-password', async (req, res) => {
  const identifier = req.body?.email || req.body?.identifier || '';
  const generic = {
    ok: true,
    message: 'Om kontot finns har en kod för att återställa lösenordet skickats till kontots e-postadress.',
    password_reset: { sent: true, provider: emailProvider(), test_mode: emailTestMode(),
      code_ttl_seconds: passwordResetCodeTtlSeconds(),
      max_attempts: passwordResetMaxAttempts(),
      resend_cooldown_seconds: passwordResetResendCooldownSeconds() },
  };
  const user = findUserByIdentifier(identifier);
  if (!user || !isValidEmail(user.email)) return res.json(generic);
  try {
    const issued = await issuePasswordReset(user, { requestedBy: 'self' });
    return res.json({ ...generic, password_reset: issued });
  } catch (e) {
    if (e.status === 429) {
      // Nedkylning: generiskt svar, men klienten får veta när den kan försöka igen.
      return res.json({ ...generic, password_reset: { ...generic.password_reset,
        sent: false, retry_after_seconds: e.retry_after_seconds || 0 } });
    }
    console.warn('Lösenordskod kunde inte skickas:', e.message);
    return res.json(generic);
  }
});

// Återställ lösenord med e-postkod. Rensar must_change_password.
app.post('/api/auth/reset-password', (req, res) => {
  const b = req.body || {};
  const code = String(b.code || '').replace(/\s/g, '');
  const password = b.new_password ?? b.newPassword ?? b.password ?? '';
  const pwError = newPasswordError(password);
  if (pwError) return res.status(400).json({ error: pwError, code: 'PASSWORD_TOO_SHORT' });
  if (!/^\d{6}$/.test(code))
    return res.status(400).json({ error: 'Koden ska bestå av 6 siffror', code: 'RESET_CODE_INVALID_FORMAT' });
  const user = findUserByIdentifier(b.email || b.identifier || '');
  const invalid = () => res.status(400).json({
    error: 'Fel eller utgången kod. Begär en ny kod och försök igen.',
    code: 'RESET_CODE_INVALID' });
  if (!user) return invalid();
  const row = db.prepare(`SELECT * FROM password_resets
    WHERE user_id=? AND status='pending' ORDER BY id DESC LIMIT 1`).get(user.id);
  if (!row) return invalid();
  if (Date.parse(String(row.expires_at).replace(' ', 'T') + 'Z') <= Date.now()) {
    db.prepare("UPDATE password_resets SET status='expired' WHERE id=?").run(row.id);
    return res.status(400).json({ error: 'Koden har gått ut. Begär en ny kod.',
      code: 'RESET_CODE_EXPIRED' });
  }
  if (!passwordResetCodeMatches(user.id, row.email, code, row.code_hash)) {
    const attempts = row.attempts + 1;
    const locked = attempts >= row.max_attempts;
    db.prepare('UPDATE password_resets SET attempts=?, status=? WHERE id=?')
      .run(attempts, locked ? 'locked' : 'pending', row.id);
    return res.status(400).json({
      error: locked ? 'För många felaktiga försök. Begär en ny kod.'
        : `Fel kod. ${row.max_attempts - attempts} försök kvar.`,
      code: locked ? 'RESET_CODE_LOCKED' : 'RESET_CODE_INCORRECT',
      attempts_left: Math.max(0, row.max_attempts - attempts) });
  }
  db.prepare("UPDATE password_resets SET status='used', used_at=datetime('now') WHERE id=?")
    .run(row.id);
  applyNewPassword(user.id, password);
  const fresh = db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
  notify(user.id, 'Lösenordet har ändrats',
    'Ditt Dclean-lösenord återställdes med e-postkod. Var det inte du? Kontakta Dclean direkt.');
  res.json({ ok: true, must_change_password: false,
    // Spärrat konto får ingen session trots lyckad återställning.
    token: fresh.account_blocked ? null : signToken(fresh),
    account_blocked: Boolean(fresh.account_blocked),
    user: publicUser(fresh), profile_completion: profileCompletion(fresh) });
});

// Byt lösenord inloggad (t.ex. tillfälligt lösenord från admin).
// Kräver nuvarande lösenord och rensar must_change_password.
app.post('/api/auth/change-password', auth, (req, res) => {
  const b = req.body || {};
  const current = b.current_password ?? b.currentPassword ?? '';
  const password = b.new_password ?? b.newPassword ?? b.password ?? '';
  const pwError = newPasswordError(password);
  if (pwError) return res.status(400).json({ error: pwError, code: 'PASSWORD_TOO_SHORT' });
  if (!bcrypt.compareSync(String(current || ''), req.user.password_hash))
    return res.status(401).json({ error: 'Nuvarande lösenord är fel', code: 'CURRENT_PASSWORD_INCORRECT' });
  applyNewPassword(req.user.id, password);
  const fresh = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
  notify(req.user.id, 'Lösenordet har ändrats', 'Ditt Dclean-lösenord har bytts.');
  res.json({ ok: true, must_change_password: false, token: signToken(fresh),
    user: publicUser(fresh), profile_completion: profileCompletion(fresh) });
});

app.get('/api/me', auth, (req, res) => res.json({ user: publicUser(req.user),
  profile_completion: profileCompletion(req.user),
  test_accounts_enabled: testAccountsEnabled(),
  impersonation: req.testSession ? { by_admin_id: req.impersonatedBy, can_return: true,
    role: req.user.role } : null }));
// Steg 2-checklista med progress % för panelen.
app.get('/api/me/profile-completion', auth, (req, res) => {
  const { user, profile_completion } = refreshProfileCompletion(req.user.id);
  res.json({ profile_completion, user: publicUser(user) });
});

// SMS-aktivering: status, skicka/skicka om kod och verifiera kod.
app.get('/api/auth/sms/status', auth, (req, res) => {
  res.json({ sms_verification: smsStatusPayload(req.user), user: publicUser(req.user) });
});
app.post('/api/auth/sms/send', auth, async (req, res) => {
  if (!['customer', 'worker'].includes(req.user.role))
    return res.status(400).json({ error: 'SMS-aktivering gäller kund- och arbetarkonton'});
  let user = req.user;
  const requestedPhone = req.body?.phone;
  if (requestedPhone !== undefined) {
    if (!isValidSwedishMobile(requestedPhone))
      return res.status(400).json({ error: 'Ange ett giltigt svenskt mobilnummer (07X…)'});
    const normalized = normalizeSwedishMobile(requestedPhone);
    if (normalized !== normalizeSwedishMobile(user.phone)) {
      db.prepare(`UPDATE users SET phone=?, phone_verified=0,
        phone_verified_at= '', phone_verified_number= ''WHERE id=?`).run(normalized, user.id);
      user = db.prepare('SELECT * FROM users WHERE id=? ').get(user.id);
    }
  }
  if (user.phone_verified && normalizeSwedishMobile(user.phone) === normalizeSwedishMobile(user.phone_verified_number || user.phone)) {
    return res.json({ sms_verification: smsStatusPayload(user), user: publicUser(user) });
  }
  try {
    const smsVerification = { required: true, ...(await issueSmsCode(user)) };
    res.status(201).json({ sms_verification: smsVerification, user: publicUser(user) });
  } catch (e) {
    res.status(e.status || 502).json({
      error: e.message,
      code: e.status === 429 ? 'SMS_RESEND_COOLDOWN': 'SMS_SEND_FAILED',
      retry_after_seconds: e.retry_after_seconds || 0,
      sms_verification: smsStatusPayload(user),
    });
  }
});
app.post('/api/auth/sms/verify', auth, (req, res) => {
  if (!['customer', 'worker'].includes(req.user.role))
    return res.status(400).json({ error: 'SMS-aktivering gäller kund- och arbetarkonton'});
  if (req.user.phone_verified)
    return res.json({ verified: true, sms_verification: smsStatusPayload(req.user), user: publicUser(req.user) });
  const code = String(req.body?.code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code))
    return res.status(400).json({ error: 'SMS-koden ska bestå av 6 siffror', code: 'SMS_CODE_INVALID_FORMAT'});
  const row = db.prepare(`SELECT * FROM sms_verifications
    WHERE user_id=? AND status= 'pending'ORDER BY id DESC LIMIT 1`).get(req.user.id);
  if (!row) {
    return res.status(400).json({
      error: 'Ingen aktiv SMS-kod finns. Begär en ny kod.',
      code: 'SMS_CODE_NOT_FOUND', sms_verification: smsStatusPayload(req.user),
    });
  }
  if (Date.parse(String(row.expires_at).replace('', 'T') +'Z') <= Date.now()) {
    db.prepare("UPDATE sms_verifications SET status= 'expired'WHERE id=?").run(row.id);
    return res.status(400).json({
      error: 'SMS-koden har gått ut. Begär en ny kod.',
      code: 'SMS_CODE_EXPIRED', sms_verification: smsStatusPayload(req.user),
    });
  }
  if (!smsCodeMatches(req.user.id, row.phone, code, row.code_hash)) {
    const attempts = row.attempts + 1;
    const locked = attempts >= row.max_attempts;
    db.prepare('UPDATE sms_verifications SET attempts=?, status=? WHERE id=? ')
      .run(attempts, locked ? 'locked': 'pending', row.id);
    return res.status(400).json({
      error: locked
        ? 'För många felaktiga försök. Begär en ny SMS-kod.'
        : `Fel SMS-kod. ${row.max_attempts - attempts} försök kvar.`,
      code: locked ? 'SMS_CODE_LOCKED': 'SMS_CODE_INCORRECT',
      attempts_left: Math.max(0, row.max_attempts - attempts),
      sms_verification: smsStatusPayload(req.user),
    });
  }
  db.prepare(`UPDATE sms_verifications SET status= 'verified', verified_at=datetime('now')
    WHERE id=?`).run(row.id);
  db.prepare(`UPDATE users SET phone=?, phone_verified=1,
    phone_verified_at=datetime('now'), phone_verified_number=? WHERE id=?`)
    .run(row.phone, row.phone, req.user.id);
  const user = db.prepare('SELECT * FROM users WHERE id=? ').get(req.user.id);
  mirrorUser(user);
  const pcAfterSms = profileCompletion(user);
  notify(user.id, 'Mobilnumret är verifierat',
    pcAfterSms.required_complete
      ? (user.role === 'worker'
        ? 'Steg 1 och 2 är klara. När admin godkänt ansökan kan du ta uppdrag.'
        : 'Steg 1 och 2 är klara – du kan nu boka städning.')
      : `Steg 1 är klart. Komplettera profilen (steg 2, ${pcAfterSms.percent} % klart) innan du kan`+
        (user.role === 'worker'? 'synas i katalogen och ta uppdrag. Saknas: ': 'boka städning. Saknas: ') +
        pcAfterSms.missing_labels.join(', ') +'.');
  if (!pcAfterSms.required_complete)
    db.prepare("UPDATE users SET profile_reminder_last_at=datetime('now') WHERE id=?").run(user.id);
  const freshAfterSms = db.prepare('SELECT * FROM users WHERE id=? ').get(user.id);
  res.json({ verified: true, sms_verification: smsStatusPayload(freshAfterSms),
    user: publicUser(freshAfterSms), profile_completion: profileCompletion(freshAfterSms) });
});

// E-postaktivering: alternativ till SMS. Status, skicka/skicka om kod och
// verifiera kod. Mobilnumret krävs kvar i profilen; SMS kan verifieras
// senare även efter e-postaktivering (och tvärtom).
app.get('/api/auth/email/status', auth, (req, res) => {
  res.json({ email_verification: emailStatusPayload(req.user), user: publicUser(req.user) });
});
app.post('/api/auth/email/send', auth, async (req, res) => {
  if (!['customer', 'worker'].includes(req.user.role))
    return res.status(400).json({ error: 'E-postaktivering gäller kund- och arbetarkonton'});
  let user = req.user;
  const requestedEmail = req.body?.email;
  if (requestedEmail !== undefined) {
    if (!isValidEmail(requestedEmail))
      return res.status(400).json({ error: 'Ange en riktig e-postadress för e-postkoden'});
    const normalized = normalizeEmail(requestedEmail);
    if (normalized !== normalizeEmail(user.email)) {
      const taken = db.prepare('SELECT id FROM users WHERE email=? AND id<>? ').get(normalized, user.id);
      if (taken) return res.status(409).json({ error: 'E-postadressen används redan av ett annat konto'});
      db.prepare(`UPDATE users SET email=?, email_verified=0,
        email_verified_at= '', email_verified_address= ''WHERE id=?`).run(normalized, user.id);
      db.prepare(`UPDATE email_verifications SET status= 'superseded'
        WHERE user_id=? AND status= 'pending'`).run(user.id);
      user = db.prepare('SELECT * FROM users WHERE id=? ').get(user.id);
    }
  }
  if (user.email_verified && normalizeEmail(user.email) === normalizeEmail(user.email_verified_address || user.email)) {
    return res.json({ email_verification: emailStatusPayload(user), user: publicUser(user) });
  }
  try {
    const emailVerification = { required: smsRequired(user), ...(await issueEmailCode(user)) };
    res.status(201).json({ email_verification: emailVerification, user: publicUser(user) });
  } catch (e) {
    res.status(e.status || 502).json({
      error: e.message,
      code: e.status === 429 ? 'EMAIL_RESEND_COOLDOWN': 'EMAIL_SEND_FAILED',
      retry_after_seconds: e.retry_after_seconds || 0,
      email_verification: emailStatusPayload(user),
    });
  }
});
app.post('/api/auth/email/verify', auth, (req, res) => {
  if (!['customer', 'worker'].includes(req.user.role))
    return res.status(400).json({ error: 'E-postaktivering gäller kund- och arbetarkonton'});
  if (req.user.email_verified)
    return res.json({ verified: true, email_verification: emailStatusPayload(req.user), user: publicUser(req.user) });
  const code = String(req.body?.code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code))
    return res.status(400).json({ error: 'E-postkoden ska bestå av 6 siffror', code: 'EMAIL_CODE_INVALID_FORMAT'});
  const row = db.prepare(`SELECT * FROM email_verifications
    WHERE user_id=? AND status= 'pending'ORDER BY id DESC LIMIT 1`).get(req.user.id);
  if (!row) {
    return res.status(400).json({
      error: 'Ingen aktiv e-postkod finns. Begär en ny kod.',
      code: 'EMAIL_CODE_NOT_FOUND', email_verification: emailStatusPayload(req.user),
    });
  }
  if (Date.parse(String(row.expires_at).replace('', 'T') +'Z') <= Date.now()) {
    db.prepare("UPDATE email_verifications SET status= 'expired'WHERE id=?").run(row.id);
    return res.status(400).json({
      error: 'E-postkoden har gått ut. Begär en ny kod.',
      code: 'EMAIL_CODE_EXPIRED', email_verification: emailStatusPayload(req.user),
    });
  }
  if (!emailCodeMatches(req.user.id, row.email, code, row.code_hash)) {
    const attempts = row.attempts + 1;
    const locked = attempts >= row.max_attempts;
    db.prepare('UPDATE email_verifications SET attempts=?, status=? WHERE id=? ')
      .run(attempts, locked ? 'locked': 'pending', row.id);
    return res.status(400).json({
      error: locked
        ? 'För många felaktiga försök. Begär en ny e-postkod.'
        : `Fel e-postkod. ${row.max_attempts - attempts} försök kvar.`,
      code: locked ? 'EMAIL_CODE_LOCKED': 'EMAIL_CODE_INCORRECT',
      attempts_left: Math.max(0, row.max_attempts - attempts),
      email_verification: emailStatusPayload(req.user),
    });
  }
  db.prepare(`UPDATE email_verifications SET status= 'verified', verified_at=datetime('now')
    WHERE id=?`).run(row.id);
  db.prepare(`UPDATE users SET email=?, email_verified=1,
    email_verified_at=datetime('now'), email_verified_address=? WHERE id=?`)
    .run(row.email, row.email, req.user.id);
  const user = db.prepare('SELECT * FROM users WHERE id=? ').get(req.user.id);
  mirrorUser(user);
  const pcAfterEmail = profileCompletion(user);
  notify(user.id, 'Kontot är aktiverat via e-post',
    pcAfterEmail.required_complete
      ? (user.role === 'worker'
        ? 'Steg 1 och 2 är klara. När admin godkänt ansökan kan du ta uppdrag. Mobilnumret kan SMS-verifieras senare i profilen.'
        : 'Steg 1 och 2 är klara – du kan nu boka städning. Mobilnumret kan SMS-verifieras senare i profilen.')
      : `Steg 1 är klart. Komplettera profilen (steg 2, ${pcAfterEmail.percent} % klart) innan du kan`+
        (user.role === 'worker'? 'synas i katalogen och ta uppdrag. Saknas: ': 'boka städning. Saknas: ') +
        pcAfterEmail.missing_labels.join(', ') +'.');
  if (!pcAfterEmail.required_complete)
    db.prepare("UPDATE users SET profile_reminder_last_at=datetime('now') WHERE id=?").run(user.id);
  const freshAfterEmail = db.prepare('SELECT * FROM users WHERE id=? ').get(user.id);
  res.json({ verified: true, email_verification: emailStatusPayload(freshAfterEmail),
    user: publicUser(freshAfterEmail), profile_completion: profileCompletion(freshAfterEmail) });
});

app.put('/api/me', auth, async (req, res) => {
  const b = req.body || {};
  const u = req.user;
  if (b.bio !== undefined && contactViolation(u.id, 'bio', b.bio))
    return res.status(400).json({ error: CONTACT_WARNING });
  if ((b.supplies_note !== undefined || b.suppliesNote !== undefined) &&
      contactViolation(u.id, 'supplies_note', b.supplies_note ?? b.suppliesNote))
    return res.status(400).json({ error: CONTACT_WARNING });
  let phone = u.phone;
  let phoneChanged = false;
  if (b.phone !== undefined && ['customer', 'worker'].includes(u.role)) {
    if (!isValidSwedishMobile(b.phone))
      return res.status(400).json({ error: 'Mobilnummer krävs och ska vara ett svenskt nummer (07X…)'});
    phone = normalizeSwedishMobile(b.phone);
    phoneChanged = phone !== normalizeSwedishMobile(u.phone);
  } else if (b.phone !== undefined) {
    phone = b.phone;
  }
  const pick = (k) => (b[k] !== undefined ? b[k] : u[k]);
  db.prepare(`UPDATE users SET name=?, phone=?, address=?, bio=?, city=?, postal_code=?, area=?,
      experience_years=?, languages=?, skills=?, hourly_rate=?, headline=?, lat=?, lng=? WHERE id=?`)
    .run(pick('name'), phone, pick('address'), pick('bio'), pick('city'), pick('postal_code'),
      pick('area'), Number(pick('experience_years')) || 0, pick('languages'), pick('skills'),
      Math.max(0, Math.min(2000, Number(pick('hourly_rate')) || 0)),
      String(pick('headline') || '').slice(0, 120),
      b.lat !== undefined ? validCoord(b.lat, 90) : u.lat,
      b.lng !== undefined ? validCoord(b.lng, 180) : u.lng, u.id);
  if (phoneChanged) {
    db.prepare(`UPDATE users SET phone_verified=0, phone_verified_at= '',
      phone_verified_number= ''WHERE id=?`).run(u.id);
    db.prepare(`UPDATE sms_verifications SET status= 'superseded'
      WHERE user_id=? AND status= 'pending'`).run(u.id);
  }
  if (b.email !== undefined && ['customer', 'worker'].includes(u.role)) {
    if (!isValidEmail(b.email))
      return res.status(400).json({ error: 'Ange en riktig e-postadress'});
    const newEmail = normalizeEmail(b.email);
    if (newEmail !== normalizeEmail(u.email)) {
      const taken = db.prepare('SELECT id FROM users WHERE email=? AND id<>? ').get(newEmail, u.id);
      if (taken) return res.status(409).json({ error: 'E-postadressen används redan av ett annat konto'});
      db.prepare(`UPDATE users SET email=?, email_verified=0,
        email_verified_at= '', email_verified_address= ''WHERE id=?`).run(newEmail, u.id);
      db.prepare(`UPDATE email_verifications SET status= 'superseded'
        WHERE user_id=? AND status= 'pending'`).run(u.id);
    }
  }
  if (['bank_holder', 'bank_clearing', 'bank_account', 'iban'].some(k => b[k] !== undefined)) {
    const clearing = String(b.bank_clearing ?? u.bank_clearing ?? '').replace(/\D/g, '');
    const account = String(b.bank_account ?? u.bank_account ?? '').replace(/\D/g, '');
    const iban = String(b.iban ?? u.iban ?? '').replace(/\s/g, '').toUpperCase();
    if (clearing && !/^\d{4,5}$/.test(clearing)) return res.status(400).json({ error: 'Clearingnumret ska vara 4–5 siffror'});
    if (account && !/^\d{5,15}$/.test(account)) return res.status(400).json({ error: 'Kontonumret verkar felaktigt'});
    if (iban && !/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return res.status(400).json({ error: 'IBAN verkar felaktigt'});
    db.prepare('UPDATE users SET bank_holder=?, bank_clearing=?, bank_account=?, iban=? WHERE id=? ')
      .run(b.bank_holder ?? u.bank_holder ?? '', clearing, account, iban, u.id);
  }
  if (u.role === 'worker'&& ['supplies_mode', 'suppliesMode', 'supplies_fee', 'suppliesFee', 'supplies_note', 'suppliesNote']
      .some(k => b[k] !== undefined)) {
    const sup = parseSuppliesInput(b, u);
    db.prepare('UPDATE users SET supplies_mode=?, supplies_fee=?, supplies_note=? WHERE id=? ')
      .run(sup.supplies_mode, sup.supplies_fee, sup.supplies_note, u.id);
  }
  if (b.swish_number !== undefined) {
    if (b.swish_number && !isValidSwishNumber(b.swish_number))
      return res.status(400).json({ error: 'Swish-numret ska vara ett svenskt mobilnummer (07X…)'});
    db.prepare('UPDATE users SET swish_number=? WHERE id=? ')
      .run(b.swish_number ? normalizeSwishNumber(b.swish_number) : '', u.id);
  }
  // Adressplats sparas samtidigt: webbläsarposition om användaren
  // bekräftat den, annars geokodning av adress/postnummer/stad.
  const addressTouched = ['address', 'postal_code', 'city', 'lat', 'lng'].some(k => b[k] !== undefined);
  if (addressTouched) {
    const freshAddr = db.prepare('SELECT address, postal_code, city FROM users WHERE id=?').get(u.id);
    await geocodeAndStoreUser(u.id, freshAddr,
      { lat: validCoord(b.lat, 90), lng: validCoord(b.lng, 180) });
  }
  const { user: updated, profile_completion } = refreshProfileCompletion(u.id);
  mirrorUser(updated);
  res.json({ user: publicUser(updated), sms_verification: smsStatusPayload(updated),
    email_verification: emailStatusPayload(updated), profile_completion });
});

// ---------- Mobilt BankID: inloggning, registrering, ålder (testläge) ----------
// Huvudväg i framtiden: "Fortsätt med Mobilt BankID" för kund och
// arbetare separat. BankID ger namn + födelsedatum/ålder (inte adress;
// adressen bekräftas på karta). Personnummer tas ALDRIG emot/lagras:
// endast HMAC-hash av leverantörens identitetsnyckel. I testläge är
// identiteten simulerad (testnamn/testfödelsedatum/testidentitet).
// Riktig koppling: BANKID_PROVIDER + BANKID_API_URL + BANKID_CLIENT_ID/
// SECRET hos t.ex. Criipto/Signicat (se README/.env.example); då ersätts
// simuleringen av leverantörens order/collect och identitetsnyckeln
// kommer från leverantörens svar, aldrig från klienten.
function identityHash(provider, identityKey) {
  const secret = process.env.BANKID_IDENTITY_SECRET || process.env.JWT_SECRET || 'dclean-dev-secret';
  return crypto.createHmac('sha256', secret)
    .update(`${provider}:${String(identityKey).trim().toLowerCase()}`).digest('hex');
}
function parseSimulatedIdentity(b) {
  const idn = b?.identity || b?.simulated_identity || {};
  const name = String(idn.name || b?.identity_name || '').trim().slice(0, 120);
  const dob = String(idn.date_of_birth || idn.dob || b?.date_of_birth || '').trim();
  // Testidentitet simulerar leverantörens unika personnyckel. Utan den
  // härleds nyckeln ur namn+födelsedatum (endast testläge).
  const key = String(idn.test_identity_id || idn.identity_key || '').trim()
    || (name && dob ? `${name}|${dob}` : '');
  return { name, dob, key, age: ageFromDob(dob) };
}
function rejectPersonalNumber(b) {
  return Boolean(b && (b.personnummer || b.personal_number || b.code
    || b.identity?.personnummer || b.identity?.personal_number));
}
app.post('/api/auth/bankid/start', (req, res) => {
  if (rejectPersonalNumber(req.body))
    return res.status(400).json({ error: 'Skicka aldrig personnummer eller BankID-kod hit. Signering sker i BankID-appen.' });
  if (!bankIdTestMode())
    return res.status(501).json({ error: 'Riktig BankID-koppling kräver leverantör (t.ex. Criipto/Signicat) – se README.' });
  const role = ['customer', 'worker'].includes(req.body?.role) ? req.body.role : 'customer';
  const purpose = req.body?.purpose === 'register' ? 'register' : 'login';
  const reference = 'bankid-auth-' + crypto.randomUUID();
  const expires = sqlTime(new Date(Date.now() + 10 * 60000));
  db.prepare(`INSERT INTO bankid_sessions(reference,role,purpose,status,expires_at)
    VALUES(?,?,?,'pending',?)`).run(reference, role, purpose, expires);
  res.status(201).json({ reference, role, purpose, test_mode: true, expires_at: expires,
    qr_hint: 'TESTLÄGE: ingen riktig QR-kod – bekräfta den simulerade BankID-signeringen.',
    provider: 'bankid_test' });
});
app.post('/api/auth/bankid/complete', async (req, res) => {
  const b = req.body || {};
  if (rejectPersonalNumber(b))
    return res.status(400).json({ error: 'Skicka aldrig personnummer eller BankID-kod hit. Signering sker i BankID-appen.' });
  if (!bankIdTestMode())
    return res.status(501).json({ error: 'Simulering avstängd: riktig BankID-inloggning sker via leverantör.' });
  if (!b.simulated) return res.status(400).json({ error: 'Bekräfta den simulerade BankID-signeringen.' });
  const session = db.prepare("SELECT * FROM bankid_sessions WHERE reference=? AND status='pending'")
    .get(b.reference || '');
  if (!session) return res.status(404).json({ error: 'BankID-sessionen hittades inte eller är redan klar' });
  if (session.expires_at && session.expires_at < sqlTime(new Date())) {
    db.prepare("UPDATE bankid_sessions SET status='expired' WHERE id=?").run(session.id);
    return res.status(410).json({ error: 'BankID-sessionen har gått ut – börja om.' });
  }
  const idn = parseSimulatedIdentity(b);
  if (!idn.name || idn.age === null || !idn.key)
    return res.status(400).json({ error: 'Simulerad identitet kräver namn och födelsedatum (ÅÅÅÅ-MM-DD).' });
  const hash = identityHash('bankid_test', idn.key);
  const fail = (status, payload) => {
    db.prepare("UPDATE bankid_sessions SET status='rejected', identity_hash=?, identity_name=?, date_of_birth=? WHERE id=?")
      .run(hash, idn.name, idn.dob, session.id);
    return res.status(status).json(payload);
  };
  if (idn.age < 18)
    return fail(403, { error: 'Du måste vara minst 18 år för att boka städning eller arbeta via Dclean.',
      code: 'UNDER_18', age: idn.age });
  const existing = db.prepare('SELECT * FROM users WHERE identity_hash=?').get(hash);
  if (existing) {
    if (session.purpose === 'register')
      return fail(409, { error: 'Denna BankID-identitet har redan ett Dclean-konto. Logga in med Mobilt BankID i stället – ett konto per person.',
        code: 'IDENTITY_ALREADY_REGISTERED', existing_role: existing.role });
    if (existing.account_blocked)
      return fail(403, { error: 'Kontot är spärrat av Dclean admin. Kontakta Dclean om du tror att det är ett misstag.',
        code: 'ACCOUNT_BLOCKED', account_blocked: true,
        account_block_reason: existing.account_block_reason || '' });
    if (existing.status === 'rejected')
      return fail(403, { error: 'Kontot är avstängt/avslaget. Kontakta Dclean admin.', code: 'ACCOUNT_REJECTED' });
    db.prepare("UPDATE bankid_sessions SET status='completed', identity_hash=?, identity_name=?, date_of_birth=?, user_id=?, completed_at=datetime('now') WHERE id=?")
      .run(hash, idn.name, idn.dob, existing.id, session.id);
    db.prepare("UPDATE users SET last_login_at=datetime('now') WHERE id=?").run(existing.id);
    db.prepare(`UPDATE users SET bankid_verified=1, age_verified=1,
      date_of_birth=CASE WHEN date_of_birth='' THEN ? ELSE date_of_birth END,
      bankid_verified_at=datetime('now'), age_verified_at=datetime('now') WHERE id=?`)
      .run(idn.dob, existing.id);
    const fresh = db.prepare('SELECT * FROM users WHERE id=?').get(existing.id);
    return res.json({ token: signToken(fresh), user: publicUser(fresh), created: false,
      must_change_password: Boolean(fresh.must_change_password),
      last_login_at: fresh.last_login_at || '',
      profile_completion: profileCompletion(fresh) });
  }
  if (session.purpose === 'login' && b.create_if_missing !== true)
    return fail(404, { error: 'Inget Dclean-konto hittades för denna BankID-identitet. Skapa konto som kund eller arbetare först.',
      code: 'IDENTITY_NOT_FOUND' });
  if (b.accept_terms !== true)
    return res.status(400).json({ error: 'Du måste godkänna användarvillkoren för att skapa konto' });
  const role = session.role;
  const email = normalizeEmail(b.email);
  if (email && !isValidEmail(email)) return res.status(400).json({ error: 'E-postadressen verkar felaktig' });
  if (email && db.prepare('SELECT id FROM users WHERE email=?').get(email))
    return res.status(409).json({ error: 'E-postadressen används redan' });
  const phone = b.phone ? normalizeSwedishMobile(b.phone) : '';
  if (b.phone && !isValidSwedishMobile(b.phone))
    return res.status(400).json({ error: 'Mobilnumret ska vara ett svenskt nummer (07X…)' });
  if (phone && db.prepare("SELECT phone FROM users WHERE role IN ('customer','worker')").all()
      .some(u => normalizeSwedishMobile(u.phone) === phone))
    return res.status(409).json({ error: 'Mobilnumret används redan' });
  const accountEmail = email || `bankid-${hash.slice(0, 16)}@dclean.local`;
  const address = String(b.address || '').trim().slice(0, 200);
  const postal = String(b.postal_code || '').trim().slice(0, 12);
  const city = String(b.city || '').trim().slice(0, 80);
  let info;
  try {
    info = db.prepare(`INSERT INTO users(name,email,password_hash,role,status,phone,address,city,postal_code,area,
        bankid_verified,bankid_verified_at,identity_hash,identity_provider,date_of_birth,age_verified,age_verified_at,
        terms_accepted_at,terms_version)
      VALUES(?,?,?,?,?,?,?,?,?,?,1,datetime('now'),?,?,?,1,datetime('now'),datetime('now'),?)`)
      .run(idn.name, accountEmail, bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), 10),
        role, role === 'worker' ? 'pending' : 'approved', phone, address, city, postal, city,
        hash, 'bankid_test', idn.dob, TERMS_VERSION);
  } catch (e) {
    if (/UNIQUE|unique|duplicate/i.test(e.message || ''))
      return fail(409, { error: 'Denna BankID-identitet har redan ett Dclean-konto – ett konto per person.',
        code: 'IDENTITY_ALREADY_REGISTERED' });
    throw e;
  }
  const userId = info.lastInsertRowid;
  if (role === 'worker') assignWorkerCode(userId);
  if (address || postal || city) {
    await geocodeAndStoreUser(userId, { address, postal_code: postal, city },
      { lat: validCoord(b.lat, 90), lng: validCoord(b.lng, 180) });
    if (b.address_confirmed === true)
      db.prepare("UPDATE users SET address_confirmed_at=datetime('now') WHERE id=?").run(userId);
  }
  db.prepare("UPDATE bankid_sessions SET status='completed', identity_hash=?, identity_name=?, date_of_birth=?, user_id=?, completed_at=datetime('now') WHERE id=?")
    .run(hash, idn.name, idn.dob, userId, session.id);
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(userId);
  mirrorUser(user);
  if (role === 'worker') notifyAdmins('Ny arbetareansökan via BankID',
    `${idn.name} har registrerat sig med Mobilt BankID (ålder ${idn.age} verifierad) och väntar på godkännande.`);
  sendProfileReminder(user, { force: true });
  const fresh = db.prepare('SELECT * FROM users WHERE id=?').get(userId);
  res.status(201).json({ token: signToken(fresh), user: publicUser(fresh), created: true,
    profile_completion: profileCompletion(fresh),
    address_confirmation_required: !fresh.address_confirmed_at });
});
// Bekräfta adress på karta (BankID ger inte adress).
app.post('/api/me/address/confirm', auth, async (req, res) => {
  const b = req.body || {};
  const address = String(b.address ?? req.user.address ?? '').trim().slice(0, 200);
  const postal = String(b.postal_code ?? req.user.postal_code ?? '').trim().slice(0, 12);
  const city = String(b.city ?? req.user.city ?? '').trim().slice(0, 80);
  if (!address || !postal || !city)
    return res.status(400).json({ error: 'Fyll i adress, postnummer och stad och bekräfta platsen på kartan.' });
  db.prepare('UPDATE users SET address=?, postal_code=?, city=?, area=CASE WHEN area=\'\' THEN ? ELSE area END WHERE id=?')
    .run(address, postal, city, city, req.user.id);
  await geocodeAndStoreUser(req.user.id, { address, postal_code: postal, city },
    { lat: validCoord(b.lat, 90), lng: validCoord(b.lng, 180) });
  db.prepare("UPDATE users SET address_confirmed_at=datetime('now') WHERE id=?").run(req.user.id);
  const { user, profile_completion } = refreshProfileCompletion(req.user.id);
  res.json({ user: publicUser(user), profile_completion });
});
app.post('/api/identity/bankid/start', auth, (req, res) => {
  if (rejectPersonalNumber(req.body))
    return res.status(400).json({ error: 'Skicka aldrig personnummer eller BankID-kod hit. Signering sker i BankID-appen.' });
  if (!bankIdTestMode())
    return res.status(501).json({ error: 'Riktig BankID-koppling kräver leverantör (t.ex. Criipto/Signicat) – se README.' });
  const session = startBankIdSession(req.user.id);
  db.prepare('INSERT INTO identity_verifications(user_id,provider,status,reference) VALUES(?,?,?,?)')
    .run(req.user.id, session.provider, 'pending', session.reference);
  res.status(201).json(session);
});
app.post('/api/identity/bankid/complete', auth, (req, res) => {
  if (!bankIdTestMode())
    return res.status(501).json({ error: 'Simulering avstängd: riktig BankID-verifiering sker via leverantör.' });
  const b = req.body || {};
  if (rejectPersonalNumber(b))
    return res.status(400).json({ error: 'Skicka aldrig personnummer eller BankID-kod hit. Signering sker i BankID-appen.' });
  if (!b.simulated) return res.status(400).json({ error: 'Bekräfta den simulerade BankID-signeringen.' });
  const row = db.prepare('SELECT * FROM identity_verifications WHERE reference=? AND user_id=? AND status=?')
    .get(b.reference || '', req.user.id, 'pending');
  if (!row) return res.status(404).json({ error: 'BankID-sessionen hittades inte eller är redan klar' });
  const idn = parseSimulatedIdentity(b);
  // Äldre testflöde utan identitetsdata: använd kontots namn + vuxen testålder
  // endast om kontot redan är undantaget; annars krävs födelsedatum.
  const dob = idn.dob || req.user.date_of_birth || (req.user.onboarding_exempt ? '1990-01-01' : '');
  const age = ageFromDob(dob);
  if (age === null)
    return res.status(400).json({ error: 'Ange födelsedatum i den simulerade BankID-identiteten (testläge).' });
  if (age < 18)
    return res.status(403).json({ error: 'Du måste vara minst 18 år för att boka städning eller arbeta via Dclean.', code: 'UNDER_18', age });
  const key = idn.key || `${req.user.name}|${dob}`;
  const hash = identityHash('bankid_test', key);
  const dup = db.prepare('SELECT id FROM users WHERE identity_hash=? AND id<>?').get(hash, req.user.id);
  if (dup) return res.status(409).json({
    error: 'Denna BankID-identitet är redan kopplad till ett annat Dclean-konto – ett konto per person.',
    code: 'IDENTITY_ALREADY_REGISTERED' });
  db.prepare("UPDATE identity_verifications SET status='completed', completed_at=datetime('now') WHERE id=?").run(row.id);
  db.prepare(`UPDATE users SET bankid_verified=1, bankid_verified_at=datetime('now'),
    identity_hash=?, identity_provider='bankid_test', date_of_birth=?, age_verified=1,
    age_verified_at=datetime('now') WHERE id=?`).run(hash, dob, req.user.id);
  const { user, profile_completion } = refreshProfileCompletion(req.user.id);
  mirrorUser(user);
  res.json({ verified: true, test_mode: true, age, user: publicUser(user), profile_completion });
});
app.get('/api/identity/status', auth, (req, res) => {
  res.json({
    bankid_verified: Boolean(req.user.bankid_verified),
    bankid_verified_at: req.user.bankid_verified_at || '',
    age_verified: Boolean(req.user.age_verified), age: ageFromDob(req.user.date_of_birth),
    adult: userIsAdult(req.user), identity_linked: Boolean(req.user.identity_hash),
    test_mode: bankIdTestMode(),
  });
});

// ---------- Arbetar-ID & digitalt ID-kort ----------
// Varje arbetare har ett unikt Dclean-ID (DC-ÅÅÅÅ-XXXX). ID-kortet i
// arbetarpanelen visar foto, namn, ID och en QR-kod med en roterande
// 6-siffrig engångskod (byter var 30:e sekund) – en skärmdump kan därför
// inte återanvändas av en ersättare. Kunden verifierar vid dörren.
const ID_CODE_STEP_MS = 30 * 1000;
function idOneTimeCode(worker, atMs = Date.now()) {
  const step = Math.floor(atMs / ID_CODE_STEP_MS);
  const mac = crypto.createHmac('sha256', worker.id_card_secret || '')
    .update(`${worker.worker_code}:${step}`).digest();
  const num = mac.readUInt32BE(0) % 1000000;
  return String(num).padStart(6, '0');
}
function idCodeValid(worker, code) {
  const clean = String(code || '').replace(/\D/g, '');
  if (!/^\d{6}$/.test(clean) || !worker.id_card_secret) return false;
  // Tillåt föregående/nästa tidsfönster för klockskillnader.
  return [-1, 0, 1].some(off => {
    const expected = idOneTimeCode(worker, Date.now() + off * ID_CODE_STEP_MS);
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(clean));
  });
}
function idCardPayload(worker) {
  const code = idOneTimeCode(worker);
  return {
    worker_code: worker.worker_code,
    name: worker.name,
    photo_url: worker.photo ? '/uploads/photos/'+ worker.photo : '',
    status: worker.status,
    id_card_status: worker.id_card_status || 'active',
    id_card_blocked: worker.id_card_status === 'blocked',
    block_reason: worker.id_card_status === 'blocked'? (worker.id_card_block_reason || '') : '',
    issued_at: worker.worker_code_issued_at || '',
    bankid_verified: Boolean(worker.bankid_verified),
    phone_verified: Boolean(worker.phone_verified),
    email_verified: Boolean(worker.email_verified),
    account_activated: Boolean(worker.phone_verified || worker.email_verified || worker.bankid_verified),
    rating_avg: worker.rating_avg, rating_count: worker.rating_count,
    area: worker.area || worker.city || '',
    city: worker.city || '',
    headline: worker.headline || '',
    experience_years: Number(worker.experience_years) || 0,
    languages: worker.languages || '',
    skills: worker.skills || '',
    completed_jobs: Number(worker.completed_jobs) || 0,
    level: workerLevel(worker),
    member_since: worker.created_at || '',
    valid_from: worker.worker_code_issued_at || worker.created_at || '',
    // Kortet gäller så länge kontot är godkänt och ID:t inte är spärrat.
    validity: worker.id_card_status === 'blocked' ? 'blocked'
      : worker.status === 'approved' ? 'active' : 'pending',
    one_time_code: worker.id_card_status === 'blocked'? '': code,
    code_expires_in_seconds: Math.ceil((ID_CODE_STEP_MS - (Date.now() % ID_CODE_STEP_MS)) / 1000),
    qr_payload: worker.id_card_status === 'blocked'? ''
      : `DCLEAN-ID|${worker.worker_code}|${code}`,
  };
}
app.get('/api/worker/id-card', auth, requireRole('worker'), (req, res) => {
  assignWorkerCode(req.user.id);
  const worker = db.prepare(`SELECT u.*,
    (SELECT COUNT(*) FROM bookings b WHERE b.worker_id=u.id AND b.status IN ('completed', 'reviewed')) AS completed_jobs
    FROM users u WHERE u.id=?`).get(req.user.id);
  res.json({ id_card: idCardPayload(worker) });
});

// ---------- Tjänster & arbetare (publikt) ----------
app.get('/api/services', (req, res) => {
  res.json(db.prepare('SELECT * FROM services WHERE active=1 ORDER BY id').all());
});
// Arbetarkatalog : profiler med betyg, pris, avstånd och badges.
// Kontaktuppgifter (e-post/telefon/exakt adress) visas aldrig publikt.

function parseDbDate(v) {
  if (!v) return null;
  const d = new Date(String(v).includes('T') ? v : String(v).replace(' ', 'T') + 'Z');
  return Number.isFinite(d.getTime()) ? d : null;
}
function workerVisibilityMetrics(w) {
  const rows = db.prepare(`SELECT status, cancelled_by, dispute_status, created_at, accepted_at
    FROM bookings WHERE worker_id=?`).all(w.id);
  const completed = rows.filter(r => ['completed', 'reviewed'].includes(r.status)).length;
  const workerCancellations = rows.filter(r => r.status === 'cancelled' && r.cancelled_by === w.id).length;
  const complaints = rows.filter(r => ['open', 'resolved'].includes(r.dispute_status)).length;
  let lateSkips = 0, penaltyPoints = Number(w.reliability_penalty_points) || 0;
  try {
    lateSkips = db.prepare(`SELECT COUNT(*) c FROM booking_skips
      WHERE worker_id=? AND skip_window='late'`).get(w.id).c;
  } catch {}
  const denominator = completed + workerCancellations + lateSkips;
  const reliability = denominator
    ? Math.max(0, Math.min(1, 1 - (workerCancellations + complaints + lateSkips) / denominator)) : null;
  const responses = rows.map(r => {
    const a = parseDbDate(r.created_at), b = parseDbDate(r.accepted_at);
    return a && b ? (b - a) / 60000 : null;
  }).filter(v => v !== null && v >= 0 && v <= 60 * 24 * 30);
  const created = parseDbDate(w.created_at);
  return {
    completed_jobs: completed,
    worker_cancellations: workerCancellations,
    late_skips: lateSkips,
    reliability_penalty_points: penaltyPoints,
    complaints,
    reliability_rate: reliability,
    reliability_pct: reliability === null ? null : Math.round(reliability * 100),
    avg_response_minutes: responses.length
      ? Math.round(responses.reduce((a, b) => a + b, 0) / responses.length) : null,
    account_age_days: created ? Math.max(0, Math.floor((Date.now() - created.getTime()) / 86400000)) : null,
  };
}
function workerVisibility(w, context = {}) {
  const metrics = workerVisibilityMetrics(w);
  const level = workerLevel({ ...w, completed_jobs: metrics.completed_jobs });
  const visibility = visibilityScore({ ...w, ...metrics, level }, context);
  return { ...visibility, metrics, level };
}
function workerCard(w, customerPos, favoriteIds, calendarQuery = null) {
  const suggestion = suggestPrice(w);
  const from = typeof customerPos === 'string'? { postal_code: customerPos } : (customerPos || {});
  const dist = distanceBetween(from, w);
  const gallery = db.prepare('SELECT filename, caption FROM worker_gallery WHERE user_id=? ORDER BY id DESC').all(w.id);
  const card = {
    id: w.id, name: w.name, worker_code: w.worker_code || '', bio: w.bio, city: w.city, postal_code: w.postal_code, area: w.area,
    bankid_verified: Boolean(w.bankid_verified),
    experience_years: w.experience_years, languages: w.languages, skills: w.skills,
    hourly_rate: effectiveRate(w, null), suggested_rate: suggestion.suggested_rate,
    available: w.available, rating_avg: w.rating_avg, rating_count: w.rating_count,
    phone_verified: Boolean(w.phone_verified),
    completed_jobs: w.completed_jobs || 0,
    level: workerLevel(w),
    headline: w.headline || '',
    supplies_mode: normalizeSuppliesMode(w.supplies_mode),
    supplies_fee: suppliesInfo(w).fee,
    supplies_note: w.supplies_note || '',
    supplies: suppliesInfo(w),
    lat: approxCoord(w.lat), lng: approxCoord(w.lng),
    distance_km: dist.km, distance_source: dist.source,
    gallery_count: gallery.length,
    cover_url: gallery[0] ? '/uploads/gallery/'+ gallery[0].filename : '',
    is_favorite: favoriteIds ? favoriteIds.has(w.id) : false,
    photo_url: w.photo ? '/uploads/photos/'+ w.photo : '',
    weekly_schedule: normalizeWeeklySchedule(w.weekly_schedule),
    calendar_summary: workerCalendarSummary(w),
  };
  if (calendarQuery?.date) {
    card.availability_on_date = calendarQuery.time
      ? workerAvailabilityForSlot(w, calendarQuery.date, calendarQuery.time, calendarQuery.hours || 2, null, from)
      : { date: calendarQuery.date, available: workerAvailableOnDate(w, calendarQuery.date),
          window: (() => { const win = workerDayWindow(w, calendarQuery.date);
            return { start: win.start, end: win.end, source: win.source }; })() };
  }
  card.badges = badgesFor({ ...w, completed_jobs: card.completed_jobs });
  const vis = workerVisibility(w, { distance_km: dist.km,
    available: calendarQuery?.date ? card.availability_on_date?.available : Boolean(w.available) });
  card.visibility = vis;
  card.visibility_score = vis.score;
  card.is_new_worker = vis.is_new;
  card.reliability_pct = vis.metrics.reliability_pct;
  card.avg_response_minutes = vis.metrics.avg_response_minutes;
  return card;
}
const workerSelect =`SELECT u.*,
  (SELECT COUNT(*) FROM bookings b WHERE b.worker_id=u.id AND b.status IN ('completed', 'reviewed')) AS completed_jobs
  FROM users u WHERE u.role= 'worker'AND u.status= 'approved'AND (u.phone_verified=1 OR u.email_verified=1) AND COALESCE(u.id_card_status, 'active')<>'blocked'`;
function favoriteIdsFor(req) {
  const header = req.headers.authorization || '';
  try {
    const payload = jwt.verify(bearerToken(req), JWT_SECRET);
    const user = db.prepare('SELECT auth_version, account_blocked FROM users WHERE id=?').get(payload.id);
    if (!user || user.account_blocked ||
        Number(payload.av || 0) !== Number(user.auth_version || 0)) return new Set();
    return new Set(db.prepare('SELECT worker_id FROM favorites WHERE customer_id=? ').all(payload.id).map(r => r.worker_id));
  } catch { return new Set(); }
}
app.get('/api/workers', (req, res) => {
  const { postal, sort, q } = req.query;
  const customerPos = { postal_code: postal, lat: validCoord(req.query.lat, 90), lng: validCoord(req.query.lng, 180) };
  let rows = db.prepare(workerSelect).all().filter(workerReady);
  if (q) {
    const needle = String(q).toLowerCase();
    rows = rows.filter(w => [w.name, w.city, w.area, w.skills, w.languages, w.bio, w.supplies_note,
      SUPPLIES_MODES[normalizeSuppliesMode(w.supplies_mode)]]
      .join('').toLowerCase().includes(needle));
  }
  if (['worker', 'customer'].includes(req.query.supplies))
    rows = rows.filter(w => suppliesCompatible(w, req.query.supplies));
  const calendarQuery = isValidDateStr(req.query.date)
    ? { date: req.query.date, time: isValidTimeStr(req.query.time) ? req.query.time : '',
        hours: Math.max(1, Math.min(12, Number(req.query.hours) || 2)) } : null;
  if (calendarQuery) rows = rows.filter(w => calendarQuery.time
    ? workerAvailabilityForSlot(w, calendarQuery.date, calendarQuery.time, calendarQuery.hours, null, customerPos).available
    : workerAvailableOnDate(w, calendarQuery.date));
  const favs = favoriteIdsFor(req);
  let cards = rows.map(w => workerCard(w, customerPos, favs, calendarQuery));
  // Rekommenderad = rättvis synlighetspoäng (feedback, jobb, pålitlighet,
  // svarstid, nivå, avstånd, tillgänglighet + nybörjarrotation).
  // Kunden kan alltid välja billigast, bäst betyg eller närmast i stället.
  if (sort === 'price' || sort === 'cheapest') cards.sort((a, b) =>
    a.hourly_rate - b.hourly_rate || b.visibility_score - a.visibility_score);
  else if (sort === 'distance' || sort === 'nearest') cards.sort((a, b) =>
    (a.distance_km ?? 9999) - (b.distance_km ?? 9999) || b.visibility_score - a.visibility_score);
  else if (sort === 'rating' || sort === 'best_rated') cards.sort((a, b) =>
    b.visibility.bayesian_rating - a.visibility.bayesian_rating ||
    b.rating_count - a.rating_count || b.visibility_score - a.visibility_score);
  else cards.sort((a, b) => b.visibility_score - a.visibility_score ||
    (a.distance_km ?? 9999) - (b.distance_km ?? 9999) || a.hourly_rate - b.hourly_rate);
  cards.forEach((c, i) => { c.visibility_rank = i + 1; });
  res.json(cards);
});
app.get('/api/workers/:id', (req, res) => {
  const w = db.prepare(workerSelect +'AND u.id=? ').get(req.params.id);
  if (!w || !workerReady(w)) return res.status(404).json({ error: 'Arbetaren finns inte eller är inte godkänd'});
  const reviews = db.prepare(`SELECT r.id, r.stars, r.text, r.created_at, c.name AS customer_name
    FROM reviews r JOIN users c ON c.id=r.customer_id WHERE r.worker_id=? ORDER BY r.id DESC`).all(w.id);
  const breakdown = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  reviews.forEach(r => { breakdown[r.stars] = (breakdown[r.stars] || 0) + 1; });
  const gallery = db.prepare('SELECT id, filename, caption, created_at FROM worker_gallery WHERE user_id=? ORDER BY id DESC')
    .all(w.id).map(g => ({ ...g, url: '/uploads/gallery/'+ g.filename }));
  res.json({ ...workerCard(w, { postal_code: req.query.postal, lat: validCoord(req.query.lat, 90),
    lng: validCoord(req.query.lng, 180) }, favoriteIdsFor(req),
    isValidDateStr(req.query.date) ? { date: req.query.date, time: req.query.time, hours: req.query.hours } : null),
    reviews, rating_breakdown: breakdown, gallery,
    calendar: workerCalendarPayload(w, req.query.from, req.query.to) });
});

// Favoriter (kund)
app.post('/api/favorites/:workerId', auth, requireRole('customer'), (req, res) => {
  const worker = db.prepare("SELECT * FROM users WHERE id=? AND role= 'worker'AND status= 'approved'AND (phone_verified=1 OR email_verified=1 OR bankid_verified=1) AND COALESCE(id_card_status, 'active')<>'blocked'").get(req.params.workerId);
  if (!workerReady(worker)) return res.status(404).json({ error: 'Arbetaren finns inte'});
  const existing = db.prepare('SELECT 1 FROM favorites WHERE customer_id=? AND worker_id=? ').get(req.user.id, worker.id);
  if (existing) {
    db.prepare('DELETE FROM favorites WHERE customer_id=? AND worker_id=? ').run(req.user.id, worker.id);
    return res.json({ is_favorite: false });
  }
  db.prepare('INSERT INTO favorites(customer_id,worker_id) VALUES(?,?)').run(req.user.id, worker.id);
  res.json({ is_favorite: true });
});
app.get('/api/favorites', auth, requireRole('customer'), (req, res) => {
  const rows = db.prepare(workerSelect +
'AND u.id IN (SELECT worker_id FROM favorites WHERE customer_id=?)').all(req.user.id).filter(workerReady);
  const favs = new Set(rows.map(r => r.id));
  res.json(rows.map(w => {
    const card = workerCard(w, req.user, favs);
    const last = db.prepare(`SELECT id, date, time, hours, service_id FROM bookings
      WHERE customer_id=? AND (worker_id=? OR requested_worker_id=?)
        AND status IN ('completed', 'reviewed') ORDER BY id DESC LIMIT 1`).get(req.user.id, w.id, w.id);
    card.last_booking = last || null;
    return card;
  }));
});

// RUT-kalkylator (publikt): pris före/efter 50 % RUT-avdrag.
app.get('/api/rut-calculator', (req, res) => {
  const hours = Number(req.query.hours) || 3;
  const rate = Number(req.query.rate || req.query.hourly_rate) || 349;
  res.json({ ...rutCalculation(hours, rate),
    note: 'Uppskattning: RUT ger 50 % av arbetskostnaden om du har rätt till avdraget. Priser i appen visas före RUT.'});
});

// ---------- Återkommande bokning (samma städare, med rabatt) ----------
app.post('/api/recurring-bookings', auth, requireRole('customer'), requireAdult('boka städning'), requireSmsVerified('boka städning'), requireProfileComplete('boka städning'), async (req, res) => {
  const b = req.body || {};
  const interval = [1, 2, 4].includes(Number(b.intervalWeeks ?? b.interval_weeks))
    ? Number(b.intervalWeeks ?? b.interval_weeks) : null;
  if (!interval) return res.status(400).json({ error: 'Välj intervall: varje vecka, varannan vecka eller var fjärde vecka'});
  const worker = db.prepare("SELECT * FROM users WHERE id=? AND role= 'worker'AND status= 'approved'AND (phone_verified=1 OR email_verified=1 OR bankid_verified=1) AND COALESCE(id_card_status, 'active')<>'blocked'")
    .get(b.workerId ?? b.worker_id);
  if (!workerReady(worker)) return res.status(400).json({ error: 'Välj en godkänd städare med komplett profil'});
  const service = db.prepare('SELECT * FROM services WHERE id=? AND active=1').get(b.serviceId ?? b.service_id);
  if (!service) return res.status(400).json({ error: 'Ogiltig tjänst'});
  const startDate = String(b.startDate ?? b.date ?? '');
  const time = String(b.time || '10:00');
  const address = String(b.address || '').trim();
  if (!isValidDateStr(startDate) || !address)
    return res.status(400).json({ error: 'Startdatum och adress krävs'});
  if (!isValidTimeStr(time)) return res.status(400).json({ error: 'Ogiltig tid'});
  const recurringPast = pastSlotError(startDate, time);
  if (recurringPast) return res.status(400).json(recurringPast);
  if (contactViolation(req.user.id, 'recurring_notes', b.notes))
    return res.status(400).json({ error: CONTACT_WARNING });
  const hours = Math.max(1, Math.min(12, Number(b.hours) || 2));
  const paymentMethod = b.paymentMethod === 'swish'? 'swish': 'simulated';
  if (paymentMethod === 'swish') {
    const payer = b.swishNumber || req.user.swish_number || req.user.phone;
    if (!isValidSwishNumber(payer))
      return res.status(400).json({ error: 'Ange ett giltigt Swish-nummer (svenskt mobilnummer 07X…)'});
    db.prepare('UPDATE users SET swish_number=? WHERE id=? ').run(normalizeSwishNumber(payer), req.user.id);
  }
  const photoConsent = [true, 1, '1', 'true'].includes(b.photoConsent ?? b.photo_consent) ? 1 : 0;
  const suppliesChoice = suppliesChoiceFrom(b,
    normalizeSuppliesMode(worker.supplies_mode) === 'customer'? 'customer': 'worker');
  if (!suppliesCompatible(worker, suppliesChoice))
    return res.status(400).json({ error: suppliesChoice === 'worker'
      ?`${worker.name} tar inte med egna medel – välj att du tillhandahåller material, eller välj en annan städare.`
      : `${worker.name} tar med egna medel – välj det alternativet, eller välj en annan städare.`,
      code: 'SUPPLIES_INCOMPATIBLE', worker_supplies: suppliesInfo(worker) });
  const suppliesFee = suppliesChoice === 'worker'? suppliesInfo(worker).fee : 0;
  const entry = parseEntryInput(b);
  const entryError = entryValidationError(entry);
  if (entryError) return res.status(400).json({ error: entryError, code: 'ENTRY_INSTRUCTIONS_REQUIRED'});
  if (!isValidTimeStr(time)) return res.status(400).json({ error: 'Ogiltig tid'});
  const calendarConflicts = recurringConflicts(worker, startDate, interval, time, hours, 6, req.body || {});
  if (calendarConflicts.length)
    return res.status(409).json({
      error: `Städaren är inte ledig alla tillfällen: ${calendarConflicts.map(c => c.date).join(', ')}. Välj annan dag/tid eller städare.`,
      code: 'WORKER_UNAVAILABLE', conflicts: calendarConflicts });
  const discountPct = RECURRING_DISCOUNTS[interval];
  const info = db.prepare(`INSERT INTO recurring_bookings(customer_id,worker_id,service_id,interval_weeks,
      start_date,next_date,time,hours,address,postal_code,city,notes,lat,lng,photo_consent,payment_method,discount_pct,
      supplies_choice,supplies_fee,supplies_note,entry_mode,entry_instructions)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(req.user.id, worker.id, service.id, interval, startDate, startDate, time, hours, address,
      b.postal_code || req.user.postal_code || '', b.city || req.user.city || '', b.notes || '',
      validCoord(b.lat, 90), validCoord(b.lng, 180), photoConsent, paymentMethod, discountPct,
      suppliesChoice, suppliesFee, worker.supplies_note || '',
      entry.entry_mode, entry.entry_instructions);
  const seriesId = info.lastInsertRowid;
  if (validCoord(b.lat, 90) === null || validCoord(b.lng, 180) === null) {
    const geo = await geocodeAddress({ address, postal_code: b.postal_code || req.user.postal_code || '',
      city: b.city || req.user.city || '' });
    if (geo) db.prepare(`UPDATE recurring_bookings SET lat=?, lng=?, location_source=?,
        location_updated_at=datetime('now') WHERE id=?`).run(geo.lat, geo.lng, geo.source, seriesId);
  } else {
    db.prepare(`UPDATE recurring_bookings SET location_source='browser',
        location_updated_at=datetime('now') WHERE id=?`).run(seriesId);
  }
  notify(worker.id, 'Ny återkommande kund',
`${req.user.name} har bokat dig ${RECURRING_LABELS[interval].toLowerCase()} från ${startDate} kl ${time}.`+
`Material: ${SUPPLIES_CHOICES[suppliesChoice]}${suppliesFee ?`(+${suppliesFee} kr/tillfälle oavkortat till dig)`: ''}. Insläpp: ${ENTRY_MODE_SHORT[entry.entry_mode]}.`);
  processRecurringAndReminders().catch(() => {});
  const series = db.prepare('SELECT * FROM recurring_bookings WHERE id=? ').get(seriesId);
  const firstBooking = db.prepare(
'SELECT id FROM bookings WHERE recurring_id=? ORDER BY date, id LIMIT 1').get(seriesId);
  res.status(201).json({ recurring: recurringPayloadForViewer(series, req.user),
    first_booking: firstBooking
      ? decorateBooking(db.prepare(bookingSelect +'WHERE b.id=? ').get(firstBooking.id), req.user) : null });
});
app.get('/api/recurring-bookings', auth, (req, res) => {
  processRecurringAndReminders().catch(() => {});
  let rows;
  if (req.user.role === 'admin') rows = db.prepare('SELECT * FROM recurring_bookings ORDER BY id DESC').all();
  else if (req.user.role === 'customer')
    rows = db.prepare('SELECT * FROM recurring_bookings WHERE customer_id=? ORDER BY status, next_date').all(req.user.id);
  else rows = db.prepare('SELECT * FROM recurring_bookings WHERE worker_id=? ORDER BY status, next_date').all(req.user.id);
  res.json(rows.map(r => recurringPayloadForViewer(r, req.user)));
});
function loadOwnSeries(req, res) {
  const series = db.prepare('SELECT * FROM recurring_bookings WHERE id=? ').get(req.params.id);
  if (!series) { res.status(404).json({ error: 'Den återkommande bokningen finns inte'}); return null; }
  if (req.user.role !== 'admin'&& series.customer_id !== req.user.id) {
    res.status(403).json({ error: 'Detta är inte din återkommande bokning'}); return null;
  }
  return series;
}
// Avboka genererade kommande tillfällen utan avgift (paus/avslut/hopp).
function cancelFutureOccurrences(series, fromDate, actorId) {
  const rows = db.prepare(`SELECT * FROM bookings WHERE recurring_id=? AND date>=?
    AND status IN ('pending', 'accepted')`).all(series.id, fromDate);
  rows.forEach(bk => {
    db.prepare(`UPDATE bookings SET status= 'cancelled', live_phase= 'cancelled', cancelled_at=datetime('now'),
      cancelled_by=?, cancellation_refund=price WHERE id=?`).run(actorId, bk.id);
    db.prepare(`UPDATE payments SET status= 'refunded', payout_status= 'refunded', refund_amount=amount
      WHERE booking_id=? AND payout_status= 'held'`).run(bk.id);
    recordEvent(bk.id, actorId, 'cancelled', 'Tillfället avbokades via den återkommande bokningen (utan avgift)');
  });
  return rows.length;
}
app.post('/api/recurring-bookings/:id/pause', auth, requireRole('customer', 'admin'), (req, res) => {
  const series = loadOwnSeries(req, res); if (!series) return;
  if (series.status !== 'active') return res.status(409).json({ error: 'Serien är inte aktiv'});
  const cancelled = cancelFutureOccurrences(series, todayStr(), req.user.id);
  db.prepare(`UPDATE recurring_bookings SET status= 'paused', paused_at=datetime('now'),
    updated_at=datetime('now') WHERE id=?`).run(series.id);
  notify(series.worker_id, 'Återkommande bokning pausad',
'Kunden har pausat den återkommande städningen. Kommande tillfällen är avbokade utan avgift.');
  res.json({ ok: true, cancelled_occurrences: cancelled,
    recurring: recurringPayload(db.prepare('SELECT * FROM recurring_bookings WHERE id=? ').get(series.id), req.user) });
});
app.post('/api/recurring-bookings/:id/resume', auth, requireRole('customer', 'admin'), (req, res) => {
  const series = loadOwnSeries(req, res); if (!series) return;
  if (series.status !== 'paused') return res.status(409).json({ error: 'Serien är inte pausad'});
  // Rulla fram till nästa framtida tillfälle i samma rytm.
  let next = series.next_date;
  let guard = 0;
  while (!isFutureSlot(next, series.time) && guard++ < 200) next = addDays(next, series.interval_weeks * 7);
  const resumeWorker = db.prepare('SELECT * FROM users WHERE id=? ').get(series.worker_id);
  const resumeConflicts = resumeWorker
    ? recurringConflicts(resumeWorker, next, series.interval_weeks, series.time, series.hours, 6, series) : [];
  if (resumeConflicts.length)
    return res.status(409).json({
      error: `Serien kan inte återupptas: städaren är blockerad/upptagen ${resumeConflicts.map(c => c.date).join(', ')}.`,
      code: 'WORKER_UNAVAILABLE', conflicts: resumeConflicts });
  db.prepare(`UPDATE recurring_bookings SET status= 'active', next_date=?, paused_at= '',
    updated_at=datetime('now') WHERE id=?`).run(next, series.id);
  notify(series.worker_id, 'Återkommande bokning återupptagen',
`Den återkommande städningen är aktiv igen. Nästa tillfälle: ${next} kl ${series.time}.`);
  processRecurringAndReminders().catch(() => {});
  res.json({ ok: true,
    recurring: recurringPayload(db.prepare('SELECT * FROM recurring_bookings WHERE id=? ').get(series.id), req.user) });
});
app.post('/api/recurring-bookings/:id/skip-next', auth, requireRole('customer', 'admin'), (req, res) => {
  const series = loadOwnSeries(req, res); if (!series) return;
  if (series.status === 'ended') return res.status(409).json({ error: 'Serien är avslutad'});
  let skipped = series.next_date;
  let skipGuard = 0;
  while (!isFutureSlot(skipped, series.time) && skipGuard++ < 200)
    skipped = addDays(skipped, series.interval_weeks * 7);
  cancelFutureOccurrences(series, skipped, req.user.id);
  // Bara det hoppade tillfället ska bort; senare genererade bokas om vid behov.
  const next = addDays(skipped, series.interval_weeks * 7);
  db.prepare(`UPDATE recurring_bookings SET next_date=?, updated_at=datetime('now') WHERE id=?`)
    .run(next, series.id);
  notify(series.worker_id, 'Ett tillfälle hoppas över',
`Kunden hoppar över städningen ${skipped}. Nästa tillfälle blir ${next} kl ${series.time}.`);
  processRecurringAndReminders().catch(() => {});
  res.json({ ok: true, skipped_date: skipped,
    recurring: recurringPayload(db.prepare('SELECT * FROM recurring_bookings WHERE id=? ').get(series.id), req.user) });
});
app.post('/api/recurring-bookings/:id/end', auth, requireRole('customer', 'admin'), (req, res) => {
  const series = loadOwnSeries(req, res); if (!series) return;
  if (series.status === 'ended') return res.status(409).json({ error: 'Serien är redan avslutad'});
  const cancelled = cancelFutureOccurrences(series, todayStr(), req.user.id);
  db.prepare(`UPDATE recurring_bookings SET status= 'ended', ended_at=datetime('now'),
    updated_at=datetime('now') WHERE id=?`).run(series.id);
  notify(series.worker_id, 'Återkommande bokning avslutad',
'Kunden har avslutat den återkommande städningen. Kommande tillfällen är avbokade utan avgift.');
  res.json({ ok: true, cancelled_occurrences: cancelled,
    recurring: recurringPayload(db.prepare('SELECT * FROM recurring_bookings WHERE id=? ').get(series.id), req.user) });
});

// Boka igen med ett tryck: samma städare, tjänst, adress och tid,
// nästa samma veckodag. Betalningen hålls som vanligt (testläge).
app.post('/api/bookings/:id/rebook', auth, requireRole('customer'), requireAdult('boka städning'), requireSmsVerified('boka städning'), requireProfileComplete('boka städning'), async (req, res) => {
  const old = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!old) return res.status(404).json({ error: 'Bokningen finns inte'});
  if (old.customer_id !== req.user.id) return res.status(403).json({ error: 'Detta är inte din bokning'});
  const workerId = old.worker_id || old.requested_worker_id;
  if (!workerId) return res.status(400).json({ error: 'Bokningen hade ingen vald städare att boka igen'});
  const worker = db.prepare("SELECT * FROM users WHERE id=? AND role= 'worker'AND status= 'approved'AND (phone_verified=1 OR email_verified=1 OR bankid_verified=1) AND COALESCE(id_card_status, 'active')<>'blocked'").get(workerId);
  if (!workerReady(worker)) return res.status(409).json({ error: 'Städaren är inte tillgänglig för nya bokningar just nu'});
  const service = db.prepare('SELECT * FROM services WHERE id=? AND active=1').get(old.service_id);
  if (!service) return res.status(400).json({ error: 'Tjänsten finns inte längre'});
  // Nästa samma veckodag som den gamla bokningen (minst imorgon).
  const oldDow = new Date(old.date +'T12:00:00Z').getUTCDay();
  let date = addDays(todayStr(), 1);
  while (new Date(date +'T12:00:00Z').getUTCDay() !== oldDow) date = addDays(date, 1);
  if (req.body?.date) {
    if (!isValidDateStr(req.body.date))
      return res.status(400).json({ error: 'Ogiltigt datum', code: 'INVALID_DATE_TIME' });
    const rebookPast = pastSlotError(req.body.date, old.time);
    if (rebookPast) return res.status(400).json(rebookPast);
    date = req.body.date;
  }
  const rate = effectiveRate(worker, service);
  const suppliesChoice = suppliesChoiceFrom(req.body || {}, normalizeSuppliesChoice(old.supplies_choice));
  if (!suppliesCompatible(worker, suppliesChoice))
    return res.status(409).json({ error: 'Städarens materialval har ändrats och passar inte längre bokningens materialval – gör en ny bokning och välj material där.',
      code: 'SUPPLIES_INCOMPATIBLE', worker_supplies: suppliesInfo(worker) });
  const suppliesFee = suppliesChoice === 'worker'? suppliesInfo(worker).fee : 0;
  const calc = priceBreakdown(Math.round(rate * old.hours), suppliesFee);
  const { price, commission_pct: pct, commission_amount: commission, worker_amount: workerAmount } = calc;
  const entry = parseEntryInput(req.body || {}, old);
  const entryError = entryValidationError(entry);
  if (entryError) return res.status(400).json({ error: entryError, code: 'ENTRY_INSTRUCTIONS_REQUIRED'});
  const rebookCheck = workerAvailabilityForSlot(worker, date, old.time, old.hours, null, old);
  if (!rebookCheck.available)
    return res.status(409).json({ error: rebookCheck.label, code: 'WORKER_UNAVAILABLE',
      availability: rebookCheck });
  const info = db.prepare(`INSERT INTO bookings(customer_id,service_id,date,time,hours,address,notes,price,
      commission_pct,commission_amount,worker_amount,mode,postal_code,city,requested_worker_id,lat,lng,
      photo_consent,photo_consent_at,base_price,supplies_choice,supplies_fee,supplies_note,
      entry_mode,entry_instructions,hourly_rate_snapshot,original_hours)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(req.user.id, old.service_id, date, old.time, old.hours, old.address, old.notes || '', price,
      pct, commission, workerAmount, 'manual', old.postal_code || '', old.city || '', worker.id,
      old.lat, old.lng, old.photo_consent ? 1 : 0, old.photo_consent ? sqlTime(new Date()) : '', calc.base_price,
      suppliesChoice, suppliesFee, worker.supplies_note || '',
      entry.entry_mode, entry.entry_instructions, rate, old.hours);
  const bookingId = info.lastInsertRowid;
  let method = 'simulated', swishRef = '', swishStatus = '';
  const payer = req.user.swish_number || req.user.phone;
  if (isValidSwishNumber(payer) && swishTestMode()) {
    const sw = createSwishPayment(bookingId, price, payer);
    method = 'swish_test'; swishRef = sw.reference; swishStatus = sw.status;
  }
  db.prepare(`INSERT INTO payments(booking_id,amount,commission_amount,worker_amount,status,method,payout_status,swish_reference,swish_status,supplies_fee)
    VALUES(?,?,?,?, 'held',?, 'held',?,?,?)`)
    .run(bookingId, price, commission, workerAmount, method, swishRef, swishStatus, suppliesFee);
  await dispatchManualOffer(bookingId, worker.id);
  res.status(201).json({ ok: true, rebooked_from: old.id,
    booking: decorateBooking(db.prepare(bookingSelect +'WHERE b.id=? ').get(bookingId), req.user) });
});

// Dricks är valfri och diskret efter feedback; blockerar aldrig utbetalning.
app.post('/api/bookings/:id/tip', auth, requireRole('customer'), (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
  if (booking.customer_id !== req.user.id) return res.status(403).json({ error: 'Detta är inte din bokning'});
  if (!['completed', 'reviewed'].includes(booking.status) || !booking.worker_id)
    return res.status(409).json({ error: 'Du kan ge dricks först när städningen är slutförd'});
  if (booking.status !== 'reviewed')
    return res.status(409).json({ error: 'Dricks visas valfritt efter feedback och påverkar aldrig utbetalningen'});
  const amount = Math.round(Number(req.body?.amount));
  if (!(amount >= 10 && amount <= 2000))
    return res.status(400).json({ error: 'Dricksen måste vara mellan 10 och 2 000 kr'});
  if (db.prepare('SELECT id FROM tips WHERE booking_id=? ').get(booking.id))
    return res.status(409).json({ error: 'Du har redan gett dricks för denna bokning'});
  const payInfo = db.prepare(`INSERT INTO payments(booking_id,amount,commission_amount,worker_amount,
      status,method,payout_status,payout_date,tip_amount)
    VALUES(?,?,0,?, 'released', 'tip_test', 'released',?,?)`)
    .run(booking.id, amount, amount, todayStr(), amount);
  const tipInfo = db.prepare(`INSERT INTO tips(booking_id,customer_id,worker_id,amount,payment_id,status)
    VALUES(?,?,?,?,?, 'released')`).run(booking.id, req.user.id, booking.worker_id, amount, payInfo.lastInsertRowid);
  db.prepare('UPDATE bookings SET tip_amount=? WHERE id=? ').run(amount, booking.id);
  recordEvent(booking.id, req.user.id, 'tip', `Kunden gav ${amount} kr i dricks`);
  notify(booking.worker_id, 'Du fick dricks!',
`Kunden gav dig ${amount} kr i dricks för bokning #${booking.id}. Hela dricksen går till dig och betalas ut med månadslönen den 27:e (brytdatum den 20:e, testläge).`);
  res.status(201).json({ ok: true,
    tip: db.prepare('SELECT * FROM tips WHERE id=? ').get(tipInfo.lastInsertRowid),
    booking: decorateBooking(db.prepare(bookingSelect +'WHERE b.id=? ').get(booking.id), req.user) });
});

// Kundens sparade adresser
app.get('/api/addresses', auth, (req, res) => {
  res.json(db.prepare('SELECT * FROM addresses WHERE user_id=? ORDER BY is_default DESC, id').all(req.user.id));
});
app.post('/api/addresses', auth, async (req, res) => {
  const { label, street, postal_code, city, notes, is_default } = req.body || {};
  if (!street) return res.status(400).json({ error: 'Gatuadress krävs'});
  if (contactViolation(req.user.id, 'address_notes', notes))
    return res.status(400).json({ error: CONTACT_WARNING });
  if (is_default) db.prepare('UPDATE addresses SET is_default=0 WHERE user_id=? ').run(req.user.id);
  const info = db.prepare('INSERT INTO addresses(user_id,label,street,postal_code,city,notes,is_default) VALUES(?,?,?,?,?,?,?)')
    .run(req.user.id, label || 'Hem', street, postal_code || '', city || '', notes || '', is_default ? 1 : 0);
  const geo = (validCoord(req.body?.lat, 90) !== null && validCoord(req.body?.lng, 180) !== null)
    ? { lat: validCoord(req.body.lat, 90), lng: validCoord(req.body.lng, 180), source: 'browser' }
    : await geocodeAddress({ address: street, postal_code: postal_code || '', city: city || '' });
  if (geo) db.prepare(`UPDATE addresses SET lat=?, lng=?, location_source=?,
      location_updated_at=datetime('now') WHERE id=?`).run(geo.lat, geo.lng, geo.source, info.lastInsertRowid);
  if (is_default && geo) storeUserLocation(req.user.id, geo);
  const { profile_completion } = refreshProfileCompletion(req.user.id);
  res.status(201).json({ ...db.prepare('SELECT * FROM addresses WHERE id=? ').get(info.lastInsertRowid),
    profile_completion });
});
app.put('/api/addresses/:id', auth, async (req, res) => {
  const existing = db.prepare('SELECT * FROM addresses WHERE id=? AND user_id=? ').get(req.params.id, req.user.id);
  if (!existing) return res.status(404).json({ error: 'Adressen finns inte'});
  const b = req.body || {};
  if (b.is_default) db.prepare('UPDATE addresses SET is_default=0 WHERE user_id=? ').run(req.user.id);
  db.prepare('UPDATE addresses SET label=?, street=?, postal_code=?, city=?, notes=?, is_default=? WHERE id=? ')
    .run(b.label ?? existing.label, b.street ?? existing.street, b.postal_code ?? existing.postal_code,
      b.city ?? existing.city, b.notes ?? existing.notes,
      b.is_default !== undefined ? (b.is_default ? 1 : 0) : existing.is_default, existing.id);
  const savedAddr = db.prepare('SELECT * FROM addresses WHERE id=?').get(existing.id);
  const geo = (validCoord(b.lat, 90) !== null && validCoord(b.lng, 180) !== null)
    ? { lat: validCoord(b.lat, 90), lng: validCoord(b.lng, 180), source: 'browser' }
    : await geocodeAddress({ address: savedAddr.street, postal_code: savedAddr.postal_code, city: savedAddr.city });
  if (geo) db.prepare(`UPDATE addresses SET lat=?, lng=?, location_source=?,
      location_updated_at=datetime('now') WHERE id=?`).run(geo.lat, geo.lng, geo.source, existing.id);
  if (savedAddr.is_default && geo) storeUserLocation(req.user.id, geo);
  const { profile_completion } = refreshProfileCompletion(req.user.id);
  res.json({ ...db.prepare('SELECT * FROM addresses WHERE id=? ').get(existing.id), profile_completion });
});
app.delete('/api/addresses/:id', auth, (req, res) => {
  db.prepare('DELETE FROM addresses WHERE id=? AND user_id=? ').run(req.params.id, req.user.id);
  const { profile_completion } = refreshProfileCompletion(req.user.id);
  res.json({ ok: true, profile_completion });
});
app.get('/api/terms', (req, res) => res.json({ version: TERMS_VERSION, text: TERMS_TEXT }));
// Hälsokontroll för Render/hosting (ingen inloggning, ingen känslig data).
app.get('/api/health', (req, res) => {
  try {
    db.prepare('SELECT 1 AS ok').get();
    res.json({ ok: true, database: require('./db').usingPostgres ? 'postgres': 'sqlite'});
  } catch (e) {
    res.status(503).json({ ok: false, error: 'Databasen svarar inte'});
  }
});
app.get('/api/config', (req, res) => {
  res.json({ brand: 'Dclean', completionItems: COMPLETION_ITEMS, pauseReasons: PAUSE_REASONS, photoRooms: PHOTO_ROOMS, photoReminderRooms: PHOTO_REMINDER_ROOMS,
    googleMapsEnabled: Boolean(process.env.GOOGLE_MAPS_API_KEY), stripeEnabled: !!stripe, firebaseEnabled: firebaseEnabled(), swishTestMode: swishTestMode(), bankIdTestMode: bankIdTestMode(), smsProvider: smsProvider(), smsTestMode: smsTestMode(), smsCodeTtlSeconds: smsCodeTtlSeconds(), emailProvider: emailProvider(), emailTestMode: emailTestMode(), emailCodeTtlSeconds: emailCodeTtlSeconds(), voiceProvider: voiceProvider(), voiceTestMode: voiceTestMode(), testAccountsEnabled: testAccountsEnabled(), webrtcEnabled: voiceConfig().webrtc.enabled, turnConfigured: voiceConfig().webrtc.turn_configured, commissionPct: Number(getSetting('commission_pct', 15)),
    recurringDiscounts: RECURRING_DISCOUNTS, recurringLabels: RECURRING_LABELS,
    cancellationFreeHours: CANCELLATION_FREE_HOURS, lateCancellationFeePct: LATE_CANCELLATION_FEE_PCT,
    entryModes: ENTRY_MODES, entryModeShort: ENTRY_MODE_SHORT,
    noAccessWaitMinutes: NO_ACCESS_WAIT_MINUTES, noAccessFeePct: NO_ACCESS_FEE_PCT,
    remoteAdminAfterMinutes: REMOTE_ADMIN_AFTER_MINUTES, delayOptions: DELAY_OPTIONS,
    extraTimeOptions: EXTRA_TIME_OPTIONS,
    suppliesModes: SUPPLIES_MODES, suppliesChoices: SUPPLIES_CHOICES,
    suppliesFeeDefault: SUPPLIES_FEE_DEFAULT, suppliesFeeMax: SUPPLIES_FEE_MAX,
    suppliesChecklists: SUPPLIES_CHECKLISTS, scheduling: schedulingConfig() });
});

// ---------- Bokningar ----------
const bookingSelect =`
  SELECT b.*, s.name AS service_name, s.icon AS service_icon,
    c.name AS customer_name, c.phone AS customer_phone, c.email AS customer_email,
    w.name AS worker_name, w.phone AS worker_phone, w.email AS worker_email, w.rating_avg AS worker_rating,
    w.worker_code, w.photo AS worker_photo, w.id_card_status AS worker_id_card_status,
    p.payout_status AS payment_status, p.payout_date, p.refund_amount,
    (SELECT COUNT(*) FROM complaints cp WHERE cp.booking_id=b.id AND cp.status= 'open') AS open_complaints,
    (SELECT COUNT(*) FROM booking_photos bp WHERE bp.booking_id=b.id AND bp.phase= 'before') AS before_photos,
    (SELECT COUNT(*) FROM booking_photos bp WHERE bp.booking_id=b.id AND bp.phase= 'after') AS after_photos
  FROM bookings b
  JOIN services s ON s.id=b.service_id
  JOIN users c ON c.id=b.customer_id
  LEFT JOIN users w ON w.id=b.worker_id
  LEFT JOIN payments p ON p.id=(SELECT MIN(p2.id) FROM payments p2 WHERE p2.booking_id=b.id)`;

app.post('/api/bookings', auth, requireRole('customer'), requireAdult('boka städning'), requireSmsVerified('boka städning'), requireProfileComplete('boka städning'), async (req, res) => {
  const { date, time, hours, address, notes, postal_code, city, mode,
    paymentMethod, swishNumber } = req.body || {};
  const serviceId = Number(req.body?.serviceId ?? req.body?.service_id);
  const workerId = Number(req.body?.workerId ?? req.body?.worker_id
    ?? req.body?.requested_worker_id) || null;
  if (!Number.isInteger(serviceId) || serviceId <= 0)
    return res.status(400).json({ error: 'Välj en tjänst för bokningen.' });
  // Fototillstånd är ett aktivt val vid bokning: bara true/1 betyder ja.
  // Utan tillstånd får arbetaren inte ladda upp före/efter-bilder.
  const photoConsent = [true, 1, '1', 'true'].includes(req.body?.photoConsent ?? req.body?.photo_consent) ? 1 : 0;
  const custLat = validCoord(req.body?.lat, 90), custLng = validCoord(req.body?.lng, 180);
  const service = db.prepare('SELECT * FROM services WHERE id=? AND active=1').get(serviceId);
  if (!service) return res.status(400).json({ error: 'Ogiltig tjänst'});
  if (!date || !time || !address) return res.status(400).json({ error: 'Datum, tid och adress krävs'});
  if (!isValidDateStr(date) || !isValidTimeStr(time))
    return res.status(400).json({ error: 'Ogiltigt datum eller tid'});
  const bookingPast = pastSlotError(date, time);
  if (bookingPast) return res.status(400).json(bookingPast);
  if (contactViolation(req.user.id, 'booking_notes', notes))
    return res.status(400).json({ error: CONTACT_WARNING });
  const bookingMode = mode === 'manual'? 'manual': 'auto';
  let chosenWorker = null;
  if (bookingMode === 'manual') {
    chosenWorker = workerId ? db.prepare("SELECT * FROM users WHERE id=? AND role= 'worker'AND status= 'approved'AND (phone_verified=1 OR email_verified=1 OR bankid_verified=1) AND COALESCE(id_card_status, 'active')<>'blocked'").get(workerId) : null;
    if (!workerReady(chosenWorker)) return res.status(400).json({ error: 'Välj en godkänd städare med komplett profil'});
  }
  const h = Math.max(0.5, Math.min(12, Number(hours) || 2));
  let calendarCheck = null;
  if (bookingMode === 'manual') {
    calendarCheck = workerAvailabilityForSlot(chosenWorker, date, time, h, null,
      { address, postal_code: postal_code || req.user.postal_code || '',
        city: city || req.user.city || '', lat: custLat, lng: custLng });
    if (!calendarCheck.available)
      return res.status(409).json({ error: calendarCheck.label, code: 'WORKER_UNAVAILABLE',
        availability: calendarCheck });
  }
  // Materialval: kunden väljer städarens egna medel (ev. tillägg) eller
  // att själv tillhandahålla. Manuellt val måste passa städarens profil;
  // vid snabbokning skickas uppdraget bara till städare som erbjuder
  // det valda alternativet, med standardtillägg om städaren tar med eget.
  const suppliesChoice = suppliesChoiceFrom(req.body || {},
    bookingMode === 'manual'&& normalizeSuppliesMode(chosenWorker?.supplies_mode) === 'customer'
      ? 'customer': 'worker');
  if (bookingMode === 'manual'&& !suppliesCompatible(chosenWorker, suppliesChoice))
    return res.status(400).json({ error: suppliesChoice === 'worker'
      ?`${chosenWorker.name} tar inte med egna medel – välj att du tillhandahåller material, eller välj en annan städare.`
      : `${chosenWorker.name} tar med egna medel – välj det alternativet, eller välj en annan städare.`,
      code: 'SUPPLIES_INCOMPATIBLE', worker_supplies: suppliesInfo(chosenWorker) });
  const suppliesFee = suppliesChoice !== 'worker'? 0
    : bookingMode === 'manual'? suppliesInfo(chosenWorker).fee : SUPPLIES_FEE_DEFAULT;
  const suppliesNote = bookingMode === 'manual'? (chosenWorker.supplies_note || '') : '';
  // Manuell bokning: arbetarens timpris. Auto: tjänstens pris.
  // Serviceavgift tas bara på arbetet – materialtillägget går oavkortat
  // till den självständiga städaren.
  const entry = parseEntryInput(req.body || {});
  const entryError = entryValidationError(entry);
  if (entryError) return res.status(400).json({ error: entryError, code: 'ENTRY_INSTRUCTIONS_REQUIRED'});
  if (paymentMethod === 'swish') {
    const payer = swishNumber || req.user.swish_number || req.user.phone;
    if (!isValidSwishNumber(payer))
      return res.status(400).json({ error: 'Ange ett giltigt Swish-nummer (svenskt mobilnummer 07X…)'});
    if (!swishTestMode())
      return res.status(501).json({ error: 'Riktig Swish kräver Swish Handel-avtal med bank – se README.'});
  }
  const rate = bookingMode === 'manual'? effectiveRate(chosenWorker, service) : service.price_per_hour;
  const calc = priceBreakdown(Math.round(rate * h), suppliesFee);
  const { price, commission_pct: pct, commission_amount: commission, worker_amount: workerAmount } = calc;

  const info = db.prepare(`INSERT INTO bookings(customer_id,service_id,date,time,hours,address,notes,price,
      commission_pct,commission_amount,worker_amount,mode,postal_code,city,requested_worker_id,lat,lng,
      photo_consent,photo_consent_at,base_price,supplies_choice,supplies_fee,supplies_note,
      entry_mode,entry_instructions,hourly_rate_snapshot,original_hours)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(req.user.id, serviceId, date, time, h, address, notes || '', price, pct, commission, workerAmount,
      bookingMode, postal_code || req.user.postal_code || '', city || req.user.city || '',
      chosenWorker ? chosenWorker.id : null, custLat, custLng,
      photoConsent, photoConsent ? sqlTime(new Date()) : '', calc.base_price,
      suppliesChoice, suppliesFee, suppliesNote,
      entry.entry_mode, entry.entry_instructions, rate, h);
  const bookingId = info.lastInsertRowid;
  let bookingGeo = (custLat !== null && custLng !== null)
    ? { lat: custLat, lng: custLng, source: 'browser' }
    : await geocodeAddress({ address, postal_code: postal_code || req.user.postal_code || '',
        city: city || req.user.city || '' });
  if (bookingGeo) db.prepare(`UPDATE bookings SET lat=?, lng=?, location_source=?,
      location_updated_at=datetime('now') WHERE id=?`)
    .run(bookingGeo.lat, bookingGeo.lng, bookingGeo.source, bookingId);
  let eligibleWorkers = 0;

  // Betalning hålls  och släpps till arbetaren efter slutfört arbete.
  // Riktig Stripe om nyckel finns, annars tydligt märkt simulering.
  let payment = { status: 'held', method: 'simulated', stripeId: '', clientSecret: null };
  let swishInfo = null;
  if (paymentMethod === 'swish') {
    const payer = swishNumber || req.user.swish_number || req.user.phone;
    if (!isValidSwishNumber(payer))
      return res.status(400).json({ error: 'Ange ett giltigt Swish-nummer (svenskt mobilnummer 07X…)'});
    if (!swishTestMode())
      return res.status(501).json({ error: 'Riktig Swish kräver Swish Handel-avtal med bank – se README.'});
    swishInfo = createSwishPayment(bookingId, price, payer);
    payment = { status: 'held', method: 'swish_test', stripeId: '', clientSecret: null };
    db.prepare('UPDATE users SET swish_number=? WHERE id=? ')
      .run(normalizeSwishNumber(payer), req.user.id);
  } else if (stripe) {
    try {
      const intent = await stripe.paymentIntents.create({
        amount: price * 100, currency: 'sek',
        metadata: { bookingId: String(bookingId) },
        automatic_payment_methods: { enabled: true },
      });
      payment = { status: 'pending_stripe', method: 'stripe', stripeId: intent.id, clientSecret: intent.client_secret };
    } catch (e) {
      return res.status(502).json({ error: 'Stripe-fel: '+ e.message });
    }
  }
  db.prepare(`INSERT INTO payments(booking_id,amount,commission_amount,worker_amount,status,method,stripe_id,payout_status,swish_reference,swish_status,supplies_fee)
    VALUES(?,?,?,?,?,?,?, 'held',?,?,?)`)
    .run(bookingId, price, commission, workerAmount, payment.status, payment.method, payment.stripeId,
      swishInfo ? swishInfo.reference : '', swishInfo ? swishInfo.status : '', suppliesFee);

  if (bookingMode === 'manual') {
    // Endast den valda städaren får förfrågan – som riktigt erbjudande
    // (popup + notis + mejl + synlig i Lediga uppdrag och Mina uppdrag).
    await dispatchManualOffer(bookingId, chosenWorker.id);
  } else {
    // Snabbokning: erbjudande (popup/notis + e-post) till ALLA behöriga
    // arbetare nära adressen som är lediga tiden – kalender, material och
    // restid per adress bedöms. Första accept vinner.
    const offers = await dispatchJobOffers(bookingId, { reason: 'quick_booking' });
    eligibleWorkers = offers.length;
    if (!eligibleWorkers) notifyAdmins('Bokning utan städare – agera',
      `Bokning #${bookingId} ${date} kl ${time} nådde ingen behörig arbetare ` +
      '(godkännande/profil/tillgänglighet/kalender/material). Tilldela manuellt i Planering.');
  }
  const booking = decorateBooking(db.prepare(bookingSelect +'WHERE b.id=? ').get(bookingId), req.user);
  res.status(201).json({ booking, price_breakdown: calc,
    eligible_workers: bookingMode === 'auto'? eligibleWorkers : 1,
    calendar_warning: bookingMode === 'auto'&& eligibleWorkers === 0
      ? 'Ingen behörig städare kunde nås just nu (godkännande, komplett profil, tillgänglighet, kalender eller material). Bokningen ligger kvar, admin har fått besked och den syns för städare som blir behöriga/lediga.'
      : '', payment: { method: payment.method, clientSecret: payment.clientSecret,
    simulated: payment.method !== 'stripe', status: 'held',
    swish: swishInfo ? { reference: swishInfo.reference, payer_masked: swishInfo.payer_masked, message: swishInfo.message, test_mode: true } : null } });
});

app.get('/api/bookings', auth, (req, res) => {
  processDueConfirmations();
  let rows;
  if (req.user.role === 'admin') {
    const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 1000));
    rows = db.prepare(bookingSelect + 'ORDER BY b.date DESC, b.time DESC, b.id DESC LIMIT ?').all(limit);
  } else if (req.user.role === 'customer') {
    rows = db.prepare(bookingSelect +
      'WHERE b.customer_id=? ORDER BY b.date, b.time, b.id').all(req.user.id);
  } else {
    // Arbetarens egna uppdrag + personliga förfrågningar (manuell bokning
    // som väntar på accept) + uppdrag hen skippade (Avbokade/skip).
    // Tidigare syntes manuella förfrågningar inte alls här.
    rows = db.prepare(bookingSelect + `WHERE b.worker_id=?
      OR (b.status='pending' AND b.worker_id IS NULL AND b.requested_worker_id=?)
      OR EXISTS (SELECT 1 FROM booking_skips sk
        WHERE sk.booking_id=b.id AND sk.worker_id=?)
      ORDER BY b.date, b.time, b.id`).all(req.user.id, req.user.id, req.user.id);
    const skippedIds = new Set(db.prepare(
      'SELECT DISTINCT booking_id FROM booking_skips WHERE worker_id=?')
      .all(req.user.id).map(r => r.booking_id));
    rows.forEach(r => { r.skipped_by_me = skippedIds.has(r.id) && r.worker_id !== req.user.id; });
  }
  const decorated = decorateBookings(rows, req.user);
  if (req.user.role !== 'admin') {
    // Kommande först (närmast först), sedan Klara/Gjorda och Avbokade
    // med senaste datum först – samma ordning som profilsektionerna.
    const groupOrder = { upcoming: 0, completed: 1, cancelled: 2 };
    decorated.sort((a, b) => {
      const g = groupOrder[a.viewer_group] - groupOrder[b.viewer_group];
      if (g) return g;
      const cmp = `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`);
      return a.viewer_group === 'upcoming' ? cmp : -cmp;
    });
  }
  res.json(decorated);
});

// Lediga uppdrag för arbetare. Personliga förfrågningar och skickade
// erbjudanden syns alltid (med skäl om något blockerar accept) – aldrig
// en tyst tom lista. Snabbokningar utan erbjudande syns för behöriga.
app.get('/api/worker/eligibility', auth, requireRole('worker'), (req, res) => {
  res.json({ eligibility: workerEligibility(req.user),
    available: Boolean(req.user.available), status: req.user.status });
});
app.get('/api/bookings/available', auth, requireRole('worker'), (req, res) => {
  expireStaleOffers();
  const ready = workerReady(req.user);
  const rows = db.prepare(bookingSelect +`WHERE b.status= 'pending'AND b.worker_id IS NULL
    AND (b.mode= 'auto'OR b.requested_worker_id=?) ORDER BY b.id DESC`).all(req.user.id)
    .map(b => {
      const offer = db.prepare(`SELECT * FROM booking_offers WHERE booking_id=? AND worker_id=?
        ORDER BY round DESC, id DESC LIMIT 1`).get(b.id, req.user.id);
      const manualForMe = b.mode === 'manual' && b.requested_worker_id === req.user.id;
      const hasOffer = offer && ['sent', 'seen'].includes(offer.status);
      const eligibility = workerEligibility(req.user, b);
      return { b, offer, manualForMe, hasOffer, eligibility };
    })
    .filter(x => x.manualForMe || x.hasOffer ||
      (ready && suppliesCompatible(req.user, normalizeSuppliesChoice(x.b.supplies_choice)) &&
        workerAvailabilityForSlot(req.user, x.b.date, x.b.time, x.b.hours, x.b.id, x.b).available))
    .map(x => {
      const r = x.b;
      const d = distanceBetween(req.user, r); r.distance_km = d.km; r.distance_source = d.source;
      r.travel_plan = travelAssessment(req.user, r.date, r.time, r.hours, r.id, r);
      r.priority_score = r.travel_plan.priority_score;
      r.manual_request = Boolean(x.manualForMe);
      r.can_accept = x.eligibility.can_receive_offers;
      r.eligibility_reasons = x.eligibility.reasons;
      r.offer = x.offer ? { id: x.offer.id, status: x.offer.status, round: x.offer.round,
        distance_km: x.offer.distance_km, expires_at: x.offer.expires_at,
        email_status: x.offer.email_status, priority_score: x.offer.priority_score,
        travel_plan: r.travel_plan } : null;
      return r;
    });
  rows.sort((a, b) => Number(b.manual_request) - Number(a.manual_request)
    || Number(a.travel_plan.tight) - Number(b.travel_plan.tight)
    || b.priority_score - a.priority_score
    || (a.distance_km ?? 9999) - (b.distance_km ?? 9999));
  res.json(decorateBookings(rows, req.user));
});

// Första arbetaren som accepterar vinner – atomärt i databasen.
app.post('/api/bookings/:id/accept', auth, requireRole('worker'), requireAdult('ta städuppdrag'), requireSmsVerified('ta städuppdrag'), requireProfileComplete('ta städuppdrag'), (req, res) => {
  if (req.user.status !== 'approved') return res.status(403).json({ error: 'Ditt konto är inte godkänt av admin ännu'});
  if (req.user.id_card_status === 'blocked')
    return res.status(403).json({ error: 'Ditt Dclean-ID är spärrat av admin – kontakta Dclean.', code: 'ID_CARD_BLOCKED'});
  const pending = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!pending || pending.status !== 'pending'|| pending.worker_id)
    return res.status(409).json({ error: 'Uppdraget är redan taget av en annan arbetare'});
  if (pending.mode === 'manual'&& pending.requested_worker_id !== req.user.id)
    return res.status(403).json({ error: 'Detta uppdrag är riktat till en annan städare'});
  const skippedByMe = db.prepare(`SELECT id FROM booking_skips WHERE booking_id=? AND worker_id=?
    ORDER BY id DESC LIMIT 1`).get(pending.id, req.user.id);
  if (skippedByMe && pending.mode === 'auto')
    return res.status(409).json({ error: 'Du har skippat detta uppdrag – det går nu till andra arbetare.',
      code: 'JOB_SKIPPED_BY_YOU' });
  const acceptCheck = workerAvailabilityForSlot(req.user, pending.date, pending.time,
    pending.hours, pending.id, pending);
  if (!acceptCheck.available)
    return res.status(409).json({ error: acceptCheck.label, code: 'WORKER_UNAVAILABLE',
      availability: acceptCheck, travel_plan: acceptCheck.travel_plan });
  const travelConfirmed = [true, 1, '1', 'true', 'yes'].includes(
    req.body?.travel_confirmed ?? req.body?.confirm_travel ?? req.body?.can_make_it);
  if (acceptCheck.requires_travel_confirmation && !travelConfirmed)
    return res.status(409).json({
      error: acceptCheck.travel_plan.question,
      code: 'TRAVEL_CONFIRMATION_REQUIRED',
      availability: acceptCheck, travel_plan: acceptCheck.travel_plan });
  if (pending && !suppliesCompatible(req.user, normalizeSuppliesChoice(pending.supplies_choice)))
    return res.status(409).json({ error: 'Uppdragets materialval passar inte din profil (egna medel/kundens). Uppdatera materialvalet i profilen om du vill ta sådana uppdrag.',
      code: 'SUPPLIES_INCOMPATIBLE', worker_supplies: suppliesInfo(req.user) });
  const result = db.prepare(`UPDATE bookings SET worker_id=?, status= 'accepted', accepted_at=datetime('now')
    WHERE id=? AND status= 'pending'AND worker_id IS NULL
    AND (mode= 'auto'OR requested_worker_id=?)`).run(req.user.id, req.params.id, req.user.id);
  if (result.changes === 0) return res.status(409).json({ error: 'Uppdraget är redan taget av en annan arbetare'});
  const booking = decorateBooking(db.prepare(bookingSelect +'WHERE b.id=? ').get(req.params.id), req.user);
  recordEvent(booking.id, req.user.id, 'accepted',
    `${req.user.name} accepterade uppdraget` +
    (acceptCheck.requires_travel_confirmation
      ? ' och bekräftade uttryckligen "Jag hinner – acceptera" trots tight restid' : ''));
  markOffersTaken(booking.id, req.user.id);
  notify(booking.customer_id, 'Din städning är accepterad!',
`${req.user.name} kommer ${booking.date} kl ${booking.time}. Du kan följa uppdraget live i appen.`+
`Material: ${booking.supplies.label}. Insläpp: ${booking.entry.short_label}.`+
    (booking.entry.mode === 'keybox'? 'Städaren ser nu dina nyckel-/kodinstruktioner i bokningen.': '') +
    (booking.entry.mode === 'remote'? 'Städaren checkar in med position och foto och du godkänner insläppet i appen.': '') +
`Gå igenom förberedelse-checklistan i bokningen före städningen`+
`(${booking.supplies.checklist_done_count}/${booking.supplies.checklist_total} klara).`);
  emitLive(booking.id);
  res.json({ booking });
});


// Skip av accepterat uppdrag: >24h gratis, 24-2h varning +
// pålitlighetspoäng, <2h bara admin/SOS. Uppdraget öppnas igen för
// andra närliggande arbetare; kund och admin notifieras. Admin kan
// alltid släppa/omfördela (även <2h, men inte pågående städning).
app.post('/api/bookings/:id/skip', auth, requireRole('worker', 'admin'), async (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=?').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte' });
  const isAdmin = req.user.role === 'admin';
  if (!isAdmin && booking.worker_id !== req.user.id)
    return res.status(403).json({ error: 'Detta är inte ditt uppdrag' });
  if (booking.status !== 'accepted' || !booking.worker_id)
    return res.status(409).json({ error: 'Bara ett accepterat uppdrag kan skippas/släppas' });
  if (booking.started_at || booking.live_phase === 'in_progress')
    return res.status(409).json({ error: 'Städningen har startat – kontakta admin direkt eller använd SOS vid akut fara.',
      code: 'JOB_ALREADY_STARTED' });
  const info = skipWindowFor(booking);
  if (!isAdmin && (booking.checkin_at || booking.live_phase === 'arrived'))
    return res.status(409).json({ error: 'Du är redan på plats – kontakta admin direkt i stället för att skippa.',
      code: 'SKIP_TOO_LATE', skip: info });
  const sick = !isAdmin && (req.body?.sick === true || req.body?.reason_category === 'sick');
  if (!isAdmin && info.skip_window === 'admin_only' && !sick)
    return res.status(409).json({
      error: 'Mindre än 2 timmar till start: uppdraget kan inte skippas i appen. Är du sjuk, använd "Jag är sjuk" så hittar vi ersättare och varnar admin. Annars kontakta admin, eller SOS vid akut fara.',
      code: 'SKIP_TOO_LATE', skip: info });
  const skipWindow = isAdmin ? 'admin' : sick && info.skip_window === 'admin_only' ? 'late' : info.skip_window;
  const penalty = skipWindow === 'late' ? info.penalty_points : 0;
  const reason = String(req.body?.reason || '').trim().slice(0, 300);
  if (reason && contactViolation(req.user.id, 'skip_reason', reason, booking.id))
    return res.status(400).json({ error: CONTACT_WARNING });
  const previousWorkerId = booking.worker_id;
  const previousWorker = db.prepare('SELECT * FROM users WHERE id=?').get(previousWorkerId);
  db.prepare(`INSERT INTO booking_skips(booking_id,worker_id,skipped_by,skipped_by_role,skip_window,hours_before,penalty_points,reason)
    VALUES(?,?,?,?,?,?,?,?)`)
    .run(booking.id, previousWorkerId, req.user.id, req.user.role, skipWindow,
      info.hours_before, penalty, reason);
  db.prepare(`UPDATE users SET skip_count=COALESCE(skip_count,0)+1,
      late_skip_count=COALESCE(late_skip_count,0)+?,
      reliability_penalty_points=COALESCE(reliability_penalty_points,0)+?
    WHERE id=?`).run(skipWindow === 'late' ? 1 : 0, penalty, previousWorkerId);
  const offers = await releaseBookingToPool(booking,
    { actor: isAdmin ? req.user : previousWorker, skipWindow, reason });
  if (!isAdmin && (skipWindow === 'late' || sick)) {
    notifyAdmins(sick ? 'AKUT: arbetare sjuk – ersättare söks' : 'Sen skip – ersättare söks',
      `${previousWorker?.name || 'Arbetaren'} ${sick ? 'är sjuk och kan inte ta' : 'skippade sent'} uppdraget ` +
      `${booking.date} kl ${booking.time} på ${exactAddressText(booking)}. ` +
      `Erbjudande har skickats till ${offers.length} närliggande arbetare. ` +
      (offers.length ? 'Första accept vinner.' : 'INGEN ersättare hittades ännu – kontakta kunden!'));
  }
  if (skipWindow === 'late') {
    notify(previousWorkerId, 'Varning: sen skip av uppdrag',
      `Du skippade uppdraget ${booking.date} kl ${booking.time} mindre än 24 timmar före start. ` +
      `Det ger ${penalty} pålitlighetspoäng och kan påverka din synlighet. Uppdraget har öppnats för andra arbetare.`);
  } else if (!isAdmin) {
    notify(previousWorkerId, 'Uppdrag skippades utan påföljd',
      `Uppdraget ${booking.date} kl ${booking.time} har öppnats för andra arbetare. Ingen påföljd eftersom det var mer än 24 timmar till start.`);
  } else if (previousWorkerId) {
    notify(previousWorkerId, 'Uppdrag omplanerat av admin',
      `Bokningen ${booking.date} kl ${booking.time} har släppts av admin och skickats till andra arbetare.`);
  }
  if (isAdmin) auditAdmin(req, 'booking.release', { targetType: 'booking', targetId: booking.id,
    targetUserId: previousWorkerId,
    details: { skip_window: skipWindow, window: skipWindow, hours_before: info.hours_before, offers_sent: offers.length, reason } });
  const updated = decorateBooking(db.prepare(bookingSelect + 'WHERE b.id=?').get(booking.id),
    isAdmin ? req.user : { id: booking.customer_id, role: 'customer' });
  res.json({ ok: true, skip_window: skipWindow, window: skipWindow,
    sick: Boolean(sick), replacement_search: true,
    hours_before: info.hours_before,
    penalty_points: penalty, warning: skipWindow === 'late',
    offers_sent: offers.length, offers, booking: updated });
});
// Admin släpper/omfördelar när som helst (samma flöde som skip).
app.post('/api/admin/bookings/:id/release', auth, requireRole('admin'), async (req, res) => {
  req.url = `/api/bookings/${req.params.id}/skip`;
  // Kör samma handler-logik via intern omdirigering är bräcklig; gör det direkt:
  const booking = db.prepare('SELECT * FROM bookings WHERE id=?').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte' });
  if (booking.status !== 'accepted' || !booking.worker_id)
    return res.status(409).json({ error: 'Bara ett accepterat uppdrag kan släppas' });
  if (booking.started_at)
    return res.status(409).json({ error: 'Städningen har startat – hantera via live-uppdraget/SOS.' });
  const info = skipWindowFor(booking);
  const reason = String(req.body?.reason || '').trim().slice(0, 300);
  const previousWorkerId = booking.worker_id;
  db.prepare(`INSERT INTO booking_skips(booking_id,worker_id,skipped_by,skipped_by_role,skip_window,hours_before,penalty_points,reason)
    VALUES(?,?,?,?, 'admin',?,0,?)`)
    .run(booking.id, previousWorkerId, req.user.id, 'admin', info.hours_before, reason);
  db.prepare('UPDATE users SET skip_count=COALESCE(skip_count,0)+1 WHERE id=?').run(previousWorkerId);
  const offers = await releaseBookingToPool(booking, { actor: req.user, skipWindow: 'admin', reason });
  notify(previousWorkerId, 'Uppdrag omplanerat av admin',
    `Bokningen ${booking.date} kl ${booking.time} har släppts av admin och skickats till andra arbetare.`);
  auditAdmin(req, 'booking.release', { targetType: 'booking', targetId: booking.id,
    targetUserId: previousWorkerId,
    details: { skip_window: 'admin', window: 'admin', hours_before: info.hours_before, offers_sent: offers.length, reason } });
  res.json({ ok: true, skip_window: 'admin', window: 'admin', offers_sent: offers.length, offers,
    booking: decorateBooking(db.prepare(bookingSelect + 'WHERE b.id=?').get(booking.id), req.user) });
});
// Mina erbjudanden (snabbokning). Att öppna/läsa reserverar ingenting.
app.get('/api/worker/offers', auth, requireRole('worker'), (req, res) => {
  expireStaleOffers();
  const rows = db.prepare(`SELECT o.*, b.date, b.time, b.hours, b.address, b.city, b.postal_code,
      b.lat, b.lng, b.worker_amount, b.price, b.commission_amount, b.supplies_fee,
      b.status AS booking_status, b.mode, b.supplies_choice,
      s.name AS service_name
    FROM booking_offers o JOIN bookings b ON b.id=o.booking_id
    JOIN services s ON s.id=b.service_id
    WHERE o.worker_id=? ORDER BY o.id DESC LIMIT 100`).all(req.user.id);
  res.json({ offers: rows.map(o => ({ id: o.id, booking_id: o.booking_id, round: o.round,
    status: o.status, distance_km: o.distance_km, email_status: o.email_status,
    expires_at: o.expires_at, sent_at: o.sent_at, seen_at: o.seen_at,
    service_name: o.service_name, date: o.date, time: o.time, hours: o.hours,
    area: [o.city, o.postal_code].filter(Boolean).join(' '),
    address: o.address || '', exact_address: exactAddressText(o),
    city: o.city || '', postal_code: o.postal_code || '',
    priority_score: o.priority_score || 0, response: o.response || '',
    travel_plan: travelAssessment(req.user, o.date, o.time, o.hours, o.booking_id, o),
    worker_amount: o.worker_amount, pay_breakdown: offerPayBreakdown(o),
    booking_status: o.booking_status,
    supplies_choice: normalizeSuppliesChoice(o.supplies_choice),
    reserves_nothing: true })) });
});
app.post('/api/worker/offers/:id/seen', auth, requireRole('worker'), (req, res) => {
  expireStaleOffers();
  const offer = db.prepare('SELECT * FROM booking_offers WHERE id=? AND worker_id=?')
    .get(req.params.id, req.user.id);
  if (!offer) return res.status(404).json({ error: 'Erbjudandet finns inte' });
  if (offer.status === 'sent')
    db.prepare(`UPDATE booking_offers SET status='seen', seen_at=datetime('now') WHERE id=?`)
      .run(offer.id);
  const fresh = db.prepare('SELECT * FROM booking_offers WHERE id=?').get(offer.id);
  res.json({ ok: true, offer: { id: fresh.id, booking_id: fresh.booking_id,
    status: fresh.status, seen_at: fresh.seen_at, expires_at: fresh.expires_at },
    reserves_nothing: true,
    message: 'Att läsa erbjudandet reserverar ingenting – först att acceptera får uppdraget.' });
});
// Nej/skippa ett erbjudande (t.ex. hinner inte till nästa adress):
// ingen påföljd, erbjudandet dras tillbaka för denna arbetare och
// närmare/ledigare arbetare prioriteras. Manuell förfrågan öppnas då
// som snabbokning till andra arbetare.
async function declineOfferForWorker(worker, booking, reason = '') {
  const offer = db.prepare(`SELECT * FROM booking_offers
    WHERE booking_id=? AND worker_id=? ORDER BY round DESC, id DESC LIMIT 1`)
    .get(booking.id, worker.id);
  if (offer && ['sent', 'seen'].includes(offer.status)) {
    // 'withdrawn' + response används för kompatibilitet med äldre DB-check.
    db.prepare(`UPDATE booking_offers SET status='withdrawn', response='declined',
        decline_reason=?, responded_at=datetime('now') WHERE id=?`)
      .run(reason, offer.id);
  }
  recordEvent(booking.id, worker.id, 'offer_declined',
    `${worker.name} svarade Nej/skippa på erbjudandet${reason ? ': ' + reason : ''} – ingen påföljd, uppdraget prioriteras till närmare/ledigare arbetare`);
  let offers = [];
  if (booking.mode === 'manual' && booking.requested_worker_id === worker.id
      && booking.status === 'pending' && !booking.worker_id) {
    db.prepare(`UPDATE bookings SET mode='auto', requested_worker_id=NULL WHERE id=?`)
      .run(booking.id);
    notify(booking.customer_id, 'Städaren kunde inte – vi skickar till fler',
      `Städningen ${booking.date} kl ${booking.time} på ${exactAddressText(booking)} har skickats till andra närliggande städare. Du behöver inte göra något.`);
    offers = await dispatchJobOffers(booking.id,
      { excludeWorkerIds: [worker.id], reason: 'manual_declined' });
  }
  return { offer_id: offer?.id || null, offers };
}
app.post('/api/worker/offers/:id/decline', auth, requireRole('worker'), async (req, res) => {
  const offer = db.prepare('SELECT * FROM booking_offers WHERE id=? AND worker_id=?')
    .get(req.params.id, req.user.id);
  if (!offer) return res.status(404).json({ error: 'Erbjudandet finns inte' });
  const booking = db.prepare('SELECT * FROM bookings WHERE id=?').get(offer.booking_id);
  if (!booking || booking.status !== 'pending' || booking.worker_id)
    return res.status(409).json({ error: 'Uppdraget är redan taget eller avslutat' });
  const reason = String(req.body?.reason || 'Hinner inte till nästa adress').trim().slice(0, 300);
  const result = await declineOfferForWorker(req.user, booking, reason);
  res.json({ ok: true, declined: true, penalty: false, ...result,
    message: 'Du skippade erbjudandet utan påföljd. Uppdraget går vidare till närmare/ledigare arbetare.' });
});
app.post('/api/bookings/:id/decline-offer', auth, requireRole('worker'), async (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=?').get(req.params.id);
  if (!booking || booking.status !== 'pending' || booking.worker_id)
    return res.status(409).json({ error: 'Uppdraget är redan taget eller avslutat' });
  if (booking.mode === 'manual' && booking.requested_worker_id !== req.user.id)
    return res.status(403).json({ error: 'Detta uppdrag är riktat till en annan städare' });
  const reason = String(req.body?.reason || 'Hinner inte till nästa adress').trim().slice(0, 300);
  const result = await declineOfferForWorker(req.user, booking, reason);
  res.json({ ok: true, declined: true, penalty: false, ...result,
    message: 'Du skippade erbjudandet utan påföljd. Uppdraget går vidare till närmare/ledigare arbetare.' });
});
// Arbetarens schema dag/vecka/månad.
app.get('/api/worker/schedule', auth, requireRole('worker'), (req, res) => {
  res.json(workerSchedulePayload(req.user,
    { view: ['day', 'week', 'month'].includes(req.query.view) ? req.query.view : 'week',
      date: req.query.date }));
});
// Smart dagsplanering: dagens rutt i ordning, luckor och närliggande
// lediga uppdrag som passar i luckorna (ett tryck för att öppna).
app.get('/api/worker/day-plan', auth, requireRole('worker'), (req, res) => {
  const date = isValidDateStr(req.query.date) ? req.query.date : todayStr();
  const sched = workerSchedulePayload(req.user, { view: 'day', date });
  const day = sched.days[0] || { jobs: [], gaps: [], earnings: 0, job_count: 0 };
  const open = db.prepare(bookingSelect + `WHERE b.status='pending' AND b.worker_id IS NULL
      AND b.date=? AND (b.mode='auto' OR b.requested_worker_id=?) ORDER BY b.time, b.id`)
    .all(date, req.user.id)
    .filter(b => suppliesCompatible(req.user, normalizeSuppliesChoice(b.supplies_choice))
      && workerAvailabilityForSlot(req.user, b.date, b.time, b.hours, b.id, b).available)
    .map(b => {
      const plan = travelAssessment(req.user, b.date, b.time, b.hours, b.id, b);
      const bm = bookingMinutes(b);
      const gap = (day.gaps || []).find(g => bm
        && timeToMinutes(g.start) <= bm.start && bm.end <= timeToMinutes(g.end)) || null;
      const d = distanceBetween(req.user, b);
      return { id: b.id, date: b.date, time: b.time, hours: Number(b.hours) || 0,
        end_time: bm ? minutesToTime(bm.end) : '', service_name: b.service_name || '',
        customer_name: b.customer_name || '', exact_address: exactAddressText(b),
        city: b.city || '', postal_code: b.postal_code || '',
        distance_km: d.km, worker_amount: Number(b.worker_amount) || 0,
        pay_breakdown: offerPayBreakdown(b), travel_plan: plan,
        fits_gap: gap ? { start: gap.start, end: gap.end, minutes: gap.minutes } : null,
        accept_label: 'Jag hinner – acceptera', decline_label: 'För tight – skicka vidare' };
    })
    .sort((a, b) => Number(b.fits_gap ? 1 : 0) - Number(a.fits_gap ? 1 : 0)
      || Number(a.travel_plan.tight) - Number(b.travel_plan.tight)
      || (a.distance_km ?? 9999) - (b.distance_km ?? 9999));
  res.json({ date, jobs: day.jobs, gaps: (day.gaps || []).filter(g => g.minutes >= 30),
    earnings: day.earnings, job_count: day.job_count,
    window_start: day.window_start || '', window_end: day.window_end || '',
    travel_buffer_minutes: sched.travel_buffer_minutes,
    suggested_jobs: open });
});
// Inkomstmål per månad: sätt mål, se framsteg (klart + accepterat).
function incomeGoalPayload(worker, monthParam = '') {
  const month = /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : todayStr().slice(0, 7);
  const rows = db.prepare(`SELECT status, worker_amount FROM bookings
    WHERE worker_id=? AND substr(date,1,7)=?
      AND status IN ('accepted','in_progress','completed','reviewed')`).all(worker.id, month);
  const net = (r) => Math.round((Number(r.worker_amount) || 0) * 0.68); // efter 32 % skatt
  const done = rows.filter(r => ['completed', 'reviewed'].includes(r.status))
    .reduce((s2, r) => s2 + net(r), 0);
  const booked = rows.filter(r => ['accepted', 'in_progress'].includes(r.status))
    .reduce((s2, r) => s2 + net(r), 0);
  const goal = Number(worker.monthly_income_goal) || 0;
  const total = done + booked;
  const avg = rows.length ? Math.round(total / rows.length) : 0;
  return { month, goal, earned_done: done, booked_upcoming: booked, total_planned: total,
    remaining: goal ? Math.max(0, goal - total) : 0,
    progress_pct: goal ? Math.min(100, Math.round(total / goal * 100)) : 0,
    jobs_count: rows.length, avg_per_job: avg,
    jobs_needed: goal && avg && total < goal ? Math.ceil((goal - total) / avg) : 0 };
}
app.get('/api/worker/income-goal', auth, requireRole('worker'), (req, res) => {
  res.json(incomeGoalPayload(req.user, req.query.month));
});
app.put('/api/worker/income-goal', auth, requireRole('worker'), (req, res) => {
  const goal = Math.round(Number(req.body?.goal));
  if (!Number.isFinite(goal) || goal < 0 || goal > 200000)
    return res.status(400).json({ error: 'Ange ett inkomstmål mellan 0 och 200 000 kr' });
  db.prepare('UPDATE users SET monthly_income_goal=? WHERE id=?').run(goal, req.user.id);
  const fresh = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
  res.json({ ok: true, ...incomeGoalPayload(fresh) });
});
// Admin problemcenter: bara det som kräver åtgärd. LEFT JOIN + COALESCE:
// borttagna/anonymiserade användare eller saknad bokning får aldrig göra
// hela sidan tom eller krascha klienten; fälten får alltid säkra defaults.
app.get('/api/admin/problem-center', auth, requireRole('admin'), (req, res) => {
  const complaints = db.prepare(`SELECT cp.id, cp.booking_id,
      COALESCE(cp.description, '') AS description, cp.created_at,
      b.date, b.time, COALESCE(b.address, '') AS address, COALESCE(b.city, '') AS city,
      COALESCE(c.name, 'Kund saknas') AS customer_name,
      COALESCE(w.name, '') AS worker_name
    FROM complaints cp LEFT JOIN bookings b ON b.id=cp.booking_id
    LEFT JOIN users c ON c.id=cp.customer_id LEFT JOIN users w ON w.id=cp.worker_id
    WHERE cp.status='open' ORDER BY cp.id DESC LIMIT 50`).all();
  const sos = db.prepare(`SELECT s.id, s.booking_id, COALESCE(s.note, '') AS note,
      s.created_at, b.date, b.time,
      COALESCE(b.address, '') AS address, COALESCE(b.city, '') AS city,
      COALESCE(w.name, 'Arbetare saknas') AS worker_name
    FROM sos_alerts s LEFT JOIN bookings b ON b.id=s.booking_id
    LEFT JOIN users w ON w.id=s.worker_id
    WHERE s.status='open' ORDER BY s.id DESC LIMIT 50`).all();
  const lateSkips = db.prepare(`SELECT sk.id, sk.booking_id, sk.skip_window, sk.hours_before,
      sk.penalty_points, COALESCE(sk.reason, '') AS reason, sk.created_at,
      b.date, b.time, COALESCE(b.address, '') AS address, COALESCE(b.city, '') AS city,
      b.status AS booking_status, b.worker_id,
      COALESCE(w.name, 'Arbetare saknas') AS worker_name
    FROM booking_skips sk LEFT JOIN bookings b ON b.id=sk.booking_id
    LEFT JOIN users w ON w.id=sk.worker_id
    WHERE sk.skip_window='late' ORDER BY sk.id DESC LIMIT 50`).all();
  expireStaleOffers();
  // Otilldelad = nära i tid ELLER utan väntande erbjudanden (aldrig osynlig).
  const unassigned = db.prepare(bookingSelect + `WHERE b.status='pending' AND b.worker_id IS NULL
      AND (b.date<=? OR NOT EXISTS (SELECT 1 FROM booking_offers bo
        WHERE bo.booking_id=b.id AND bo.status IN ('sent','seen')))
      ORDER BY b.date, b.time LIMIT 50`).all(addDays(todayStr(), 2))
    .map(b => decorateBooking(b, req.user));
  res.json({ counts: { complaints: complaints.length, sos: sos.length,
      late_skips: lateSkips.length, unassigned: unassigned.length,
      total: complaints.length + sos.length + lateSkips.length + unassigned.length },
    complaints, sos, late_skips: withSkipWindowAlias(lateSkips), unassigned });
});
// Admin: erbjudanden skickade/accepterade, skip och e-postkö.
app.get('/api/admin/scheduling', auth, requireRole('admin'), (req, res) => {
  expireStaleOffers();
  const offers = db.prepare(`SELECT o.*, COALESCE(w.name, 'Arbetare saknas') AS worker_name, b.date, b.time, b.hours,
      b.address, b.city, b.postal_code, b.worker_amount, b.status AS booking_status,
      COALESCE(s.name, 'Städning') AS service_name
    FROM booking_offers o LEFT JOIN users w ON w.id=o.worker_id
    LEFT JOIN bookings b ON b.id=o.booking_id LEFT JOIN services s ON s.id=b.service_id
    ORDER BY o.id DESC LIMIT 200`).all();
  const skips = db.prepare(`SELECT sk.*, COALESCE(w.name, 'Arbetare saknas') AS worker_name, b.date, b.time,
      b.status AS booking_status
    FROM booking_skips sk LEFT JOIN users w ON w.id=sk.worker_id
    LEFT JOIN bookings b ON b.id=sk.booking_id ORDER BY sk.id DESC LIMIT 100`).all();
  const outbox = db.prepare(`SELECT id,user_id,booking_id,kind,to_email,subject,body,status,
      provider,error,attempts,created_at,sent_at FROM email_outbox
    ORDER BY id DESC LIMIT 100`).all();
  const countBy = (rows, key) => (Array.isArray(rows) ? rows : []).reduce((acc, r) => {
    const k = r?.[key] || 'unknown'; acc[k] = (acc[k] || 0) + 1; return acc; }, {});
  res.json({ config: schedulingConfig(),
    counts: { offers: countBy(offers, 'status'), skips: countBy(skips, 'skip_window'),
      email: countBy(outbox, 'status') },
    offers, skips: withSkipWindowAlias(skips), email_outbox: outbox });
});
app.post('/api/admin/offers/expire', auth, requireRole('admin'), (req, res) => {
  const simulate = req.body?.simulate_now;
  const now = simulate && process.env.DCLEAN_ALLOW_TIME_SIMULATION === '1'
    ? new Date(simulate) : new Date();
  if (Number.isNaN(now.getTime())) return res.status(400).json({ error: 'Ogiltig tid' });
  res.json({ ok: true, expired: expireStaleOffers(now) });
});
app.post('/api/admin/email-outbox/process', auth, requireRole('admin'), async (req, res) => {
  const queued = db.prepare(`SELECT * FROM email_outbox
    WHERE status IN ('queued','failed') ORDER BY id LIMIT 50`).all();
  let sent = 0, test = 0, failed = 0;
  for (const row of queued) {
    if (!isValidEmail(row.to_email)) {
      db.prepare(`UPDATE email_outbox SET status='skipped', error='Ingen giltig e-postadress' WHERE id=?`)
        .run(row.id); continue;
    }
    try {
      const result = await sendEmailMessage({ to: row.to_email, subject: row.subject, text: row.body });
      const status = result.test_mode ? 'test' : 'sent';
      db.prepare(`UPDATE email_outbox SET status=?, provider=?, error='', attempts=attempts+1,
          sent_at=datetime('now') WHERE id=?`).run(status, result.provider, row.id);
      db.prepare(`UPDATE booking_offers SET email_status=? WHERE booking_id=? AND worker_id=?`)
        .run(status, row.booking_id, row.user_id);
      if (status === 'test') test++; else sent++;
    } catch (e) {
      db.prepare(`UPDATE email_outbox SET status='failed', provider=?, error=?, attempts=attempts+1
        WHERE id=?`).run(emailProvider(), String(e.message || e).slice(0, 300), row.id);
      failed++;
    }
  }
  res.json({ ok: true, processed: queued.length, sent, test, failed });
});

// Kundens förberedelse-checklista före städningen (material m.m.).
// Kunden bockar av punkterna i bokningen; städaren och admin ser status.
app.put('/api/bookings/:id/supplies-checklist', auth, requireRole('customer'), (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
  if (booking.customer_id !== req.user.id)
    return res.status(403).json({ error: 'Detta är inte din bokning'});
  if (!['pending', 'accepted'].includes(booking.status))
    return res.status(409).json({ error: 'Checklistan kan bara ändras före städningen startar'});
  const validKeys = new Set((SUPPLIES_CHECKLISTS[normalizeSuppliesChoice(booking.supplies_choice)] || [])
    .map(i => i.key));
  const requested = Array.isArray(req.body?.items) ? req.body.items
    : Array.isArray(req.body?.done) ? req.body.done : null;
  if (!requested) return res.status(400).json({ error: 'Skicka items: [nycklar för klara punkter]'});
  const done = [...new Set(requested.map(String).filter(k => validKeys.has(k)))];
  const wasComplete = suppliesPayload(booking).checklist_complete;
  db.prepare('UPDATE bookings SET supplies_checklist_done=? WHERE id=? ')
    .run(JSON.stringify(done), booking.id);
  const updated = decorateBooking(db.prepare(bookingSelect +'WHERE b.id=? ').get(booking.id), req.user);
  if (!wasComplete && updated.supplies.checklist_complete) {
    recordEvent(booking.id, req.user.id, 'supplies_checklist_complete',
'Kunden har bockat av hela förberedelse-checklistan');
    const workerId = booking.worker_id || booking.requested_worker_id;
    if (workerId) notify(workerId, 'Kunden är förberedd',
`Förberedelse-checklistan för bokning #${booking.id} (${booking.date} kl ${booking.time}) är klar. Material: ${updated.supplies.label}.`);
  }
  emitLive(booking.id);
  res.json({ ok: true, supplies: updated.supplies, booking: updated });
});

function bookingAction(action, roles, fromStatuses, toStatus, notifyFn) {
  app.post(`/api/bookings/:id/${action}`, auth, requireRole(...roles), (req, res) => {
    const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
    if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
    if (req.user.role === 'worker'&& booking.worker_id !== req.user.id)
      return res.status(403).json({ error: 'Detta är inte ditt uppdrag'});
    if (req.user.role === 'customer'&& booking.customer_id !== req.user.id)
      return res.status(403).json({ error: 'Detta är inte din bokning'});
    if (!fromStatuses.includes(booking.status))
      return res.status(409).json({ error: `Kan inte utföra åtgärden när status är "${booking.status}"`});
    db.prepare(`UPDATE bookings SET status=?, live_phase=?, live_location_consent=0,
      live_lat=NULL, live_lng=NULL WHERE id=?`).run(toStatus, toStatus, booking.id);
    recordEvent(booking.id, req.user.id, action, '');
    const fresh = db.prepare(bookingSelect +'WHERE b.id=? ').get(booking.id);
    if (notifyFn) notifyFn(fresh, req.user);
    // Hämta igen efter åtgärdens sidoeffekter (t.ex. betalningsstatus).
    const updated = decorateBooking(db.prepare(bookingSelect +'WHERE b.id=? ').get(booking.id), req.user);
    emitLive(booking.id);
    res.json({ booking: updated });
  });
}
// ---------- Live-uppdrag: på väg, pausa, återuppta, starta, avsluta ----------
function liveBooking(req, res, { workerOnly = false } = {}) {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) { res.status(404).json({ error: 'Bokningen finns inte'}); return null; }
  if (workerOnly && booking.worker_id !== req.user.id) {
    res.status(403).json({ error: 'Detta är inte ditt uppdrag'}); return null;
  }
  return booking;
}
function liveResponse(req, res, bookingId, extra = {}) {
  emitLive(bookingId);
  res.json({ ok: true, ...extra,
    booking: decorateBooking(db.prepare(bookingSelect +'WHERE b.id=? ').get(bookingId), req.user) });
}

// Arbetaren markerar "På väg": ETA + frivillig ungefärlig position som
// kunden ser på kartvyn. Utan tillstånd delas ingen position.
app.post('/api/bookings/:id/on-the-way', auth, requireRole('worker'), (req, res) => {
  const booking = liveBooking(req, res, { workerOnly: true }); if (!booking) return;
  if (req.user.id_card_status === 'blocked')
    return res.status(403).json({ error: 'Ditt Dclean-ID är spärrat av admin – kontakta Dclean.', code: 'ID_CARD_BLOCKED'});
  if (booking.status !== 'accepted'|| booking.checkin_at)
    return res.status(409).json({ error: '”På väg” kan bara markeras för ett accepterat uppdrag innan ankomst'});
  const firstTime = booking.live_phase !== 'on_the_way';
  const share = req.body?.share_location === true;
  const lat = validCoord(req.body?.lat, 90), lng = validCoord(req.body?.lng, 180);
  const eta = estimateEtaMinutes(lat, lng, booking, req.body?.eta_minutes);
  db.prepare(`UPDATE bookings SET live_phase= 'on_the_way',
      on_the_way_at=CASE WHEN on_the_way_at= ''THEN datetime('now') ELSE on_the_way_at END,
      eta_minutes=COALESCE(?, eta_minutes),
      live_location_consent=?, live_lat=?, live_lng=?,
      live_location_at=CASE WHEN ? THEN datetime('now') ELSE live_location_at END
    WHERE id=?`)
    .run(eta, share && lat !== null ? 1 : 0,
      share && lat !== null ? approxCoord(lat) : null,
      share && lng !== null ? approxCoord(lng) : null,
      share && lat !== null ? 1 : 0, booking.id);
  if (firstTime) {
    recordEvent(booking.id, req.user.id, 'on_the_way',
      eta ?`${req.user.name} är på väg, beräknad ankomst om ca ${eta} min`: `${req.user.name} är på väg`);
    notify(booking.customer_id, 'Din städare är på väg',
`${req.user.name} (${req.user.worker_code || ''}) är på väg`+
      (eta ?`och beräknas vara framme om ca ${eta} minuter.`: '.') +
'Följ uppdraget live i appen.');
  }
  liveResponse(req, res, booking.id);
});

// Positionsuppdatering under på-väg-fasen (endast med arbetarens tillstånd).
// share_location:false stoppar delningen direkt.
app.post('/api/bookings/:id/live-location', auth, requireRole('worker'), (req, res) => {
  const booking = liveBooking(req, res, { workerOnly: true }); if (!booking) return;
  if (booking.live_phase !== 'on_the_way'|| booking.status !== 'accepted')
    return res.status(409).json({ error: 'Position delas bara under på-väg-fasen'});
  if (req.body?.share_location === false) {
    db.prepare(`UPDATE bookings SET live_location_consent=0, live_lat=NULL, live_lng=NULL WHERE id=?`)
      .run(booking.id);
    return liveResponse(req, res, booking.id, { location_shared: false });
  }
  const lat = validCoord(req.body?.lat, 90), lng = validCoord(req.body?.lng, 180);
  if (lat === null || lng === null)
    return res.status(400).json({ error: 'Position (lat/lng) krävs för att dela live-position'});
  const eta = estimateEtaMinutes(lat, lng, booking, req.body?.eta_minutes);
  db.prepare(`UPDATE bookings SET live_location_consent=1, live_lat=?, live_lng=?,
      live_location_at=datetime('now'), eta_minutes=COALESCE(?, eta_minutes) WHERE id=?`)
    .run(approxCoord(lat), approxCoord(lng), eta, booking.id);
  liveResponse(req, res, booking.id, { location_shared: true });
});

// Starta arbetet – först efter kundens ID-verifiering vid dörren.
app.post('/api/bookings/:id/start', auth, requireRole('worker'), (req, res) => {
  const booking = liveBooking(req, res, { workerOnly: true }); if (!booking) return;
  if (req.user.id_card_status === 'blocked')
    return res.status(403).json({ error: 'Ditt Dclean-ID är spärrat av admin – kontakta Dclean.', code: 'ID_CARD_BLOCKED'});
  if (booking.status !== 'accepted')
    return res.status(409).json({ error: `Kan inte starta när status är "${booking.status}"`});
  if (booking.no_access_at && !booking.no_access_resolved_at)
    return res.status(409).json({
      error: '”Kommer inte in” är aktivt – markera att du kommit in först, eller avbryt efter timern.',
      code: 'NO_ACCESS_ACTIVE'});
  if (!booking.identity_verified_at) {
    const mode = normalizeEntryMode(booking.entry_mode);
    const messages = {
      home: 'Kunden måste först verifiera ditt ID-kort vid dörren (QR-kod eller engångskod) innan arbetet kan starta.',
      keybox: 'Checka in på plats och bekräfta insläppet med nyckel/kod i appen innan arbetet kan starta.',
      remote: 'Fjärrverifieringen måste godkännas först: checka in med position och foto, och vänta på kundens godkännande (eller admins efter 15 minuter).',
    };
    return res.status(409).json({ error: messages[mode],
      code: mode === 'remote'? 'REMOTE_VERIFICATION_REQUIRED': 'IDENTITY_VERIFICATION_REQUIRED',
      entry_mode: mode });
  }
  if (!booking.job_before_photos_done_at) {
    if (booking.photo_consent)
      return res.status(409).json({
        error: 'Slutför steget Före-bilder först: ladda upp bilder eller välj Hoppa över.',
        code: 'BEFORE_PHOTOS_STEP_REQUIRED', job_flow: jobFlow(booking) });
    db.prepare(`UPDATE bookings SET job_before_photos_done_at=datetime('now'),
        job_before_photos_skipped=1 WHERE id=?`).run(booking.id);
  }
  db.prepare(`UPDATE bookings SET status= 'in_progress', live_phase= 'in_progress',
      started_at=datetime('now'), paused_at= '', pause_reason= '', pause_note= '',
      total_paused_seconds=0, live_location_consent=0, live_lat=NULL, live_lng=NULL
    WHERE id=?`).run(booking.id);
  recordEvent(booking.id, req.user.id, 'started', `${req.user.name} startade städningen`);
  notify(booking.customer_id, 'Städningen har börjat',
`${req.user.name} är på plats och har börjat. Beräknad tid: ${booking.hours} tim – följ förloppet live i appen.`);
  const beforeCount = db.prepare(
    "SELECT COUNT(*) c FROM booking_photos WHERE booking_id=? AND phase= 'before'").get(booking.id).c;
  liveResponse(req, res, booking.id, booking.photo_consent && beforeCount === 0
    ? { photo_reminder: 'Påminnelse: kunden har gett fototillstånd men inga före-bilder är uppladdade (kök, badrum, vardagsrum).'}
    : {});
});

// Pausa vid hinder på plats, med anledning. Kunden + admin notifieras.
app.post('/api/bookings/:id/pause', auth, requireRole('worker'), (req, res) => {
  const booking = liveBooking(req, res, { workerOnly: true }); if (!booking) return;
  if (booking.status !== 'in_progress'|| booking.live_phase === 'paused')
    return res.status(409).json({ error: 'Bara ett pågående uppdrag kan pausas'});
  if (booking.job_cleaning_done_at)
    return res.status(409).json({ error: 'Städningen är markerad klar – fortsätt städa från avslutsteget om du behöver pausa.', code: 'CLEANING_ALREADY_DONE' });
  const reason = String(req.body?.reason || '');
  const note = String(req.body?.note || '').trim().slice(0, 500);
  if (!PAUSE_REASONS[reason])
    return res.status(400).json({ error: 'Välj en anledning till pausen', pause_reasons: PAUSE_REASONS });
  if (reason === 'other'&& note.length < 5)
    return res.status(400).json({ error: 'Beskriv hindret kort så kunden och admin förstår'});
  if (contactViolation(req.user.id, 'pause_note', note, booking.id))
    return res.status(400).json({ error: CONTACT_WARNING });
  db.prepare(`UPDATE bookings SET live_phase= 'paused', paused_at=datetime('now'),
      pause_reason=?, pause_note=? WHERE id=?`).run(reason, note, booking.id);
  const text = PAUSE_REASONS[reason] + (note ? '–'+ note : '');
  recordEvent(booking.id, req.user.id, 'paused', text);
  notify(booking.customer_id, 'Städningen är pausad',
`${req.user.name} har pausat uppdraget: ${text}. Tiden räknas inte under pausen.`);
  notifyAdmins('Uppdrag pausat – hinder på plats',
`Bokning #${booking.id} (${req.user.name}): ${text}`);
  liveResponse(req, res, booking.id);
});

// Återuppta efter paus; paustiden läggs till totalen och dras från arbetstiden.
app.post('/api/bookings/:id/resume', auth, requireRole('worker'), (req, res) => {
  const booking = liveBooking(req, res, { workerOnly: true }); if (!booking) return;
  if (booking.status !== 'in_progress'|| booking.live_phase !== 'paused')
    return res.status(409).json({ error: 'Uppdraget är inte pausat'});
  if (booking.job_cleaning_done_at)
    return res.status(409).json({ error: 'Städningen är markerad klar.', code: 'CLEANING_ALREADY_DONE' });
  const pausedAt = parseDbTime(booking.paused_at);
  const pauseSeconds = pausedAt ? Math.max(0, Math.round((Date.now() - pausedAt.getTime()) / 1000)) : 0;
  db.prepare(`UPDATE bookings SET live_phase= 'in_progress', paused_at= '',
      total_paused_seconds=COALESCE(total_paused_seconds,0)+? WHERE id=?`)
    .run(pauseSeconds, booking.id);
  recordEvent(booking.id, req.user.id, 'resumed',
`${req.user.name} återupptog städningen efter ${Math.round(pauseSeconds / 60)} min paus`);
  notify(booking.customer_id, 'Städningen fortsätter',
`${req.user.name} har återupptagit uppdraget. Pausen varade ca ${Math.round(pauseSeconds / 60)} minuter.`);
  liveResponse(req, res, booking.id, { pause_seconds: pauseSeconds });
});

// Avsluta: betalningen släpps automatiskt efter 48h reklamationsfönster.
app.post('/api/bookings/:id/complete', auth, requireRole('worker'), (req, res) => {
  const booking = liveBooking(req, res, { workerOnly: true }); if (!booking) return;
  if (booking.status !== 'in_progress')
    return res.status(409).json({ error: 'Starta uppdraget först (efter ID-verifiering) innan det kan markeras klart'});
  if (booking.live_phase === 'paused')
    return res.status(409).json({ error: 'Uppdraget är pausat – återuppta det först, eller kontakta admin om hindret inte kan lösas'});
  if (!booking.job_cleaning_done_at)
    return res.status(409).json({ error: 'Tryck först på ”Klart med städningen” i det pågående steget.',
      code: 'CLEANING_DONE_STEP_REQUIRED', job_flow: jobFlow(booking) });
  if (!booking.job_after_photos_done_at)
    return res.status(409).json({ error: 'Slutför steget Efter-bilder först: ladda upp bilder eller välj Hoppa över.',
      code: 'AFTER_PHOTOS_STEP_REQUIRED', job_flow: jobFlow(booking) });
  const earlyPreview = earlyFinishPreview(booking);
  if (earlyPreview && req.body?.confirm_ordinary_price !== true)
    return res.status(409).json({
      error: 'Du blev klar tidigare. Skicka prisjusteringen till kunden för bekräftelse, eller bekräfta uttryckligen avslut till ordinarie pris.',
      code: 'EARLY_FINISH_CONFIRMATION_REQUIRED', early_finish: earlyPreview, job_flow: jobFlow(booking) });
  const pending = pendingTimeRequest(booking.id);
  if (pending?.type === 'early_finish')
    return res.status(409).json({ error: '”Klart tidigare” väntar på kundens bekräftelse. Kunden kan bekräfta prisjusteringen i appen, eller så avbryter du förfrågan och avslutar till ordinarie pris.',
      code: 'EARLY_FINISH_PENDING', time_request: pending });
  finishBooking(booking, req.user, `${req.user.name} markerade städningen klar`);
  const afterCount = db.prepare(
    "SELECT COUNT(*) c FROM booking_photos WHERE booking_id=? AND phase= 'after'").get(booking.id).c;
  liveResponse(req, res, booking.id, booking.photo_consent && afterCount === 0
    ? { photo_reminder: 'Påminnelse: ladda upp efter-bilder (kök, badrum, vardagsrum) så kunden ser resultatet – det skyddar dig vid reklamation.'}
    : {});
});


// ---------- Guidade uppdragssteg: bilder, klar, fortsätt ----------
// Före-bilder är ett eget steg efter insläpp/ID. Utan fototillstånd
// hoppas steget över automatiskt; med tillstånd krävs bilder eller ett
// uttryckligt Hoppa över av arbetaren.
app.post('/api/bookings/:id/job/before-photos/done', auth, requireRole('worker'), (req, res) => {
  const booking = liveBooking(req, res, { workerOnly: true }); if (!booking) return;
  if (booking.status !== 'accepted' || !booking.identity_verified_at)
    return res.status(409).json({ error: 'Före-bilder görs efter insläpp och ID-verifiering, innan städningen startar.',
      code: 'BEFORE_PHOTOS_STEP_LOCKED', job_flow: jobFlow(booking) });
  const count = bookingPhotoCount(booking.id, 'before');
  const skip = !booking.photo_consent || req.body?.skip === true;
  if (booking.photo_consent && count === 0 && !skip)
    return res.status(409).json({ error: 'Ladda upp minst en före-bild eller välj Hoppa över.',
      code: 'BEFORE_PHOTOS_REQUIRED', job_flow: jobFlow(booking) });
  db.prepare(`UPDATE bookings SET job_before_photos_done_at=datetime('now'),
      job_before_photos_skipped=? WHERE id=?`).run(count === 0 ? 1 : 0, booking.id);
  recordEvent(booking.id, req.user.id, 'before_photos_done',
    count ? `Före-bilder klara (${count} bilder)` : 'Före-bilder överhoppade');
  liveResponse(req, res, booking.id);
});

// Stor Klart-knapp under städningen: stoppar arbetstiden och går till
// efter-bilder. Fungerar även från paus (pausen avslutas då) och vid
// snabbt arbete – prisjusteringen bekräftas i avslutsteget.
app.post('/api/bookings/:id/job/cleaning/done', auth, requireRole('worker'), (req, res) => {
  const booking = liveBooking(req, res, { workerOnly: true }); if (!booking) return;
  if (booking.status !== 'in_progress')
    return res.status(409).json({ error: 'Städningen måste pågå innan den kan markeras klar.',
      code: 'CLEANING_STEP_LOCKED', job_flow: jobFlow(booking) });
  if (booking.job_cleaning_done_at) return liveResponse(req, res, booking.id, { already_done: true });
  const pending = pendingTimeRequest(booking.id);
  if (pending)
    return res.status(409).json({ error: 'En tidsförfrågan väntar redan på svar.',
      code: 'TIME_REQUEST_PENDING', time_request: pending });
  let extraPause = 0;
  if (booking.live_phase === 'paused' && booking.paused_at) {
    const pausedAt = parseDbTime(booking.paused_at);
    extraPause = pausedAt ? Math.max(0, Math.round((Date.now() - pausedAt.getTime()) / 1000)) : 0;
  }
  db.prepare(`UPDATE bookings SET job_cleaning_done_at=datetime('now'),
      job_after_photos_done_at='', job_after_photos_skipped=0,
      live_phase='in_progress', paused_at='', pause_reason='', pause_note='',
      total_paused_seconds=COALESCE(total_paused_seconds,0)+? WHERE id=?`)
    .run(extraPause, booking.id);
  const fresh = db.prepare('SELECT * FROM bookings WHERE id=?').get(booking.id);
  const minutes = Math.max(1, Math.round((workedSeconds(fresh) || 0) / 60));
  recordEvent(booking.id, req.user.id, 'cleaning_done',
    `${req.user.name} markerade städningen klar efter ${minutes} min – efter-bilder och avslut återstår`);
  notify(booking.customer_id, 'Städningen är klar – sista stegen återstår',
    `${req.user.name} har markerat städningen klar efter ${minutes} minuter. Efter-bilder och avslut görs nu i appen.`);
  liveResponse(req, res, booking.id, { worked_minutes: minutes, early_finish: earlyFinishPreview(fresh) });
});

app.post('/api/bookings/:id/job/after-photos/done', auth, requireRole('worker'), (req, res) => {
  const booking = liveBooking(req, res, { workerOnly: true }); if (!booking) return;
  if (booking.status !== 'in_progress' || !booking.job_cleaning_done_at)
    return res.status(409).json({ error: 'Markera först städningen klar, ta sedan efter-bilder.',
      code: 'AFTER_PHOTOS_STEP_LOCKED', job_flow: jobFlow(booking) });
  const count = bookingPhotoCount(booking.id, 'after');
  const skip = !booking.photo_consent || req.body?.skip === true;
  if (booking.photo_consent && count === 0 && !skip)
    return res.status(409).json({ error: 'Ladda upp minst en efter-bild eller välj Hoppa över.',
      code: 'AFTER_PHOTOS_REQUIRED', job_flow: jobFlow(booking) });
  db.prepare(`UPDATE bookings SET job_after_photos_done_at=datetime('now'),
      job_after_photos_skipped=? WHERE id=?`).run(count === 0 ? 1 : 0, booking.id);
  recordEvent(booking.id, req.user.id, 'after_photos_done',
    count ? `Efter-bilder klara (${count} bilder)` : 'Efter-bilder överhoppade');
  liveResponse(req, res, booking.id);
});

// Om kunden avvisar klart tidigare, eller arbetaren upptäcker mer att
// göra: gå tillbaka till städsteget. Väntetiden i avslutsteget räknas
// inte som arbetstid (starttiden flyttas fram med samma tid).
app.post('/api/bookings/:id/job/continue-cleaning', auth, requireRole('worker'), (req, res) => {
  const booking = liveBooking(req, res, { workerOnly: true }); if (!booking) return;
  if (booking.status !== 'in_progress' || !booking.job_cleaning_done_at)
    return res.status(409).json({ error: 'Städningen är inte markerad klar.', code: 'CLEANING_NOT_DONE' });
  const pending = pendingTimeRequest(booking.id);
  if (pending)
    return res.status(409).json({ error: 'Vänta på kundens svar eller avbryt tidsförfrågan först.',
      code: 'TIME_REQUEST_PENDING', time_request: pending });
  const doneAt = parseDbTime(booking.job_cleaning_done_at);
  const startedAt = parseDbTime(booking.started_at);
  const gapSeconds = doneAt ? Math.max(0, Math.round((Date.now() - doneAt.getTime()) / 1000)) : 0;
  const newStarted = startedAt ? new Date(startedAt.getTime() + gapSeconds * 1000) : null;
  db.prepare(`UPDATE bookings SET job_cleaning_done_at='',
      job_after_photos_done_at='', job_after_photos_skipped=0,
      started_at=CASE WHEN ?<>'' THEN ? ELSE started_at END,
      live_phase='in_progress', paused_at='', pause_reason='', pause_note='' WHERE id=?`)
    .run(newStarted ? sqlTime(newStarted) : '', newStarted ? sqlTime(newStarted) : '', booking.id);
  recordEvent(booking.id, req.user.id, 'cleaning_continued', `${req.user.name} fortsätter städa`);
  notify(booking.customer_id, 'Städningen fortsätter', `${req.user.name} fortsätter städa lite till.`);
  liveResponse(req, res, booking.id);
});

// ---------- Insläpp: nyckel/kodlåda & fjärrverifiering ----------
// Kunden kan ändra insläpp/instruktioner fram till start (t.ex. blir sen
// och byter till kodlåda). Instruktioner visas bara för accepterad städare.
app.put('/api/bookings/:id/entry', auth, requireRole('customer'), (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
  if (booking.customer_id !== req.user.id)
    return res.status(403).json({ error: 'Detta är inte din bokning'});
  if (!['pending', 'accepted'].includes(booking.status) || booking.started_at)
    return res.status(409).json({ error: 'Insläppet kan ändras fram till att städningen startar'});
  if (booking.identity_verified_at)
    return res.status(409).json({ error: 'Identiteten är redan verifierad – insläppet kan inte ändras'});
  const entry = parseEntryInput(req.body || {}, booking);
  const entryError = entryValidationError(entry);
  if (entryError) return res.status(400).json({ error: entryError, code: 'ENTRY_INSTRUCTIONS_REQUIRED'});
  const modeChanged = entry.entry_mode !== normalizeEntryMode(booking.entry_mode);
  db.prepare(`UPDATE bookings SET entry_mode=?, entry_instructions=?,
      entry_confirmed_at=CASE WHEN ? THEN''ELSE entry_confirmed_at END,
      remote_requested_at=CASE WHEN ? THEN''ELSE remote_requested_at END,
      remote_rejected_at=CASE WHEN ? THEN''ELSE remote_rejected_at END,
      remote_reject_note=CASE WHEN ? THEN''ELSE remote_reject_note END
    WHERE id=?`)
    .run(entry.entry_mode, entry.entry_instructions,
      modeChanged ? 1 : 0, modeChanged ? 1 : 0, modeChanged ? 1 : 0, modeChanged ? 1 : 0,
      booking.id);
  recordEvent(booking.id, req.user.id, 'entry_updated',
`Kunden uppdaterade insläppet: ${ENTRY_MODE_SHORT[entry.entry_mode]}`);
  if (booking.worker_id) notify(booking.worker_id, 'Insläppet har uppdaterats',
`Bokning #${booking.id}: insläpp är nu ”${ENTRY_MODE_SHORT[entry.entry_mode]}”.`+
    (entry.entry_mode === 'keybox'? 'Instruktionerna för nyckel/kod finns i bokningen.': ''));
  liveResponse(req, res, booking.id);
});

// Nyckel/kodlåda: städaren checkar in och bekräftar att hen kommit in
// enligt instruktionerna. Det ersätter ID-verifieringen vid dörren.
app.post('/api/bookings/:id/entry/confirm', auth, requireRole('worker'), (req, res) => {
  const booking = liveBooking(req, res, { workerOnly: true }); if (!booking) return;
  if (req.user.id_card_status === 'blocked')
    return res.status(403).json({ error: 'Ditt Dclean-ID är spärrat av admin – kontakta Dclean.', code: 'ID_CARD_BLOCKED'});
  if (normalizeEntryMode(booking.entry_mode) !== 'keybox')
    return res.status(409).json({ error: 'Denna bokning har inte nyckel/kodlåda som insläpp', code: 'ENTRY_MODE_MISMATCH'});
  if (booking.status !== 'accepted')
    return res.status(409).json({ error: 'Insläppet bekräftas för ett accepterat uppdrag innan start'});
  if (!booking.checkin_at)
    return res.status(409).json({ error: 'Checka in på plats först, bekräfta sedan insläppet med nyckel/kod.', code: 'CHECKIN_REQUIRED'});
  if (booking.no_access_at && !booking.no_access_resolved_at)
    return res.status(409).json({ error: '”Kommer inte in” är aktivt – markera först att du kommit in.', code: 'NO_ACCESS_ACTIVE'});
  db.prepare(`UPDATE bookings SET entry_confirmed_at=datetime('now'),
      identity_verified_at=datetime('now'), identity_verified_by=?, identity_method= 'keybox',
      live_phase= 'arrived'WHERE id=?`).run(req.user.id, booking.id);
  db.prepare(`INSERT INTO identity_checks(booking_id,worker_id,worker_code,checked_by,method,result)
    VALUES(?,?,?,?, 'keybox', 'verified')`)
    .run(booking.id, req.user.id, req.user.worker_code || '', req.user.id);
  recordEvent(booking.id, req.user.id, 'entry_confirmed',
`${req.user.name} checkade in och bekräftade insläpp med nyckel/kod`);
  notify(booking.customer_id, 'Städaren är inne',
`${req.user.name} (${req.user.worker_code || ''}) har checkat in och kommit in med nyckel/kod enligt dina instruktioner. Arbetet kan starta.`);
  liveResponse(req, res, booking.id);
});

// Fjärrverifiering: städaren checkar in med position + foto vid dörren.
// Kunden godkänner i appen innan start; admin kan godkänna efter 15 min
// utan svar. Fotot är privat (kund, tilldelad städare, admin).
const entryPhotoDir = path.join(__dirname, '..', 'uploads', 'entry-photos');
fs.mkdirSync(entryPhotoDir, { recursive: true });
const entryPhotoUpload = multer({
  storage: multer.diskStorage({
    destination: entryPhotoDir,
    filename: (req, file, cb) => cb(null,
'entry-'+ req.params.id +'-'+ req.user.id +'-'+ Date.now() +'-'+
      crypto.randomBytes(4).toString('hex') + path.extname(file.originalname).toLowerCase()),
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype);
    cb(ok ? null : new Error('Bilden måste vara JPG, PNG eller WEBP'), ok);
  },
});
app.post('/api/bookings/:id/remote-verification', auth, requireRole('worker'),
  entryPhotoUpload.single('photo'), (req, res) => {
  const cleanup = () => { if (req.file) fs.unlink(req.file.path, () => {}); };
  const fail = (status, error, code) => { cleanup(); return res.status(status).json({ error, ...(code ? { code } : {}) }); };
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return fail(404, 'Bokningen finns inte');
  if (booking.worker_id !== req.user.id)
    return fail(403, 'Detta är inte ditt uppdrag');
  if (req.user.id_card_status === 'blocked')
    return fail(403, 'Ditt Dclean-ID är spärrat av admin – kontakta Dclean.', 'ID_CARD_BLOCKED');
  if (normalizeEntryMode(booking.entry_mode) !== 'remote')
    return fail(409, 'Denna bokning har inte fjärrverifiering som insläpp', 'ENTRY_MODE_MISMATCH');
  if (booking.status !== 'accepted')
    return fail(409, 'Fjärrverifiering görs för ett accepterat uppdrag innan start');
  if (booking.identity_verified_at)
    return fail(409, 'Insläppet är redan godkänt – du kan starta arbetet');
  if (!req.file)
    return fail(400, 'Ta ett foto vid dörren (t.ex. port/dörr eller dig själv vid adressen) för fjärrverifieringen.', 'REMOTE_PHOTO_REQUIRED');
  const lat = validCoord(req.body?.lat, 90), lng = validCoord(req.body?.lng, 180);
  if (lat === null || lng === null)
    return fail(400, 'Position krävs för fjärrverifiering – tillåt platsåtkomst och försök igen.', 'REMOTE_POSITION_REQUIRED');
  const km = (booking.lat != null && booking.lng != null)
    ? distanceBetween({ lat, lng }, booking).km : null;
  const oldPhoto = booking.remote_photo;
  db.prepare(`UPDATE bookings SET checkin_at=COALESCE(NULLIF(checkin_at, ''), datetime('now')),
      checkin_lat=?, checkin_lng=?, checkin_distance_m=?,
      remote_requested_at=datetime('now'), remote_photo=?, remote_photo_original_name=?,
      remote_lat=?, remote_lng=?, remote_distance_m=?,
      remote_approved_at= '', remote_approved_by=NULL,
      remote_rejected_at= '', remote_reject_note= '',
      live_phase= 'arrived', live_location_consent=0, live_lat=NULL, live_lng=NULL
    WHERE id=?`)
    .run(approxCoord(lat), approxCoord(lng), km === null ? null : Math.round(km * 1000),
      req.file.filename, req.file.originalname, approxCoord(lat), approxCoord(lng),
      km === null ? null : Math.round(km * 1000), booking.id);
  if (oldPhoto && oldPhoto !== req.file.filename)
    fs.unlink(path.join(entryPhotoDir, path.basename(oldPhoto)), () => {});
  recordEvent(booking.id, req.user.id, 'remote_verification_requested',
`${req.user.name} checkade in med position och foto för fjärrverifiering`+
    (km !== null ?`(ca ${Math.round(km * 1000)} m från adressen)`: ''));
  notify(booking.customer_id, 'Godkänn insläppet i appen',
`${req.user.name} (${req.user.worker_code || ''}) är på plats och har checkat in med position och foto.`+
'Öppna bokningen, kontrollera fotot och godkänn insläppet så arbetet kan starta.'+
`Svarar du inte inom ${REMOTE_ADMIN_AFTER_MINUTES} minuter kan Dclean admin godkänna efter kontroll.`);
  notifyAdmins('Fjärrverifiering väntar',
`Bokning #${booking.id}: ${req.user.name} väntar på kundens godkännande. Admin kan godkänna efter ${REMOTE_ADMIN_AFTER_MINUTES} min utan svar.`);
  liveResponse(req, res, booking.id);
});
app.get('/api/bookings/:id/remote-photo', auth, (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
  const allowed = req.user.role === 'admin'|| booking.customer_id === req.user.id ||
    (booking.worker_id && booking.worker_id === req.user.id);
  if (!allowed)
    return res.status(403).json({ error: 'Fjärrverifieringsfotot är privat – bara kunden, den tilldelade städaren och admin kan se det.'});
  if (!booking.remote_photo) return res.status(404).json({ error: 'Inget fjärrverifieringsfoto finns'});
  res.setHeader('Cache-Control', 'private, no-store');
  res.sendFile(path.join(entryPhotoDir, path.basename(booking.remote_photo)));
});
function loadRemoteBooking(req, res) {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) { res.status(404).json({ error: 'Bokningen finns inte'}); return null; }
  if (req.user.role === 'customer'&& booking.customer_id !== req.user.id) {
    res.status(403).json({ error: 'Detta är inte din bokning'}); return null;
  }
  if (normalizeEntryMode(booking.entry_mode) !== 'remote') {
    res.status(409).json({ error: 'Denna bokning har inte fjärrverifiering som insläpp'}); return null;
  }
  if (!booking.remote_requested_at || booking.remote_approved_at || booking.remote_rejected_at) {
    res.status(409).json({ error: 'Ingen fjärrverifiering väntar på beslut'}); return null;
  }
  return booking;
}
app.post('/api/bookings/:id/remote-verification/approve', auth, requireRole('customer', 'admin'), (req, res) => {
  const booking = loadRemoteBooking(req, res); if (!booking) return;
  if (req.user.role === 'admin') {
    const requested = parseDbTime(booking.remote_requested_at);
    const earliest = requested
      ? new Date(requested.getTime() + REMOTE_ADMIN_AFTER_MINUTES * 60000) : null;
    if (earliest && Date.now() < earliest.getTime())
      return res.status(409).json({
        error: `Kunden har ${REMOTE_ADMIN_AFTER_MINUTES} minuter på sig att godkänna först. Admin kan godkänna från kl ${earliest.toISOString().slice(11, 16)} UTC om kunden inte svarat.`,
        code: 'REMOTE_ADMIN_TOO_EARLY', admin_can_approve_at: earliest.toISOString() });
  }
  const worker = db.prepare('SELECT * FROM users WHERE id=? ').get(booking.worker_id);
  if (worker?.id_card_status === 'blocked')
    return res.status(403).json({ error: 'Städarens Dclean-ID är spärrat – insläppet kan inte godkännas.'});
  const method = req.user.role === 'admin'? 'remote_admin': 'remote_customer';
  db.prepare(`UPDATE bookings SET remote_approved_at=datetime('now'), remote_approved_by=?,
      identity_verified_at=datetime('now'), identity_verified_by=?, identity_method=?,
      live_phase= 'arrived'WHERE id=?`).run(req.user.id, req.user.id, method, booking.id);
  db.prepare(`INSERT INTO identity_checks(booking_id,worker_id,worker_code,checked_by,method,result)
    VALUES(?,?,?,?,?, 'verified')`)
    .run(booking.id, booking.worker_id, worker?.worker_code || '', req.user.id, method);
  recordEvent(booking.id, req.user.id, 'remote_verification_approved',
    req.user.role === 'admin'
      ? 'Admin godkände fjärrverifieringen efter kontroll av incheckning och foto (kunden svarade inte)'
      : 'Kunden godkände fjärrverifieringen i appen');
  notify(booking.worker_id, 'Insläppet godkänt',
    (req.user.role === 'admin'? 'Dclean admin har godkänt din fjärrverifiering.': 'Kunden har godkänt din fjärrverifiering.') +
'Du kan starta städningen.');
  if (req.user.role === 'admin') notify(booking.customer_id, 'Insläppet godkänt av Dclean',
`Du svarade inte inom ${REMOTE_ADMIN_AFTER_MINUTES} minuter, så Dclean admin kontrollerade städarens incheckning och foto och godkände insläppet för bokning #${booking.id}.`);
  liveResponse(req, res, booking.id);
});
app.post('/api/bookings/:id/remote-verification/reject', auth, requireRole('customer', 'admin'), (req, res) => {
  const booking = loadRemoteBooking(req, res); if (!booking) return;
  const note = String(req.body?.note || '').trim().slice(0, 500);
  if (contactViolation(req.user.id, 'remote_reject_note', note, booking.id))
    return res.status(400).json({ error: CONTACT_WARNING });
  db.prepare(`UPDATE bookings SET remote_rejected_at=datetime('now'), remote_reject_note=?
    WHERE id=?`).run(note, booking.id);
  const worker = db.prepare('SELECT worker_code FROM users WHERE id=? ').get(booking.worker_id);
  db.prepare(`INSERT INTO identity_checks(booking_id,worker_id,worker_code,checked_by,method,result,reason)
    VALUES(?,?,?,?,?, 'rejected',?)`)
    .run(booking.id, booking.worker_id, worker?.worker_code || '', req.user.id,
      req.user.role === 'admin'? 'remote_admin': 'remote_customer',
      note || 'Fjärrverifieringen avvisades');
  recordEvent(booking.id, req.user.id, 'remote_verification_rejected',
'Fjärrverifieringen avvisades'+ (note ? ': '+ note : ''));
  notify(booking.worker_id, 'Fjärrverifieringen avvisades',
'Insläppet godkändes inte'+ (note ?`: ${note}`: '.') +
'Kontrollera att du är vid rätt adress och skicka en ny incheckning med foto, eller skriv i chatten.');
  notifyAdmins('Fjärrverifiering avvisad', `Bokning #${booking.id}`+ (note ?`: ${note}`: ''));
  liveResponse(req, res, booking.id);
});

// ---------- "Kommer inte in": timer, chatt/samtal, avbryt ----------
// Städaren trycker när hen är på plats men inte kommer in. Kunden och
// admin notifieras direkt, chatten/samtalet i appen används för att lösa
// det, och efter 20 minuter kan uppdraget avbrytas med ersättning.
app.post('/api/bookings/:id/no-access', auth, requireRole('worker'), (req, res) => {
  const booking = liveBooking(req, res, { workerOnly: true }); if (!booking) return;
  if (booking.status !== 'accepted')
    return res.status(409).json({ error: '”Kommer inte in” gäller ett accepterat uppdrag innan start'});
  if (booking.identity_verified_at)
    return res.status(409).json({ error: 'Insläppet är redan verifierat – arbetet kan starta'});
  if (booking.no_access_at && !booking.no_access_resolved_at)
    return liveResponse(req, res, booking.id, { already_reported: true });
  const note = String(req.body?.note || '').trim().slice(0, 500);
  if (contactViolation(req.user.id, 'no_access_note', note, booking.id))
    return res.status(400).json({ error: CONTACT_WARNING });
  const lat = validCoord(req.body?.lat, 90), lng = validCoord(req.body?.lng, 180);
  const km = (lat !== null && lng !== null && booking.lat != null && booking.lng != null)
    ? distanceBetween({ lat, lng }, booking).km : null;
  db.prepare(`UPDATE bookings SET no_access_at=datetime('now'), no_access_note=?,
      no_access_resolved_at= '', live_phase= 'no_access',
      checkin_at=COALESCE(NULLIF(checkin_at, ''), datetime('now')),
      checkin_lat=COALESCE(?, checkin_lat), checkin_lng=COALESCE(?, checkin_lng),
      checkin_distance_m=COALESCE(?, checkin_distance_m),
      live_location_consent=0, live_lat=NULL, live_lng=NULL WHERE id=?`)
    .run(note, lat === null ? null : approxCoord(lat), lng === null ? null : approxCoord(lng),
      km === null ? null : Math.round(km * 1000), booking.id);
  const fresh = db.prepare('SELECT * FROM bookings WHERE id=? ').get(booking.id);
  const deadline = noAccessDeadline(fresh);
  recordEvent(booking.id, req.user.id, 'no_access',
`${req.user.name} kommer inte in`+ (note ? ': '+ note : '') +
`– ${NO_ACCESS_WAIT_MINUTES}-minuterstimern har startat`);
  insertChatSystemMessage(fresh, req.user,
`Jag är på plats men kommer inte in${note ? ': '+ note : ''}.`+
`Timern på ${NO_ACCESS_WAIT_MINUTES} minuter har startat – svara här eller ring mig i appen så löser vi det.`);
  notify(booking.customer_id, 'Städaren kommer inte in!',
`${req.user.name} är på plats men kommer inte in (bokning #${booking.id})`+
    (note ?`: ${note}`: '.') +
`Du har ${NO_ACCESS_WAIT_MINUTES} minuter på dig – svara i chatten, ring i appen eller tryck ”Jag är framme / släpper in”.`+
`Annars kan uppdraget avbrytas med ${NO_ACCESS_FEE_PCT} % avgift på arbetspriset enligt villkoren.`);
  notifyAdmins('Städare kommer inte in',
`Bokning #${booking.id} (${req.user.name}): ${note || 'ingen beskrivning'}. Timer till ${deadline ? deadline.toISOString() : ''}.`);
  liveResponse(req, res, booking.id);
});
app.post('/api/bookings/:id/no-access/resolve', auth, requireRole('customer', 'worker', 'admin'), (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
  const isCustomer = req.user.role === 'customer'&& booking.customer_id === req.user.id;
  const isWorker = req.user.role === 'worker'&& booking.worker_id === req.user.id;
  if (!isCustomer && !isWorker && req.user.role !== 'admin')
    return res.status(403).json({ error: 'Detta är inte din bokning'});
  if (!booking.no_access_at || booking.no_access_resolved_at)
    return res.status(409).json({ error: 'Inget aktivt ”kommer inte in” att lösa'});
  db.prepare(`UPDATE bookings SET no_access_resolved_at=datetime('now'),
      live_phase= 'arrived',
      customer_arrived_notice_at=CASE WHEN ? THEN datetime('now') ELSE customer_arrived_notice_at END
    WHERE id=?`).run(isCustomer ? 1 : 0, booking.id);
  recordEvent(booking.id, req.user.id, 'no_access_resolved',
    isCustomer ? 'Kunden är framme / släpper in städaren – timern stoppad'
      : isWorker ? 'Städaren kom in – timern stoppad': 'Admin markerade insläppet löst');
  const fresh = db.prepare('SELECT * FROM bookings WHERE id=? ').get(booking.id);
  insertChatSystemMessage(fresh, req.user.role === 'admin'
    ? { ...req.user, role: 'customer'} : req.user,
    isCustomer ? 'Jag är framme nu och släpper in dig!': 'Jag kom in nu, tack!');
  if (isCustomer && booking.worker_id) notify(booking.worker_id, 'Kunden släpper in dig',
'Kunden är framme – ”kommer inte in”-timern är stoppad.');
  if (isWorker) notify(booking.customer_id, 'Städaren kom in',
`${req.user.name} har kommit in och timern är stoppad.`);
  liveResponse(req, res, booking.id);
});
app.post('/api/bookings/:id/no-access/cancel', auth, requireRole('worker', 'admin'), (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
  if (req.user.role === 'worker'&& booking.worker_id !== req.user.id)
    return res.status(403).json({ error: 'Detta är inte ditt uppdrag'});
  if (booking.status !== 'accepted'|| !booking.no_access_at || booking.no_access_resolved_at)
    return res.status(409).json({ error: 'Inget aktivt ”kommer inte in” att avbryta'});
  const deadline = noAccessDeadline(booking);
  if (deadline && Date.now() < deadline.getTime())
    return res.status(409).json({
      error: `Vänta tills timern gått ut (${NO_ACCESS_WAIT_MINUTES} minuter) innan uppdraget kan avbrytas. Försök under tiden nå kunden via chatt/samtal i appen.`,
      code: 'NO_ACCESS_TIMER_RUNNING', deadline_at: deadline.toISOString(),
      seconds_left: Math.max(0, Math.round((deadline.getTime() - Date.now()) / 1000)) });
  const result = cancelForNoAccess(booking, req.user);
  emitLive(booking.id);
  res.json({ ok: true, cancellation: { ...result, reason: 'no_access',
      fee_pct: NO_ACCESS_FEE_PCT, wait_minutes: NO_ACCESS_WAIT_MINUTES },
    booking: decorateBooking(db.prepare(bookingSelect +'WHERE b.id=? ').get(booking.id), req.user) });
});

// ---------- Försening: snabbknappar + "Jag är framme" ----------
// Båda parter kan meddela försening direkt i appen; det syns i livechatten
// och som notis. Kunden som blir sen till insläppet använder detta, och
// städaren som blir sen på vägen likaså. Privata nummer byts aldrig.
app.post('/api/bookings/:id/delay', auth, requireRole('customer', 'worker'), (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
  const isCustomer = req.user.role === 'customer'&& booking.customer_id === req.user.id;
  const isWorker = req.user.role === 'worker'&& booking.worker_id === req.user.id;
  if (!isCustomer && !isWorker)
    return res.status(403).json({ error: 'Detta är inte din bokning'});
  if (!['accepted', 'in_progress'].includes(booking.status))
    return res.status(409).json({ error: 'Försening meddelas för en accepterad bokning – chatten öppnas när städaren accepterat.'});
  const minutes = Math.round(Number(req.body?.minutes));
  if (!DELAY_OPTIONS.includes(minutes))
    return res.status(400).json({ error: `Välj försening: ${DELAY_OPTIONS.join(', ')} minuter`, delay_options: DELAY_OPTIONS });
  const note = String(req.body?.note || '').trim().slice(0, 300);
  if (contactViolation(req.user.id, 'delay_note', note, booking.id))
    return res.status(400).json({ error: CONTACT_WARNING });
  if (isWorker) {
    db.prepare(`UPDATE bookings SET worker_delay_minutes=?, worker_delay_at=datetime('now'),
        worker_delay_note=?, worker_arrived_notice_at= '',
        eta_minutes=CASE WHEN live_phase= 'on_the_way'AND eta_minutes IS NOT NULL
          THEN eta_minutes+? ELSE eta_minutes END WHERE id=?`)
      .run(minutes, note, minutes, booking.id);
  } else {
    db.prepare(`UPDATE bookings SET customer_delay_minutes=?, customer_delay_at=datetime('now'),
        customer_delay_note=?, customer_arrived_notice_at= ''WHERE id=?`)
      .run(minutes, note, booking.id);
  }
  const fresh = db.prepare('SELECT * FROM bookings WHERE id=? ').get(booking.id);
  const who = isWorker ? 'Städaren': 'Kunden';
  recordEvent(booking.id, req.user.id, 'delay', `${who} blir ca ${minutes} min sen`+ (note ? ': '+ note : ''));
  insertChatSystemMessage(fresh, req.user,
`Jag blir ca ${minutes} minuter sen${note ? ': '+ note : ''}.`);
  const otherId = isWorker ? booking.customer_id : booking.worker_id;
  notify(otherId, `${who} blir ca ${minutes} min sen`,
`Bokning #${booking.id} (${booking.date} kl ${booking.time})`+ (note ?`: ${note}`: '.') +
'Svara i chatten i appen vid behov – privata nummer byts aldrig.');
  if (booking.no_access_at && !booking.no_access_resolved_at)
    notifyAdmins('Försening under ”kommer inte in”',
`Bokning #${booking.id}: ${who.toLowerCase()} blir ca ${minutes} min sen.`);
  liveResponse(req, res, booking.id);
});
app.post('/api/bookings/:id/arrived-notice', auth, requireRole('customer', 'worker'), (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
  const isCustomer = req.user.role === 'customer'&& booking.customer_id === req.user.id;
  const isWorker = req.user.role === 'worker'&& booking.worker_id === req.user.id;
  if (!isCustomer && !isWorker)
    return res.status(403).json({ error: 'Detta är inte din bokning'});
  if (!['accepted', 'in_progress'].includes(booking.status))
    return res.status(409).json({ error: '”Jag är framme” gäller en accepterad bokning'});
  if (isWorker) {
    const lat = validCoord(req.body?.lat, 90), lng = validCoord(req.body?.lng, 180);
    const km = (lat !== null && lng !== null && booking.lat != null && booking.lng != null)
      ? distanceBetween({ lat, lng }, booking).km : null;
    db.prepare(`UPDATE bookings SET worker_arrived_notice_at=datetime('now'),
        checkin_at=COALESCE(NULLIF(checkin_at, ''), datetime('now')),
        checkin_lat=COALESCE(?, checkin_lat), checkin_lng=COALESCE(?, checkin_lng),
        checkin_distance_m=COALESCE(?, checkin_distance_m),
        live_phase=CASE WHEN status= 'accepted'AND live_phase<>'no_access'THEN'arrived'ELSE live_phase END,
        live_location_consent=0, live_lat=NULL, live_lng=NULL WHERE id=?`)
      .run(lat === null ? null : approxCoord(lat), lng === null ? null : approxCoord(lng),
        km === null ? null : Math.round(km * 1000), booking.id);
  } else {
    db.prepare(`UPDATE bookings SET customer_arrived_notice_at=datetime('now'),
        no_access_resolved_at=CASE WHEN no_access_at<>''AND no_access_resolved_at= ''
          THEN datetime('now') ELSE no_access_resolved_at END,
        live_phase=CASE WHEN live_phase= 'no_access'THEN'arrived'ELSE live_phase END
      WHERE id=?`).run(booking.id);
  }
  const fresh = db.prepare('SELECT * FROM bookings WHERE id=? ').get(booking.id);
  recordEvent(booking.id, req.user.id, 'arrived_notice',
    isWorker ?`${req.user.name} är framme`: 'Kunden är framme / släpper in');
  insertChatSystemMessage(fresh, req.user, isWorker
    ? 'Jag är framme nu!'
    : 'Jag är framme nu och släpper in dig!');
  notify(isWorker ? booking.customer_id : booking.worker_id,
    isWorker ? 'Städaren är framme': 'Kunden är framme',
    isWorker
      ?`${req.user.name} är framme vid adressen (bokning #${booking.id}).`
      : 'Kunden är framme och släpper in dig – timern är stoppad om den var igång.');
  liveResponse(req, res, booking.id);
});

// ---------- Klart tidigare & extra tid ----------
// Städaren trycker "Klart tidigare": kunden bekräftar och priset justeras
// till faktisk tid. Extra tid begärs av ena parten och godkänns av den
// andra innan priset höjs. Allt loggas och syns i livechatten.
app.post('/api/bookings/:id/time-requests', auth, requireRole('customer', 'worker'), (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
  const isCustomer = req.user.role === 'customer'&& booking.customer_id === req.user.id;
  const isWorker = req.user.role === 'worker'&& booking.worker_id === req.user.id;
  if (!isCustomer && !isWorker)
    return res.status(403).json({ error: 'Detta är inte din bokning'});
  const type = String(req.body?.type || '');
  if (!['early_finish', 'extra_time'].includes(type))
    return res.status(400).json({ error: 'Välj typ: early_finish (klart tidigare) eller extra_time (extra tid)'});
  const note = String(req.body?.note || '').trim().slice(0, 300);
  if (contactViolation(req.user.id, 'time_request_note', note, booking.id))
    return res.status(400).json({ error: CONTACT_WARNING });
  const pending = pendingTimeRequest(booking.id);
  if (pending)
    return res.status(409).json({ error: 'En tidsförfrågan väntar redan på svar – den måste avgöras först.',
      code: 'TIME_REQUEST_PENDING', time_request: pending });
  let minutes, billedMinutes = 0, calc, newHours;
  if (type === 'early_finish') {
    if (!isWorker)
      return res.status(403).json({ error: 'Det är städaren som markerar ”Klart tidigare” – kunden bekräftar prisjusteringen.'});
    if (booking.status !== 'in_progress')
      return res.status(409).json({ error: '”Klart tidigare” kan bara användas under pågående städning.'});
    if (!booking.job_cleaning_done_at || !booking.job_after_photos_done_at)
      return res.status(409).json({
        error: 'Markera först ”Klart med städningen” och slutför efter-bilderna. Sedan bekräftar kunden prisjusteringen.',
        code: 'FINISH_STEPS_REQUIRED', job_flow: jobFlow(booking) });
    const worked = workedSeconds(booking);
    minutes = Math.max(1, Math.round((worked || 0) / 60));
    billedMinutes = Math.max(EARLY_FINISH_MIN_BILLED_MINUTES, Math.ceil(minutes / 15) * 15);
    const plannedMinutes = Math.round((Number(booking.hours) || 0) * 60);
    if (billedMinutes >= plannedMinutes)
      return res.status(409).json({ error: 'Den bokade tiden är i princip slut – avsluta uppdraget som vanligt till ordinarie pris.'});
    newHours = billedMinutes / 60;
    calc = priceForHours(booking, newHours).calc;
  } else {
    if (!['accepted', 'in_progress'].includes(booking.status) || booking.job_cleaning_done_at)
      return res.status(409).json({ error: 'Extra tid kan begäras innan städningen markerats klar. Fortsätt städa först om mer tid behövs.'});
    minutes = Math.round(Number(req.body?.minutes));
    if (!EXTRA_TIME_OPTIONS.includes(minutes))
      return res.status(400).json({ error: `Välj extra tid: ${EXTRA_TIME_OPTIONS.join(', ')} minuter`,
        extra_time_options: EXTRA_TIME_OPTIONS });
    billedMinutes = minutes;
    newHours = (Number(booking.hours) || 0) + minutes / 60;
    calc = priceForHours(booking, newHours).calc;
  }
  const priceDelta = calc.price - booking.price;
  const info = db.prepare(`INSERT INTO booking_time_requests
      (booking_id,type,requested_by,requested_role,minutes,billed_minutes,price_delta,note)
    VALUES(?,?,?,?,?,?,?,?)`)
    .run(booking.id, type, req.user.id, req.user.role, minutes, billedMinutes, priceDelta, note);
  const request = timeRequestRow(db.prepare('SELECT * FROM booking_time_requests WHERE id=? ')
    .get(info.lastInsertRowid));
  const otherId = isWorker ? booking.customer_id : booking.worker_id;
  if (type === 'early_finish') {
    recordEvent(booking.id, req.user.id, 'early_finish_requested',
`${req.user.name} är klar tidigare efter ${minutes} min – priset justeras med ${priceDelta} kr vid kundens bekräftelse`);
    insertChatSystemMessage(booking, req.user,
`Jag är klar tidigare! Faktisk tid ${minutes} min (debiteras ${billedMinutes} min). `+
' Bekräfta i appen så avslutas uppdraget.');
    notify(otherId, 'Klart tidigare – bekräfta prisjusteringen',
`${req.user.name} är klar efter ${minutes} minuter i stället för bokade ${booking.hours} tim.`+
`Bekräfta i appen så justeras priset från ${booking.price} kr till ${calc.price} kr (du får ${Math.abs(priceDelta)} kr tillbaka, testläge) och uppdraget avslutas.`);
  } else {
    recordEvent(booking.id, req.user.id, 'extra_time_requested',
`${req.user.name} begär ${minutes} min extra tid (+${priceDelta} kr)`);
    insertChatSystemMessage(booking, req.user,
`Jag föreslår ${minutes} minuter extra tid – godkänn i appen om det passar.`);
    notify(otherId, 'Förslag om extra tid',
`${req.user.name} föreslår ${minutes} minuter extra städning för bokning #${booking.id}. `+
(otherId === booking.worker_id
  ? `Din del blir ${calc.worker_amount} kr före skatt (serviceavgift redan dragen). `
  : `Priset ökar med ${priceDelta} kr till ${calc.price} kr. `) +
'Godkänn eller avvisa i appen – utan godkännande debiteras inget extra.');
  }
  liveResponse(req, res, booking.id, { time_request: timeRequestForViewer(request, req.user) });
});
function loadTimeRequest(req, res) {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) { res.status(404).json({ error: 'Bokningen finns inte'}); return null; }
  const request = timeRequestRow(db.prepare(
'SELECT * FROM booking_time_requests WHERE id=? AND booking_id=? ')
    .get(req.params.requestId, booking.id));
  if (!request) { res.status(404).json({ error: 'Tidsförfrågan finns inte'}); return null; }
  if (request.status !== 'pending') {
    res.status(409).json({ error: 'Tidsförfrågan är redan avgjord'}); return null;
  }
  return { booking, request };
}
app.post('/api/bookings/:id/time-requests/:requestId/approve', auth,
  requireRole('customer', 'worker', 'admin'), (req, res) => {
  const ctx = loadTimeRequest(req, res); if (!ctx) return;
  const { booking, request } = ctx;
  const isCustomer = req.user.role === 'customer'&& booking.customer_id === req.user.id;
  const isWorker = req.user.role === 'worker'&& booking.worker_id === req.user.id;
  if (req.user.role !== 'admin'&& !isCustomer && !isWorker)
    return res.status(403).json({ error: 'Detta är inte din bokning'});
  if (req.user.id === request.requested_by)
    return res.status(403).json({ error: 'Motparten måste godkänna tidsförfrågan – du kan inte godkänna din egen.'});
  if (request.type === 'early_finish'&& req.user.role === 'worker')
    return res.status(403).json({ error: 'Kunden bekräftar ”Klart tidigare” och prisjusteringen.'});
  let calc, newHours;
  if (request.type === 'early_finish') {
    if (booking.status !== 'in_progress')
      return res.status(409).json({ error: 'Uppdraget pågår inte längre'});
    newHours = request.billed_minutes / 60;
    calc = priceForHours(booking, newHours).calc;
  } else {
    if (!['accepted', 'in_progress'].includes(booking.status))
      return res.status(409).json({ error: 'Extra tid kan bara läggas till en accepterad eller pågående bokning'});
    newHours = (Number(booking.hours) || 0) + request.minutes / 60;
    const workerRow = db.prepare('SELECT * FROM users WHERE id=?').get(booking.worker_id);
    if (workerRow) {
      const check = workerAvailabilityForSlot(workerRow, booking.date, booking.time, newHours, booking.id, booking, new Date(), { allowPast: true });
      // Arbetstidsfönstret får överskridas vid godkänd extra tid, men
      // aldrig överlapp mot nästa uppdrag. Tight restid kräver
      // arbetarens "Jag hinner – acceptera" (implicit om arbetaren föreslog).
      if (!check.available && check.reason === 'booked_overlap')
        return res.status(409).json({ error: check.label, code: 'WORKER_UNAVAILABLE',
          availability: check, travel_plan: check.travel_plan });
      const travelConfirmed = [true, 1, '1', 'true', 'yes'].includes(
        req.body?.travel_confirmed ?? req.body?.confirm_travel)
        || request.requested_by === booking.worker_id;
      if (check.requires_travel_confirmation && !travelConfirmed)
        return res.status(409).json({
          error: check.travel_plan.question + ' Arbetaren måste bekräfta att hen hinner till nästa adress.',
          code: 'TRAVEL_CONFIRMATION_REQUIRED', availability: check,
          travel_plan: check.travel_plan });
    }
    calc = priceForHours(booking, newHours).calc;
  }
  const delta = applyPriceCalc(booking, calc, newHours);
  db.prepare(`UPDATE booking_time_requests SET status= 'approved', price_delta=?,
      decided_at=datetime('now'), decided_by=? WHERE id=?`)
    .run(delta, req.user.id, request.id);
  if (request.type === 'early_finish') {
    db.prepare('UPDATE bookings SET actual_worked_minutes=? WHERE id=? ')
      .run(request.minutes, booking.id);
    recordEvent(booking.id, req.user.id, 'early_finish_approved',
`Klart tidigare bekräftat: faktisk tid ${request.minutes} min, debiteras ${request.billed_minutes} min, pris ${calc.price} kr (${delta} kr)`);
    insertChatSystemMessage(booking, req.user.role === 'admin'
      ? { ...req.user, role: 'customer'} : req.user,
'Klart tidigare bekräftat. Tack för idag!');
    const workerUser = db.prepare('SELECT * FROM users WHERE id=? ').get(booking.worker_id);
    finishBooking(db.prepare('SELECT * FROM bookings WHERE id=? ').get(booking.id),
      workerUser || req.user,
`${workerUser?.name || 'Städaren'} blev klar tidigare (${request.minutes} min) – priset justerades till ${calc.price} kr`);
    notify(booking.worker_id, 'Klart tidigare bekräftat',
`Kunden bekräftade. Du får ${calc.worker_amount} kr för ${request.billed_minutes} debiterade minuter (släpps efter 48h/bekräftelse som vanligt).`);
    notify(booking.customer_id, 'Priset har justerats',
`Städningen blev klar på ${request.minutes} minuter. Nytt pris ${calc.price} kr – ${Math.abs(delta)} kr återbetalas till dig (testläge).`);
  } else {
    recordEvent(booking.id, req.user.id, 'extra_time_approved',
`${request.minutes} min extra tid godkänd – nytt pris ${calc.price} kr (+${delta} kr), total tid ${newHours} tim`);
    insertChatSystemMessage(booking, req.user.role === 'admin'
      ? { ...req.user, role: 'customer'} : req.user,
`Extra tid godkänd: +${request.minutes} min.`);
    notify(request.requested_by, 'Extra tid godkänd',
`${request.minutes} minuter extra är godkänt för bokning #${booking.id}, total tid ${newHours} tim. ` +
(request.requested_by === booking.worker_id
  ? `Din del är ${calc.worker_amount} kr före skatt (serviceavgift redan dragen).`
  : `Nytt pris ${calc.price} kr.`));
    const otherId = request.requested_by === booking.customer_id
      ? booking.worker_id : booking.customer_id;
    if (otherId && otherId !== req.user.id) notify(otherId, 'Extra tid tillagd',
`Bokning #${booking.id} förlängdes med ${request.minutes} minuter. ` +
(otherId === booking.worker_id
  ? `Din del är ${calc.worker_amount} kr före skatt (serviceavgift redan dragen).`
  : `Nytt pris ${calc.price} kr.`));
  }
  liveResponse(req, res, booking.id, req.user.role === 'worker'
    ? { time_request: timeRequestForViewer(
          db.prepare('SELECT * FROM booking_time_requests WHERE id=? ').get(request.id), req.user),
        worker_amount: calc.worker_amount }
    : { time_request: timeRequestRow(
          db.prepare('SELECT * FROM booking_time_requests WHERE id=? ').get(request.id)),
        price_delta: delta, new_price: calc.price });
});
app.post('/api/bookings/:id/time-requests/:requestId/reject', auth,
  requireRole('customer', 'worker', 'admin'), (req, res) => {
  const ctx = loadTimeRequest(req, res); if (!ctx) return;
  const { booking, request } = ctx;
  const isCustomer = req.user.role === 'customer'&& booking.customer_id === req.user.id;
  const isWorker = req.user.role === 'worker'&& booking.worker_id === req.user.id;
  if (req.user.role !== 'admin'&& !isCustomer && !isWorker)
    return res.status(403).json({ error: 'Detta är inte din bokning'});
  if (req.user.id === request.requested_by)
    return res.status(403).json({ error: 'Du kan avbryta din egen förfrågan i stället för att avvisa den.'});
  db.prepare(`UPDATE booking_time_requests SET status= 'rejected',
      decided_at=datetime('now'), decided_by=? WHERE id=?`).run(req.user.id, request.id);
  recordEvent(booking.id, req.user.id, request.type +'_rejected',
    request.type === 'early_finish'
      ? 'Kunden bekräftade inte ”Klart tidigare” – ordinarie pris/tid gäller'
      : 'Extra tid avvisades – ordinarie pris/tid gäller');
  insertChatSystemMessage(booking, req.user.role === 'admin'
    ? { ...req.user, role: 'customer'} : req.user,
    request.type === 'early_finish'
      ? 'Jag bekräftar inte klart tidigare just nu – fortsätt gärna den bokade tiden eller skriv här.'
      : 'Extra tid passar inte just nu – vi kör på bokad tid.');
  notify(request.requested_by, 'Tidsförfrågan avvisades',
    request.type === 'early_finish'
      ? 'Kunden bekräftade inte ”Klart tidigare”. Ordinarie pris gäller om du avslutar nu – skriv i chatten vid behov.'
      : 'Extra tid avvisades. Ordinarie bokad tid och pris gäller.');
  liveResponse(req, res, booking.id, {
    time_request: timeRequestForViewer(db.prepare('SELECT * FROM booking_time_requests WHERE id=? ').get(request.id), req.user) });
});
app.post('/api/bookings/:id/time-requests/:requestId/cancel', auth,
  requireRole('customer', 'worker'), (req, res) => {
  const ctx = loadTimeRequest(req, res); if (!ctx) return;
  const { booking, request } = ctx;
  if (request.requested_by !== req.user.id)
    return res.status(403).json({ error: 'Bara den som skapade förfrågan kan avbryta den'});
  db.prepare(`UPDATE booking_time_requests SET status= 'cancelled',
      decided_at=datetime('now'), decided_by=? WHERE id=?`).run(req.user.id, request.id);
  recordEvent(booking.id, req.user.id, request.type +'_cancelled', 'Tidsförfrågan avbröts');
  const otherId = req.user.id === booking.customer_id ? booking.worker_id : booking.customer_id;
  if (otherId) notify(otherId, 'Tidsförfrågan avbröts',
`Förfrågan om ${request.type === 'early_finish'? 'klart tidigare': 'extra tid'} för bokning #${booking.id} avbröts. Ordinarie tid/pris gäller.`);
  liveResponse(req, res, booking.id, {
    time_request: timeRequestForViewer(db.prepare('SELECT * FROM booking_time_requests WHERE id=? ').get(request.id), req.user) });
});

// Kontakta admin direkt från uppdraget (arbetare eller kund).
app.post('/api/bookings/:id/contact-admin', auth, requireRole('worker', 'customer'), (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
  const isWorker = req.user.role === 'worker'&& booking.worker_id === req.user.id;
  const isCustomer = req.user.role === 'customer'&& booking.customer_id === req.user.id;
  if (!isWorker && !isCustomer)
    return res.status(403).json({ error: 'Du kan bara kontakta admin om dina egna uppdrag/bokningar'});
  if (['cancelled'].includes(booking.status))
    return res.status(409).json({ error: 'Bokningen är avbokad'});
  const body = String(req.body?.message || '').trim().slice(0, 1000);
  if (body.length < 3) return res.status(400).json({ error: 'Skriv ett meddelande till admin'});
  if (contactViolation(req.user.id, 'admin_message', body, booking.id))
    return res.status(400).json({ error: CONTACT_WARNING });
  const info = db.prepare(`INSERT INTO booking_messages(booking_id,sender_id,sender_role,body)
    VALUES(?,?,?,?)`).run(booking.id, req.user.id, req.user.role, body);
  recordEvent(booking.id, req.user.id, 'admin_message',
`${req.user.name} (${req.user.role === 'worker'? 'arbetare': 'kund'}) kontaktade admin`);
  notifyAdmins('Meddelande om pågående uppdrag',
`Bokning #${booking.id} – ${req.user.name} (${req.user.role === 'worker'? 'arbetare': 'kund'}): ${body}`);
  emitLive(booking.id);
  res.status(201).json({ ok: true,
    message: db.prepare('SELECT * FROM booking_messages WHERE id=? ').get(info.lastInsertRowid) });
});

// ---------- Inbyggd navigation till kundens adress ----------
// Endast accepterad arbetare eller admin får exakt adress/rutt. Google
// Directions används om servernyckel finns; annars ungefärlig rutt.
const NAV_MODES = {
  walking: { google: 'walking', speed: 5, factor: 1.15 },
  bicycling: { google: 'bicycling', speed: 15, factor: 1.2 },
  driving: { google: 'driving', speed: 32, factor: 1.3 },
  transit: { google: 'transit', speed: 22, factor: 1.25 },
};
function decodePolyline(encoded) {
  const points = []; let index = 0, lat = 0, lng = 0;
  while (index < encoded.length) {
    let shift = 0, result = 0, byte;
    do { byte = encoded.charCodeAt(index++) - 63; result |= (byte & 0x1f) << shift; shift += 5; } while (byte >= 0x20);
    lat += (result & 1) ? ~(result >> 1) : (result >> 1);
    shift = 0; result = 0;
    do { byte = encoded.charCodeAt(index++) - 63; result |= (byte & 0x1f) << shift; shift += 5; } while (byte >= 0x20);
    lng += (result & 1) ? ~(result >> 1) : (result >> 1);
    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}
const stripHtml = (s) => String(s || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
app.get('/api/bookings/:id/navigation', auth, async (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=?').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte' });
  const isAdmin = req.user.role === 'admin';
  const isAssignedWorker = req.user.role === 'worker' && booking.worker_id === req.user.id
    && ['accepted', 'in_progress'].includes(booking.status);
  if (!isAdmin && !isAssignedWorker)
    return res.status(403).json({ error: 'Navigation visas bara för accepterad arbetare eller admin' });
  const mode = NAV_MODES[req.query.mode] ? req.query.mode : 'driving';
  const lang = req.query.lang === 'en' ? 'en' : 'sv';
  let destination = booking.lat != null && booking.lng != null
    ? { lat: Number(booking.lat), lng: Number(booking.lng), source: booking.location_source || 'saved' } : null;
  if (!destination) {
    const geo = await geocodeAddress({ address: booking.address, postal_code: booking.postal_code, city: booking.city });
    if (geo) {
      destination = { lat: geo.lat, lng: geo.lng, source: geo.source };
      db.prepare(`UPDATE bookings SET lat=?, lng=?, location_source=?,
        location_updated_at=datetime('now') WHERE id=?`).run(geo.lat, geo.lng, geo.source || '', booking.id);
    }
  }
  if (!destination) return res.status(422).json({ error: 'Adressens plats saknas ännu – kontrollera adressen eller kontakta admin.' });
  const worker = booking.worker_id ? db.prepare('SELECT * FROM users WHERE id=?').get(booking.worker_id) : null;
  const queryLat = validCoord(req.query.lat, 90), queryLng = validCoord(req.query.lng, 180);
  const fallbackOrigin = worker ? workerPosition(worker) : null;
  const origin = queryLat !== null && queryLng !== null
    ? { lat: queryLat, lng: queryLng, source: 'current' }
    : fallbackOrigin?.lat != null ? { lat: fallbackOrigin.lat, lng: fallbackOrigin.lng, source: fallbackOrigin.source } : null;
  const address = [booking.address, booking.postal_code, booking.city].filter(Boolean).join(', ');
  const external = new URLSearchParams({ api: '1', destination: address || `${destination.lat},${destination.lng}`,
    travelmode: NAV_MODES[mode].google });
  if (origin) external.set('origin', `${origin.lat},${origin.lng}`);
  const base = {
    booking_id: booking.id, mode,
    destination: { ...destination, address,
      approximate: ['postal', 'city'].includes(destination.source) },
    origin, external_url: `https://www.google.com/maps/dir/?${external}`,
    arrived: origin ? haversineKm(origin.lat, origin.lng, destination.lat, destination.lng) <= 0.15 : false,
  };
  if (!origin) return res.json({ ...base, provider: 'none', distance_km: null,
    duration_minutes: null, eta_at: null, route_points: [destination], steps: [] });

  const key = process.env.GOOGLE_MAPS_API_KEY || '';
  if (key) {
    try {
      const q = new URLSearchParams({ origin: `${origin.lat},${origin.lng}`,
        destination: `${destination.lat},${destination.lng}`, mode: NAV_MODES[mode].google,
        language: lang, region: 'se', key });
      if (mode === 'driving') q.set('departure_time', 'now');
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 6000);
      const response = await fetch(`https://maps.googleapis.com/maps/directions/json?${q}`, { signal: ctrl.signal });
      clearTimeout(timer);
      const data = await response.json().catch(() => ({}));
      const leg = data?.routes?.[0]?.legs?.[0];
      if (data?.status === 'OK' && leg) {
        const duration = Math.max(1, Math.round((leg.duration_in_traffic?.value || leg.duration?.value || 0) / 60));
        return res.json({ ...base, provider: 'google',
          distance_km: Math.round((leg.distance?.value || 0) / 100) / 10,
          distance_text: leg.distance?.text || '', duration_minutes: duration,
          duration_text: leg.duration_in_traffic?.text || leg.duration?.text || '',
          eta_at: new Date(Date.now() + duration * 60000).toISOString(),
          route_points: decodePolyline(data.routes[0].overview_polyline?.points || ''),
          steps: (leg.steps || []).map(s => ({ instruction: stripHtml(s.html_instructions),
            distance_text: s.distance?.text || '', duration_text: s.duration?.text || '',
            travel_mode: s.travel_mode || '' })) });
      }
      console.warn('Google Directions gav ingen rutt, använder fallback:', data?.status || response.status);
    } catch (e) { console.warn('Google Directions misslyckades, använder fallback:', e.message); }
  }
  const straightKm = haversineKm(origin.lat, origin.lng, destination.lat, destination.lng) || 0;
  const distanceKm = Math.round(straightKm * NAV_MODES[mode].factor * 10) / 10;
  const duration = Math.max(1, Math.round(distanceKm / NAV_MODES[mode].speed * 60) + (mode === 'transit' ? 8 : 2));
  return res.json({ ...base, provider: 'fallback', approximate: true,
    distance_km: distanceKm, duration_minutes: duration,
    eta_at: new Date(Date.now() + duration * 60000).toISOString(),
    route_points: [origin, destination], steps: [] });
});

// SOS för arbetare under uppdrag: larmar admin direkt, pausar jobbet,
// kunden får lugnt besked. Ersätter aldrig 112 vid akut fara.
app.post('/api/bookings/:id/sos', auth, requireRole('worker'), (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=?').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte' });
  if (booking.worker_id !== req.user.id)
    return res.status(403).json({ error: 'Bara den tilldelade arbetaren kan larma SOS för uppdraget' });
  if (!['accepted', 'in_progress'].includes(booking.status))
    return res.status(409).json({ error: 'SOS kan användas under ett accepterat/pågående uppdrag' });
  const note = String(req.body?.note || '').trim().slice(0, 500);
  let alert = db.prepare("SELECT * FROM sos_alerts WHERE booking_id=? AND status='open' ORDER BY id DESC LIMIT 1").get(booking.id);
  if (!alert) {
    const info = db.prepare(`INSERT INTO sos_alerts(booking_id,worker_id,note,lat,lng) VALUES(?,?,?,?,?)`)
      .run(booking.id, req.user.id, note, validCoord(req.body?.lat, 90), validCoord(req.body?.lng, 180));
    alert = db.prepare('SELECT * FROM sos_alerts WHERE id=?').get(info.lastInsertRowid);
    if (booking.status === 'in_progress' && booking.live_phase !== 'paused')
      db.prepare(`UPDATE bookings SET live_phase='paused', paused_at=datetime('now'),
        pause_reason='safety', pause_note='SOS-larm – admin kontaktad' WHERE id=?`).run(booking.id);
    recordEvent(booking.id, req.user.id, 'sos', 'SOS-larm från arbetaren – admin kontaktad direkt');
    notifyAdmins('SOS-LARM från arbetare',
      `${req.user.name} har tryckt SOS under bokning #${booking.id} (${booking.date} kl ${booking.time}, ${booking.address}, ${booking.postal_code} ${booking.city}).` +
      (note ? ` Meddelande: ${note}` : '') + ' Kontakta arbetaren direkt i appen.');
    notify(booking.customer_id, 'Uppdatering om din städning',
      'Städaren har bett Dclean admin om hjälp under uppdraget och arbetet är pausat. Admin hanterar det nu – vid akut fara ring alltid 112.');
    emitLive(booking.id);
  }
  res.status(201).json({ ok: true, sos: { id: alert.id, active: true, created_at: alert.created_at },
    message: 'SOS skickat till Dclean admin. Vid akut fara ring 112.' });
});
app.post('/api/admin/sos/:id/resolve', auth, requireRole('admin'), (req, res) => {
  const alert = db.prepare('SELECT * FROM sos_alerts WHERE id=?').get(req.params.id);
  if (!alert) return res.status(404).json({ error: 'SOS-larmet finns inte' });
  db.prepare(`UPDATE sos_alerts SET status='resolved', resolved_at=datetime('now'), resolved_by=? WHERE id=?`)
    .run(req.user.id, alert.id);
  recordEvent(alert.booking_id, req.user.id, 'sos_resolved', 'Admin markerade SOS-larmet som löst');
  notify(alert.worker_id, 'SOS-larmet är löst', 'Admin har markerat ditt SOS-larm som löst. Ta hand om dig.');
  auditAdmin(req, 'support.sos_resolve', { targetType: 'sos_alert', targetId: alert.id,
    targetUserId: alert.worker_id, details: { booking_id: alert.booking_id } });
  emitLive(alert.booking_id);
  res.json({ ok: true });
});

// Live-vy för en bokning: status, händelselogg och meddelandetråd.
app.get('/api/bookings/:id/live', auth, (req, res) => {
  processDueConfirmations();
  const booking = db.prepare(bookingSelect +'WHERE b.id=? ').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
  const isAdmin = req.user.role === 'admin';
  if (!isAdmin && booking.customer_id !== req.user.id && booking.worker_id !== req.user.id)
    return res.status(403).json({ error: 'Detta är inte din bokning'});
  const events = db.prepare(`SELECT e.*, u.name actor_name FROM booking_events e
    LEFT JOIN users u ON u.id=e.actor_id WHERE e.booking_id=? ORDER BY e.id`).all(booking.id);
  let messages = db.prepare(`SELECT m.*, u.name sender_name FROM booking_messages m
    JOIN users u ON u.id=m.sender_id WHERE m.booking_id=? AND m.channel= 'admin'ORDER BY m.id`).all(booking.id);
  if (!isAdmin) {
    // Kund ser bara sin egen tråd med admin, arbetare bara sin egen.
    messages = messages.filter(m => m.sender_id === req.user.id || m.recipient_id === req.user.id);
  }
  const safeEvents = req.user.role === 'worker' ? events.map(e => {
    const safe = {
      cancelled: 'Bokningen avbokades.',
      no_access_cancelled: 'Uppdraget avbröts efter väntetiden utan insläpp.',
      early_finish_requested: 'Klart tidigare begärdes.',
      extra_time_requested: 'Extra tid begärdes.',
      early_finish_approved: 'Klart tidigare bekräftades.',
      extra_time_approved: 'Extra tid godkändes.',
      completed: 'Uppdraget slutfördes.',
    };
    return safe[e.type] ? { ...e, message: safe[e.type] } : e;
  }) : events;
  res.json({ booking: decorateBooking(booking, req.user), events: safeEvents, messages, pause_reasons: PAUSE_REASONS });
});

// Chatt + samtal mellan kund och accepterad arbetare (se chat.js).
registerChatRoutes(app, { auth, requireRole, notify, io, contactViolation, CONTACT_WARNING });

// Avbokning med regler: gratis >24h före start (och alltid om uppdraget
// ännu inte accepterats eller admin avbokar). Sen avbokning av accepterat
// uppdrag: 50 % avgift, arbetaren får avgiften minus serviceavgift,
// resten återbetalas till kunden.
app.post('/api/bookings/:id/cancel', auth, requireRole('customer', 'admin'), (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
  if (req.user.role === 'customer'&& booking.customer_id !== req.user.id)
    return res.status(403).json({ error: 'Detta är inte din bokning'});
  if (!['pending', 'accepted'].includes(booking.status))
    return res.status(409).json({ error: 'Bokningen kan inte avbokas i detta läge – kontakta Dclean'});
  const startAt = bookingStartAt(booking);
  const hoursUntil = startAt ? (startAt - new Date()) / 3600000 : null;
  const isLate = req.user.role === 'customer'&& booking.status === 'accepted'&& booking.worker_id
    && hoursUntil !== null && hoursUntil < CANCELLATION_FREE_HOURS;
  const laborPrice = Math.max(0, booking.price - (Number(booking.supplies_fee) || 0));
  const fee = isLate ? Math.round(laborPrice * LATE_CANCELLATION_FEE_PCT / 100) : 0;
  const platformAmount = fee ? Math.round(fee * (Number(booking.commission_pct) || 15) / 100) : 0;
  const workerComp = fee - platformAmount;
  const refund = booking.price - fee;
  db.prepare(`UPDATE bookings SET status= 'cancelled', live_phase= 'cancelled',
      live_location_consent=0, live_lat=NULL, live_lng=NULL,
      cancelled_at=datetime('now'), cancelled_by=?, cancellation_fee=?,
      cancellation_worker_amount=?, cancellation_platform_amount=?, cancellation_refund=?
    WHERE id=?`).run(req.user.id, fee, workerComp, platformAmount, refund, booking.id);
  const pay = db.prepare('SELECT * FROM payments WHERE booking_id=? ORDER BY id LIMIT 1').get(booking.id);
  if (pay) {
    if (fee > 0) {
      db.prepare(`UPDATE payments SET status= 'partially_refunded', payout_status= 'released',
          refund_amount=?, cancellation_fee=?, commission_amount=?, worker_amount=?,
          payout_date=?, released_at=datetime('now') WHERE id=?`)
        .run(refund, fee, platformAmount, workerComp, todayStr(), pay.id);
    } else {
      db.prepare(`UPDATE payments SET status= 'refunded', payout_status= 'refunded',
          refund_amount=amount WHERE id=?`).run(pay.id);
    }
  }
  recordEvent(booking.id, req.user.id, 'cancelled',
    fee > 0 ?`Sen avbokning: avgift ${fee} kr, städaren får ${workerComp} kr, ${refund} kr återbetalas`
      : 'Avbokad utan avgift, hela beloppet återbetalas');
  if (booking.worker_id) notify(booking.worker_id,
    fee > 0 ? 'Sen avbokning – du får ersättning': 'Bokning avbokad',
    fee > 0
      ?`Bokning #${booking.id} (${booking.date} kl ${booking.time}) avbokades mindre än 24 timmar före start. Du får ${workerComp} kr i ersättning för den reserverade tiden.`
      : `Bokning #${booking.id} (${booking.date} kl ${booking.time}) har avbokats utan avgift.`);
  else if (booking.requested_worker_id) notify(booking.requested_worker_id, 'Bokning avbokad',
`Förfrågan om bokning #${booking.id} (${booking.date} kl ${booking.time}) har avbokats.`);
  if (req.user.role === 'admin') notify(booking.customer_id, 'Din bokning har avbokats',
`Bokning #${booking.id} avbokades av Dclean. Hela beloppet (${refund} kr) återbetalas (testläge).`);
  emitLive(booking.id);
  res.json({ ok: true,
    cancellation: { fee, worker_compensation: workerComp, platform_amount: platformAmount,
      refund, late: Boolean(isLate), free_hours: CANCELLATION_FREE_HOURS },
    booking: decorateBooking(db.prepare(bookingSelect +'WHERE b.id=? ').get(booking.id), req.user) });
});

// Arbetaren checkar in vid ankomst: tid + ungefärlig position sparas.
// Positionen används bara för att visa avstånd till bokningsadressen.
app.post('/api/bookings/:id/checkin', auth, requireRole('worker'), (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
  if (booking.worker_id !== req.user.id)
    return res.status(403).json({ error: 'Detta är inte ditt uppdrag – endast den bokade arbetaren kan checka in'});
  if (req.user.id_card_status === 'blocked')
    return res.status(403).json({ error: 'Ditt Dclean-ID är spärrat av admin – kontakta Dclean.', code: 'ID_CARD_BLOCKED'});
  if (booking.status !== 'accepted')
    return res.status(409).json({ error: 'Incheckning kan bara göras för ett accepterat uppdrag'});
  const lat = validCoord(req.body?.lat, 90), lng = validCoord(req.body?.lng, 180);
  const km = (lat !== null && lng !== null && booking.lat != null && booking.lng != null)
    ? distanceBetween({ lat, lng }, booking).km : null;
  db.prepare(`UPDATE bookings SET checkin_at=datetime('now'), checkin_lat=?, checkin_lng=?,
    checkin_distance_m=?, live_phase= 'arrived', live_location_consent=0,
    live_lat=NULL, live_lng=NULL WHERE id=?`)
    .run(lat === null ? null : approxCoord(lat), lng === null ? null : approxCoord(lng),
      km === null ? null : Math.round(km * 1000), booking.id);
  recordEvent(booking.id, req.user.id, 'arrived', `${req.user.name} checkade in på plats`);
  const entryMode = normalizeEntryMode(booking.entry_mode);
  notify(booking.customer_id, 'Din städare har checkat in',
`${req.user.name} (${req.user.worker_code || ''}) är på plats.`+
    (entryMode === 'home'? 'Kontrollera ID-kortet vid dörren innan arbetet startar.'
      : entryMode === 'keybox'? 'Städaren använder nyckel/kod enligt dina instruktioner och bekräftar insläppet i appen.'
      : 'Städaren skickar position och foto för fjärrverifiering – godkänn insläppet i appen.'));
  emitLive(booking.id);
  res.json({ ok: true, booking: decorateBooking(db.prepare(bookingSelect +'WHERE b.id=? ').get(booking.id), req.user) });
});

// Kunden verifierar vid dörren att rätt person kommit: skannar QR-koden
// (klistrar in QR-innehållet) eller skriver arbetar-ID + engångskod.
// Fel ID/kod loggas och admin + arbetare notifieras (möjlig ersättare).
app.post('/api/bookings/:id/verify-identity', auth, requireRole('customer', 'admin'), (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
  if (req.user.role === 'customer'&& booking.customer_id !== req.user.id)
    return res.status(403).json({ error: 'Detta är inte din bokning'});
  if (!booking.worker_id)
    return res.status(409).json({ error: 'Ingen städare är tilldelad bokningen ännu'});
  if (!['accepted', 'in_progress'].includes(booking.status))
    return res.status(409).json({ error: 'Identiteten verifieras vid ankomst, innan arbetet startar'});
  if (normalizeEntryMode(booking.entry_mode) !== 'home'&& req.body?.admin_override !== true)
    return res.status(409).json({
      error: normalizeEntryMode(booking.entry_mode) === 'keybox'
        ? 'Denna bokning har nyckel/kodlåda – städaren bekräftar insläppet i appen efter incheckning.'
        : 'Denna bokning har fjärrverifiering – godkänn städarens incheckning med position och foto i appen.',
      code: 'ENTRY_MODE_MISMATCH', entry_mode: normalizeEntryMode(booking.entry_mode) });
  const worker = db.prepare('SELECT * FROM users WHERE id=? ').get(booking.worker_id);
  let givenCode = String(req.body?.worker_code || '').trim().toUpperCase();
  let givenOtp = String(req.body?.one_time_code || '').trim();
  const qr = String(req.body?.qr_payload || '').trim();
  let method = 'code';
  if (qr) {
    method = 'qr';
    const parts = qr.split('|');
    if (parts[0] === 'DCLEAN-ID'&& parts.length >= 3) { givenCode = parts[1].toUpperCase(); givenOtp = parts[2]; }
    else return res.status(400).json({ error: 'QR-koden känns inte igen som ett Dclean ID-kort'});
  }
  if (req.user.role === 'admin'&& req.body?.admin_override === true) method = 'admin';
  const reject = (status, error, reason) => {
    db.prepare(`INSERT INTO identity_checks(booking_id,worker_id,worker_code,checked_by,method,result,reason)
      VALUES(?,?,?,?,?, 'rejected',?)`).run(booking.id, worker.id, givenCode, req.user.id, method, reason);
    db.prepare("SELECT id FROM users WHERE role= 'admin'").all()
      .forEach(a => notify(a.id, 'Misslyckad ID-verifiering',
`Bokning #${booking.id}: ${reason} Förväntat ${worker.worker_code}, angivet ${givenCode || '(tomt)'}.`));
    return res.status(status).json({ error, code: 'IDENTITY_REJECTED',
      expected_worker: { name: worker.name, worker_code: worker.worker_code,
        photo_url: worker.photo ? '/uploads/photos/'+ worker.photo : ''} });
  };
  if (worker.id_card_status === 'blocked')
    return reject(403, 'Denna städares Dclean-ID är spärrat. Släpp inte in personen – kontakta Dclean.', 'Spärrat arbetar-ID');
  if (method !== 'admin') {
    if (!givenCode || givenCode !== String(worker.worker_code || '').toUpperCase())
      return reject(400, `Fel arbetar-ID. Personen vid dörren ska vara ${worker.name} med ID ${worker.worker_code}. Släpp inte in någon annan.`, 'Fel arbetar-ID angivet');
    if (!idCodeValid(worker, givenOtp))
      return reject(400, 'Engångskoden är fel eller har gått ut. Be städaren öppna sitt ID-kort i appen och visa en ny kod.', 'Fel/utgången engångskod');
  }
  db.prepare(`UPDATE bookings SET identity_verified_at=datetime('now'), identity_verified_by=?,
    identity_method=?, live_phase=CASE WHEN status= 'accepted'THEN'arrived'ELSE live_phase END
    WHERE id=?`).run(req.user.id, method, booking.id);
  recordEvent(booking.id, req.user.id, 'identity_verified', `Kunden verifierade ${worker.name} (${worker.worker_code}) vid dörren`);
  db.prepare(`INSERT INTO identity_checks(booking_id,worker_id,worker_code,checked_by,method,result)
    VALUES(?,?,?,?,?, 'verified')`).run(booking.id, worker.id, worker.worker_code, req.user.id, method);
  notify(worker.id, 'Identitet verifierad',
`Kunden har verifierat ditt ID-kort (${worker.worker_code}) för bokning #${booking.id}. Du kan börja städa.`);
  emitLive(booking.id);
  res.json({ ok: true, verified: true, method,
    worker: { name: worker.name, worker_code: worker.worker_code,
      photo_url: worker.photo ? '/uploads/photos/'+ worker.photo : ''},
    booking: decorateBooking(db.prepare(bookingSelect +'WHERE b.id=? ').get(booking.id), req.user) });
});

// ---------- Före/efter-bilder (privata, kräver kundens tillstånd) ----------
// Arbetaren fotograferar kök/badrum/vardagsrum före start och efter
// avslutat arbete. Bilderna ligger i en privat mapp (ingen statisk
// servering) och hämtas bara via autentiserad endpoint av kunden, den
// tilldelade arbetaren eller admin – t.ex. som bevis vid reklamation.
// De visas aldrig publikt och hamnar aldrig i arbetarens galleri.
const bookingPhotoDir = path.join(__dirname, '..', 'uploads', 'booking-photos');
fs.mkdirSync(bookingPhotoDir, { recursive: true });
const bookingPhotoUpload = multer({
  storage: multer.diskStorage({
    destination: bookingPhotoDir,
    filename: (req, file, cb) => cb(null,
'booking-'+ req.params.id +'-'+ req.user.id +'-'+ Date.now() +'-'+
      crypto.randomBytes(4).toString('hex') + path.extname(file.originalname).toLowerCase()),
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype);
    cb(ok ? null : new Error('Bilden måste vara JPG, PNG eller WEBP'), ok);
  },
});
const MAX_PHOTOS_PER_PHASE = 12;
function bookingPhotoRow(r) {
  return {
    id: r.id, booking_id: r.booking_id, worker_id: r.worker_id,
    phase: r.phase, room: r.room, room_label: PHOTO_ROOMS[r.room] || r.room,
    caption: r.caption || '', original_name: r.original_name || '',
    created_at: r.created_at,
    photo_url: `/api/bookings/${r.booking_id}/photos/${r.id}/file`,
  };
}
function bookingPhotosPayload(bookingId) {
  const booking = db.prepare('SELECT photo_consent FROM bookings WHERE id=? ').get(bookingId);
  const photos = db.prepare(
'SELECT * FROM booking_photos WHERE booking_id=? ORDER BY phase DESC, id').all(bookingId)
    .map(bookingPhotoRow);
  const missing = (phase) => PHOTO_REMINDER_ROOMS.filter(room =>
    !photos.some(ph => ph.phase === phase && ph.room === room));
  return {
    photo_consent: Boolean(booking?.photo_consent),
    rooms: PHOTO_ROOMS,
    reminder_rooms: PHOTO_REMINDER_ROOMS,
    max_per_phase: MAX_PHOTOS_PER_PHASE,
    counts: {
      before: photos.filter(ph => ph.phase === 'before').length,
      after: photos.filter(ph => ph.phase === 'after').length,
    },
    // Påminnelse: vilka av kök/badrum/vardagsrum som saknar bild.
    missing_rooms: { before: missing('before'), after: missing('after') },
    photos,
  };
}
// Vem får se bilderna? Admin, bokningens kund, tilldelad arbetare. Ingen annan.
function canAccessBookingPhotos(user, booking) {
  return user.role === 'admin'|| booking.customer_id === user.id ||
    (booking.worker_id && booking.worker_id === user.id);
}
function loadBookingForPhotos(req, res) {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) { res.status(404).json({ error: 'Bokningen finns inte'}); return null; }
  if (!canAccessBookingPhotos(req.user, booking)) {
    res.status(403).json({ error: 'Före/efter-bilder är privata – bara kunden, den tilldelade städaren och admin kan se dem.'});
    return null;
  }
  return booking;
}

app.get('/api/bookings/:id/photos', auth, (req, res) => {
  const booking = loadBookingForPhotos(req, res); if (!booking) return;
  res.json(bookingPhotosPayload(booking.id));
});

app.get('/api/bookings/:id/photos/:photoId/file', auth, (req, res) => {
  const booking = loadBookingForPhotos(req, res); if (!booking) return;
  const photo = db.prepare('SELECT * FROM booking_photos WHERE id=? AND booking_id=? ')
    .get(req.params.photoId, booking.id);
  if (!photo) return res.status(404).json({ error: 'Bilden finns inte'});
  res.setHeader('Cache-Control', 'private, no-store');
  res.sendFile(path.join(bookingPhotoDir, path.basename(photo.filename)));
});

// Kunden kan ge/återkalla fototillstånd även efter bokning (t.ex. ångra
// sig). Återkallande stoppar nya uppladdningar direkt; redan uppladdade
// bilder förblir synliga för kund/admin som dokumentation.
app.put('/api/bookings/:id/photo-consent', auth, requireRole('customer'), (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
  if (booking.customer_id !== req.user.id)
    return res.status(403).json({ error: 'Detta är inte din bokning'});
  if (['cancelled', 'completed', 'reviewed'].includes(booking.status))
    return res.status(409).json({ error: 'Fototillståndet kan ändras fram till att städningen är slutförd'});
  const consent = [true, 1, '1', 'true'].includes(req.body?.photoConsent ?? req.body?.photo_consent) ? 1 : 0;
  db.prepare('UPDATE bookings SET photo_consent=?, photo_consent_at=? WHERE id=? ')
    .run(consent, consent ? sqlTime(new Date()) : '', booking.id);
  recordEvent(booking.id, req.user.id, consent ? 'photo_consent_given': 'photo_consent_revoked',
    consent ? 'Kunden gav fototillstånd för före/efter-bilder'
      : 'Kunden återkallade fototillståndet – inga fler bilder får laddas upp');
  if (booking.worker_id) notify(booking.worker_id,
    consent ? 'Fototillstånd givet': 'Fototillstånd återkallat',
    consent
      ?`Kunden tillåter före/efter-bilder för bokning #${booking.id} (kök, badrum, vardagsrum).`
      : `Kunden har återkallat fototillståndet för bokning #${booking.id}. Ta inga fler bilder.`);
  emitLive(booking.id);
  res.json({ ok: true, ...bookingPhotosPayload(booking.id),
    booking: decorateBooking(db.prepare(bookingSelect +'WHERE b.id=? ').get(booking.id), req.user) });
});

// Arbetaren laddar upp en före- eller efter-bild.
// Före: på plats + ID-verifierad, innan start. Efter: under pågående
// arbete (innan Avsluta) eller inom 48h-fönstret efter slutförande.
app.post('/api/bookings/:id/photos', auth, requireRole('worker'),
  bookingPhotoUpload.single('photo'), (req, res) => {
  const cleanup = () => { if (req.file) fs.unlink(req.file.path, () => {}); };
  const fail = (status, error, code) => { cleanup(); return res.status(status).json({ error, ...(code ? { code } : {}) }); };
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return fail(404, 'Bokningen finns inte');
  if (booking.worker_id !== req.user.id)
    return fail(403, 'Detta är inte ditt uppdrag – bara den tilldelade städaren kan ladda upp bilder');
  if (!req.file) return fail(400, 'Ingen bild mottagen');
  if (!booking.photo_consent)
    return fail(403, 'Kunden har inte gett fototillstånd för denna bokning. Inga före/efter-bilder får tas eller laddas upp.', 'PHOTO_CONSENT_DENIED');
  const phase = String(req.body?.phase || '');
  if (!['before', 'after'].includes(phase))
    return fail(400, 'Ange om bilden är före (before) eller efter (after) städningen');
  const room = PHOTO_ROOMS[req.body?.room] ? req.body.room : 'other';
  const caption = String(req.body?.caption || '').trim().slice(0, 140);
  if (contactViolation(req.user.id, 'booking_photo_caption', caption, booking.id))
    return fail(400, CONTACT_WARNING);
  if (phase === 'before') {
    if (booking.status !== 'accepted'|| booking.started_at)
      return fail(409, 'Före-bilder laddas upp på plats innan städningen startar.');
    if (!booking.checkin_at || !booking.identity_verified_at)
      return fail(409, 'Checka in och låt kunden verifiera ditt ID-kort vid dörren innan du tar före-bilder.');
  } else if (!['in_progress', 'completed', 'reviewed'].includes(booking.status)) {
    return fail(409, 'Efter-bilder laddas upp när arbetet är påbörjat eller avslutat.');
  }
  const count = db.prepare(
'SELECT COUNT(*) c FROM booking_photos WHERE booking_id=? AND phase=? ').get(booking.id, phase).c;
  if (count >= MAX_PHOTOS_PER_PHASE)
    return fail(400, `Max ${MAX_PHOTOS_PER_PHASE} ${phase === 'before'? 'före': 'efter'}-bilder per bokning`);
  const info = db.prepare(`INSERT INTO booking_photos(booking_id,worker_id,phase,room,filename,original_name,caption)
    VALUES(?,?,?,?,?,?,?)`).run(booking.id, req.user.id, phase, room,
    req.file.filename, req.file.originalname, caption);
  const photo = bookingPhotoRow(db.prepare('SELECT * FROM booking_photos WHERE id=? ').get(info.lastInsertRowid));
  recordEvent(booking.id, req.user.id, phase +'_photo',
`${req.user.name} laddade upp en ${phase === 'before'? 'före': 'efter'}-bild (${PHOTO_ROOMS[room]})`);
  notify(booking.customer_id, phase === 'before'? 'Före-bild uppladdad': 'Efter-bild uppladdad',
`${req.user.name} har laddat upp en ${phase === 'before'? 'före': 'efter'}-bild på ${PHOTO_ROOMS[room].toLowerCase()} för bokning #${booking.id}. Se bilderna i din bokning.`);
  emitLive(booking.id);
  res.status(201).json({ ok: true, photo, ...bookingPhotosPayload(booking.id) });
});

// Arbetaren kan ta bort sin egen bild fram till slutförande; därefter är
// bilderna låsta som dokumentation (t.ex. vid reklamation).
app.delete('/api/bookings/:id/photos/:photoId', auth, requireRole('worker'), (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
  if (booking.worker_id !== req.user.id)
    return res.status(403).json({ error: 'Detta är inte ditt uppdrag'});
  if (['completed', 'reviewed'].includes(booking.status))
    return res.status(409).json({ error: 'Bilderna är låsta efter slutförd städning som dokumentation'});
  const photo = db.prepare('SELECT * FROM booking_photos WHERE id=? AND booking_id=? AND worker_id=? ')
    .get(req.params.photoId, booking.id, req.user.id);
  if (!photo) return res.status(404).json({ error: 'Bilden finns inte'});
  db.prepare('DELETE FROM booking_photos WHERE id=? ').run(photo.id);
  fs.unlink(path.join(bookingPhotoDir, path.basename(photo.filename)), () => {});
  emitLive(booking.id);
  res.json({ ok: true, ...bookingPhotosPayload(booking.id) });
});

// Valfritt "Allt bra": kunden kan släppa betalningen i förtid, men det
// krävs aldrig – annars sker det automatiskt efter 48h.
app.post('/api/bookings/:id/confirm-satisfaction', auth, requireRole('customer'), (req, res) => {
  processDueConfirmations();
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
  if (booking.customer_id !== req.user.id) return res.status(403).json({ error: 'Detta är inte din bokning'});
  if (!['completed', 'reviewed'].includes(booking.status))
    return res.status(409).json({ error: 'Städningen är inte slutförd ännu'});
  if (booking.dispute_status === 'open')
    return res.status(409).json({ error: 'En reklamation är öppen – admin avgör ärendet'});
  const pay = db.prepare('SELECT * FROM payments WHERE booking_id=? ').get(booking.id);
  if (pay?.payout_status !== 'awaiting_confirmation')
    return res.status(409).json({ error: 'Betalningen är redan släppt'});
  const now = new Date();
  db.prepare("UPDATE bookings SET customer_confirmed_at=? WHERE id=?").run(sqlTime(now), booking.id);
  db.prepare(`UPDATE payments SET status= 'released', payout_status= 'released', released_at=?, payout_date=?
    WHERE booking_id=?`).run(sqlTime(now), sqlTime(now).slice(0, 10), booking.id);
  if (booking.worker_id) notify(booking.worker_id, 'Betalning släppt i förtid',
`${booking.worker_amount} kr för bokning #${booking.id} har släppts till ditt saldo.`);
  res.json({ ok: true, booking: decorateBooking(db.prepare(bookingSelect +'WHERE b.id=? ').get(booking.id), req.user) });
});

// Reklamation inom 48h: beskrivning + valfri bild. Utbetalningen fryses
// tills admin beslutat (omstädning / prisavdrag / full utbetalning).
const complaintDir = path.join(__dirname, '..', 'uploads', 'complaints');
fs.mkdirSync(complaintDir, { recursive: true });
const complaintUpload = multer({
  storage: multer.diskStorage({
    destination: complaintDir,
    filename: (req, file, cb) => cb(null, 'complaint-'+ req.user.id +'-'+ Date.now() + path.extname(file.originalname).toLowerCase()),
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype);
    cb(ok ? null : new Error('Reklamationsbilden måste vara JPG, PNG eller WEBP'), ok);
  },
});
app.post('/api/bookings/:id/complaint', auth, requireRole('customer'), complaintUpload.single('photo'), (req, res) => {
  processDueConfirmations();
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
  if (booking.customer_id !== req.user.id) return res.status(403).json({ error: 'Detta är inte din bokning'});
  const description = String(req.body?.description || '').trim();
  if (description.length < 10)
    return res.status(400).json({ error: 'Beskriv vad som inte blev bra (minst 10 tecken)'});
  if (contactViolation(req.user.id, 'complaint', description, booking.id))
    return res.status(400).json({ error: CONTACT_WARNING });
  if (!['completed', 'reviewed'].includes(booking.status))
    return res.status(409).json({ error: 'Du kan reklamera först när städningen är slutförd'});
  if (booking.dispute_status === 'open')
    return res.status(409).json({ error: 'En reklamation för denna bokning är redan öppen'});
  const pay = db.prepare('SELECT * FROM payments WHERE booking_id=? ').get(booking.id);
  if (pay?.payout_status !== 'awaiting_confirmation')
    return res.status(409).json({ error: 'Reklamationstiden (48 timmar) har gått ut eller betalningen är redan släppt – kontakta Dclean'});
  const info = db.prepare(`INSERT INTO complaints(booking_id,customer_id,worker_id,description,photo,photo_original_name)
    VALUES(?,?,?,?,?,?)`).run(booking.id, req.user.id, booking.worker_id, description,
    req.file ? req.file.filename : '', req.file ? req.file.originalname : '');
  db.prepare("UPDATE bookings SET dispute_status= 'open'WHERE id=?").run(booking.id);
  db.prepare(`UPDATE payments SET status= 'disputed', payout_status= 'disputed', frozen_at=datetime('now')
    WHERE booking_id=?`).run(booking.id);
  if (booking.worker_id) notify(booking.worker_id, 'Reklamation mottagen',
`Kunden har reklamerat bokning #${booking.id}. Utbetalningen är fryst tills admin granskat ärendet.`);
  const photoCounts = bookingPhotosPayload(booking.id).counts || {};
  notifyAdmins('Trygghetsgaranti: ny reklamation',
    `Bokning #${booking.id} har reklamerats inom 48h. Utbetalningen är fryst. ` +
    `Före-bilder: ${photoCounts.before ?? 0}, efter-bilder: ${photoCounts.after ?? 0}. ` +
    'Granska bilder och besluta om omstädning, prisavdrag eller full utbetalning.');
  res.status(201).json({ ok: true, complaint: db.prepare('SELECT * FROM complaints WHERE id=? ').get(info.lastInsertRowid) });
});
app.get('/api/bookings/:id/complaints', auth, (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
  if (req.user.role !== 'admin'&& booking.customer_id !== req.user.id && booking.worker_id !== req.user.id)
    return res.status(403).json({ error: 'Du har inte behörighet till detta ärende'});
  const complaints = db.prepare('SELECT * FROM complaints WHERE booking_id=? ORDER BY id DESC').all(booking.id);
  if (req.user.role === 'worker') {
    for (const c of complaints) {
      for (const key of ['refund_pct', 'refund_amount', 'work_refund_amount',
        'material_refund_amount', 'remaining_work_amount',
        'platform_commission_amount', 'material_to_worker_amount']) delete c[key];
    }
  }
  res.json(complaints);
});
app.get('/api/complaints/:id/photo', auth, (req, res) => {
  const c = db.prepare('SELECT * FROM complaints WHERE id=? ').get(req.params.id);
  if (!c || !c.photo) return res.status(404).json({ error: 'Ingen bild finns'});
  if (req.user.role !== 'admin'&& c.customer_id !== req.user.id && c.worker_id !== req.user.id)
    return res.status(403).json({ error: 'Du har inte behörighet till denna bild'});
  res.sendFile(path.join(complaintDir, c.photo));
});

// Recension – endast efter slutförd bokning, en gång.
app.post('/api/bookings/:id/review', auth, requireRole('customer'), (req, res) => {
  const { stars, text } = req.body || {};
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
  if (booking.customer_id !== req.user.id) return res.status(403).json({ error: 'Detta är inte din bokning'});
  if (booking.status !== 'completed') return res.status(409).json({ error: 'Du kan bara betygsätta efter slutförd städning'});
  const s = Number(stars);
  if (!(s >= 1 && s <= 5)) return res.status(400).json({ error: 'Betyget måste vara 1–5 stjärnor'});
  if (contactViolation(req.user.id, 'review', text, booking.id))
    return res.status(400).json({ error: CONTACT_WARNING });
  db.prepare('INSERT INTO reviews(booking_id,customer_id,worker_id,stars,text) VALUES(?,?,?,?,?)')
    .run(booking.id, req.user.id, booking.worker_id, s, text || '');
  db.prepare("UPDATE bookings SET status= 'reviewed'WHERE id=?").run(booking.id);
  const agg = db.prepare('SELECT AVG(stars) avg, COUNT(*) c FROM reviews WHERE worker_id=? ').get(booking.worker_id);
  db.prepare('UPDATE users SET rating_avg=?, rating_count=? WHERE id=? ')
    .run(Math.round(agg.avg * 10) / 10, agg.c, booking.worker_id);
  notify(booking.worker_id, 'Ny recension', `Du fick ${s} av 5 stjärnor.`);
  res.status(201).json({ ok: true });
});

// ---------- Arbetare ----------
app.put('/api/worker/availability', auth, requireRole('worker'), requireAdult('ta städuppdrag'), (req, res) => {
  if (req.body.available && !profileCompletion(req.user).required_complete) {
    const pc = profileCompletion(req.user);
    return res.status(403).json({
      error: `Komplettera din profil (steg 2, ${pc.percent} % klart) innan du kan bli tillgänglig för uppdrag. Saknas: ${pc.missing_labels.join(', ')}.`,
      code: 'PROFILE_INCOMPLETE', profile_completion: pc,
    });
  }
  if (req.body.available && !accountActivated(req.user)) {
    return res.status(403).json({
      error: 'Aktivera kontot med koden via e-post eller SMS innan du kan bli tillgänglig för uppdrag.',
      code: 'ACTIVATION_REQUIRED', phone_masked: maskMobile(req.user.phone),
      email_masked: maskEmail(req.user.email),
    });
  }
  const available = req.body.available ? 1 : 0;
  db.prepare('UPDATE users SET available=? WHERE id=? ').run(available, req.user.id);
  res.json({ available: !!available });
});
// Arbetarkalender: veckoschema + öppna/blockera enskilda dagar och perioder.
app.get('/api/worker/calendar', auth, requireRole('worker'), (req, res) => {
  res.json(workerCalendarPayload(req.user, req.query.from, req.query.to, { includeRequested: true }));
});
app.put('/api/worker/calendar', auth, requireRole('worker'), (req, res) => {
  const b = req.body || {};
  const weeklyInput = b.weekly_schedule ?? b.weeklySchedule;
  if (weeklyInput !== undefined) {
    const err = validateWeeklySchedule(weeklyInput);
    if (err) return res.status(400).json({ error: err });
  }
  const exceptions = [];
  const addException = (date, status, startTime = '', endTime = '', note = '') => {
    exceptions.push({ date, status, start_time: startTime || '', end_time: endTime || '',
      note: String(note || '').slice(0, 200) });
  };
  if (Array.isArray(b.exceptions)) {
    for (const e of b.exceptions) {
      if (!isValidDateStr(e?.date) || !['available', 'blocked', 'default'].includes(e?.status))
        return res.status(400).json({ error: 'Ogiltigt datumundantag i kalendern'});
      const start = e.start_time ?? e.start ?? '';
      const end = e.end_time ?? e.end ?? '';
      if ((start && !isValidTimeStr(start)) || (end && !isValidTimeStr(end)) ||
          (start && end && timeToMinutes(end) <= timeToMinutes(start)))
        return res.status(400).json({ error: 'Ogiltiga arbetstider för datumundantaget'});
      addException(e.date, e.status, start, end, e.note);
    }
  }
  const dates = Array.isArray(b.dates) ? b.dates : [];
  if (dates.length) {
    const status = b.status;
    if (!['available', 'blocked', 'default'].includes(status))
      return res.status(400).json({ error: 'Välj om dagarna ska öppnas, blockeras eller återställas'});
    const start = b.start_time ?? b.start ?? '';
    const end = b.end_time ?? b.end ?? '';
    if ((start && !isValidTimeStr(start)) || (end && !isValidTimeStr(end)) ||
        (start && end && timeToMinutes(end) <= timeToMinutes(start)))
      return res.status(400).json({ error: 'Ogiltiga arbetstider för valda dagar'});
    for (const date of dates) {
      if (!isValidDateStr(date)) return res.status(400).json({ error: 'Ogiltigt datum i kalendern'});
      addException(date, status, start, end, b.note);
    }
  }
  if (Array.isArray(b.remove_dates)) {
    for (const date of b.remove_dates) {
      if (!isValidDateStr(date)) return res.status(400).json({ error: 'Ogiltigt datum i kalendern'});
      addException(date, 'default');
    }
  }
  if (b.bulk) {
    const action = b.bulk.action;
    const range = calendarRange(b.bulk.from, b.bulk.to);
    if (!['block_weekends', 'open_weekdays', 'clear_blocks'].includes(action))
      return res.status(400).json({ error: 'Ogiltig kalenderåtgärd'});
    range.days.filter(d => d >= todayStr()).forEach(date => {
      const dow = weekdayOf(date);
      if (action === 'block_weekends'&& [0, 6].includes(dow)) addException(date, 'blocked');
      if (action === 'open_weekdays'&& dow >= 1 && dow <= 5) addException(date, 'available');
      if (action === 'clear_blocks') {
        const ex = availabilityException(req.user.id, date);
        if (ex?.status === 'blocked') addException(date, 'default');
      }
    });
  }
  if (exceptions.length > 366)
    return res.status(400).json({ error: 'För många kalenderdagar i en ändring (max 366)'});
  for (const e of exceptions) {
    if (e.date < todayStr())
      return res.status(400).json({ error: 'Du kan inte ändra dagar som redan passerat',
        code: 'PAST_DATE_TIME', today: todayStr(), time_zone: APP_TIME_ZONE });
    if (e.date === todayStr() && e.status === 'available') {
      if (e.end_time && !isFutureSlot(e.date, e.end_time))
        return res.status(400).json({ error: 'Sluttiden har redan passerat idag. Välj en senare tid.',
          code: 'PAST_DATE_TIME', today: todayStr(), now_time: nowTimeStr(), time_zone: APP_TIME_ZONE });
      if (e.start_time && e.start_time !== '00:00' && !isFutureSlot(e.date, e.start_time))
        return res.status(400).json({ error: 'Starttiden har redan passerat idag. Välj en senare tid.',
          code: 'PAST_DATE_TIME', today: todayStr(), now_time: nowTimeStr(), time_zone: APP_TIME_ZONE });
    }
    if (e.status === 'blocked'&& workerBookingsOn(req.user.id, e.date).length)
      return res.status(409).json({
        error: `Du har redan en accepterad bokning ${e.date} och kan inte blockera dagen. Kontakta admin om något ändrats.`,
        code: 'CALENDAR_BOOKED_DATE', date: e.date });
  }
  if (weeklyInput !== undefined) {
    db.prepare('UPDATE users SET weekly_schedule=? WHERE id=? ')
      .run(JSON.stringify(normalizeWeeklySchedule(weeklyInput)), req.user.id);
  }
  const upsert = db.prepare(`INSERT INTO worker_availability_exceptions
      (worker_id,date,status,start_time,end_time,note,updated_at)
    VALUES(?,?,?,?,?,?,datetime('now'))
    ON CONFLICT(worker_id,date) DO UPDATE SET status=excluded.status,
      start_time=excluded.start_time, end_time=excluded.end_time,
      note=excluded.note, updated_at=datetime('now')`);
  exceptions.forEach(e => {
    if (e.status === 'default')
      db.prepare('DELETE FROM worker_availability_exceptions WHERE worker_id=? AND date=? ')
        .run(req.user.id, e.date);
    else upsert.run(req.user.id, e.date, e.status, e.start_time, e.end_time, e.note);
  });
  const fresh = db.prepare('SELECT * FROM users WHERE id=? ').get(req.user.id);
  res.json({ ok: true,
    calendar: workerCalendarPayload(fresh, b.from || req.query.from, b.to || req.query.to,
      { includeRequested: true }) });
});
// Publik tillgänglighet för en godkänd arbetare (kundens bokningskalender).
app.get('/api/workers/:id/availability', (req, res) => {
  const worker = db.prepare(workerSelect +'AND u.id=? ').get(req.params.id);
  if (!worker || !workerReady(worker))
    return res.status(404).json({ error: 'Arbetaren finns inte eller är inte godkänd'});
  const payload = workerCalendarPayload(worker, req.query.from, req.query.to);
  if (isValidDateStr(req.query.date)) {
    payload.requested = isValidTimeStr(req.query.time)
      ? workerAvailabilityForSlot(worker, req.query.date, req.query.time,
          Math.max(1, Math.min(12, Number(req.query.hours) || 2)), null,
          { address: req.query.address || '', postal_code: req.query.postal_code || '',
            city: req.query.city || '', lat: validCoord(req.query.lat, 90),
            lng: validCoord(req.query.lng, 180) })
      : { date: req.query.date, available: workerAvailableOnDate(worker, req.query.date) };
  }
  res.json(payload);
});
// Admin ser arbetarens kalender + sammanfattning av blockerade/bokade dagar.
app.get('/api/admin/workers/:id/calendar', auth, requireRole('admin'), (req, res) => {
  const worker = db.prepare("SELECT * FROM users WHERE id=? AND role= 'worker'").get(req.params.id);
  if (!worker) return res.status(404).json({ error: 'Arbetaren finns inte'});
  res.json({ worker: { id: worker.id, name: worker.name, worker_code: worker.worker_code || '',
      available: Boolean(worker.available), status: worker.status },
    summary: workerCalendarSummary(worker),
    calendar: workerCalendarPayload(worker, req.query.from, req.query.to, { includeRequested: true }) });
});
app.get('/api/worker/level', auth, requireRole('worker'), (req, res) => {
  const completedJobs = db.prepare(
    "SELECT COUNT(*) c FROM bookings WHERE worker_id=? AND status IN ('completed', 'reviewed')")
    .get(req.user.id).c;
  res.json({ level: workerLevel({ ...req.user, completed_jobs: completedJobs }) });
});
app.get('/api/worker/price-suggestion', auth, requireRole('worker'), (req, res) => {
  res.json({ ...suggestPrice(req.user), current_rate: req.user.hourly_rate || null });
});
app.get('/api/worker/income', auth, requireRole('worker'), (req, res) => {
  const summary = earningsSummary(req.user.id, workerTaxPct(req));
  const reviews = db.prepare(`SELECT r.*, c.name customer_name FROM reviews r JOIN users c ON c.id=r.customer_id
    WHERE r.worker_id=? ORDER BY r.id DESC`).all(req.user.id);
  res.json({
    ...summary,
    level: workerLevel({ ...req.user, completed_jobs: summary.completed_jobs }),
    visibility: workerVisibility(req.user, { available: Boolean(req.user.available) }),
    bank_masked: maskBank(req.user),
    swish_masked: maskSwish(req.user.swish_number),
    has_swish: Boolean(req.user.swish_number),
    bankid_verified: Boolean(req.user.bankid_verified),
    has_bank: Boolean(maskBank(req.user)),
    payout_mode: 'test',
    total: summary.total_earned,
    reviews,
  });
});
app.get('/api/worker/visibility', auth, requireRole('worker'), (req, res) => {
  res.json({ visibility: workerVisibility(req.user, { available: Boolean(req.user.available) }) });
});
// Månadslön den 27:e: saldo per löneperiod + lönespecifikationer.
app.get('/api/worker/payroll', auth, requireRole('worker'), (req, res) => {
  processPayrollDue();
  res.json(workerPayrollSummary(req.user.id, workerTaxPct(req)));
});
app.get('/api/worker/payslips', auth, requireRole('worker'), (req, res) => {
  processPayrollDue();
  const summary = workerPayrollSummary(req.user.id, workerTaxPct(req));
  res.json({ payslips: summary.payslips, next_payday: summary.next_payday,
    current_period: summary.current_period, cutoff_day: PAYROLL_CUTOFF_DAY,
    tax_is_estimate: false, tax_deducted: true });
});
app.get('/api/worker/payslips/:period', auth, requireRole('worker'), (req, res) => {
  if (!isPayrollPeriod(req.params.period))
    return res.status(400).json({ error: 'Ogiltig löneperiod (YYYY-MM)' });
  processPayrollDue();
  const slip = workerPayslip(syncPayslip(req.user, req.params.period, workerTaxPct(req)));
  res.json({ payslip: slip, worker: { id: req.user.id, name: req.user.name,
    worker_code: req.user.worker_code || '' },
    tax_is_estimate: false, tax_deducted: true });
});
// Lönekalender: brytdatum/lönedag för ett datum eller en period.
app.get('/api/payroll/calendar', auth, (req, res) => {
  const period = isPayrollPeriod(req.query.period) ? req.query.period
    : payrollPeriodForDate(String(req.query.date || todayStr()).slice(0, 10));
  if (!period) return res.status(400).json({ error: 'Ange period=YYYY-MM eller date=YYYY-MM-DD' });
  res.json({ ...payrollPeriodWindow(period), cutoff_day: PAYROLL_CUTOFF_DAY, pay_day: 27 });
});

const uploadDir = path.join(__dirname, '..', 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });
const upload = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (req, file, cb) => cb(null, req.user.id +'-'+ Date.now() + path.extname(file.originalname)),
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype);
    cb(ok ? null : new Error('Endast PDF, JPG, PNG eller WEBP tillåts'), ok);
  },
});
app.post('/api/worker/documents', auth, requireRole('worker'), upload.single('document'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Ingen fil mottagen'});
  const docType = ['cv', 'id', 'certificate', 'other'].includes(req.body.doc_type) ? req.body.doc_type : 'other';
  const info = db.prepare('INSERT INTO documents(user_id,filename,original_name,mime,size,doc_type) VALUES(?,?,?,?,?,?)')
    .run(req.user.id, req.file.filename, req.file.originalname, req.file.mimetype, req.file.size, docType);
  const { user: docUser, profile_completion } = refreshProfileCompletion(req.user.id);
  res.status(201).json({ ...db.prepare('SELECT * FROM documents WHERE id=? ').get(info.lastInsertRowid),
    profile_completion, user: publicUser(docUser) });
});
app.get('/api/worker/documents', auth, requireRole('worker', 'admin'), (req, res) => {
  const userId = req.user.role === 'admin'&& req.query.userId ? req.query.userId : req.user.id;
  res.json(db.prepare('SELECT * FROM documents WHERE user_id=? ORDER BY id DESC').all(userId));
});

// Profilbild (kund, arbetare och admin)
const photoDir = path.join(uploadDir, 'photos');
fs.mkdirSync(photoDir, { recursive: true });
const photoUpload = multer({
  storage: multer.diskStorage({
    destination: photoDir,
    filename: (req, file, cb) => cb(null, 'user-'+ req.user.id +'-'+ Date.now() + path.extname(file.originalname).toLowerCase()),
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype);
    cb(ok ? null : new Error('Profilbilden måste vara JPG, PNG eller WEBP'), ok);
  },
});
app.post('/api/me/photo', auth, photoUpload.single('photo'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Ingen bild mottagen'});
  db.prepare('UPDATE users SET photo=? WHERE id=? ').run(req.file.filename, req.user.id);
  const { user, profile_completion } = refreshProfileCompletion(req.user.id);
  mirrorUser(user);
  res.status(201).json({ user: publicUser(user), profile_completion });
});
app.use('/uploads/photos', express.static(photoDir));

// Jobbgalleri: arbetaren visar bilder från utförda jobb på profilen.
const galleryDir = path.join(uploadDir, 'gallery');
fs.mkdirSync(galleryDir, { recursive: true });
const galleryUpload = multer({
  storage: multer.diskStorage({
    destination: galleryDir,
    filename: (req, file, cb) => cb(null, 'job-'+ req.user.id +'-'+ Date.now() + path.extname(file.originalname).toLowerCase()),
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype);
    cb(ok ? null : new Error('Galleribilden måste vara JPG, PNG eller WEBP'), ok);
  },
});
const galleryRow = (g) => ({ ...g, url: '/uploads/gallery/'+ g.filename });
app.post('/api/worker/gallery', auth, requireRole('worker'), galleryUpload.single('photo'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Ingen bild mottagen'});
  const caption = String(req.body?.caption || '').slice(0, 140);
  if (contactViolation(req.user.id, 'gallery_caption', caption))
    return res.status(400).json({ error: CONTACT_WARNING });
  const count = db.prepare('SELECT COUNT(*) c FROM worker_gallery WHERE user_id=? ').get(req.user.id).c;
  if (count >= 24) return res.status(400).json({ error: 'Max 24 bilder i galleriet – ta bort en bild först'});
  const info = db.prepare('INSERT INTO worker_gallery(user_id,filename,original_name,caption) VALUES(?,?,?,?)')
    .run(req.user.id, req.file.filename, req.file.originalname, caption);
  res.status(201).json(galleryRow(db.prepare('SELECT * FROM worker_gallery WHERE id=? ').get(info.lastInsertRowid)));
});
app.get('/api/worker/gallery', auth, requireRole('worker'), (req, res) => {
  res.json(db.prepare('SELECT * FROM worker_gallery WHERE user_id=? ORDER BY id DESC').all(req.user.id).map(galleryRow));
});
app.delete('/api/worker/gallery/:id', auth, requireRole('worker'), (req, res) => {
  const row = db.prepare('SELECT * FROM worker_gallery WHERE id=? AND user_id=? ').get(req.params.id, req.user.id);
  if (!row) return res.status(404).json({ error: 'Bilden finns inte'});
  db.prepare('DELETE FROM worker_gallery WHERE id=? ').run(row.id);
  fs.unlink(path.join(galleryDir, row.filename), () => {});
  res.json({ ok: true });
});
app.use('/uploads/gallery', express.static(galleryDir));

// Dokumentnedladdning – endast ägaren eller admin
app.get('/api/documents/:id/download', auth, (req, res) => {
  const doc = db.prepare('SELECT * FROM documents WHERE id=? ').get(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Dokumentet finns inte'});
  if (req.user.role !== 'admin'&& doc.user_id !== req.user.id)
    return res.status(403).json({ error: 'Du har inte behörighet till detta dokument'});
  res.download(path.join(uploadDir, doc.filename), doc.original_name);
});

// ---------- Notifikationer ----------
app.get('/api/notifications', auth, (req, res) => {
  const rows = db.prepare('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 50').all(req.user.id);
  res.json(req.user.role === 'worker'
    ? rows.map(n => ({ ...n, body: redactWorkerText(n.body) })) : rows);
});
app.put('/api/notifications/read-all', auth, (req, res) => {
  db.prepare('UPDATE notifications SET is_read=1 WHERE user_id=? ').run(req.user.id);
  res.json({ ok: true });
});

// ---------- Admin ----------

// ---------- Liveposition (opt-in) ----------
// Arbetare delar frivilligt för närmaste bokningar/planering. Kund
// endast under pågående accepterad bokning. Exakt position: admin +
// accepterade bokningsparter. Stopp raderar koordinaterna direkt.
app.post('/api/me/live-location', auth, (req, res) => {
  const u = req.user;
  const b = req.body || {};
  if (b.sharing === false || b.share === false) {
    db.prepare(`UPDATE users SET live_sharing=0, live_lat=NULL, live_lng=NULL,
        live_location_at=datetime('now') WHERE id=?`).run(u.id);
    adminIds().forEach(id => io.to('user: ' + id).emit('live-location', { user_id: u.id, sharing: false }));
    const fresh = db.prepare('SELECT * FROM users WHERE id=?').get(u.id);
    return res.json({ ok: true, live_location: publicUser(fresh).live_location });
  }
  if (!['worker', 'customer'].includes(u.role))
    return res.status(403).json({ error: 'Liveposition gäller kund och arbetare' });
  if (u.role === 'customer') {
    const active = db.prepare(`SELECT id FROM bookings WHERE customer_id=?
        AND status IN ('accepted','in_progress') LIMIT 1`).get(u.id);
    if (!active) return res.status(403).json({
      error: 'Kund delar liveposition endast under en pågående bokning' });
  }
  const lat = validCoord(b.lat, 90), lng = validCoord(b.lng, 180);
  if (lat === null || lng === null)
    return res.status(400).json({ error: 'Position (lat/lng) krävs för att dela liveposition' });
  // Throttle: högst var 10:e sekund om man knappt rört sig.
  if (u.live_sharing && u.live_lat != null && u.live_location_at) {
    const ageMs = Date.now() - Date.parse(String(u.live_location_at).replace(' ', 'T') + 'Z');
    const movedKm = haversineKm(u.live_lat, u.live_lng, lat, lng) ?? 999;
    if (ageMs >= 0 && ageMs < 10000 && movedKm < 0.05) {
      return res.json({ ok: true, throttled: true,
        live_location: publicUser(u).live_location });
    }
  }
  const city = String(b.city || '').trim().slice(0, 100) || nearestCity(lat, lng) || u.live_city || '';
  const cityChanged = Boolean(city && u.live_city && city.toLowerCase() !== String(u.live_city).toLowerCase());
  db.prepare(`UPDATE users SET live_lat=?, live_lng=?, live_city=?,
      live_location_at=datetime('now'), live_sharing=1,
      live_consent_at=CASE WHEN live_consent_at='' OR live_consent_at IS NULL
        THEN datetime('now') ELSE live_consent_at END,
      live_reminder_snoozed_until='' WHERE id=?`).run(lat, lng, city, u.id);
  const payload = { user_id: u.id, role: u.role, sharing: true, lat, lng,
    city, city_changed: cityChanged, last_seen_at: new Date().toISOString() };
  adminIds().forEach(id => io.to('user: ' + id).emit('live-location', payload));
  // Accepterade bokningsparter får uppdateringen (aldrig andra).
  db.prepare(`SELECT customer_id, worker_id FROM bookings
      WHERE status IN ('accepted','in_progress') AND (customer_id=? OR worker_id=?)`)
    .all(u.id, u.id).forEach(bk => {
      const other = bk.customer_id === u.id ? bk.worker_id : bk.customer_id;
      if (other) io.to('user: ' + other).emit('live-location',
        { ...payload, lat: approxCoord(lat), lng: approxCoord(lng) });
    });
  const fresh = db.prepare('SELECT * FROM users WHERE id=?').get(u.id);
  res.json({ ok: true, city_changed: cityChanged,
    live_location: { ...publicUser(fresh).live_location, city } });
});

// Påminnelse om live-plats: snooze (respektera samtycke, ingen tvångsspårning).
app.post('/api/me/live-location/reminder', auth, requireRole('worker'), (req, res) => {
  const minutes = Math.max(15, Math.min(24 * 60, Number(req.body?.snooze_minutes) || 120));
  const until = new Date(Date.now() + minutes * 60000);
  db.prepare('UPDATE users SET live_reminder_snoozed_until=? WHERE id=?')
    .run(until.toISOString().slice(0, 19).replace('T', ' '), req.user.id);
  res.json({ ok: true, snoozed_until: until.toISOString(), snooze_minutes: minutes });
});
function liveReminderState(w) {
  const fresh = liveFresh(w, 30);
  const snoozedUntil = w.live_reminder_snoozed_until || '';
  const snoozed = snoozedUntil
    && Date.parse(String(snoozedUntil).replace(' ', 'T') + 'Z') > Date.now();
  const upcoming = db.prepare(`SELECT id, date, time FROM bookings
      WHERE worker_id=? AND status='accepted' AND date>=?
      ORDER BY date, time LIMIT 1`).get(w.id, todayStr());
  const needs = Boolean(w.available && w.status === 'approved' && !fresh);
  return {
    needs_reminder: needs && !snoozed,
    sharing: Boolean(w.live_sharing), fresh,
    stale: Boolean(w.live_sharing && !fresh),
    last_seen_at: w.live_location_at || '', city: w.live_city || '',
    snoozed_until: snoozed ? snoozedUntil : '',
    upcoming_booking: upcoming || null,
    reason: !w.live_sharing ? 'off' : (!fresh ? 'stale' : ''),
  };
}
app.get('/api/me/live-location/reminder', auth, requireRole('worker'), (req, res) => {
  res.json(liveReminderState(req.user));
});


function workerTaxPct(req) {
  const q = req?.query?.tax_pct;
  return estimatedTaxPct(q !== undefined ? q : (32));
}
// ---------- Månadslön den 27:e (brytdatum 20:e) ----------
// Släppta betalningar samlas i saldo. Släppt t.o.m. 20:e betalas
// 27:e samma månad, efter 20:e den 27:e nästa månad (vardag före om
// 27:e är helg/bankhelgdag). Lönespec per period, admin kör lönen.
async function queueWorkerEmail(worker, kind, subject, body, bookingId = null) {
  const info = db.prepare(`INSERT INTO email_outbox(user_id,booking_id,kind,to_email,subject,body,status)
    VALUES(?,?,?,?,?,?, 'queued')`).run(worker.id, bookingId, kind, worker.email || '', subject, body);
  const outboxId = info.lastInsertRowid;
  if (!isValidEmail(worker.email)) {
    db.prepare(`UPDATE email_outbox SET status='skipped', error='Ingen giltig e-postadress' WHERE id=?`).run(outboxId);
    return { outbox_id: outboxId, status: 'skipped' };
  }
  try {
    const sent = await sendEmailMessage({ to: worker.email, subject, text: body });
    const status = sent.test_mode ? 'test' : 'sent';
    db.prepare(`UPDATE email_outbox SET status=?, provider=?, attempts=attempts+1,
        sent_at=datetime('now') WHERE id=?`).run(status, sent.provider, outboxId);
    return { outbox_id: outboxId, status };
  } catch (e) {
    db.prepare(`UPDATE email_outbox SET status='failed', provider=?, error=?, attempts=attempts+1
      WHERE id=?`).run(emailProvider(), String(e.message || e).slice(0, 300), outboxId);
    return { outbox_id: outboxId, status: 'failed', error: e.message };
  }
}
function payrollEligibleDate(row) {
  const raw = row.released_at || row.payout_date || row.paid_at
    || row.confirmation_deadline || row.completed_at || row.date || '';
  return String(raw).slice(0, 10);
}
function payrollPaymentRows(workerId = null) {
  const where = workerId ? 'AND b.worker_id=?' : '';
  const args = workerId ? [workerId] : [];
  return db.prepare(`SELECT p.id payment_id, p.booking_id, p.amount, p.commission_amount,
      p.worker_amount, p.supplies_fee payment_supplies_fee, p.refund_amount,
      p.tip_amount payment_tip_amount, p.method, p.payout_status, p.payout_date,
      p.released_at, p.paid_at, p.payroll_period,
      b.worker_id, b.customer_id, b.date, b.time, b.hours, b.price, b.supplies_fee,
      b.status booking_status, b.completed_at, b.confirmation_deadline, b.city,
      s.name service_name, c.name customer_name, w.name worker_name, w.email worker_email,
      w.worker_code
    FROM payments p JOIN bookings b ON b.id=p.booking_id
    JOIN services s ON s.id=b.service_id
    JOIN users c ON c.id=b.customer_id
    JOIN users w ON w.id=b.worker_id
    WHERE b.worker_id IS NOT NULL
      AND p.payout_status IN ('released','paid','awaiting_confirmation','disputed')
      ${where}
    ORDER BY b.date, b.time, p.id`).all(...args);
}
function payrollEntries({ workerId = null, period = null, taxPct = 30 } = {}) {
  const pct = estimatedTaxPct(taxPct);
  const paidPeriods = new Map();
  db.prepare(`SELECT worker_id, period FROM payslips WHERE status='paid'`).all()
    .forEach(r => {
      if (!paidPeriods.has(r.worker_id)) paidPeriods.set(r.worker_id, new Set());
      paidPeriods.get(r.worker_id).add(r.period);
    });
  const groups = new Map();
  for (const row of payrollPaymentRows(workerId)) {
    const eligibleDate = payrollEligibleDate(row);
    let assigned = isPayrollPeriod(row.payroll_period)
      ? row.payroll_period : payrollPeriodForDate(eligibleDate);
    if (!assigned) continue;
    // Släppt efter att periodens lön redan körts (t.ex. sen
    // reklamationslösning) rullar vidare till nästa öppna period.
    if (row.payout_status === 'released') {
      let guard = 0;
      while (paidPeriods.get(row.worker_id)?.has(assigned) && guard++ < 24)
        assigned = payrollAddMonths(assigned, 1);
    }
    if (period && assigned !== period) continue;
    const key = `${row.worker_id}|${assigned}|${row.booking_id}`;
    const isTip = row.method === 'tip_test';
    let entry = groups.get(key);
    if (!entry) {
      entry = {
        worker_id: row.worker_id, worker_name: row.worker_name,
        worker_code: row.worker_code || '', booking_id: row.booking_id,
        date: row.date, time: row.time, hours: row.hours,
        service_name: row.service_name, customer_name: row.customer_name,
        city: row.city || '', completed_at: row.completed_at || '',
        eligible_date: eligibleDate, period: assigned,
        pay_date: payrollPayDate(assigned),
        cutoff_date: payrollPeriodWindow(assigned).cutoff_date,
        payment_ids: [], main: null, tip_amount: 0, statuses: [],
      };
      groups.set(key, entry);
    }
    entry.payment_ids.push(row.payment_id);
    entry.statuses.push(row.payout_status);
    if (eligibleDate && (!entry.eligible_date || eligibleDate < entry.eligible_date))
      entry.eligible_date = eligibleDate;
    if (isTip) entry.tip_amount += Number(row.tip_amount ?? row.payment_tip_amount) || 0;
    else entry.main = row;
  }
  return [...groups.values()].map(entry => {
    const main = entry.main || {};
    const breakdown = paymentBreakdown({
      customer_paid: entry.main ? (main.amount ?? main.price) : 0,
      commission_amount: main.commission_amount || 0,
      supplies_fee: entry.main ? (main.payment_supplies_fee ?? main.supplies_fee) : 0,
      refund_amount: main.refund_amount || 0,
      worker_amount: main.worker_amount || 0,
      tip_amount: entry.tip_amount,
    }, pct);
    const status = entry.statuses.every(s => s === 'paid') ? 'paid'
      : entry.statuses.includes('disputed') ? 'disputed'
      : entry.statuses.includes('awaiting_confirmation') && !entry.statuses.includes('released')
        ? 'awaiting_confirmation' : 'pending';
    const { main: _main, statuses: _statuses, ...rest } = entry;
    return { ...rest, status, breakdown };
  }).sort((a, b) => String(a.date).localeCompare(String(b.date))
    || String(a.time).localeCompare(String(b.time)) || a.booking_id - b.booking_id);
}
function payrollTotals(entries) {
  const included = entries.filter(e => ['pending', 'paid'].includes(e.status));
  const awaiting = entries.filter(e => ['awaiting_confirmation', 'disputed'].includes(e.status));
  const sum = (list, key) => list.reduce((a, e) => a + (Number(e.breakdown[key]) || 0), 0);
  const totals = {
    jobs: included.length,
    customer_paid: sum(included, 'customer_paid'),
    work_price: sum(included, 'work_price'),
    material_amount: sum(included, 'material_amount'),
    service_fee: sum(included, 'service_fee'),
    refund_amount: sum(included, 'refund_amount'),
    tip_amount: sum(included, 'tip_amount'),
    worker_gross: sum(included, 'worker_gross'),
    worker_total_gross: sum(included, 'worker_total_gross'),
    estimated_tax: sum(included, 'estimated_tax'),
    estimated_net: sum(included, 'estimated_net'),
    paid_amount: sum(included.filter(e => e.status === 'paid'), 'worker_total_gross'),
    pending_amount: sum(included.filter(e => e.status === 'pending'), 'worker_total_gross'),
    awaiting_jobs: awaiting.length,
    awaiting_amount: sum(awaiting, 'worker_total_gross'),
  };
  totals.sums_match = totals.service_fee + totals.worker_gross + totals.refund_amount
    === totals.customer_paid
    && totals.worker_total_gross === totals.worker_gross + totals.tip_amount
    && totals.estimated_net === totals.worker_total_gross - totals.estimated_tax;
  return totals;
}
function payslipStatusFor(entries, totals, period, now = new Date(), existing = null) {
  if (existing?.status === 'paid') return 'paid';
  if (totals.jobs > 0 && totals.pending_amount === 0 && totals.paid_amount > 0) return 'paid';
  const today = sqlTime(now).slice(0, 10);
  if (totals.jobs > 0 && today > payrollPeriodWindow(period).cutoff_date) return 'ready';
  return 'pending';
}
function syncPayslip(worker, period, taxPct = 30, now = new Date()) {
  if (!worker || !isPayrollPeriod(period)) return null;
  const pct = estimatedTaxPct(taxPct);
  const entries = payrollEntries({ workerId: worker.id, period, taxPct: pct });
  const totals = payrollTotals(entries);
  const win = payrollPeriodWindow(period);
  let slip = db.prepare('SELECT * FROM payslips WHERE worker_id=? AND period=?')
    .get(worker.id, period);
  if (!slip && totals.jobs === 0) {
    return { worker_id: worker.id, worker_name: worker.name, period,
      pay_date: win.pay_date, cutoff_date: win.cutoff_date,
      period_start: win.start_date, pay_date_adjusted: win.pay_date_adjusted,
      status: 'pending', totals, entries,
      estimated_tax_pct: pct, tax_is_estimate: false, tax_deducted: true };
  }
  const status = payslipStatusFor(entries, totals, period, now, slip);
  const values = [win.pay_date, win.cutoff_date, status, totals.jobs, totals.customer_paid,
    totals.work_price, totals.material_amount, totals.service_fee, totals.refund_amount,
    totals.tip_amount, totals.worker_gross, totals.worker_total_gross, pct,
    totals.estimated_tax, totals.estimated_net];
  if (slip) {
    db.prepare(`UPDATE payslips SET pay_date=?, cutoff_date=?, status=?, jobs=?,
        customer_paid=?, work_price=?, material_amount=?, service_fee=?, refund_amount=?,
        tip_amount=?, worker_gross=?, worker_total_gross=?, estimated_tax_pct=?,
        estimated_tax=?, estimated_net=?, updated_at=datetime('now') WHERE id=?`)
      .run(...values, slip.id);
  } else {
    const info = db.prepare(`INSERT INTO payslips(worker_id,period,pay_date,cutoff_date,status,
        jobs,customer_paid,work_price,material_amount,service_fee,refund_amount,tip_amount,
        worker_gross,worker_total_gross,estimated_tax_pct,estimated_tax,estimated_net)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(worker.id, period, ...values);
    slip = db.prepare('SELECT * FROM payslips WHERE id=?').get(info.lastInsertRowid);
  }
  slip = db.prepare('SELECT * FROM payslips WHERE id=?').get(slip.id);
  // Lönespecen är klar efter brytdatum: notis i app + e-post, en gång.
  const today = sqlTime(now).slice(0, 10);
  if (totals.jobs > 0 && today > win.cutoff_date && !slip.notified_at && slip.status !== 'paid') {
    db.prepare(`UPDATE payslips SET notified_at=? WHERE id=?`).run(sqlTime(now), slip.id);
    notify(worker.id, 'Lönespecifikation klar',
`Din lönespecifikation för ${period} är klar: ${totals.estimated_net} kr efter skatt betalas ut ${win.pay_date}. ` +
'Se alla uppdrag under Saldo → Lönespecifikationer.');
    queueWorkerEmail(worker, 'payslip_ready',
      `Lönespecifikation ${period} – lön ${win.pay_date}`,
      [`Hej ${worker.name}!`, '',
        `Din lönespecifikation för ${period} är klar i Dclean.`,
        `Uppdrag: ${totals.jobs}`,
        `Din del före skatt: ${totals.worker_total_gross} kr`,
        `Serviceavgift för månaden (redan dragen): ${totals.service_fee} kr`,
        `Skatt (${pct} %): -${totals.estimated_tax} kr`,
        `Du får efter skatt: ${totals.estimated_net} kr`,
        `Lönedag: ${win.pay_date} (den 27:e, eller vardagen före om den 27:e är helg/bankhelgdag)`,
        '', 'Öppna Dclean → Saldo → Lönespecifikationer för alla detaljer.',
        '', '/Dclean'].filter(l => l !== null).join('\n')).catch(() => {});
    slip = db.prepare('SELECT * FROM payslips WHERE id=?').get(slip.id);
  }
  return { ...slip, period_start: win.start_date,
    pay_date_adjusted: win.pay_date_adjusted, totals, entries,
    tax_is_estimate: false, tax_deducted: true };
}
function markPayrollPaid(workerId, period, now = new Date(), adminId = null) {
  const worker = db.prepare('SELECT * FROM users WHERE id=?').get(workerId);
  if (!worker || !isPayrollPeriod(period)) return null;
  const before = syncPayslip(worker, period, estimatedTaxPct(32), now);
  const pending = (before?.entries || []).filter(e => e.status === 'pending');
  const amount = pending.reduce((a, e) => a + e.breakdown.worker_total_gross, 0);
  const netAmount = pending.reduce((a, e) => a + e.breakdown.estimated_net, 0);
  const paymentIds = pending.flatMap(e => e.payment_ids);
  for (const paymentId of paymentIds) {
    db.prepare(`UPDATE payments SET payout_status='paid', status='paid',
        payout_method=CASE WHEN payout_method='' THEN 'test_bank_transfer' ELSE payout_method END,
        paid_at=?, payroll_period=?, payroll_assigned_at=?
      WHERE id=? AND payout_status='released'`)
      .run(sqlTime(now), period, sqlTime(now), paymentId);
    db.prepare(`UPDATE tips SET status='paid' WHERE payment_id=?`).run(paymentId);
  }
  const after = syncPayslip(worker, period, estimatedTaxPct(32), now);
  if (after?.id) {
    db.prepare(`UPDATE payslips SET status='paid', paid_at=?, paid_by_admin_id=?,
        updated_at=datetime('now') WHERE id=?`).run(sqlTime(now), adminId, after.id);
  }
  if (amount > 0) {
    notify(worker.id, 'Lön utbetald',
`${netAmount} kr efter skatt för löneperiod ${period} har betalats ut (testläge). ` +
'Lönespecifikationen finns under Saldo → Lönespecifikationer.');
    queueWorkerEmail(worker, 'payroll_paid', `Lön utbetald ${period} – ${netAmount} kr`,
      [`Hej ${worker.name}!`, '',
        `${netAmount} kr efter skatt för löneperiod ${period} har betalats ut (testläge).`,
        `Lönedag: ${payrollPayDate(period)}.`,
        'Lönespecifikationen med din del, månadens serviceavgift och skatt finns i Dclean under Saldo → Lönespecifikationer.',
        '', '/Dclean'].join('\n')).catch(() => {});
  }
  return { worker_id: workerId, period, pay_date: payrollPayDate(period),
    amount, jobs: pending.length, payslip: syncPayslip(worker, period,
      estimatedTaxPct(32), now) };
}
// Scheduler/lazy: skapa lönespecar och notifiera efter brytdatum.
// Markerar INTE betalt automatiskt – admin kör lönen (process-due).
function processPayrollDue(now = new Date(), { markPaid = false, adminId = null } = {}) {
  processDueConfirmations(now);
  const today = sqlTime(now).slice(0, 10);
  const entries = payrollEntries({ taxPct: estimatedTaxPct(32) })
    .filter(e => e.status === 'pending');
  const byWorkerPeriod = new Map();
  for (const e of entries) {
    const key = `${e.worker_id}|${e.period}`;
    if (!byWorkerPeriod.has(key)) byWorkerPeriod.set(key, e);
  }
  const synced = [], due = [], paid = [];
  for (const e of byWorkerPeriod.values()) {
    const worker = db.prepare('SELECT * FROM users WHERE id=?').get(e.worker_id);
    if (!worker) continue;
    if (today > e.cutoff_date) synced.push(syncPayslip(worker, e.period,
      estimatedTaxPct(32), now));
    if (e.pay_date <= today) {
      due.push({ worker_id: e.worker_id, worker_name: e.worker_name,
        period: e.period, pay_date: e.pay_date });
      if (markPaid) paid.push(markPayrollPaid(e.worker_id, e.period, now, adminId));
    }
  }
  return { synced: synced.length, due, paid,
    paid_total: paid.reduce((a, p) => a + (p?.amount || 0), 0) };
}
// Arbetarens lönespec: aldrig kundens total. Serviceavgiften visas
// bara som en månadstotal (redan dragen), aldrig per uppdrag.
// Varje uppdragsrad visar bara netto efter skatt.
function workerPayrollTotals(totals = {}) {
  return {
    jobs: totals.jobs || 0,
    worker_gross: totals.worker_gross || 0,
    worker_total_gross: totals.worker_total_gross || 0,
    service_fee: totals.service_fee || 0,
    service_fee_deducted: true,
    estimated_tax: totals.estimated_tax || 0,
    estimated_net: totals.estimated_net || 0,
    paid_amount: totals.paid_amount || 0,
    pending_amount: totals.pending_amount || 0,
    awaiting_jobs: totals.awaiting_jobs || 0,
    awaiting_amount: totals.awaiting_amount || 0,
  };
}
function workerPayrollEntry(entry = {}) {
  const { tip_amount, payment_ids, breakdown, ...rest } = entry;
  return { ...rest, breakdown: { estimated_net: breakdown?.estimated_net || 0 } };
}
function workerPayslip(slip) {
  if (!slip) return null;
  const out = {
    id: slip.id || null, worker_id: slip.worker_id,
    worker_name: slip.worker_name || '', period: slip.period,
    pay_date: slip.pay_date, cutoff_date: slip.cutoff_date,
    period_start: slip.period_start, pay_date_adjusted: slip.pay_date_adjusted,
    status: slip.status, estimated_tax_pct: slip.estimated_tax_pct ?? 32,
    tax_is_estimate: false, tax_deducted: true,
    notified_at: slip.notified_at || '', paid_at: slip.paid_at || '',
    totals: workerPayrollTotals(slip.totals || {}),
  };
  if (slip.entries) out.entries = slip.entries.map(workerPayrollEntry);
  return out;
}
function workerPayrollSummary(workerId, taxPct = 30, now = new Date(), { full = false } = {}) {
  const worker = db.prepare('SELECT * FROM users WHERE id=?').get(workerId);
  const pct = estimatedTaxPct(taxPct);
  const today = sqlTime(now).slice(0, 10);
  const currentPeriod = currentPayrollPeriod(today);
  const nextPeriod = payrollAddMonths(currentPeriod, 1);
  const allEntries = payrollEntries({ workerId, taxPct: pct });
  const periods = [...new Set([
    ...allEntries.map(e => e.period),
    ...db.prepare('SELECT period FROM payslips WHERE worker_id=?').all(workerId).map(r => r.period),
    currentPeriod, nextPeriod,
  ])].sort().reverse();
  const payslips = periods.map(period => {
    const slip = worker ? syncPayslip(worker, period, pct, now) : null;
    if (!slip) return null;
    const { entries: _entries, ...rest } = slip;
    return rest;
  }).filter(Boolean);
  const current = payslips.find(p => p.period === currentPeriod);
  const next = payslips.find(p => p.period === nextPeriod);
  const currentEntries = allEntries.filter(e => e.period === currentPeriod);
  const nextEntries = allEntries.filter(e => e.period === nextPeriod);
  const summary = {
    payroll_day: 27, cutoff_day: PAYROLL_CUTOFF_DAY,
    current_period: currentPeriod, next_period: nextPeriod,
    next_payday: payrollPayDate(currentPeriod),
    cutoff_date: payrollPeriodWindow(currentPeriod).cutoff_date,
    period_start: payrollPeriodWindow(currentPeriod).start_date,
    pay_date_adjusted: payrollPeriodWindow(currentPeriod).pay_date_adjusted,
    current: current || null, next: next || null,
    current_totals: payrollTotals(currentEntries),
    next_totals: payrollTotals(nextEntries),
    included_jobs: currentEntries.filter(e => ['pending', 'paid'].includes(e.status)),
    next_period_jobs: nextEntries.filter(e => ['pending', 'paid'].includes(e.status)),
    awaiting_jobs: allEntries.filter(e => ['awaiting_confirmation', 'disputed'].includes(e.status)),
    payslips,
    tax_is_estimate: false, tax_deducted: true,
    tax_note: 'Skatt 32 % dras automatiskt.',
  };
  if (full) return summary; // admin ser allt
  return {
    ...summary,
    current: workerPayslip(summary.current),
    next: workerPayslip(summary.next),
    current_totals: workerPayrollTotals(summary.current_totals),
    next_totals: workerPayrollTotals(summary.next_totals),
    included_jobs: summary.included_jobs.map(workerPayrollEntry),
    next_period_jobs: summary.next_period_jobs.map(workerPayrollEntry),
    awaiting_jobs: summary.awaiting_jobs.map(workerPayrollEntry),
    payslips: summary.payslips.map(workerPayslip),
  };
}
function adminPayrollPayload(period, taxPct = 30, now = new Date()) {
  const pct = estimatedTaxPct(taxPct);
  const entries = payrollEntries({ period, taxPct: pct });
  const workerIds = [...new Set([
    ...entries.map(e => e.worker_id),
    ...db.prepare('SELECT worker_id FROM payslips WHERE period=?').all(period).map(r => r.worker_id),
  ])];
  const workers = workerIds.map(workerId => {
    const worker = db.prepare('SELECT * FROM users WHERE id=?').get(workerId);
    if (!worker) return null;
    const slip = syncPayslip(worker, period, pct, now);
    return {
      worker_id: worker.id, worker_name: worker.name,
      worker_code: worker.worker_code || '', email: worker.email || '',
      bank_masked: maskBank(worker), swish_masked: maskSwish(worker.swish_number),
      has_bank: Boolean(maskBank(worker)), has_swish: Boolean(worker.swish_number),
      status: slip?.status || 'pending', totals: slip?.totals || payrollTotals([]),
      entries: slip?.entries || [],
    };
  }).filter(Boolean).sort((a, b) => a.worker_name.localeCompare(b.worker_name, 'sv'));
  const allTotals = payrollTotals(entries);
  const win = payrollPeriodWindow(period);
  return {
    period, period_start: win.start_date, cutoff_date: win.cutoff_date,
    pay_date: win.pay_date, nominal_pay_date: win.nominal_pay_date,
    pay_date_adjusted: win.pay_date_adjusted,
    due: win.pay_date <= sqlTime(now).slice(0, 10),
    estimated_tax_pct: pct, tax_is_estimate: false, tax_deducted: true,
    totals: allTotals, workers,
  };
}
// ---------- Saldo/intäkter (delas av support, admin-detalj) ----------
// Månadslön den 27:e: tillgängligt saldo är släppt lön vars lönedag
// passerat men ännu inte körts av admin. Väntande är 48h-fönster,
// fryst reklamation och släppt saldo till kommande lönedag.
function earningsSummary(userId, taxPct = estimatedTaxPct(32), { full = false } = {}) {
  processDueConfirmations();
  processPayrollDue();
  const pct = estimatedTaxPct(taxPct);
  const rows = db.prepare(`SELECT b.id, b.date, b.time, b.hours, b.price, b.commission_amount,
      b.supplies_fee,
      CASE WHEN b.status='cancelled' THEN b.cancellation_worker_amount
           ELSE COALESCE(p.worker_amount, b.worker_amount) END AS worker_amount,
      b.status, b.confirmation_deadline, b.dispute_status, b.tip_amount,
      b.cancellation_fee, b.cancellation_worker_amount, b.completed_at,
      s.name service_name, c.name customer_name,
      p.amount payment_amount, p.supplies_fee payment_supplies_fee,
      p.payout_status, p.payout_date, p.refund_amount, p.paid_at, p.released_at
    FROM bookings b JOIN services s ON s.id=b.service_id
    JOIN users c ON c.id=b.customer_id
    LEFT JOIN payments p ON p.id=(SELECT MIN(p2.id) FROM payments p2 WHERE p2.booking_id=b.id)
    WHERE b.worker_id=? AND (b.status IN ('completed','reviewed')
      OR (b.status='cancelled' AND b.cancellation_worker_amount>0))
    ORDER BY b.id DESC`).all(userId);
  const tipRows = db.prepare(`SELECT t.*, p.payout_status, p.payout_date FROM tips t
    LEFT JOIN payments p ON p.id=t.payment_id WHERE t.worker_id=? ORDER BY t.id DESC`).all(userId);
  const tipsReleased = tipRows.filter(t => t.payout_status === 'released')
    .reduce((sum, t) => sum + t.amount, 0);
  const tipsPaid = tipRows.filter(t => t.payout_status === 'paid')
    .reduce((sum, t) => sum + t.amount, 0);
  const tipsTotal = tipRows.reduce((sum, t) => sum + t.amount, 0);
  const completedJobs = db.prepare(
    "SELECT COUNT(*) c FROM bookings WHERE worker_id=? AND status IN ('completed','reviewed')")
    .get(userId).c;
  const today = new Date().toISOString().slice(0, 10);
  const sum = (list) => list.reduce((s2, r) => s2 + (Number(r.worker_amount) || 0), 0);
  const payroll = workerPayrollSummary(userId, pct, new Date(), { full });
  const payrollByBooking = new Map();
  for (const slip of payroll.payslips) {
    for (const e of payrollEntries({ workerId: userId, period: slip.period, taxPct: pct }))
      if (!payrollByBooking.has(e.booking_id)) payrollByBooking.set(e.booking_id, e);
  }
  const awaiting = rows.filter(r => r.payout_status === 'awaiting_confirmation');
  const frozen = rows.filter(r => r.payout_status === 'disputed');
  const releasedRows = rows.filter(r => r.payout_status === 'released');
  const pending = [...awaiting, ...frozen, ...releasedRows];
  const paid = rows.filter(r => r.payout_status === 'paid');
  // Förfallen men ännu inte körd lön (lönedagen har passerat).
  const dueEntries = payrollEntries({ workerId: userId, taxPct: pct })
    .filter(e => e.status === 'pending' && e.pay_date <= today);
  const balanceAvailable = dueEntries.reduce((a, e) => a + e.breakdown.worker_total_gross, 0);
  const history = rows.map(r => {
    const breakdown = paymentBreakdown({
      ...r, customer_paid: r.payment_amount ?? r.price,
      supplies_fee: r.payment_supplies_fee ?? r.supplies_fee,
    }, pct);
    const entry = payrollByBooking.get(r.id);
    const autoDate = entry?.pay_date || payrollPayDate(payrollPeriodForDate(
      String(r.confirmation_deadline || r.released_at || r.date || '').slice(0, 10)));
    const base = { ...r, breakdown, auto_payout_date: autoDate,
      payroll_period: entry?.period || '', pay_date: autoDate,
      payout_status: r.payout_status || '', status_date: r.paid_at || r.released_at || autoDate || r.date };
    if (full) return base;
    const { price, commission_amount, supplies_fee, tip_amount, cancellation_fee,
      payment_amount, payment_supplies_fee, refund_amount, ...safe } = base;
    return { ...safe, breakdown: workerPaymentBreakdown({
      worker_amount: breakdown.worker_gross, tip_amount: breakdown.tip_amount }, pct) };
  });
  const monthlyMap = new Map();
  for (const h of history) {
    const month = String(h.completed_at || h.date || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    const m = monthlyMap.get(month) || { month, jobs: 0, customer_paid: 0, work_price: 0,
      material_amount: 0, service_fee: 0, refund_amount: 0, tip_amount: 0,
      worker_gross: 0, worker_total_gross: 0, estimated_tax: 0, estimated_net: 0,
      paid_out: 0, pending_amount: 0 };
    m.jobs += 1;
    for (const k of ['customer_paid','work_price','material_amount','service_fee','refund_amount',
      'tip_amount','worker_gross','worker_total_gross','estimated_tax','estimated_net'])
      m[k] += h.breakdown[k] || 0;
    if (h.payout_status === 'paid') m.paid_out += h.breakdown.worker_total_gross;
    else if (['awaiting_confirmation','disputed','released','held'].includes(h.payout_status))
      m.pending_amount += h.breakdown.worker_total_gross;
    monthlyMap.set(month, m);
  }
  const upcomingRows = db.prepare(`SELECT b.id, b.date, b.time, b.hours, b.price,
      b.commission_amount, b.supplies_fee, b.worker_amount, b.status, b.tip_amount,
      s.name service_name, c.name customer_name
    FROM bookings b JOIN services s ON s.id=b.service_id JOIN users c ON c.id=b.customer_id
    WHERE b.worker_id=? AND b.status IN ('accepted','in_progress')
    ORDER BY b.date, b.time`).all(userId);
  const upcomingJobs = upcomingRows.map(r => {
    if (full) return { ...r, breakdown: paymentBreakdown({ ...r, tip_amount: 0 }, pct) };
    const { price, commission_amount, supplies_fee, tip_amount, ...safe } = r;
    return { ...safe, breakdown: workerPaymentBreakdown(
      { worker_amount: r.worker_amount, tip_amount: 0 }, pct) };
  });
  const totalGross = sum(rows) + tipsTotal;
  const totalTax = Math.round(totalGross * pct / 100);
  return {
    completed_jobs: completedJobs,
    payroll,
    next_payday: payroll.next_payday,
    current_payroll_period: payroll.current_period,
    balance_available: balanceAvailable,
    balance_pending: sum(pending) + tipRows.filter(t => t.payout_status === 'released')
      .reduce((a, t) => a + t.amount, 0),
    balance_awaiting_confirmation: sum(awaiting),
    balance_frozen_dispute: sum(frozen),
    total_earned: totalGross,
    total_paid_out: sum(paid) + tipsPaid,
    upcoming_jobs_amount: upcomingJobs.reduce((a, r) => a + (Number(r.worker_amount) || 0), 0),
    upcoming_jobs: upcomingJobs,
    booked_hours_summary: bookedHoursSummary(userId, today),
    ...(full ? { tips_total: tipsTotal, tips_released: tipsReleased,
      tips_paid: tipsPaid, tips: tipRows } : {}),
    cancellation_compensation_total: rows.filter(r => r.status === 'cancelled')
      .reduce((s2, r) => s2 + (r.cancellation_worker_amount || 0), 0),
    estimated_tax_pct: pct, estimated_tax_total: totalTax,
    estimated_net_total: totalGross - totalTax,
    tax_is_estimate: false, tax_deducted: true,
    tax_note: 'Skatt 32 % dras automatiskt.',
    upcoming_payouts: pending.map(r => {
      const h = history.find(x => x.id === r.id);
      return { booking_id: r.id, amount: r.worker_amount, payout_date: h?.pay_date || r.payout_date,
        auto_payout_date: h?.auto_payout_date || r.payout_date || '',
        payroll_period: h?.payroll_period || '', pay_date: h?.pay_date || '',
        status: r.payout_status, confirmation_deadline: r.confirmation_deadline,
        breakdown: h?.breakdown || null };
    }),
    monthly_summary: [...monthlyMap.values()]
      .sort((a, b) => b.month.localeCompare(a.month))
      .map(m => full ? m : {
        month: m.month, jobs: m.jobs, worker_gross: m.worker_gross,
        worker_total_gross: m.worker_total_gross,
        service_fee_deducted: true, estimated_tax: m.estimated_tax,
        estimated_net: m.estimated_net, paid_out: m.paid_out,
        pending_amount: m.pending_amount,
      }),
    history,
    bookings: history,
  };
}
function customerSpendingSummary(userId) {
  const row = db.prepare(`SELECT COUNT(DISTINCT b.id) bookings_count,
      COALESCE(SUM(p.amount),0) total_paid,
      COALESCE(SUM(p.refund_amount),0) total_refunded,
      COALESCE(SUM(b.tip_amount),0) tips_total
    FROM bookings b
    LEFT JOIN payments p ON p.id=(SELECT MIN(p2.id) FROM payments p2 WHERE p2.booking_id=b.id)
    WHERE b.customer_id=?`).get(userId);
  return {
    bookings_count: row.bookings_count || 0,
    total_paid: row.total_paid || 0,
    total_refunded: row.total_refunded || 0,
    net_paid: (row.total_paid || 0) - (row.total_refunded || 0),
    tips_total: row.tips_total || 0,
  };
}

// ---------- Support: assistent + ärenden ----------
// Regelbaserad assistent (logic.js) svarar med användarens egen kontext
// om bokning, betalning, profil, reklamation, SOS och navigation.
// Eskalering (escalate:true eller "prata med en människa") skapar ett
// supportärende som admin svarar på i adminpanelen.
const SUPPORT_TICKET_STATUSES = ['open', 'in_progress', 'waiting_user', 'resolved', 'closed'];
function supportTicketPayload(ticket, { includeUser = false } = {}) {
  if (!ticket) return null;
  const messages = db.prepare(`SELECT m.*, u.name sender_name FROM support_messages m
    LEFT JOIN users u ON u.id=m.sender_id WHERE m.ticket_id=? ORDER BY m.id`).all(ticket.id);
  const out = { ...ticket, messages,
    unread_for_admin: messages.filter(m => m.sender_role === 'user' && !m.is_read).length,
    unread_for_user: messages.filter(m => m.sender_role === 'admin' && !m.is_read).length };
  if (ticket.booking_id) {
    const b = db.prepare(`SELECT b.id, b.date, b.time, b.status, b.price,
        s.name service_name FROM bookings b JOIN services s ON s.id=b.service_id
      WHERE b.id=?`).get(ticket.booking_id);
    out.booking = b || null;
  } else out.booking = null;
  if (includeUser) {
    const u = db.prepare('SELECT id, name, email, phone, role, status, worker_code FROM users WHERE id=?')
      .get(ticket.user_id);
    out.user = u || null;
  }
  return out;
}
function createSupportTicket(user, { category = 'other', subject = '', message,
    bookingId = null, priority = 'normal', source = 'manual',
    assistantAnswer = '' } = {}) {
  const cat = SUPPORT_CATEGORIES.includes(category) ? category : 'other';
  const prio = ['normal', 'high', 'urgent'].includes(priority) ? priority : 'normal';
  const subj = String(subject || '').trim().slice(0, 160) ||
    String(message || '').trim().slice(0, 80) || 'Supportärende';
  const info = db.prepare(`INSERT INTO support_tickets
      (user_id,booking_id,category,subject,status,priority,source)
    VALUES(?,?,?,?,'open',?,?)`)
    .run(user.id, bookingId || null, cat, subj, prio, source);
  const ticketId = info.lastInsertRowid;
  db.prepare(`INSERT INTO support_messages(ticket_id,sender_id,sender_role,body)
    VALUES(?,?,'user',?)`).run(ticketId, user.id, String(message).slice(0, 4000));
  if (assistantAnswer) {
    db.prepare(`INSERT INTO support_messages(ticket_id,sender_id,sender_role,body,is_read)
      VALUES(?,NULL,'assistant',?,1)`).run(ticketId, String(assistantAnswer).slice(0, 4000));
  }
  notifyAdmins(prio === 'urgent' ? 'SOS/support: brådskande ärende' : 'Nytt supportärende',
    `${user.name} (${user.role}) skapade supportärende #${ticketId} (${cat}): ${subj}`);
  return db.prepare('SELECT * FROM support_tickets WHERE id=?').get(ticketId);
}
function supportContextFor(user, bookingId = null) {
  const mine = user.role === 'worker' ? 'worker_id' : 'customer_id';
  const nextBooking = db.prepare(`SELECT b.id, b.date, b.time, b.status, s.name service_name
    FROM bookings b JOIN services s ON s.id=b.service_id
    WHERE b.${mine}=? AND b.status IN ('pending','accepted','in_progress')
      AND b.date>=date('now') ORDER BY b.date, b.time LIMIT 1`).get(user.id);
  const latestBooking = db.prepare(`SELECT b.id, b.date, b.time, b.status, s.name service_name
    FROM bookings b JOIN services s ON s.id=b.service_id
    WHERE b.${mine}=? ORDER BY b.id DESC LIMIT 1`).get(user.id);
  const openComplaint = db.prepare(`SELECT id, booking_id, status, created_at FROM complaints
    WHERE status='open' AND (customer_id=? OR worker_id=?) ORDER BY id DESC LIMIT 1`)
    .get(user.id, user.id);
  return {
    profile_completion: profileCompletion(user),
    next_booking: nextBooking || null,
    latest_booking: latestBooking || null,
    open_complaint: openComplaint || null,
    earnings: user.role === 'worker' ? earningsSummary(user.id) : null,
    booking_id: bookingId || null,
  };
}
app.post('/api/support/assistant', auth, (req, res) => {
  const message = String(req.body?.message || req.body?.question || '').trim();
  if (message.length < 2)
    return res.status(400).json({ error: 'Skriv din fråga till supportassistenten' });
  let bookingId = null;
  if (req.body?.booking_id) {
    const booking = db.prepare('SELECT * FROM bookings WHERE id=?').get(req.body.booking_id);
    if (!booking) return res.status(404).json({ error: 'Bokningen finns inte' });
    if (req.user.role !== 'admin' && booking.customer_id !== req.user.id &&
        booking.worker_id !== req.user.id)
      return res.status(403).json({ error: 'Detta är inte din bokning' });
    bookingId = booking.id;
  }
  const result = supportAssistantAnswer({ message, role: req.user.role,
    context: supportContextFor(req.user, bookingId) });
  const wantsEscalate = req.body?.escalate === true || result.escalate_requested;
  let ticket = null;
  if (wantsEscalate) {
    ticket = createSupportTicket(req.user, {
      category: result.category,
      subject: String(req.body?.subject || '').trim() || message.slice(0, 80),
      message, bookingId, priority: result.priority,
      source: 'escalation', assistantAnswer: result.answer });
  }
  res.status(ticket ? 201 : 200).json({
    ok: true,
    answer: result.answer,
    topic: result.topic,
    category: result.category,
    suggested_actions: result.suggested_actions,
    escalate_recommended: result.escalate_recommended,
    escalate_requested: result.escalate_requested,
    priority: result.priority,
    escalated: Boolean(ticket),
    ticket: ticket ? supportTicketPayload(ticket) : null,
  });
});
app.post('/api/support/tickets', auth, (req, res) => {
  const message = String(req.body?.message || '').trim();
  if (message.length < 5)
    return res.status(400).json({ error: 'Beskriv ditt ärende (minst 5 tecken)' });
  let bookingId = null;
  if (req.body?.booking_id) {
    const booking = db.prepare('SELECT * FROM bookings WHERE id=?').get(req.body.booking_id);
    if (!booking) return res.status(404).json({ error: 'Bokningen finns inte' });
    if (req.user.role !== 'admin' && booking.customer_id !== req.user.id &&
        booking.worker_id !== req.user.id)
      return res.status(403).json({ error: 'Detta är inte din bokning' });
    bookingId = booking.id;
  }
  const ticket = createSupportTicket(req.user, {
    category: req.body?.category || 'other', subject: req.body?.subject || '',
    message, bookingId, priority: req.body?.priority || 'normal', source: 'manual' });
  res.status(201).json({ ok: true, ticket: supportTicketPayload(ticket) });
});
app.get('/api/support/tickets', auth, (req, res) => {
  const rows = db.prepare('SELECT * FROM support_tickets WHERE user_id=? ORDER BY id DESC')
    .all(req.user.id);
  res.json({ tickets: rows.map(t => supportTicketPayload(t)) });
});
app.get('/api/support/tickets/:id', auth, (req, res) => {
  const ticket = db.prepare('SELECT * FROM support_tickets WHERE id=?').get(req.params.id);
  if (!ticket) return res.status(404).json({ error: 'Supportärendet finns inte' });
  if (req.user.role !== 'admin' && ticket.user_id !== req.user.id)
    return res.status(403).json({ error: 'Detta är inte ditt supportärende' });
  if (ticket.user_id === req.user.id) {
    db.prepare("UPDATE support_messages SET is_read=1 WHERE ticket_id=? AND sender_role='admin'")
      .run(ticket.id);
  }
  res.json({ ticket: supportTicketPayload(ticket, { includeUser: req.user.role === 'admin' }) });
});
app.post('/api/support/tickets/:id/messages', auth, (req, res) => {
  const ticket = db.prepare('SELECT * FROM support_tickets WHERE id=?').get(req.params.id);
  if (!ticket) return res.status(404).json({ error: 'Supportärendet finns inte' });
  if (ticket.user_id !== req.user.id)
    return res.status(403).json({ error: 'Detta är inte ditt supportärende' });
  const body = String(req.body?.message || req.body?.body || '').trim();
  if (body.length < 2) return res.status(400).json({ error: 'Skriv ett meddelande' });
  db.prepare(`INSERT INTO support_messages(ticket_id,sender_id,sender_role,body)
    VALUES(?,?,'user',?)`).run(ticket.id, req.user.id, body.slice(0, 4000));
  db.prepare(`UPDATE support_tickets SET status='open', resolved_at='',
      updated_at=datetime('now') WHERE id=?`).run(ticket.id);
  notifyAdmins('Nytt svar i supportärende',
    `${req.user.name} svarade i supportärende #${ticket.id}: ${body.slice(0, 120)}`);
  const fresh = db.prepare('SELECT * FROM support_tickets WHERE id=?').get(ticket.id);
  res.status(201).json({ ok: true, ticket: supportTicketPayload(fresh) });
});
// Admin: supportkö, svar och status (alla åtgärder auditloggas).
app.get('/api/admin/support/tickets', auth, requireRole('admin'), (req, res) => {
  const status = SUPPORT_TICKET_STATUSES.includes(req.query.status) ? req.query.status : '';
  const rows = status
    ? db.prepare('SELECT * FROM support_tickets WHERE status=? ORDER BY CASE priority WHEN \'urgent\' THEN 0 WHEN \'high\' THEN 1 ELSE 2 END, id DESC').all(status)
    : db.prepare('SELECT * FROM support_tickets ORDER BY CASE status WHEN \'open\' THEN 0 WHEN \'in_progress\' THEN 1 WHEN \'waiting_user\' THEN 2 ELSE 3 END, CASE priority WHEN \'urgent\' THEN 0 WHEN \'high\' THEN 1 ELSE 2 END, id DESC').all();
  res.json({ tickets: rows.map(t => supportTicketPayload(t, { includeUser: true })),
    statuses: SUPPORT_TICKET_STATUSES, categories: SUPPORT_CATEGORIES });
});
app.get('/api/admin/support/tickets/:id', auth, requireRole('admin'), (req, res) => {
  const ticket = db.prepare('SELECT * FROM support_tickets WHERE id=?').get(req.params.id);
  if (!ticket) return res.status(404).json({ error: 'Supportärendet finns inte' });
  db.prepare("UPDATE support_messages SET is_read=1 WHERE ticket_id=? AND sender_role='user'")
    .run(ticket.id);
  res.json({ ticket: supportTicketPayload(ticket, { includeUser: true }) });
});
app.post('/api/admin/support/tickets/:id/reply', auth, requireRole('admin'), (req, res) => {
  const ticket = db.prepare('SELECT * FROM support_tickets WHERE id=?').get(req.params.id);
  if (!ticket) return res.status(404).json({ error: 'Supportärendet finns inte' });
  const body = String(req.body?.message || req.body?.body || '').trim();
  if (body.length < 2) return res.status(400).json({ error: 'Skriv ett svar till användaren' });
  const status = SUPPORT_TICKET_STATUSES.includes(req.body?.status)
    ? req.body.status : 'waiting_user';
  db.prepare(`INSERT INTO support_messages(ticket_id,sender_id,sender_role,body,is_read)
    VALUES(?,?,'admin',?,0)`).run(ticket.id, req.user.id, body.slice(0, 4000));
  db.prepare("UPDATE support_messages SET is_read=1 WHERE ticket_id=? AND sender_role='user'")
    .run(ticket.id);
  db.prepare(`UPDATE support_tickets SET status=?, assigned_admin_id=?,
      resolved_at=CASE WHEN ? IN ('resolved','closed') THEN datetime('now') ELSE resolved_at END,
      updated_at=datetime('now') WHERE id=?`)
    .run(status, req.user.id, status, ticket.id);
  auditAdmin(req, 'support.reply', { targetType: 'support_ticket', targetId: ticket.id,
    targetUserId: ticket.user_id,
    details: { category: ticket.category, status_from: ticket.status, status_to: status,
      message_preview: body.slice(0, 200) } });
  notify(ticket.user_id, 'Svar från Dclean support',
    `Supportärende #${ticket.id}: ${body.slice(0, 300)}`);
  const fresh = db.prepare('SELECT * FROM support_tickets WHERE id=?').get(ticket.id);
  res.status(201).json({ ok: true, ticket: supportTicketPayload(fresh, { includeUser: true }) });
});
function adminSupportStatus(req, res) {
  const ticket = db.prepare('SELECT * FROM support_tickets WHERE id=?').get(req.params.id);
  if (!ticket) return res.status(404).json({ error: 'Supportärendet finns inte' });
  const status = req.body?.status;
  if (!SUPPORT_TICKET_STATUSES.includes(status))
    return res.status(400).json({ error: `Status måste vara en av: ${SUPPORT_TICKET_STATUSES.join(', ')}` });
  const priority = ['normal', 'high', 'urgent'].includes(req.body?.priority)
    ? req.body.priority : ticket.priority;
  db.prepare(`UPDATE support_tickets SET status=?, priority=?, assigned_admin_id=?,
      resolved_at=CASE WHEN ? IN ('resolved','closed') THEN datetime('now') ELSE '' END,
      updated_at=datetime('now') WHERE id=?`)
    .run(status, priority, req.user.id, status, ticket.id);
  auditAdmin(req, 'support.status', { targetType: 'support_ticket', targetId: ticket.id,
    targetUserId: ticket.user_id,
    details: { category: ticket.category, status_from: ticket.status, status_to: status,
      priority_from: ticket.priority, priority_to: priority } });
  notify(ticket.user_id, 'Supportärendet uppdaterades',
    `Ditt supportärende #${ticket.id} har nu status: ${status}.`);
  const fresh = db.prepare('SELECT * FROM support_tickets WHERE id=?').get(ticket.id);
  res.json({ ok: true, ticket: supportTicketPayload(fresh, { includeUser: true }) });
}
app.post('/api/admin/support/tickets/:id/status', auth, requireRole('admin'), adminSupportStatus);
app.put('/api/admin/support/tickets/:id/status', auth, requireRole('admin'), adminSupportStatus);

// ---------- Admin: planering ----------
function planningWorker(w, booking) {
  const pos = workerPosition(w);
  const dist = booking ? distanceBetween(
    { lat: booking.lat, lng: booking.lng, postal_code: booking.postal_code }, pos) : { km: null, source: null };
  const avail = booking
    ? workerAvailabilityForSlot(w, booking.date, booking.time, booking.hours, booking.id, booking)
    : null;
  return {
    id: w.id, name: w.name, worker_code: w.worker_code || '', status: w.status,
    available: Boolean(w.available), city: w.city || '', area: w.area || '',
    postal_code: w.postal_code || '', rating_avg: w.rating_avg, rating_count: w.rating_count,
    hourly_rate: effectiveRate(w, null),
    position: pos.lat !== null ? { lat: pos.lat, lng: pos.lng, source: pos.source,
      city: pos.city, last_seen_at: pos.last_seen_at } : null,
    saved_location: w.lat != null ? { lat: w.lat, lng: w.lng,
      source: w.location_source || '', city: w.city || '', postal_code: w.postal_code || '',
      updated_at: w.location_updated_at || '' } : null,
    live_location: { sharing: Boolean(w.live_sharing), fresh: liveFresh(w, 30),
      city: w.live_city || '', last_seen_at: w.live_location_at || '' },
    live_reminder: liveReminderState(w),
    calendar_summary: workerCalendarSummary(w),
    availability: avail,
    distance_km: dist.km, distance_source: dist.source,
    travel: travelEstimate(dist.km),
  };
}
// Smart ruttplanering: dagens tilldelade uppdrag per arbetare i tidsordning
// med restid mellan stoppen + förslag på närmaste-granne-ordning.
function routePlansFor(date, bookingRows, workers) {
  const byWorker = new Map();
  bookingRows.filter(b => b.worker_id && (!date || b.date === date)).forEach(b => {
    if (!byWorker.has(b.worker_id)) byWorker.set(b.worker_id, []);
    byWorker.get(b.worker_id).push(b);
  });
  return [...byWorker.entries()].map(([workerId, rows]) => {
    const worker = workers.find(w => w.id === workerId)
      || db.prepare('SELECT * FROM users WHERE id=?').get(workerId);
    const startPos = worker ? planningWorker(worker, null).position : null;
    const ordered = [...rows].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    let prev = startPos ? { lat: startPos.lat, lng: startPos.lng } : null;
    let prevEnd = null, totalKm = 0, totalTravel = 0;
    const stops = ordered.map(b => {
      const dest = b.lat != null ? { lat: b.lat, lng: b.lng } : null;
      const km = prev && dest ? distanceBetween(prev, dest).km : null;
      const travel = travelEstimate(km);
      if (km) totalKm += km;
      if (travel) totalTravel += travel.minutes;
      const startAt = bookingStartAt(b);
      const leaveBy = startAt && travel
        ? new Date(startAt.getTime() - travel.minutes * 60000).toISOString() : '';
      const tight = Boolean(prevEnd && travel && startAt
        && prevEnd.getTime() + travel.minutes * 60000 > startAt.getTime());
      const stop = { booking_id: b.id, date: b.date, time: b.time, hours: b.hours,
        customer_name: b.customer_name || '', address: b.address || '',
        postal_code: b.postal_code || '', city: b.city || '',
        distance_from_prev_km: km, travel_minutes: travel?.minutes ?? null,
        leave_by: leaveBy, tight };
      if (dest) prev = dest;
      if (startAt) prevEnd = new Date(startAt.getTime() + (Number(b.hours) || 0) * 3600000);
      return stop;
    });
    // Förslag: närmaste granne från arbetarens position.
    const remaining = ordered.filter(b => b.lat != null);
    const suggested = [];
    let cursor = startPos ? { lat: startPos.lat, lng: startPos.lng } : null;
    while (remaining.length && cursor) {
      let best = 0, bestKm = Infinity;
      remaining.forEach((b, i) => {
        const km = distanceBetween(cursor, b).km ?? Infinity;
        if (km < bestKm) { bestKm = km; best = i; }
      });
      const [next] = remaining.splice(best, 1);
      suggested.push(next.id);
      cursor = { lat: next.lat, lng: next.lng };
    }
    return { worker_id: workerId, worker_name: worker?.name || '',
      date: date || ordered[0]?.date || '', stops,
      total_distance_km: Math.round(totalKm * 10) / 10,
      total_travel_minutes: totalTravel,
      suggested_order: suggested.length ? suggested : ordered.map(b => b.id),
      warnings: stops.filter(x => x.tight).map(x =>
        `Tight schema före bokning #${x.booking_id} kl ${x.time} – restiden räcker kanske inte.`) };
  }).sort((a, b) => a.worker_name.localeCompare(b.worker_name, 'sv'));
}
app.get('/api/admin/planning', auth, requireRole('admin'), (req, res) => {
  const date = isValidDateStr(req.query.date) ? req.query.date : '';
  const bookingRows = db.prepare(bookingSelect + `
    WHERE b.status IN ('pending','accepted','in_progress')
    ${date ? 'AND b.date=?' : "AND b.date>=date('now','-1 day')"}
    ORDER BY b.date, b.time, b.id LIMIT 200`).all(...(date ? [date] : []));
  const workers = db.prepare(`SELECT * FROM users WHERE role='worker'
      AND status='approved' AND COALESCE(id_card_status,'active')<>'blocked'
      ORDER BY name`).all().filter(workerReady);
  const customers = db.prepare(`SELECT * FROM users WHERE role='customer'
      ORDER BY id DESC LIMIT 200`).all();
  const bookings = bookingRows.map(row => {
    const b = decorateBooking(row, req.user);
    const suggestions = workers
      .map(w => planningWorker(w, row))
      .filter(x => x.availability?.available)
      .sort((a, b2) => Number(a.availability?.travel_plan?.tight)
          - Number(b2.availability?.travel_plan?.tight)
        || (b2.availability?.priority_score || 0) - (a.availability?.priority_score || 0)
        || (a.distance_km ?? 9999) - (b2.distance_km ?? 9999)
        || Number(b2.live_location.fresh) - Number(a.live_location.fresh)
        || b2.rating_avg - a.rating_avg)
      .slice(0, 5);
    return { ...b, location: row.lat != null ? { lat: row.lat, lng: row.lng,
        source: row.location_source || '', updated_at: row.location_updated_at || '' } : null,
      suggestions };
  });
  res.json({
    date: date || todayStr(),
    google_maps_enabled: Boolean(process.env.GOOGLE_MAPS_API_KEY),
    counts: {
      bookings: bookings.length,
      unassigned: bookings.filter(b => !b.worker_id).length,
      workers_live: workers.filter(w => liveFresh(w, 30)).length,
      workers_live_off_or_stale: workers.filter(w => w.available && !liveFresh(w, 30)).length,
      customers: customers.length,
    },
    bookings,
    route_plans: routePlansFor(date || todayStr(), bookingRows, workers),
    workers: workers.map(w => planningWorker(w, null)),
    customers: customers.map(c => ({
      id: c.id, name: c.name, city: c.city || '', postal_code: c.postal_code || '',
      address: c.address || '',
      position: c.lat != null ? { lat: c.lat, lng: c.lng,
        source: c.location_source || '', city: c.city || '',
        updated_at: c.location_updated_at || '' } : null,
      live_location: { sharing: Boolean(c.live_sharing), fresh: liveFresh(c, 30),
        city: c.live_city || '', last_seen_at: c.live_location_at || '' },
    })),
  });
});
// Admin Live-karta: exakt position endast admin och endast arbetare som
// aktivt samtyckt till live-delning. Av/gammal visas separat utan nål
// om koordinater saknas/raderats.
app.get('/api/admin/workers/live', auth, requireRole('admin'), (req, res) => {
  const workers = db.prepare(`SELECT * FROM users WHERE role='worker'
      AND status='approved' AND COALESCE(id_card_status,'active')<>'blocked'
      ORDER BY name`).all();
  const rows = workers.map(w => {
    const sharing = Boolean(w.live_sharing && w.live_lat != null && w.live_lng != null);
    const fresh = sharing && liveFresh(w, 5);
    const stale = sharing && !fresh;
    const sos = db.prepare(`SELECT id, booking_id, note, created_at FROM sos_alerts
      WHERE worker_id=? AND status='open' ORDER BY id DESC LIMIT 1`).get(w.id);
    const booking = db.prepare(bookingSelect + `
      WHERE b.worker_id=? AND b.status IN ('accepted','in_progress')
      ORDER BY CASE WHEN b.status='in_progress' THEN 0 ELSE 1 END, b.date, b.time LIMIT 1`).get(w.id);
    let state = !sharing ? 'off' : stale ? 'stale' : 'available';
    if (sos) state = 'sos';
    else if (booking?.live_phase === 'paused') state = 'paused';
    else if (booking?.live_phase === 'on_the_way') state = 'on_the_way';
    else if (booking?.status === 'in_progress' || booking?.live_phase === 'arrived') state = 'on_job';
    else if (fresh && !w.available) state = 'unavailable';
    const labels = { available:'Ledig', on_the_way:'På väg', on_job:'På uppdrag',
      paused:'Paus', sos:'SOS', stale:'Gammal position', off:'Live-plats av',
      unavailable:'Inte tillgänglig' };
    return {
      id:w.id, name:w.name, worker_code:w.worker_code || '',
      photo_url:w.photo ? '/uploads/photos/' + w.photo : '',
      available:Boolean(w.available), sharing, fresh, stale,
      state, state_label:labels[state],
      position:sharing ? { lat:w.live_lat, lng:w.live_lng } : null,
      city:w.live_city || w.city || '', last_seen_at:w.live_location_at || '',
      consent_at:w.live_consent_at || '',
      sos:sos || null,
      current_booking:booking ? {
        id:booking.id, status:booking.status, live_phase:booking.live_phase || '',
        date:booking.date, time:booking.time, hours:booking.hours,
        service_name:booking.service_name || '', customer_name:booking.customer_name || '',
        address:booking.address || '', postal_code:booking.postal_code || '', city:booking.city || '',
      } : null,
    };
  });
  res.json({
    updated_at:new Date().toISOString(),
    google_maps_enabled:Boolean(process.env.GOOGLE_MAPS_API_KEY),
    counts:{
      total:rows.length,
      active:rows.filter(x=>x.fresh).length,
      available:rows.filter(x=>x.state==='available').length,
      on_job:rows.filter(x=>['on_the_way','on_job','paused','sos'].includes(x.state)).length,
      stale:rows.filter(x=>x.stale).length,
      off:rows.filter(x=>!x.sharing).length,
      sos:rows.filter(x=>x.state==='sos').length,
    },
    workers:rows,
  });
});
app.post('/api/admin/bookings/:id/assign', auth, requireRole('admin'), (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=?').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte' });
  if (!['pending', 'accepted'].includes(booking.status))
    return res.status(409).json({ error: 'Bara väntande eller accepterade bokningar kan tilldelas' });
  const worker = db.prepare(`SELECT * FROM users WHERE id=? AND role='worker'
      AND status='approved' AND COALESCE(id_card_status,'active')<>'blocked'`)
    .get(req.body?.worker_id ?? req.body?.workerId);
  if (!workerReady(worker))
    return res.status(400).json({ error: 'Välj en godkänd arbetare med komplett profil' });
  const avail = workerAvailabilityForSlot(worker, booking.date, booking.time, booking.hours, booking.id, booking);
  if (!avail.available)
    return res.status(409).json({ error: avail.label, code: 'WORKER_UNAVAILABLE',
      availability: avail, travel_plan: avail.travel_plan });
  const travelConfirmed = [true, 1, '1', 'true', 'yes'].includes(
    req.body?.travel_confirmed ?? req.body?.confirm_travel);
  if (avail.requires_travel_confirmation && !travelConfirmed)
    return res.status(409).json({
      error: avail.travel_plan.question + ' Tilldela en närmare/ledigare arbetare, eller bekräfta uttryckligen att arbetaren hinner.',
      code: 'TRAVEL_CONFIRMATION_REQUIRED', availability: avail,
      travel_plan: avail.travel_plan });
  const previousWorkerId = booking.worker_id;
  db.prepare(`UPDATE bookings SET worker_id=?, requested_worker_id=?,
      status='accepted', live_phase=CASE WHEN live_phase='' THEN '' ELSE live_phase END
      WHERE id=?`).run(worker.id, worker.id, booking.id);
  markOffersTaken(booking.id, worker.id);
  recordEvent(booking.id, req.user.id, 'admin_assign',
    `Admin tilldelade ${worker.name} (planering/närmaste).`);
  notify(worker.id, 'Du har tilldelats ett uppdrag av admin',
    `${booking.date} kl ${booking.time}, ${booking.hours} tim på ${exactAddressText(booking)}. ` +
    (avail.travel_plan ? `Restid ca ${avail.travel_plan.total_travel_minutes} min totalt. ` : '') +
    'Öppna uppdraget i appen.');
  notify(booking.customer_id, 'Din städare är klar',
    `${worker.name} kommer ${booking.date} kl ${booking.time}. Du kan följa uppdraget live i appen.`);
  if (previousWorkerId && previousWorkerId !== worker.id)
    notify(previousWorkerId, 'Uppdrag omplanerat',
      `Bokningen ${booking.date} kl ${booking.time} har tilldelats en annan städare av admin.`);
  auditAdmin(req, 'booking.assign', { targetType: 'booking', targetId: booking.id,
    targetUserId: worker.id,
    details: { customer_id: booking.customer_id,
      previous_worker_id: previousWorkerId || null, worker_id: worker.id } });
  emitLive(booking.id);
  res.json({ ok: true,
    booking: decorateBooking(db.prepare(bookingSelect + 'WHERE b.id=?').get(booking.id), req.user) });
});

app.get('/api/admin/route-plan', auth, requireRole('admin'), (req, res) => {
  const date = isValidDateStr(req.query.date) ? req.query.date : todayStr();
  const rows = db.prepare(bookingSelect + `
    WHERE b.status IN ('accepted','in_progress') AND b.worker_id IS NOT NULL AND b.date=?
    ORDER BY b.time, b.id`).all(date);
  const workers = db.prepare("SELECT * FROM users WHERE role='worker'").all();
  res.json({ date, route_plans: routePlansFor(date, rows, workers) });
});
app.get('/api/admin/risk-review', auth, requireRole('admin'), (req, res) => {
  const users = db.prepare("SELECT * FROM users WHERE role IN ('customer','worker') ORDER BY id DESC LIMIT 300").all();
  const rows = users.map(u => {
    const analysis = analyzeApplication(u);
    return { user: publicUser(u), analysis };
  }).sort((a, b) => b.analysis.risk_score - a.analysis.risk_score);
  res.json({ users: rows,
    counts: { high: rows.filter(r => r.analysis.risk_score >= 65).length,
      medium: rows.filter(r => r.analysis.risk_score >= 35 && r.analysis.risk_score < 65).length,
      under_18: rows.filter(r => r.analysis.age !== null && r.analysis.age < 18).length,
      age_unverified: rows.filter(r => !r.user.age_verified && !r.user.onboarding_exempt).length } });
});
app.post('/api/admin/reminders/process', auth, requireRole('admin'), async (req, res) => {
  let now = new Date();
  if (req.body?.simulate_now) {
    if (process.env.DCLEAN_ALLOW_TIME_SIMULATION !== '1')
      return res.status(403).json({ error: 'Tidssimulering är avstängd (endast test)' });
    now = new Date(req.body.simulate_now);
    if (Number.isNaN(now.getTime())) return res.status(400).json({ error: 'Ogiltig simulate_now-tid' });
  }
  res.json({ ok: true, ...(await processRecurringAndReminders(now)) });
});
app.get('/api/admin/stats', auth, requireRole('admin'), (req, res) => {
  // Samlade aggregat: tidigare ~59 separata frågor = 59 synkrona
  // Postgres-rundresor mot Supabase vid varje adminladdning (timeout).
  // Nu 5 frågor totalt. Användarstatistiken räknas i JS från en hämtning.
  const n = (v) => Number(v) || 0;
  const people = db.prepare("SELECT * FROM users WHERE role IN ('customer', 'worker')").all();
  const count = (fn) => people.filter(fn).length;
  const b = db.prepare(`SELECT COUNT(*) bookings,
      SUM(CASE WHEN status IN ('completed','reviewed') THEN 1 ELSE 0 END) completed,
      SUM(CASE WHEN mode='auto' THEN 1 ELSE 0 END) auto_bookings,
      SUM(CASE WHEN mode='manual' THEN 1 ELSE 0 END) manual_bookings,
      SUM(CASE WHEN live_phase='on_the_way' THEN 1 ELSE 0 END) live_on_the_way,
      SUM(CASE WHEN status='in_progress' AND live_phase<>'paused' THEN 1 ELSE 0 END) live_in_progress,
      SUM(CASE WHEN live_phase='paused' THEN 1 ELSE 0 END) live_paused,
      SUM(CASE WHEN photo_consent=1 THEN 1 ELSE 0 END) photo_consent,
      COALESCE(SUM(cancellation_fee),0) cancellation_fees,
      SUM(CASE WHEN cancellation_fee>0 THEN 1 ELSE 0 END) late_cancellations,
      SUM(CASE WHEN supplies_choice='worker' THEN 1 ELSE 0 END) supplies_worker,
      SUM(CASE WHEN supplies_choice='customer' THEN 1 ELSE 0 END) supplies_customer,
      COALESCE(SUM(CASE WHEN status<>'cancelled' THEN supplies_fee ELSE 0 END),0) supplies_fees,
      SUM(CASE WHEN entry_mode='home' THEN 1 ELSE 0 END) entry_home,
      SUM(CASE WHEN entry_mode='keybox' THEN 1 ELSE 0 END) entry_keybox,
      SUM(CASE WHEN entry_mode='remote' THEN 1 ELSE 0 END) entry_remote,
      SUM(CASE WHEN remote_requested_at<>'' AND remote_approved_at='' AND remote_rejected_at='' THEN 1 ELSE 0 END) remote_pending,
      SUM(CASE WHEN status='accepted' AND no_access_at<>'' AND no_access_resolved_at='' THEN 1 ELSE 0 END) no_access_active,
      SUM(CASE WHEN cancellation_reason='no_access' THEN 1 ELSE 0 END) no_access_cancellations,
      SUM(CASE WHEN worker_delay_minutes>0 OR customer_delay_minutes>0 THEN 1 ELSE 0 END) delay_notices
    FROM bookings`).get() || {};
  const pay = db.prepare(`SELECT COALESCE(SUM(amount),0) revenue,
      COALESCE(SUM(commission_amount),0) commission,
      COALESCE(SUM(CASE WHEN payout_status='held' THEN amount ELSE 0 END),0) held,
      COALESCE(SUM(CASE WHEN payout_status='released' THEN worker_amount ELSE 0 END),0) payouts_due,
      COALESCE(SUM(CASE WHEN payout_status='disputed' THEN worker_amount ELSE 0 END),0) frozen,
      SUM(CASE WHEN payout_status='awaiting_confirmation' THEN 1 ELSE 0 END) awaiting
    FROM payments`).get() || {};
  const misc = db.prepare(`SELECT
      (SELECT COALESCE(AVG(stars),0) FROM reviews) avg_rating,
      (SELECT COUNT(*) FROM complaints WHERE status='open') open_complaints,
      (SELECT COUNT(*) FROM sos_alerts WHERE status='open') open_sos,
      (SELECT COUNT(*) FROM contact_warnings) contact_warnings,
      (SELECT COUNT(*) FROM identity_checks WHERE result='verified') identity_checks,
      (SELECT COUNT(*) FROM identity_checks WHERE result='rejected') identity_rejections,
      (SELECT COUNT(*) FROM booking_messages WHERE channel='admin' AND sender_role<>'admin' AND is_read=0) unread_admin,
      (SELECT COUNT(*) FROM booking_messages WHERE channel='chat') chat_messages,
      (SELECT COUNT(*) FROM booking_calls) booking_calls,
      (SELECT COUNT(*) FROM booking_photos) booking_photos,
      (SELECT COUNT(*) FROM recurring_bookings WHERE status='active') active_recurring,
      (SELECT COUNT(*) FROM recurring_bookings WHERE status='paused') paused_recurring,
      (SELECT COALESCE(SUM(amount),0) FROM tips) tips_total,
      (SELECT COUNT(*) FROM booking_time_requests WHERE status='pending') pending_time,
      (SELECT COUNT(*) FROM booking_time_requests WHERE type='early_finish' AND status='approved') early_finishes,
      (SELECT COUNT(*) FROM booking_time_requests WHERE type='extra_time' AND status='approved') extra_time`).get() || {};
  res.json({
    customers: count(u => u.role === 'customer'),
    workers: count(u => u.role === 'worker' && u.status === 'approved'),
    workersTotal: count(u => u.role === 'worker'),
    pendingWorkers: count(u => u.role === 'worker' && u.status === 'pending'),
    pendingCustomers: count(u => u.role === 'customer' && u.status === 'pending'),
    awaitingCompletion: count(u => u.status === 'pending' && u.completion_requested_at),
    resubmitted: count(u => u.status === 'pending' && u.resubmitted_at),
    smsUnverified: count(u => !u.phone_verified),
    smsVerified: count(u => u.phone_verified),
    emailVerified: count(u => u.email_verified),
    emailUnverified: count(u => !u.email_verified),
    notActivated: count(u => !u.phone_verified && !u.email_verified),
    incompleteProfiles: count(u => !profileCompletion(u).required_complete),
    completeProfiles: count(u => profileCompletion(u).complete),
    ageUnverified: count(u => !u.age_verified && !u.onboarding_exempt),
    blockedIdCards: count(u => u.role === 'worker' && u.id_card_status === 'blocked'),
    workersOwnSupplies: count(u => u.role === 'worker' && ['own', 'both'].includes(u.supplies_mode)),
    bookings: n(b.bookings), completedBookings: n(b.completed),
    autoBookings: n(b.auto_bookings), manualBookings: n(b.manual_bookings),
    liveOnTheWay: n(b.live_on_the_way), liveInProgress: n(b.live_in_progress),
    livePaused: n(b.live_paused), photoConsentBookings: n(b.photo_consent),
    cancellationFees: n(b.cancellation_fees), lateCancellations: n(b.late_cancellations),
    suppliesWorkerBookings: n(b.supplies_worker), suppliesCustomerBookings: n(b.supplies_customer),
    suppliesFeesTotal: n(b.supplies_fees),
    entryHomeBookings: n(b.entry_home), entryKeyboxBookings: n(b.entry_keybox),
    entryRemoteBookings: n(b.entry_remote), remotePending: n(b.remote_pending),
    noAccessActive: n(b.no_access_active), noAccessCancellations: n(b.no_access_cancellations),
    delayNotices: n(b.delay_notices),
    revenue: n(pay.revenue), commission: n(pay.commission),
    heldAmount: n(pay.held), payoutsDue: n(pay.payouts_due),
    frozenAmount: n(pay.frozen), awaitingConfirmation: n(pay.awaiting),
    avgRating: n(misc.avg_rating), openComplaints: n(misc.open_complaints),
    openSos: n(misc.open_sos), contactWarnings: n(misc.contact_warnings),
    identityChecks: n(misc.identity_checks), identityRejections: n(misc.identity_rejections),
    unreadAdminMessages: n(misc.unread_admin), chatMessages: n(misc.chat_messages),
    bookingCalls: n(misc.booking_calls), bookingPhotos: n(misc.booking_photos),
    activeRecurring: n(misc.active_recurring), pausedRecurring: n(misc.paused_recurring),
    tipsTotal: n(misc.tips_total), pendingTimeRequests: n(misc.pending_time),
    earlyFinishes: n(misc.early_finishes), extraTimeApproved: n(misc.extra_time),
    commissionPct: Number(getSetting('commission_pct', 15)),
  });
});
app.post('/api/admin/profile-reminders/process', auth, requireRole('admin'), (req, res) => {
  res.json({ ok: true, reminders_sent: processProfileReminders({ force: Boolean(req.body?.force) }) });
});
// Ansökningar med automatiserad analys (kompletthet, risk, rekommendation).
// Admin fattar alltid beslutet själv.
app.get('/api/admin/applications', auth, requireRole('admin'), (req, res) => {
  const pending = db.prepare(`SELECT * FROM users WHERE status= 'pending'
    ORDER BY (resubmitted_at<>'') DESC, id DESC`).all();
  res.json(pending.map(u => {
    const analysis = analyzeApplication(u);
    const messages = db.prepare('SELECT * FROM application_messages WHERE user_id=? ORDER BY id DESC LIMIT 10')
      .all(u.id).map(m => ({ ...m, items: safeJsonList(m.items) }));
    return { user: { ...publicUser(u), documents: analysis.documents }, analysis,
      profile_completion: analysis.profile_completion,
      completionItems: COMPLETION_ITEMS, messages };
  }));
});
// Admin begär komplettering: meddelande + snabbval på vad som saknas.
// Personen får notis + meddelande i appen och kan komplettera och
// skicka in igen – ansökan ligger kvar i kön som "väntar på komplettering".
app.post('/api/admin/users/:id/request-completion', auth, requireRole('admin'), (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id=? ').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'Användaren finns inte'});
  if (user.role === 'admin') return res.status(400).json({ error: 'Admin-konton granskas inte'});
  const items = [...new Set((Array.isArray(req.body?.items) ? req.body.items : [])
    .filter(i => COMPLETION_ITEMS[i]))];
  const message = String(req.body?.message || '').trim();
  if (!items.length && message.length < 5)
    return res.status(400).json({ error: 'Kryssa i vad som saknas eller skriv ett meddelande till personen'});
  const itemText = items.map(i =>'•'+ COMPLETION_ITEMS[i]).join('\n');
  const fullMessage = [message, itemText].filter(Boolean).join('\n');
  db.prepare(`UPDATE users SET status= 'pending', completion_message=?, completion_items=?,
    completion_requested_at=datetime('now'), resubmitted_at= '', admin_note=? WHERE id=?`)
    .run(fullMessage, JSON.stringify(items), fullMessage, user.id);
  db.prepare('INSERT INTO application_messages(user_id,admin_id,type,message,items) VALUES(?,?,?,?,?)')
    .run(user.id, req.user.id, 'completion_request', fullMessage, JSON.stringify(items));
  notify(user.id, 'Komplettera din ansökan',
'Admin behöver mer information innan ditt konto kan godkännas:\n'+ fullMessage +
'\n\nKomplettera i appen och tryck sedan på ”Skicka in igen”.');
  const updated = db.prepare('SELECT * FROM users WHERE id=? ').get(user.id);
  mirrorUser(updated);
  auditAdmin(req, 'user.request_completion', { targetType: 'user', targetId: user.id,
    targetUserId: user.id, details: { role: user.role, items, message } });
  res.json({ ok: true, user: publicUser(updated) });
});
// Personen ser sin ansökningsstatus + meddelanden från admin.
app.get('/api/me/application', auth, (req, res) => {
  const messages = db.prepare('SELECT * FROM application_messages WHERE user_id=? ORDER BY id DESC LIMIT 20')
    .all(req.user.id).map(m => ({ ...m, items: safeJsonList(m.items) }));
  res.json({ status: req.user.status, profile_completion: profileCompletion(req.user),
    needs_completion: Boolean(req.user.completion_requested_at) && req.user.status === 'pending',
    completion_message: req.user.completion_message || '',
    completion_items: safeJsonList(req.user.completion_items),
    completion_item_labels: COMPLETION_ITEMS,
    resubmitted_at: req.user.resubmitted_at || '', application_round: req.user.application_round || 1,
    admin_note: req.user.admin_note || '', messages });
});
// Skicka in igen efter komplettering -> tillbaka i admin-kön.
app.post('/api/me/resubmit-application', auth, (req, res) => {
  if (!['customer', 'worker'].includes(req.user.role))
    return res.status(400).json({ error: 'Bara kund-/arbetarkonton har ansökningar'});
  if (req.user.status === 'approved')
    return res.status(409).json({ error: 'Ditt konto är redan godkänt'});
  const note = String(req.body?.message || '').trim().slice(0, 500);
  db.prepare(`UPDATE users SET status= 'pending', completion_requested_at= '',
    resubmitted_at=datetime('now'), application_round=COALESCE(application_round,1)+1 WHERE id=?`)
    .run(req.user.id);
  db.prepare('INSERT INTO application_messages(user_id,type,message) VALUES(?,?,?)')
    .run(req.user.id, 'resubmission', note || 'Ansökan kompletterad och inskickad igen.');
  db.prepare("SELECT id FROM users WHERE role= 'admin'").all()
    .forEach(a => notify(a.id, 'Kompletterad ansökan',
`${req.user.name} har kompletterat sin ansökan och skickat in den igen för granskning.`+
      (note ? 'Meddelande: '+ note : '')));
  const updated = db.prepare('SELECT * FROM users WHERE id=? ').get(req.user.id);
  mirrorUser(updated);
  res.json({ ok: true, user: publicUser(updated) });
});
// Live-översikt för admin: på väg / på plats / pågående / pausade uppdrag
// plus olästa meddelanden från arbetare och kunder.
app.get('/api/admin/live', auth, requireRole('admin'), (req, res) => {
  const rows = db.prepare(bookingSelect +`WHERE b.status IN ('accepted', 'in_progress')
    ORDER BY CASE b.live_phase WHEN'no_access'THEN 0 WHEN'paused'THEN 1 WHEN'in_progress'THEN 2
      WHEN'on_the_way'THEN 3 WHEN'arrived'THEN 4 ELSE 5 END, b.id DESC`).all();
  const messages = db.prepare(`SELECT m.*, u.name sender_name, b.date, b.time,
      s.name service_name, c.name customer_name, w.name worker_name
    FROM booking_messages m
    JOIN users u ON u.id=m.sender_id
    JOIN bookings b ON b.id=m.booking_id
    JOIN services s ON s.id=b.service_id
    JOIN users c ON c.id=b.customer_id
    LEFT JOIN users w ON w.id=b.worker_id
    WHERE m.channel= 'admin'
    ORDER BY m.is_read ASC, m.id DESC LIMIT 100`).all();
  const sosAlerts = db.prepare(`SELECT s.*, w.name worker_name, w.phone worker_phone,
      b.date, b.time, b.address, b.postal_code, b.city, c.name customer_name
    FROM sos_alerts s JOIN users w ON w.id=s.worker_id
    JOIN bookings b ON b.id=s.booking_id JOIN users c ON c.id=b.customer_id
    WHERE s.status='open' ORDER BY s.id DESC`).all();
  res.json({
    active: decorateBookings(rows, req.user),
    sos_alerts: sosAlerts,
    messages,
    counts: {
      on_the_way: rows.filter(r => r.live_phase === 'on_the_way').length,
      arrived: rows.filter(r => r.live_phase === 'arrived').length,
      in_progress: rows.filter(r => r.status === 'in_progress'&& r.live_phase !== 'paused').length,
      paused: rows.filter(r => r.live_phase === 'paused').length,
      no_access: rows.filter(r => r.live_phase === 'no_access').length,
      remote_pending: rows.filter(r => r.remote_requested_at && !r.remote_approved_at && !r.remote_rejected_at).length,
      pending_time_requests: rows.filter(r => pendingTimeRequest(r.id)).length,
      unread_messages: messages.filter(m => m.sender_role !== 'admin'&& !m.is_read).length,
      open_sos: sosAlerts.length,
    },
    pause_reasons: PAUSE_REASONS,
  });
});
// Admin svarar arbetaren/kunden direkt i uppdragets meddelandetråd.
app.post('/api/admin/bookings/:id/message', auth, requireRole('admin'), (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte'});
  const body = String(req.body?.message || '').trim().slice(0, 1000);
  if (body.length < 3) return res.status(400).json({ error: 'Skriv ett svar till personen'});
  // Standard: svara arbetaren; recipient: 'customer'svarar kunden.
  const toCustomer = req.body?.recipient === 'customer';
  const recipientId = toCustomer ? booking.customer_id : booking.worker_id;
  if (!recipientId) return res.status(409).json({ error: 'Ingen mottagare är kopplad till bokningen ännu'});
  const info = db.prepare(`INSERT INTO booking_messages(booking_id,sender_id,sender_role,recipient_id,body,is_read)
    VALUES(?,?,?,?,?,1)`).run(booking.id, req.user.id, 'admin', recipientId, body);
  db.prepare(`UPDATE booking_messages SET is_read=1 WHERE booking_id=? AND channel= 'admin'AND sender_id=? AND is_read=0`)
    .run(booking.id, recipientId);
  recordEvent(booking.id, req.user.id, 'admin_reply', 'Admin svarade i uppdragets meddelandetråd');
  auditAdmin(req, 'support.booking_message', { targetType: 'booking', targetId: booking.id,
    targetUserId: recipientId,
    details: { recipient_role: toCustomer ? 'customer' : 'worker',
      message_preview: body.slice(0, 200) } });
  notify(recipientId, 'Svar från Dclean admin', `Bokning #${booking.id}: ${body}`);
  emitLive(booking.id);
  res.status(201).json({ ok: true,
    message: db.prepare('SELECT * FROM booking_messages WHERE id=? ').get(info.lastInsertRowid) });
});
app.post('/api/admin/messages/:id/read', auth, requireRole('admin'), (req, res) => {
  db.prepare('UPDATE booking_messages SET is_read=1 WHERE id=? ').run(req.params.id);
  res.json({ ok: true });
});
// Reklamationskö: admin avgör omstädning, prisavdrag eller full utbetalning.
app.get('/api/admin/complaints', auth, requireRole('admin'), (req, res) => {
  processDueConfirmations();
  const rows = db.prepare(`SELECT cp.*, b.date, b.time, b.price, b.worker_amount, b.commission_amount,
      b.commission_pct, b.supplies_fee, b.supplies_choice,
      b.address, b.postal_code, b.city, b.confirmation_deadline,
      c.name customer_name, c.phone customer_phone, c.email customer_email,
      w.name worker_name, w.phone worker_phone, w.email worker_email,
      s.name service_name, p.payout_status, p.amount
    FROM complaints cp
    JOIN bookings b ON b.id=cp.booking_id
    JOIN users c ON c.id=cp.customer_id
    LEFT JOIN users w ON w.id=cp.worker_id
    JOIN services s ON s.id=b.service_id
    LEFT JOIN payments p ON p.booking_id=b.id
    ORDER BY cp.status= 'open'DESC, cp.id DESC LIMIT 500`).all();
  res.json(rows.map(r => ({ ...r, photo_url: r.photo ?`/api/complaints/${r.id}/photo`: '',
    booking_photos: bookingPhotosPayload(r.booking_id).photos })));
});
// Förhandsvisning av återbetalningssplit vid reklamationsbeslut.
// refund_pct (0–100) av ARBETARENS DEL återbetalas till kunden;
// plattformen behåller alltid hela serviceavgiften.
// Se complaintRefundSplit i logic.js för exakt regel + fältnamn.
function complaintSplitFor(complaint, booking, pct) {
  return complaintRefundSplit({
    price: booking.price,
    supplies_fee: booking.supplies_fee || 0,
    commission_pct: booking.commission_pct,
    commission_amount: booking.commission_amount,
    worker_amount: booking.worker_amount,
    refund_pct: pct,
  });
}
app.get('/api/admin/complaints/:id/refund-preview', auth, requireRole('admin'), (req, res) => {
  const complaint = db.prepare('SELECT * FROM complaints WHERE id=?').get(req.params.id);
  if (!complaint) return res.status(404).json({ error: 'Reklamationen finns inte' });
  const booking = db.prepare('SELECT * FROM bookings WHERE id=?').get(complaint.booking_id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte' });
  const rawPct = req.query.pct ?? req.query.refund_pct ?? req.query.discount_pct;
  const pct = rawPct === undefined ? 0 : Number(rawPct);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100)
    return res.status(400).json({ error: 'pct måste vara ett tal mellan 0 och 100' });
  const payment = db.prepare('SELECT * FROM payments WHERE booking_id=? ORDER BY id LIMIT 1')
    .get(booking.id);
  const split = complaintSplitFor(complaint, booking, pct);
  res.json({
    ok: true,
    complaint_id: complaint.id,
    booking_id: booking.id,
    complaint_status: complaint.status,
    refund_pct: split.refund_pct,
    split,
    // Platta fält för enkel klientbindning (samma värden som i split).
    work_price: split.work_price,
    supplies_fee: split.supplies_fee,
    total_price: split.total_price,
    work_refund_amount: split.work_refund_amount,
    material_refund_amount: split.material_refund_amount,
    refund_amount: split.refund_total,
    refund_total: split.refund_total,
    worker_share_amount: split.worker_share_amount,
    remaining_work_amount: split.remaining_work_amount,
    worker_work_amount: split.worker_work_amount,
    material_to_worker_amount: split.material_to_worker_amount,
    worker_amount: split.worker_amount,
    platform_commission_amount: split.platform_commission_amount,
    service_fee_amount: split.service_fee_amount,
    platform_amount: split.platform_amount,
    commission_pct: split.commission_pct,
    payment: payment ? { id: payment.id, amount: payment.amount,
      payout_status: payment.payout_status, status: payment.status,
      worker_amount: payment.worker_amount,
      commission_amount: payment.commission_amount,
      refund_amount: payment.refund_amount } : null,
  });
});
app.post('/api/admin/complaints/:id/decide', auth, requireRole('admin'), (req, res) => {
  const b = req.body || {};
  const note = String(b.note || '').slice(0, 1000);
  // Bakåtkompatibelt: resolution recleaning|discount|full_payout som förut.
  // Nytt: refund_pct 0–100 (alias discount_pct) styr spliten exakt; utan
  // resolution härleds den ur refund_pct (0 = full utbetalning).
  let resolution = b.resolution;
  const rawPct = b.refund_pct ?? b.refundPct ?? b.discount_pct ?? b.pct;
  if (!resolution && rawPct !== undefined) {
    const p = Number(rawPct);
    resolution = Number.isFinite(p) && p > 0 ? 'discount' : 'full_payout';
  }
  if (!['recleaning', 'discount', 'full_payout'].includes(resolution))
    return res.status(400).json({ error: 'Beslutet måste vara omstädning, prisavdrag eller full utbetalning' });
  const complaint = db.prepare('SELECT * FROM complaints WHERE id=?').get(req.params.id);
  if (!complaint) return res.status(404).json({ error: 'Reklamationen finns inte' });
  if (complaint.status !== 'open') return res.status(409).json({ error: 'Reklamationen är redan avgjord' });
  const booking = db.prepare('SELECT * FROM bookings WHERE id=?').get(complaint.booking_id);
  if (!booking) return res.status(404).json({ error: 'Bokningen finns inte' });
  const payment = db.prepare('SELECT * FROM payments WHERE booking_id=? ORDER BY id LIMIT 1')
    .get(booking.id);
  const now = new Date();
  let pct = 0;
  let split = null;

  if (resolution === 'recleaning') {
    // Jobbet görs om, pengarna hålls tills nytt slutförande + 48h.
    db.prepare(`UPDATE bookings SET status='accepted', completed_at='', confirmation_deadline='',
      customer_confirmed_at='', live_phase='', on_the_way_at='', eta_minutes=NULL,
      checkin_at='', started_at='', paused_at='', pause_reason='', pause_note='',
      total_paused_seconds=0, live_location_consent=0, live_lat=NULL, live_lng=NULL
      WHERE id=?`).run(booking.id);
    recordEvent(booking.id, req.user.id, 'recleaning', 'Admin beslutade omstädning – uppdraget görs om');
    db.prepare(`UPDATE payments SET status='held', payout_status='held', frozen_at=''
      WHERE booking_id=?`).run(booking.id);
  } else {
    if (resolution === 'full_payout') {
      pct = rawPct === undefined ? 0 : Number(rawPct);
      if (pct !== 0)
        return res.status(400).json({ error: 'Full utbetalning motsvarar refund_pct=0. Använd prisavdrag (discount) för refund_pct över 0.' });
    } else { // discount: refund_pct 0–100 (0 = ingen återbetalning)
      pct = Number(rawPct);
      if (!Number.isFinite(pct) || pct < 0 || pct > 100)
        return res.status(400).json({ error: 'Prisavdraget (refund_pct) måste vara 0–100 %' });
    }
    split = complaintSplitFor(complaint, booking, pct);
    const paymentStatus = split.refund_total > 0 ? 'partially_refunded' : 'released';
    // Betalningen: kundåterbetalning från arbetarens del + arbetarens
    // återstod + plattformens hela serviceavgift (alltid oförändrad).
    // Dricksrader (egna betalningsrader) rörs inte.
    db.prepare(`UPDATE payments SET status=?, payout_status='released',
        worker_amount=?, commission_amount=?, refund_amount=?,
        released_at=?, payout_date=?, frozen_at=''
      WHERE id=?`)
      .run(paymentStatus, split.worker_amount, split.platform_commission_amount,
        split.refund_total, sqlTime(now), sqlTime(now).slice(0, 10), payment?.id);
    // Bokningens belopp speglar beslutet (priset/totalen ändras inte).
    db.prepare('UPDATE bookings SET worker_amount=?, commission_amount=? WHERE id=?')
      .run(split.worker_amount, split.platform_commission_amount, booking.id);
  }
  db.prepare("UPDATE bookings SET dispute_status='resolved' WHERE id=?").run(booking.id);
  db.prepare(`UPDATE complaints SET status='resolved', resolution=?, guarantee_outcome=?,
      discount_pct=?, refund_pct=?, refund_amount=?, work_refund_amount=?,
      material_refund_amount=?, remaining_work_amount=?, worker_remaining_amount=?,
      platform_commission_amount=?, material_to_worker_amount=?,
      admin_note=?, resolved_at=datetime('now'), resolved_by=? WHERE id=?`)
    .run(resolution, resolution, pct, pct, split ? split.refund_total : 0,
      split ? split.work_refund_amount : 0,
      split ? split.material_refund_amount : 0,
      split ? split.remaining_work_amount : 0,
      split ? split.worker_amount : 0,
      split ? split.platform_commission_amount : 0,
      split ? split.material_to_worker_amount : 0,
      note, req.user.id, complaint.id);
  auditAdmin(req, 'complaint.decide', { targetType: 'complaint', targetId: complaint.id,
    targetUserId: complaint.customer_id,
    details: { booking_id: booking.id, worker_id: booking.worker_id,
      resolution, refund_pct: pct,
      refund_amount: split ? split.refund_total : 0,
      work_refund_amount: split ? split.work_refund_amount : 0,
      material_refund_amount: split ? split.material_refund_amount : 0,
      worker_amount: split ? split.worker_amount : 0,
      platform_commission_amount: split ? split.platform_commission_amount : 0,
      note } });

  const texts = {
    full_payout: ['Reklamationen avgjord',
      `Admin har beslutat full utbetalning för bokning #${booking.id}. Städaren får ${split?.worker_amount ?? 0} kr.`],
    discount: ['Reklamationen avgjord',
      `Admin har beslutat ${pct} % återbetalning av arbetspriset för bokning #${booking.id}: ` +
      `${split?.refund_total ?? 0} kr tillbaka till kunden` +
      (split?.material_refund_amount ? ` (varav materialtillägg ${split.material_refund_amount} kr)` : '') +
      `, städaren får ${split?.worker_amount ?? 0} kr och Dclean behåller hela serviceavgiften ${split?.platform_commission_amount ?? 0} kr.`],
    recleaning: ['Omstädning beslutad',
      `Städaren kommer tillbaka och gör om bokning #${booking.id}. Betalningen släpps efter nytt slutförande och bekräftelse.`],
  };
  notify(booking.customer_id, texts[resolution][0], texts[resolution][1] + (note ? ' ' + note : ''));
  if (booking.worker_id) {
    const workerTexts = {
      full_payout: `Admin har beslutat full utbetalning för bokning #${booking.id}. Din del är ${split?.worker_amount ?? 0} kr före skatt (serviceavgift redan dragen).`,
      discount: `Admin har avgjort reklamationen för bokning #${booking.id}. Din del är ${split?.worker_amount ?? 0} kr före skatt (serviceavgift redan dragen).`,
      recleaning: texts.recleaning[1],
    };
    notify(booking.worker_id, texts[resolution][0],
      workerTexts[resolution] + (note ? ' ' + note : ''));
  }
  const freshComplaint = db.prepare('SELECT * FROM complaints WHERE id=?').get(complaint.id);
  const freshPayment = db.prepare('SELECT * FROM payments WHERE booking_id=? ORDER BY id LIMIT 1')
    .get(booking.id);
  const freshBooking = db.prepare('SELECT * FROM bookings WHERE id=?').get(booking.id);
  res.json({ ok: true, resolution, refund_pct: pct,
    refund_amount: split ? split.refund_total : 0,
    refund_total: split ? split.refund_total : 0,
    worker_amount: split ? split.worker_amount : freshBooking.worker_amount,
    platform_commission_amount: split ? split.platform_commission_amount : freshBooking.commission_amount,
    split,
    complaint: freshComplaint,
    booking: { id: freshBooking.id, status: freshBooking.status,
      dispute_status: freshBooking.dispute_status, price: freshBooking.price,
      supplies_fee: freshBooking.supplies_fee || 0,
      worker_amount: freshBooking.worker_amount,
      commission_amount: freshBooking.commission_amount,
      commission_pct: freshBooking.commission_pct },
    payment: freshPayment ? { id: freshPayment.id, amount: freshPayment.amount,
      status: freshPayment.status, payout_status: freshPayment.payout_status,
      worker_amount: freshPayment.worker_amount,
      commission_amount: freshPayment.commission_amount,
      refund_amount: freshPayment.refund_amount,
      released_at: freshPayment.released_at, payout_date: freshPayment.payout_date } : null });
});
// Kör auto-släppningen direkt. Tiden kan simuleras endast när
// DCLEAN_ALLOW_TIME_SIMULATION=1 (test) – aldrig i skarp drift.
app.post('/api/admin/payments/process-due', auth, requireRole('admin'), (req, res) => {
  let now = new Date();
  if (req.body?.simulate_now) {
    if (process.env.DCLEAN_ALLOW_TIME_SIMULATION !== '1')
      return res.status(403).json({ error: 'Tidssimulering är avstängd (endast test)'});
    now = new Date(req.body.simulate_now);
    if (Number.isNaN(now.getTime())) return res.status(400).json({ error: 'Ogiltig simulate_now-tid'});
  }
  const released = processDueConfirmations(now);
  const payroll = processPayrollDue(now);
  res.json({ ok: true, released, payroll });
});
// Admin lönekörning den 27:e: period, arbetare, summor, markera betald.
function payrollSimulatedNow(req, res) {
  let now = new Date();
  if (req.body?.simulate_now) {
    if (process.env.DCLEAN_ALLOW_TIME_SIMULATION !== '1') {
      res.status(403).json({ error: 'Tidssimulering är avstängd (endast test)' });
      return null;
    }
    now = new Date(req.body.simulate_now);
    if (Number.isNaN(now.getTime())) {
      res.status(400).json({ error: 'Ogiltig simulate_now-tid' });
      return null;
    }
  }
  return now;
}
app.get('/api/admin/payroll', auth, requireRole('admin'), (req, res) => {
  const period = isPayrollPeriod(req.query.period) ? req.query.period
    : currentPayrollPeriod(todayStr());
  processPayrollDue();
  res.json(adminPayrollPayload(period, workerTaxPct(req)));
});
app.post('/api/admin/payroll/process-due', auth, requireRole('admin'), (req, res) => {
  const now = payrollSimulatedNow(req, res);
  if (!now) return;
  const result = processPayrollDue(now, { markPaid: true, adminId: req.user.id });
  auditAdmin(req, 'payroll.process_due', { targetType: 'payroll',
    details: { due: result.due.length, paid_total: result.paid_total, test_mode: true } });
  res.json({ ok: true, test_mode: true, ...result,
    paid: result.paid.map(p => ({ worker_id: p.worker_id, period: p.period,
      pay_date: p.pay_date, amount: p.amount, jobs: p.jobs })) });
});
app.post('/api/admin/payroll/:period/workers/:workerId/mark-paid',
  auth, requireRole('admin'), (req, res) => {
    if (!isPayrollPeriod(req.params.period))
      return res.status(400).json({ error: 'Ogiltig löneperiod (YYYY-MM)' });
    const now = payrollSimulatedNow(req, res);
    if (!now) return;
    const payDate = payrollPayDate(req.params.period);
    if (payDate > sqlTime(now).slice(0, 10) && req.body?.force !== true)
      return res.status(409).json({ error: `Lönen betalas ut ${payDate} (den 27:e).`,
        code: 'PAYROLL_NOT_DUE', pay_date: payDate, period: req.params.period });
    const result = markPayrollPaid(Number(req.params.workerId), req.params.period, now, req.user.id);
    if (!result) return res.status(404).json({ error: 'Arbetaren finns inte' });
    auditAdmin(req, 'payroll.mark_paid', { targetType: 'payroll',
      targetUserId: Number(req.params.workerId),
      details: { period: req.params.period, amount: result.amount, jobs: result.jobs, test_mode: true } });
    res.json({ ok: true, test_mode: true, worker_id: result.worker_id,
      period: result.period, pay_date: result.pay_date,
      amount: result.amount, jobs: result.jobs, payslip: result.payslip });
  });
app.get('/api/admin/payroll/:period/export.csv', auth, requireRole('admin'), (req, res) => {
  if (!isPayrollPeriod(req.params.period))
    return res.status(400).json({ error: 'Ogiltig löneperiod (YYYY-MM)' });
  processPayrollDue();
  const payload = adminPayrollPayload(req.params.period, workerTaxPct(req));
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [[
    'Löneperiod', 'Lönedag', 'Arbetare', 'Dclean-ID', 'E-post', 'Uppdrag',
    'Kunder betalade', 'Arbetspris', 'Material', 'Serviceavgift', 'Återbetalt',
    'Dricks', 'Brutto före skatt', 'Skatt 32 %',
    'Beräknat kvar efter skatt', 'Status', 'Bankkonto', 'Swish',
  ].join(';')];
  for (const w of payload.workers) {
    const t = w.totals;
    lines.push([payload.period, payload.pay_date, esc(w.worker_name), esc(w.worker_code),
      esc(w.email), t.jobs, t.customer_paid, t.work_price, t.material_amount,
      t.service_fee, t.refund_amount, t.tip_amount, t.worker_total_gross,
      t.estimated_tax, t.estimated_net, w.status, esc(w.bank_masked || ''),
      esc(w.swish_masked || '')].join(';'));
  }
  const t = payload.totals;
  lines.push(['TOTALT', payload.pay_date, '', '', '', t.jobs, t.customer_paid,
    t.work_price, t.material_amount, t.service_fee, t.refund_amount, t.tip_amount,
    t.worker_total_gross, t.estimated_tax, t.estimated_net, '', '', ''].join(';'));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition',
    `attachment; filename="dclean-lon-${req.params.period}.csv"`);
  res.send('\uFEFF' + lines.join('\n'));
});
app.get('/api/admin/contact-warnings', auth, requireRole('admin'), (req, res) => {
  res.json(db.prepare(`SELECT cw.*, u.name user_name, u.email user_email, u.role user_role
    FROM contact_warnings cw LEFT JOIN users u ON u.id=cw.user_id ORDER BY cw.id DESC LIMIT 100`).all());
});
app.post('/api/admin/payouts/:bookingId/pay', auth, requireRole('admin'), (req, res) => {
  const wanted = (req.body || {}).payout_method;
  const bookingRow = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.bookingId);
  const worker = bookingRow?.worker_id
    ? db.prepare('SELECT * FROM users WHERE id=? ').get(bookingRow.worker_id) : null;
  let payoutMethod = wanted === 'test_swish'? 'test_swish': 'test_bank_transfer';
  if (payoutMethod === 'test_swish'&& !worker?.swish_number)
    return res.status(400).json({ error: 'Arbetaren har inget Swish-nummer sparat'});
  if (payoutMethod === 'test_bank_transfer'&& worker && !maskBank(worker) && worker.swish_number)
    payoutMethod = 'test_swish';
  // Månadslön: enskild bokning betalas inte före lönedagen den 27:e.
  const entry = worker ? payrollEntries({ workerId: worker.id })
    .find(e => e.booking_id === Number(req.params.bookingId) && e.status === 'pending') : null;
  if (entry && entry.pay_date > todayStr())
    return res.status(409).json({
      error: `Lönen betalas ut ${entry.pay_date} (den 27:e, brytdatum den 20:e). Kör lönen under Admin → Lön.`,
      code: 'PAYROLL_NOT_DUE', pay_date: entry.pay_date, period: entry.period });
  // TESTLÄGE: markerar utbetalning som banköverföring i test. Riktiga
  // överföringar kräver avtal med bank/betaltjänst (t.ex. Stripe Connect).
  const due = db.prepare(`SELECT COALESCE(SUM(worker_amount),0) total,
      COALESCE(SUM(tip_amount),0) tips FROM payments
    WHERE booking_id=? AND payout_status= 'released'`).get(req.params.bookingId);
  const result = db.prepare(`UPDATE payments SET payout_status= 'paid', status= 'paid',
    payout_method=?, paid_at=datetime('now'), payroll_period=?, payroll_assigned_at=datetime('now')
    WHERE booking_id=? AND payout_status= 'released'`)
    .run(payoutMethod, entry?.period || payrollPeriodForDate(todayStr()), req.params.bookingId);
  if (result.changes === 0) return res.status(409).json({ error: 'Ingen släppt utbetalning för denna bokning'});
  db.prepare("UPDATE tips SET status= 'paid'WHERE booking_id=?").run(req.params.bookingId);
  const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.bookingId);
  if (booking?.worker_id) notify(booking.worker_id, 'Utbetalning gjord',
`${due.total} kr har betalats ut via ${payoutMethod === 'test_swish'? 'Swish': 'banköverföring'} (testläge)`+
    (due.tips ?`, varav ${due.tips} kr dricks.`: '.'));
  auditAdmin(req, 'payment.payout', { targetType: 'booking',
    targetId: Number(req.params.bookingId), targetUserId: booking?.worker_id || null,
    details: { payout_method: payoutMethod, amount: due.total, tip_amount: due.tips,
      test_mode: true } });
  res.json({ ok: true, payout_method: payoutMethod, test_mode: true,
    amount: due.total, tip_amount: due.tips });
});

// ---------- Admin: användardetalj, kontoåtgärder, auditlogg ----------
// Detaljvyn samlar allt admin behöver om ett konto – men aldrig
// lösenord, hashar eller hemligheter (bank/Swish endast maskerat).
function stripSecrets(obj) {
  if (Array.isArray(obj)) return obj.map(stripSecrets);
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (/password|secret|token|code_hash|identity_hash/i.test(k)) continue;
      out[k] = stripSecrets(v);
    }
    return out;
  }
  return obj;
}
app.get('/api/admin/users/:id/detail', auth, requireRole('admin'), (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'Användaren finns inte' });
  auditAdmin(req, 'user.detail_view', { targetType: 'user', targetId: user.id,
    targetUserId: user.id, details: { role: user.role } });
  const pc = profileCompletion(user);
  const bookingsAsCustomer = decorateBookings(
    db.prepare(bookingSelect + 'WHERE b.customer_id=? ORDER BY b.id DESC LIMIT 100')
      .all(user.id), req.user);
  const bookingsAsWorker = decorateBookings(
    db.prepare(bookingSelect + 'WHERE b.worker_id=? ORDER BY b.id DESC LIMIT 100')
      .all(user.id), req.user);
  const bookings = [...bookingsAsCustomer, ...bookingsAsWorker]
    .sort((a, b) => b.id - a.id);
  const payments = db.prepare(`SELECT p.*, b.date booking_date, b.status booking_status,
      c.name customer_name, w.name worker_name
    FROM payments p JOIN bookings b ON b.id=p.booking_id
    JOIN users c ON c.id=b.customer_id LEFT JOIN users w ON w.id=b.worker_id
    WHERE b.customer_id=? OR b.worker_id=? ORDER BY p.id DESC LIMIT 100`)
    .all(user.id, user.id);
  const earnings = user.role === 'worker' ? earningsSummary(user.id, estimatedTaxPct(32), { full: true }) : null;
  const spending = user.role === 'customer' ? customerSpendingSummary(user.id) : null;
  const documents = db.prepare(`SELECT id, user_id, original_name, doc_type, mime, size, created_at
    FROM documents WHERE user_id=? ORDER BY id DESC`).all(user.id)
    .map(d => ({ ...d, download_url: `/api/documents/${d.id}/download` }));
  const complaints = db.prepare(`SELECT cp.*, b.date booking_date, b.price booking_price
    FROM complaints cp JOIN bookings b ON b.id=cp.booking_id
    WHERE cp.customer_id=? OR cp.worker_id=? ORDER BY cp.id DESC LIMIT 100`)
    .all(user.id, user.id)
    .map(c => { const { photo, ...rest } = c;
      return { ...rest, photo_url: photo ? `/api/complaints/${c.id}/photo` : '' }; });
  const reviewsReceived = db.prepare(`SELECT r.*, c.name customer_name FROM reviews r
    JOIN users c ON c.id=r.customer_id WHERE r.worker_id=? ORDER BY r.id DESC LIMIT 100`)
    .all(user.id);
  const reviewsGiven = db.prepare(`SELECT r.*, w.name worker_name FROM reviews r
    JOIN users w ON w.id=r.worker_id WHERE r.customer_id=? ORDER BY r.id DESC LIMIT 100`)
    .all(user.id);
  const addresses = db.prepare('SELECT * FROM addresses WHERE user_id=? ORDER BY is_default DESC, id DESC')
    .all(user.id);
  const recurring = db.prepare(`SELECT * FROM recurring_bookings
    WHERE customer_id=? OR worker_id=? ORDER BY id DESC LIMIT 100`).all(user.id, user.id)
    .map(r => ({ ...r, entry_instructions: r.entry_instructions || '' }));
  const supportTickets = db.prepare(
    'SELECT * FROM support_tickets WHERE user_id=? ORDER BY id DESC LIMIT 50').all(user.id)
    .map(t => supportTicketPayload(t));
  const applicationMessages = db.prepare(
    'SELECT * FROM application_messages WHERE user_id=? ORDER BY id DESC LIMIT 50').all(user.id)
    .map(m => ({ ...m, items: safeJsonList(m.items) }));
  const contactWarnings = db.prepare(
    'SELECT * FROM contact_warnings WHERE user_id=? ORDER BY id DESC LIMIT 50').all(user.id);
  const identityChecks = user.role === 'worker'
    ? db.prepare('SELECT * FROM identity_checks WHERE worker_id=? ORDER BY id DESC LIMIT 50')
        .all(user.id) : [];
  const gallery = user.role === 'worker'
    ? db.prepare('SELECT id, caption, created_at, filename FROM worker_gallery WHERE user_id=? ORDER BY id DESC')
        .all(user.id).map(g => ({ id: g.id, caption: g.caption,
          created_at: g.created_at, url: '/uploads/gallery/' + g.filename })) : [];
  const auditLog = db.prepare(`SELECT a.*, u.name admin_name FROM admin_audit_log a
    LEFT JOIN users u ON u.id=a.admin_id WHERE a.target_user_id=?
    ORDER BY a.id DESC LIMIT 50`).all(user.id).map(auditEntryPayload);
  const notifications = db.prepare(`SELECT COUNT(*) total,
      COALESCE(SUM(CASE WHEN is_read=0 THEN 1 ELSE 0 END),0) unread
    FROM notifications WHERE user_id=?`).get(user.id);
  const byStatus = {};
  bookings.forEach(b => { byStatus[b.status] = (byStatus[b.status] || 0) + 1; });
  const public = publicUser(user);
  res.json(stripSecrets({
    user: public,
    age: ageFromDob(user.date_of_birth),
    adult: userIsAdult(user),
    profile_completion: pc,
    activation: {
      account_activated: accountActivated(user),
      email: emailStatusPayload(user),
      sms: smsStatusPayload(user),
      bankid_verified: Boolean(user.bankid_verified),
      age_verified: Boolean(user.age_verified),
    },
    account: {
      status: user.status,
      account_blocked: Boolean(user.account_blocked),
      blocked: Boolean(user.account_blocked),
      account_blocked_at: user.account_blocked_at || '',
      account_block_reason: user.account_block_reason || '',
      must_change_password: Boolean(user.must_change_password),
      last_login_at: user.last_login_at || '',
      password_changed_at: user.password_changed_at || '',
      created_at: user.created_at,
      terms_accepted_at: user.terms_accepted_at || '',
      terms_version: user.terms_version || '',
    },
    level: user.role === 'worker'
      ? workerLevel({ ...user, completed_jobs: earnings?.completed_jobs || 0 }) : null,
    calendar_summary: user.role === 'worker' ? workerCalendarSummary(user) : null,
    analysis: ['customer', 'worker'].includes(user.role) ? analyzeApplication(user) : null,
    documents,
    bookings,
    bookings_as_customer: bookingsAsCustomer,
    bookings_as_worker: bookingsAsWorker,
    payments,
    earnings,
    visibility: user.role === 'worker' ? workerVisibility(user, { available: Boolean(user.available) }) : null,
    balance: earnings ? {
      available: earnings.balance_available,
      pending: earnings.balance_pending,
      awaiting_confirmation: earnings.balance_awaiting_confirmation,
      frozen_dispute: earnings.balance_frozen_dispute,
      total_earned: earnings.total_earned,
      total_paid_out: earnings.total_paid_out,
      upcoming_jobs_amount: earnings.upcoming_jobs_amount,
    } : null,
    spending,
    complaints,
    reviews: { received: reviewsReceived, given: reviewsGiven },
    addresses,
    recurring_bookings: recurring,
    support_tickets: supportTickets,
    application_messages: applicationMessages,
    contact_warnings: contactWarnings,
    identity_checks: identityChecks,
    gallery,
    notifications: { total: notifications.total || 0, unread: notifications.unread || 0 },
    stats: {
      bookings_total: bookings.length,
      bookings_as_customer: bookingsAsCustomer.length,
      bookings_as_worker: bookingsAsWorker.length,
      bookings_by_status: byStatus,
      completed_jobs: earnings?.completed_jobs || 0,
      complaints_open: complaints.filter(c => c.status === 'open').length,
      complaints_total: complaints.length,
      documents_total: documents.length,
      support_tickets_open: supportTickets.filter(t =>
        ['open', 'in_progress', 'waiting_user'].includes(t.status)).length,
      contact_warnings_total: contactWarnings.length,
    },
    audit_log: auditLog,
  }));
});
function adminAccountTarget(req, res) {
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!user) { res.status(404).json({ error: 'Användaren finns inte' }); return null; }
  if (user.role === 'admin') {
    res.status(403).json({ error: 'Admin-konton hanteras inte via denna endpoint' });
    return null;
  }
  return user;
}
// Admin skickar lösenordsåterställningskod till användarens e-post.
app.post('/api/admin/users/:id/send-password-reset', auth, requireRole('admin'), async (req, res) => {
  const user = adminAccountTarget(req, res);
  if (!user) return;
  try {
    const issued = await issuePasswordReset(user,
      { requestedBy: 'admin', adminId: req.user.id });
    auditAdmin(req, 'user.send_password_reset', { targetType: 'user', targetId: user.id,
      targetUserId: user.id,
      details: { role: user.role, email_masked: issued.email_masked,
        provider: issued.provider, test_mode: issued.test_mode } });
    notify(user.id, 'Återställ ditt lösenord',
      'Dclean admin har skickat en kod till din e-post för att återställa lösenordet.');
    res.status(201).json({ ok: true, password_reset: issued,
      user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(user.id)) });
  } catch (e) {
    res.status(e.status || 502).json({ error: e.message,
      code: e.code || 'PASSWORD_RESET_SEND_FAILED',
      retry_after_seconds: e.retry_after_seconds || 0 });
  }
});
// Admin genererar tillfälligt lösenord: visas EN gång i svaret, lagras
// endast som hash, användaren måste byta vid nästa inloggning.
app.post('/api/admin/users/:id/temporary-password', auth, requireRole('admin'), (req, res) => {
  const user = adminAccountTarget(req, res);
  if (!user) return;
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const pick = (n) => Array.from({ length: n },
    () => alphabet[crypto.randomInt(0, alphabet.length)]).join('');
  const temporaryPassword = `Dc-${pick(4)}-${pick(4)}-${pick(4)}`;
  db.prepare(`UPDATE users SET password_hash=?, must_change_password=1,
      auth_version=COALESCE(auth_version,0)+1,
      password_changed_at=datetime('now') WHERE id=?`)
    .run(bcrypt.hashSync(temporaryPassword, 10), user.id);
  db.prepare("UPDATE password_resets SET status='superseded' WHERE user_id=? AND status='pending'")
    .run(user.id);
  auditAdmin(req, 'user.temporary_password', { targetType: 'user', targetId: user.id,
    targetUserId: user.id, details: { role: user.role, must_change_password: true } });
  notify(user.id, 'Tillfälligt lösenord',
    'Dclean admin har satt ett tillfälligt lösenord för ditt konto. Du får det av admin och måste byta det vid nästa inloggning.');
  const fresh = db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
  res.status(201).json({ ok: true,
    temporary_password: temporaryPassword,
    must_change_password: true,
    note: 'Visas endast en gång – ge det till användaren på ett säkert sätt. Användaren måste byta lösenord vid nästa inloggning.',
    user: publicUser(fresh) });
});
// Admin skickar om aktiveringskod (e-post eller SMS).
app.post('/api/admin/users/:id/resend-activation', auth, requireRole('admin'), async (req, res) => {
  const user = adminAccountTarget(req, res);
  if (!user) return;
  if (accountActivated(user)) {
    return res.json({ ok: true, already_activated: true,
      activation: { email: emailStatusPayload(user), sms: smsStatusPayload(user) },
      user: publicUser(user) });
  }
  const channel = ['email', 'sms'].includes(req.body?.channel) ? req.body.channel
    : (isValidEmail(user.email) ? 'email' : 'sms');
  try {
    const verification = channel === 'email'
      ? await issueEmailCode(user) : await issueSmsCode(user);
    auditAdmin(req, 'user.resend_activation', { targetType: 'user', targetId: user.id,
      targetUserId: user.id,
      details: { role: user.role, channel, provider: verification.provider,
        test_mode: verification.test_mode } });
    notify(user.id, 'Aktiveringskod skickad',
      channel === 'email'
        ? 'En ny aktiveringskod har skickats till din e-post.'
        : 'En ny aktiveringskod har skickats via SMS till din mobil.');
    res.status(201).json({ ok: true, already_activated: false, channel,
      activation: verification,
      ...(channel === 'email' ? { email_verification: verification }
        : { sms_verification: verification }),
      user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(user.id)) });
  } catch (e) {
    res.status(e.status || 502).json({ error: e.message,
      code: e.status === 429 ? 'ACTIVATION_RESEND_COOLDOWN' : 'ACTIVATION_SEND_FAILED',
      retry_after_seconds: e.retry_after_seconds || 0, channel });
  }
});
// Admin spärrar/avspärrar kontot (separat från ansökningsstatus).
// Spärrad användare kan inte logga in och befintliga tokens slutar gälla.
app.post('/api/admin/users/:id/block', auth, requireRole('admin'), (req, res) => {
  const user = adminAccountTarget(req, res);
  if (!user) return;
  const reason = String(req.body?.reason || '').trim().slice(0, 500);
  db.prepare(`UPDATE users SET account_blocked=1, account_blocked_at=datetime('now'),
      account_block_reason=?, available=0 WHERE id=?`).run(reason, user.id);
  auditAdmin(req, 'user.block', { targetType: 'user', targetId: user.id,
    targetUserId: user.id,
    details: { role: user.role, reason, was_blocked: Boolean(user.account_blocked) } });
  notify(user.id, 'Ditt konto har spärrats',
    'Dclean admin har spärrat ditt konto.' + (reason ? ` Anledning: ${reason}` : '') +
    ' Kontakta Dclean om du tror att det är ett misstag.');
  const fresh = db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
  mirrorUser(fresh);
  res.json({ ok: true, account_blocked: true, blocked: true, user: publicUser(fresh) });
});
app.post('/api/admin/users/:id/unblock', auth, requireRole('admin'), (req, res) => {
  const user = adminAccountTarget(req, res);
  if (!user) return;
  db.prepare(`UPDATE users SET account_blocked=0, account_blocked_at='',
      account_block_reason='' WHERE id=?`).run(user.id);
  auditAdmin(req, 'user.unblock', { targetType: 'user', targetId: user.id,
    targetUserId: user.id,
    details: { role: user.role, was_blocked: Boolean(user.account_blocked),
      previous_reason: user.account_block_reason || '' } });
  notify(user.id, 'Ditt konto är aktivt igen',
    'Dclean admin har tagit bort spärren på ditt konto. Du kan logga in igen.');
  const fresh = db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
  mirrorUser(fresh);
  res.json({ ok: true, account_blocked: false, blocked: false, user: publicUser(fresh) });
});
// Auditlogg för admin: filter på användare, åtgärd och admin.
app.get('/api/admin/audit-log', auth, requireRole('admin'), (req, res) => {
  const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 100));
  const clauses = [];
  const args = [];
  if (req.query.target_user_id) { clauses.push('a.target_user_id=?'); args.push(Number(req.query.target_user_id)); }
  if (req.query.admin_id) { clauses.push('a.admin_id=?'); args.push(Number(req.query.admin_id)); }
  if (req.query.action) { clauses.push('a.action=?'); args.push(String(req.query.action)); }
  if (req.query.target_type) { clauses.push('a.target_type=?'); args.push(String(req.query.target_type)); }
  const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) c FROM admin_audit_log a ${where}`).get(...args).c;
  const rows = db.prepare(`SELECT a.*, u.name admin_name, t.name target_user_name
    FROM admin_audit_log a
    LEFT JOIN users u ON u.id=a.admin_id
    LEFT JOIN users t ON t.id=a.target_user_id
    ${where} ORDER BY a.id DESC LIMIT ?`).all(...args, limit);
  res.json({ entries: rows.map(auditEntryPayload), total, limit });
});

app.get('/api/admin/users', auth, requireRole('admin'), (req, res) => {
  const role = ['customer', 'worker', 'admin'].includes(req.query.role) ? req.query.role : '';
  const status = ['approved', 'pending', 'rejected'].includes(req.query.status) ? req.query.status : '';
  const q = String(req.query.q || '').trim().toLocaleLowerCase('sv-SE');
  const sort = req.query.sort === 'name'? 'name': 'newest';
  let rows = db.prepare('SELECT * FROM users ORDER BY id DESC LIMIT 1000').all();
  if (role) rows = rows.filter(u => u.role === role);
  if (status) rows = rows.filter(u => u.status === status);
  if (q) {
    const digits = q.replace(/\D/g, '');
    rows = rows.filter(u => {
      const haystack = [u.name, u.email, u.phone, u.address, u.city, u.postal_code,
        u.area, u.username, u.worker_code].filter(Boolean).join('').toLocaleLowerCase('sv-SE');
      return haystack.includes(q) || (digits.length >= 3 && String(u.phone || '').replace(/\D/g, '').includes(digits));
    });
  }
  rows.sort((a, b) => sort === 'name'
    ? String(a.name || '').localeCompare(String(b.name || ''), 'sv-SE') || b.id - a.id
    : b.id - a.id);
  res.json(rows.map(u => ({ ...publicUser(u), has_bank: Boolean(maskBank(u)),
    profile_completion: profileCompletion(u),
    calendar_summary: u.role === 'worker'? workerCalendarSummary(u) : null })));
});

// Admin skapar kund/arbetare direkt. Kontot aktiveras av admin (e-post och
// mobil markeras verifierade) först när admin bekräftar att personen har
// godkänt villkoren. Tillfälligt lösenord hashas och returneras aldrig.
app.post('/api/admin/users', auth, requireRole('admin'), async (req, res) => {
  const b = req.body || {};
  const role = b.role;
  if (!['customer', 'worker'].includes(role))
    return res.status(400).json({ error: 'Rollen måste vara kund eller arbetare'});
  if (!(b.accept_terms === true || b.person_agreed_terms === true || b.terms_confirmed === true))
    return res.status(400).json({ error: 'Bekräfta att personen har godkänt villkoren'});
  const text = (key, max) => String(b[key] ?? '').trim().slice(0, max);
  const name = text('name', 120);
  if (!name) return res.status(400).json({ error: 'Namn krävs'});
  const email = normalizeEmail(b.email);
  if (!isValidEmail(email)) return res.status(400).json({ error: 'Ange en riktig e-postadress'});
  if (db.prepare('SELECT id FROM users WHERE email=? ').get(email))
    return res.status(409).json({ error: 'E-postadressen används redan av ett annat konto'});
  if (!isValidSwedishMobile(b.phone))
    return res.status(400).json({ error: 'Mobilnummer krävs och ska vara ett svenskt nummer (07X…)'});
  const phone = normalizeSwedishMobile(b.phone);
  const phoneTaken = db.prepare("SELECT phone FROM users WHERE role IN ('customer', 'worker')").all()
    .some(u => normalizeSwedishMobile(u.phone) === phone);
  if (phoneTaken) return res.status(409).json({ error: 'Mobilnumret används redan av ett annat konto'});
  const password = String(b.password || '');
  if (password.length < 6)
    return res.status(400).json({ error: 'Tillfälligt lösenord måste vara minst 6 tecken'});
  const status = b.status === undefined || b.status === ''
    ? (role === 'worker'? 'pending': 'approved') : b.status;
  if (!['approved', 'pending'].includes(status))
    return res.status(400).json({ error: 'Status måste vara godkänd eller väntande'});
  const postalCode = text('postal_code', 12).replace(/\s+/g, '');
  if (postalCode && !/^\d{3}\s?\d{2}$/.test(postalCode))
    return res.status(400).json({ error: 'Postnumret ska vara fem siffror, t.ex. 211 45'});
  const bio = text('bio', 2000);
  if (contactViolation(req.user.id, 'admin_create_bio', bio))
    return res.status(400).json({ error: CONTACT_WARNING });

  let workerValues = null;
  if (role === 'worker') {
    const experience = Number(b.experience_years ?? 0);
    if (!Number.isFinite(experience) || experience < 0 || experience > 60)
      return res.status(400).json({ error: 'Erfarenhet ska vara mellan 0 och 60 år'});
    const hourly = Number(b.hourly_rate ?? 0);
    if (!Number.isFinite(hourly) || hourly < 0 || hourly > 2000)
      return res.status(400).json({ error: 'Timpriset ska vara mellan 0 och 2000 kr'});
    const suppliesModeRaw = b.supplies_mode ?? b.suppliesMode ?? 'own';
    if (!Object.prototype.hasOwnProperty.call(SUPPLIES_MODES, suppliesModeRaw))
      return res.status(400).json({ error: 'Ogiltigt materialval'});
    const suppliesFeeRaw = Number(b.supplies_fee ?? b.suppliesFee ?? 0);
    if (!Number.isFinite(suppliesFeeRaw) || suppliesFeeRaw < 0 || suppliesFeeRaw > SUPPLIES_FEE_MAX)
      return res.status(400).json({ error: `Materialtillägget ska vara mellan 0 och ${SUPPLIES_FEE_MAX} kr`});
    const supplies = parseSuppliesInput({ ...b, supplies_mode: suppliesModeRaw, supplies_fee: suppliesFeeRaw });
    if (contactViolation(req.user.id, 'admin_create_supplies_note', supplies.supplies_note))
      return res.status(400).json({ error: CONTACT_WARNING });
    workerValues = {
      headline: text('headline', 120), experience_years: experience,
      languages: text('languages', 240), skills: text('skills', 500),
      hourly_rate: Math.round(hourly), available: b.available === false ? 0 : 1,
      ...supplies,
    };
  }

  const info = db.prepare(`INSERT INTO users(name,email,password_hash,role,status,phone,address,bio,
      city,postal_code,area,experience_years,languages,skills,hourly_rate,available,admin_note)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(name, email, bcrypt.hashSync(password, 10), role, status, phone,
      text('address', 240), bio, text('city', 100), postalCode, text('area', 160),
      workerValues?.experience_years || 0, workerValues?.languages || '',
      workerValues?.skills || '', workerValues?.hourly_rate || 0,
      workerValues ? workerValues.available : 0, text('admin_note', 1000));
  const userId = info.lastInsertRowid;
  if (workerValues) {
    db.prepare(`UPDATE users SET headline=?, supplies_mode=?, supplies_fee=?, supplies_note=? WHERE id=?`)
      .run(workerValues.headline, workerValues.supplies_mode, workerValues.supplies_fee,
        workerValues.supplies_note, userId);
    assignWorkerCode(userId);
  }
  db.prepare(`UPDATE users SET terms_accepted_at=datetime('now'), terms_version=?,
      email_verified=1, email_verified_at=datetime('now'), email_verified_address=?,
      phone_verified=1, phone_verified_at=datetime('now'), phone_verified_number=?,
      must_change_password=1
    WHERE id=?`).run(TERMS_VERSION, email, phone, userId);
  await geocodeAndStoreUser(userId, { address: text('address', 240),
    postal_code: postalCode, city: text('city', 100) });
  const created = db.prepare('SELECT * FROM users WHERE id=? ').get(userId);
  mirrorUser(created);
  notify(created.id, 'Välkommen till Dclean!',
'Admin har skapat ditt konto. Logga in med din e-post eller mobil och det tillfälliga lösenordet du fått, byt lösenord och komplettera sedan din profil.');
  auditAdmin(req, 'user.create', { targetType: 'user', targetId: created.id,
    targetUserId: created.id,
    details: { role: created.role, status: created.status, name: created.name,
      email: created.email, phone: created.phone, must_change_password: true } });
  res.status(201).json({ must_change_password: true,
    user: { ...publicUser(created), profile_completion: profileCompletion(created),
      must_change_password: true } });
});

// Admin tar bort kund/arbetare helt. Utan boknings-/betalningshistorik
// raderas kontot. Med historik som måste sparas anonymiseras personen och
// personuppgifter/filer skrubbas, medan bokningar/betalningar finns kvar.
app.delete('/api/admin/users/:id', auth, requireRole('admin'), (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id=? ').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'Användaren finns inte'});
  if (user.role === 'admin'|| user.id === req.user.id)
    return res.status(403).json({ error: 'Admin-konton kan inte tas bort här'});

  const count = (sql, ...args) => Number(db.prepare(sql).get(...args)?.c || 0);
  const historyCount =
    count('SELECT COUNT(*) c FROM bookings WHERE customer_id=? OR worker_id=? ', user.id, user.id) +
    count(`SELECT COUNT(*) c FROM payments p JOIN bookings b ON b.id=p.booking_id
      WHERE b.customer_id=? OR b.worker_id=?`, user.id, user.id) +
    count('SELECT COUNT(*) c FROM reviews WHERE customer_id=? OR worker_id=? ', user.id, user.id) +
    count('SELECT COUNT(*) c FROM complaints WHERE customer_id=? OR worker_id=? ', user.id, user.id) +
    count('SELECT COUNT(*) c FROM recurring_bookings WHERE customer_id=? OR worker_id=? ', user.id, user.id) +
    count('SELECT COUNT(*) c FROM tips WHERE customer_id=? OR worker_id=? ', user.id, user.id);
  const anonymize = historyCount > 0;

  const safeUnlink = (dir, filename) => {
    const base = path.basename(String(filename || ''));
    if (!base || base === '.'|| base === '..') return;
    try { fs.unlinkSync(path.join(dir, base)); } catch {}
  };
  // Personliga filer raderas i båda lägena.
  safeUnlink(photoDir, user.photo);
  db.prepare('SELECT filename FROM documents WHERE user_id=? ').all(user.id)
    .forEach(d => safeUnlink(uploadDir, d.filename));
  db.prepare('SELECT filename FROM worker_gallery WHERE user_id=? ').all(user.id)
    .forEach(g => safeUnlink(galleryDir, g.filename));

  if (anonymize) {
    // Skrubba personuppgifter i historiska poster, behåll belopp/status.
    const userBookings = db.prepare('SELECT id, remote_photo FROM bookings WHERE customer_id=? OR worker_id=? ')
      .all(user.id, user.id);
    userBookings.forEach(bk => safeUnlink(entryPhotoDir, bk.remote_photo));
    db.prepare(`UPDATE bookings SET address= 'Borttagen adress', notes= '', entry_instructions= '',
        remote_photo= '', remote_photo_original_name= '', remote_lat=NULL, remote_lng=NULL,
        lat=NULL, lng=NULL, checkin_lat=NULL, checkin_lng=NULL, live_lat=NULL, live_lng=NULL,
        supplies_note= '', worker_delay_note= '', customer_delay_note= '', no_access_note= '',
        remote_reject_note= ''
      WHERE customer_id=?`).run(user.id);
    db.prepare(`UPDATE bookings SET entry_instructions= '', remote_photo= '',
        remote_photo_original_name= '', remote_lat=NULL, remote_lng=NULL,
        checkin_lat=NULL, checkin_lng=NULL, live_lat=NULL, live_lng=NULL,
        worker_delay_note= '', customer_delay_note= '', no_access_note= '', remote_reject_note= ''
      WHERE worker_id=?`).run(user.id);
    db.prepare("UPDATE reviews SET text= ''WHERE customer_id=? OR worker_id=?").run(user.id, user.id);
    db.prepare('SELECT photo FROM complaints WHERE customer_id=? OR worker_id=? ').all(user.id, user.id)
      .forEach(c => safeUnlink(complaintDir, c.photo));
    db.prepare(`UPDATE complaints SET description= 'Borttagen reklamationstext', photo= '',
        photo_original_name= '', admin_note= ''WHERE customer_id=? OR worker_id=?`).run(user.id, user.id);
    db.prepare(`UPDATE recurring_bookings SET address= 'Borttagen adress', notes= '',
        entry_instructions= '', lat=NULL, lng=NULL, supplies_note= '', status= 'ended'
      WHERE customer_id=? OR worker_id=?`).run(user.id, user.id);
    const chatDir = path.join(uploadDir, 'chat');
    db.prepare(`SELECT image FROM booking_messages WHERE sender_id=? AND image<>''`).all(user.id)
      .forEach(m => safeUnlink(chatDir, m.image));
    db.prepare("UPDATE booking_messages SET body= 'Borttaget meddelande', image= '', image_original_name= ''WHERE sender_id=?")
      .run(user.id);
    db.prepare("UPDATE booking_events SET message= ''WHERE actor_id=?").run(user.id);
    db.prepare("UPDATE booking_time_requests SET note= ''WHERE requested_by=?").run(user.id);
  }

  // Supportärenden/lösenordskoder: skrubba text vid anonymisering,
  // radera helt annars. Auditdetaljer om personen skrubbas alltid så
  // raderingen inte lämnar kvar e-post/telefon i loggen.
  if (anonymize) {
    db.prepare(`UPDATE support_messages SET body='Borttaget meddelande'
      WHERE ticket_id IN (SELECT id FROM support_tickets WHERE user_id=?)`).run(user.id);
    db.prepare(`UPDATE support_tickets SET subject='Borttaget ärende', status='closed'
      WHERE user_id=?`).run(user.id);
  } else {
    db.prepare(`DELETE FROM support_messages
      WHERE ticket_id IN (SELECT id FROM support_tickets WHERE user_id=?)`).run(user.id);
    db.prepare('DELETE FROM support_messages WHERE sender_id=?').run(user.id);
    db.prepare('DELETE FROM support_tickets WHERE user_id=?').run(user.id);
  }
  db.prepare("UPDATE admin_audit_log SET details='{}' WHERE target_user_id=?").run(user.id);

  // Relaterade personliga rader som alltid kan tas bort.
  const deletes = [
    ['DELETE FROM notifications WHERE user_id=? ', [user.id]],
    ['DELETE FROM documents WHERE user_id=? ', [user.id]],
    ['DELETE FROM worker_gallery WHERE user_id=? ', [user.id]],
    ['DELETE FROM favorites WHERE customer_id=? OR worker_id=? ', [user.id, user.id]],
    ['DELETE FROM addresses WHERE user_id=? ', [user.id]],
    ['DELETE FROM application_messages WHERE user_id=? ', [user.id]],
    ['DELETE FROM identity_verifications WHERE user_id=? ', [user.id]],
    ['DELETE FROM sms_verifications WHERE user_id=? ', [user.id]],
    ['DELETE FROM email_verifications WHERE user_id=? ', [user.id]],
    ['DELETE FROM contact_warnings WHERE user_id=? ', [user.id]],
    ['DELETE FROM identity_checks WHERE worker_id=? OR checked_by=? ', [user.id, user.id]],
    ['DELETE FROM worker_availability_exceptions WHERE worker_id=? ', [user.id]],
    ['DELETE FROM password_resets WHERE user_id=? ', [user.id]],
  ];
  deletes.forEach(([sql, args]) => db.prepare(sql).run(...args));
  db.prepare('UPDATE booking_events SET actor_id=NULL WHERE actor_id=? ').run(user.id);
  db.prepare('UPDATE complaints SET resolved_by=NULL WHERE resolved_by=? ').run(user.id);
  db.prepare('UPDATE booking_time_requests SET decided_by=NULL WHERE decided_by=? ').run(user.id);
  db.prepare('UPDATE bookings SET identity_verified_by=NULL WHERE identity_verified_by=? ').run(user.id);
  db.prepare('UPDATE bookings SET cancelled_by=NULL WHERE cancelled_by=? ').run(user.id);
  db.prepare('UPDATE bookings SET remote_approved_by=NULL WHERE remote_approved_by=? ').run(user.id);

  if (!anonymize) {
    // Ingen historik: rensa eventuella föräldralösa referenser FK-säkert.
    db.prepare('DELETE FROM booking_calls WHERE caller_id=? OR callee_id=? ').run(user.id, user.id);
    db.prepare('DELETE FROM booking_messages WHERE sender_id=? OR recipient_id=? ').run(user.id, user.id);
    db.prepare('DELETE FROM booking_photos WHERE worker_id=? ').run(user.id);
    db.prepare('DELETE FROM booking_time_requests WHERE requested_by=? ').run(user.id);
    db.prepare('DELETE FROM users WHERE id=? ').run(user.id);
    auditAdmin(req, 'user.delete', { targetType: 'user', targetId: user.id,
      targetUserId: user.id,
      details: { role: user.role, mode: 'deleted', history_count: historyCount } });
    return res.json({ ok: true, mode: 'deleted'});
  }

  const deletedEmail =`deleted-${user.id}@deleted.local`;
  db.prepare(`UPDATE users SET name= 'Borttagen användare', email=?, username=NULL,
      password_hash=?, status= 'rejected', phone= '', address= '', bio= '', available=0,
      city= '', postal_code= '', area= '', experience_years=0, languages= '', skills= '', lat=NULL, lng=NULL, location_source='', location_updated_at='', live_lat=NULL, live_lng=NULL, live_city='', live_location_at='', live_sharing=0, live_consent_at='',
      hourly_rate=0, admin_note= '', photo= '', bank_holder= '', bank_clearing= '',
      bank_account= '', iban= '', bankid_verified=0, bankid_verified_at= '', swish_number= '', identity_hash='', identity_provider='', date_of_birth='', age_verified=0, age_verified_at='', address_confirmed_at='',
      terms_accepted_at= '', terms_version= '', phone_verified=0, phone_verified_at= '',
      phone_verified_number= '', email_verified=0, email_verified_at= '',
      email_verified_address= '', completion_message= '', completion_items= '[]',
      completion_requested_at= '', resubmitted_at= '', lat=NULL, lng=NULL, headline= '',
      id_card_status= 'blocked', id_card_blocked_at=datetime('now'),
      id_card_block_reason= 'Kontot borttaget av admin', id_card_secret=?,
      onboarding_exempt=0, profile_completed_at= '', profile_reminder_last_at= '',
      supplies_mode= 'customer', supplies_fee=0, supplies_note= '', weekly_schedule= '',
      account_blocked=1, account_blocked_at=datetime('now'),
      account_block_reason='Kontot borttaget av admin', must_change_password=0,
      last_login_at='', password_changed_at=''
    WHERE id=?`)
    .run(deletedEmail, bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), 10),
      crypto.randomBytes(24).toString('hex'), user.id);
  const scrubbed = db.prepare('SELECT * FROM users WHERE id=? ').get(user.id);
  mirrorUser(scrubbed);
  auditAdmin(req, 'user.delete', { targetType: 'user', targetId: user.id,
    targetUserId: user.id,
    details: { role: user.role, mode: 'anonymized', history_count: historyCount } });
  res.json({ ok: true, mode: 'anonymized'});
});

// Admin redigerar kund-/arbetarprofil (kontakt, adress och arbetsuppgifter).
// Roll kan inte ändras här och admin-konton redigeras inte via endpointen.
app.put('/api/admin/users/:id', auth, requireRole('admin'), async (req, res) => {
  const before = db.prepare('SELECT * FROM users WHERE id=? ').get(req.params.id);
  if (!before) return res.status(404).json({ error: 'Användaren finns inte'});
  if (before.role === 'admin')
    return res.status(403).json({ error: 'Admin-konton kan inte redigeras här'});
  const b = req.body || {};
  if (b.role !== undefined && b.role !== before.role)
    return res.status(400).json({ error: 'Rollen kan inte ändras här'});
  const text = (key, max, fallback = '') => String(b[key] !== undefined ? b[key] : (before[key] ?? fallback)).trim().slice(0, max);
  const name = text('name', 120);
  if (!name) return res.status(400).json({ error: 'Namn krävs'});
  const email = normalizeEmail(b.email !== undefined ? b.email : before.email);
  if (!isValidEmail(email)) return res.status(400).json({ error: 'Ange en riktig e-postadress'});
  const emailTaken = db.prepare('SELECT id FROM users WHERE email=? AND id<>? ').get(email, before.id);
  if (emailTaken) return res.status(409).json({ error: 'E-postadressen används redan av ett annat konto'});
  const rawPhone = b.phone !== undefined ? b.phone : before.phone;
  if (!isValidSwedishMobile(rawPhone))
    return res.status(400).json({ error: 'Mobilnummer krävs och ska vara ett svenskt nummer (07X…)'});
  const phone = normalizeSwedishMobile(rawPhone);
  const phoneTaken = db.prepare("SELECT id, phone FROM users WHERE role IN ('customer', 'worker') AND id<>?")
    .all(before.id).some(u => normalizeSwedishMobile(u.phone) === phone);
  if (phoneTaken) return res.status(409).json({ error: 'Mobilnumret används redan av ett annat konto'});
  const postalCode = text('postal_code', 12).replace(/\s+/g, '');
  if (postalCode && !/^\d{3}\s?\d{2}$/.test(postalCode))
    return res.status(400).json({ error: 'Postnumret ska vara fem siffror, t.ex. 211 45'});
  const bio = text('bio', 2000);
  if (contactViolation(req.user.id, 'admin_bio', bio))
    return res.status(400).json({ error: CONTACT_WARNING });

  const values = {
    name, email, phone,
    address: text('address', 240), postal_code: postalCode,
    city: text('city', 100), area: text('area', 160), bio,
    admin_note: text('admin_note', 1000),
  };
  let workerValues = null;
  if (before.role === 'worker') {
    const experience = Number(b.experience_years !== undefined ? b.experience_years : before.experience_years);
    if (!Number.isFinite(experience) || experience < 0 || experience > 60)
      return res.status(400).json({ error: 'Erfarenhet ska vara mellan 0 och 60 år'});
    const hourly = Number(b.hourly_rate !== undefined ? b.hourly_rate : before.hourly_rate);
    if (!Number.isFinite(hourly) || hourly < 0 || hourly > 2000)
      return res.status(400).json({ error: 'Timpriset ska vara mellan 0 och 2000 kr'});
    const suppliesModeRaw = b.supplies_mode ?? b.suppliesMode ?? before.supplies_mode;
    if (!Object.prototype.hasOwnProperty.call(SUPPLIES_MODES, suppliesModeRaw))
      return res.status(400).json({ error: 'Ogiltigt materialval'});
    const suppliesFeeRaw = Number(b.supplies_fee ?? b.suppliesFee ?? before.supplies_fee ?? 0);
    if (!Number.isFinite(suppliesFeeRaw) || suppliesFeeRaw < 0 || suppliesFeeRaw > SUPPLIES_FEE_MAX)
      return res.status(400).json({ error: `Materialtillägget ska vara mellan 0 och ${SUPPLIES_FEE_MAX} kr`});
    const supplies = parseSuppliesInput({ ...b, supplies_mode: suppliesModeRaw, supplies_fee: suppliesFeeRaw }, before);
    if (contactViolation(req.user.id, 'admin_supplies_note', supplies.supplies_note))
      return res.status(400).json({ error: CONTACT_WARNING });
    workerValues = {
      headline: text('headline', 120), experience_years: experience,
      languages: text('languages', 240), skills: text('skills', 500),
      hourly_rate: Math.round(hourly),
      available: b.available !== undefined ? (b.available ? 1 : 0) : (before.available ? 1 : 0),
      ...supplies,
    };
  }

  const emailChanged = email !== normalizeEmail(before.email);
  const phoneChanged = phone !== normalizeSwedishMobile(before.phone);
  db.prepare(`UPDATE users SET name=?, email=?, phone=?, address=?, postal_code=?,
      city=?, area=?, bio=?, admin_note=? WHERE id=?`)
    .run(values.name, values.email, values.phone, values.address, values.postal_code,
      values.city, values.area, values.bio, values.admin_note, before.id);
  if (workerValues) {
    db.prepare(`UPDATE users SET headline=?, experience_years=?, languages=?, skills=?,
        hourly_rate=?, available=?, supplies_mode=?, supplies_fee=?, supplies_note=? WHERE id=?`)
      .run(workerValues.headline, workerValues.experience_years, workerValues.languages,
        workerValues.skills, workerValues.hourly_rate, workerValues.available,
        workerValues.supplies_mode, workerValues.supplies_fee, workerValues.supplies_note, before.id);
  }
  if (emailChanged) {
    db.prepare(`UPDATE users SET email_verified=0, email_verified_at= '',
      email_verified_address= ''WHERE id=?`).run(before.id);
    db.prepare("UPDATE email_verifications SET status= 'superseded'WHERE user_id=? AND status= 'pending'")
      .run(before.id);
  }
  if (phoneChanged) {
    db.prepare(`UPDATE users SET phone_verified=0, phone_verified_at= '',
      phone_verified_number= ''WHERE id=?`).run(before.id);
    db.prepare("UPDATE sms_verifications SET status= 'superseded'WHERE user_id=? AND status= 'pending'")
      .run(before.id);
  }
  await geocodeAndStoreUser(before.id, { address: values.address,
    postal_code: values.postal_code, city: values.city });
  const updated = db.prepare('SELECT * FROM users WHERE id=? ').get(before.id);
  mirrorUser(updated);
  notify(updated.id, 'Din profil har uppdaterats av admin',
'Admin har justerat uppgifter i din Dclean-profil. Kontrollera att namn, kontaktuppgifter och adress stämmer.'+
    (emailChanged || phoneChanged
      ? 'Eftersom e-post eller mobilnummer ändrades kan du behöva aktivera kontot med en ny kod.'
      : ''));
  const auditChanges = {};
  ['name', 'email', 'phone', 'address', 'postal_code', 'city', 'area', 'bio',
   'admin_note', 'headline', 'experience_years', 'languages', 'skills',
   'hourly_rate', 'available', 'supplies_mode', 'supplies_fee', 'supplies_note']
    .forEach(k => {
      if (String(before[k] ?? '') !== String(updated[k] ?? ''))
        auditChanges[k] = { from: before[k] ?? '', to: updated[k] ?? '' };
    });
  auditAdmin(req, 'user.update', { targetType: 'user', targetId: updated.id,
    targetUserId: updated.id,
    details: { role: updated.role, changed_fields: Object.keys(auditChanges),
      changes: auditChanges, email_changed: emailChanged, phone_changed: phoneChanged } });
  res.json({ user: { ...publicUser(updated), profile_completion: profileCompletion(updated) } });
});
app.put('/api/admin/users/:id/status', auth, requireRole('admin'), (req, res) => {
  const { status } = req.body || {};
  const note = String(req.body?.note || req.body?.message || '').trim();
  if (!['approved', 'rejected', 'pending'].includes(status)) return res.status(400).json({ error: 'Ogiltig status'});
  const before = db.prepare('SELECT * FROM users WHERE id=? ').get(req.params.id);
  if (!before) return res.status(404).json({ error: 'Användaren finns inte'});
  if (status === 'rejected'&& note.length < 5)
    return res.status(400).json({ error: 'Skriv en motivering till avslaget så personen vet varför (eller använd Begär komplettering)'});
  db.prepare(`UPDATE users SET status=?, admin_note=?,
    completion_requested_at=CASE WHEN ? IN ('approved', 'rejected') THEN''ELSE completion_requested_at END,
    completion_message=CASE WHEN ?= 'approved'THEN''ELSE completion_message END,
    completion_items=CASE WHEN ?= 'approved'THEN'[]'ELSE completion_items END
    WHERE id=?`).run(status, note, status, status, status, req.params.id);
  if (status === 'approved'|| status === 'rejected') {
    db.prepare('INSERT INTO application_messages(user_id,admin_id,type,message) VALUES(?,?,?,?)')
      .run(before.id, req.user.id, status === 'approved'? 'approval': 'rejection', note);
  }
  const user = db.prepare('SELECT * FROM users WHERE id=? ').get(req.params.id);
  if (user) mirrorUser(user);
  if (user) notify(user.id,
    status === 'approved'? 'Du är godkänd!': status === 'rejected'? 'Din ansökan avslogs': 'Ansökan uppdaterad',
    (status === 'approved'
      ? (user.role === 'worker'
        ? (profileCompletion(user).required_complete
          ? 'Du kan nu ta emot städuppdrag.'
          : `Komplettera profilen (steg 2, ${profileCompletion(user).percent} % klart) så syns du i katalogen och kan ta uppdrag. Saknas: ${profileCompletion(user).missing_labels.join(', ')}.`)
        : 'Ditt konto är aktivt – välkommen!')
      : status === 'rejected'
        ? 'Motivering från admin: '+ note +'Du kan komplettera profilen och skicka in ansökan igen i appen.'
        : 'Din status har ändrats av admin.') +
    (status === 'approved'&& note ? 'Meddelande från admin: '+ note : ''));
  auditAdmin(req, 'user.status_update', { targetType: 'user', targetId: before.id,
    targetUserId: before.id,
    details: { role: before.role, status_from: before.status, status_to: status, note } });
  res.json({ user: publicUser(user) });
});
// Admin spärrar/aktiverar ett arbetar-ID. Spärrad arbetare syns inte i
// katalogen, kan inte acceptera/checka in/starta och kundverifiering nekas.
app.post('/api/admin/users/:id/id-card/block', auth, requireRole('admin'), (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id=? ').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'Användaren finns inte'});
  if (user.role !== 'worker') return res.status(400).json({ error: 'Endast arbetare har Dclean-ID'});
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 5)
    return res.status(400).json({ error: 'Skriv en anledning till spärren (t.ex. skickade ersättare utan godkännande)'});
  assignWorkerCode(user.id);
  db.prepare(`UPDATE users SET id_card_status= 'blocked', id_card_blocked_at=datetime('now'),
    id_card_block_reason=?, available=0 WHERE id=?`).run(reason, user.id);
  const updated = db.prepare('SELECT * FROM users WHERE id=? ').get(user.id);
  mirrorUser(updated);
  notify(user.id, 'Ditt Dclean-ID har spärrats',
`Admin har spärrat ditt ID-kort (${updated.worker_code}). Anledning: ${reason} Kontakta Dclean om du tror att det är ett misstag.`);
  auditAdmin(req, 'user.id_card_block', { targetType: 'user', targetId: user.id,
    targetUserId: user.id, details: { worker_code: updated.worker_code, reason } });
  res.json({ ok: true, user: publicUser(updated) });
});
app.post('/api/admin/users/:id/id-card/unblock', auth, requireRole('admin'), (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id=? ').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'Användaren finns inte'});
  if (user.role !== 'worker') return res.status(400).json({ error: 'Endast arbetare har Dclean-ID'});
  db.prepare(`UPDATE users SET id_card_status= 'active', id_card_blocked_at= '',
    id_card_block_reason= ''WHERE id=?`).run(user.id);
  const updated = db.prepare('SELECT * FROM users WHERE id=? ').get(user.id);
  mirrorUser(updated);
  notify(user.id, 'Ditt Dclean-ID är aktivt igen',
`Ditt ID-kort (${updated.worker_code}) har aktiverats av admin.`);
  auditAdmin(req, 'user.id_card_unblock', { targetType: 'user', targetId: user.id,
    targetUserId: user.id, details: { worker_code: updated.worker_code } });
  res.json({ ok: true, user: publicUser(updated) });
});
app.get('/api/admin/identity-checks', auth, requireRole('admin'), (req, res) => {
  res.json(db.prepare(`SELECT ic.*, w.name worker_name, c.name checked_by_name
    FROM identity_checks ic
    LEFT JOIN users w ON w.id=ic.worker_id
    LEFT JOIN users c ON c.id=ic.checked_by
    ORDER BY ic.id DESC LIMIT 100`).all());
});
app.get('/api/admin/payments', auth, requireRole('admin'), (req, res) => {
  const rows = db.prepare(`SELECT p.*, b.date, c.name customer_name, w.name worker_name,
      w.bank_clearing, w.bank_account, w.iban, w.bank_holder, w.swish_number, w.bankid_verified AS worker_bankid_verified,
      w.phone_verified AS worker_phone_verified, w.worker_code
    FROM payments p
    JOIN bookings b ON b.id=p.booking_id JOIN users c ON c.id=b.customer_id
    LEFT JOIN users w ON w.id=b.worker_id ORDER BY p.id DESC LIMIT 500`).all();
  res.json(rows.map(r => {
    const { bank_account, iban, swish_number, ...rest } = r;
    return { ...rest, worker_bank_masked: maskBank(r), worker_has_bank: Boolean(maskBank(r)),
      worker_swish_masked: maskSwish(r.swish_number), worker_has_swish: Boolean(r.swish_number) };
  }));
});
app.get('/api/admin/reviews', auth, requireRole('admin'), (req, res) => {
  res.json(db.prepare(`SELECT r.*, c.name customer_name, w.name worker_name FROM reviews r
    JOIN users c ON c.id=r.customer_id JOIN users w ON w.id=r.worker_id ORDER BY r.id DESC LIMIT 500`).all());
});
app.delete('/api/admin/reviews/:id', auth, requireRole('admin'), (req, res) => {
  db.prepare('DELETE FROM reviews WHERE id=? ').run(req.params.id);
  res.json({ ok: true });
});
app.put('/api/admin/settings', auth, requireRole('admin'), (req, res) => {
  const pct = Number(req.body.commissionPct);
  if (!(pct >= 0 && pct <= 50)) return res.status(400).json({ error: 'Provisionen måste vara 0–50 %'});
  setSetting('commission_pct', pct);
  res.json({ commissionPct: pct });
});
app.post('/api/admin/services', auth, requireRole('admin'), (req, res) => {
  const { name, description, pricePerHour, icon } = req.body || {};
  if (!name || !pricePerHour) return res.status(400).json({ error: 'Namn och pris krävs'});
  const info = db.prepare('INSERT INTO services(name,description,price_per_hour,icon) VALUES(?,?,?,?)')
    .run(name, description || '', Number(pricePerHour), ['home', 'building', 'sparkles', 'image', 'briefcase'].includes(icon) ? icon : 'home');
  res.status(201).json(db.prepare('SELECT * FROM services WHERE id=? ').get(info.lastInsertRowid));
});
app.delete('/api/admin/services/:id', auth, requireRole('admin'), (req, res) => {
  db.prepare('UPDATE services SET active=0 WHERE id=? ').run(req.params.id);
  res.json({ ok: true });
});

// Statisk frontend i produktion (om byggd)
const clientDist = path.join(__dirname, '..', '..', 'client', 'dist');
if (fs.existsSync(clientDist)) {
  // Hashed assets är oföränderliga; index.html får aldrig cachas, annars
  // kan mobilen köra gammal JS efter en deploy (vit/kaotisk sida).
  app.use('/assets', express.static(path.join(clientDist, 'assets'),
    { immutable: true, maxAge: '1y' }));
  app.use(express.static(clientDist, { setHeaders: (res, filePath) => {
    if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
  } }));
  app.get('*', (req, res) => {
    // Privata uppladdningar serveras aldrig statiskt/publikt. Saknade
    // filer (t.ex. gammal hashed bundle) ska ge 404, inte index.html –
    // annars dör appen tyst med MIME-fel i stället för att ladda om.
    if (req.path.startsWith('/api/') || req.path.startsWith('/uploads/')
        || path.extname(req.path))
      return res.status(404).json({ error: 'Hittades inte'});
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}
app.use((err, req, res, next) => res.status(400).json({ error: err.message }));

server.listen(PORT, () => console.log(`Dclean backend körs på http://localhost:${PORT} (Stripe: ${stripe ? 'på': 'av – simulerade betalningar'})`));
