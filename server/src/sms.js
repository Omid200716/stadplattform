// SMS-kodaktivering för kund- och arbetarkonton.
//
// Standard är TESTLÄGE (SMS_PROVIDER=test eller tom): ingen riktig SMS
// skickas. Koden returneras till frontend som testkod och loggas på servern,
// så hela registreringsflödet kan testas lokalt.
//
// Riktig koppling:
// - Twilio: SMS_PROVIDER=twilio + TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN
//   och TWILIO_FROM_NUMBER eller TWILIO_MESSAGING_SERVICE_SID.
// - 46elks: SMS_PROVIDER=elks + ELKS_USERNAME, ELKS_PASSWORD och
//   ELKS_FROM (avsändarnamn/nummer som är godkänt hos 46elks).
//
// Själva koden lagras aldrig i klartext i databasen – index.js sparar
// endast en HMAC-hash av koden.
const crypto = require('crypto');

function smsProvider() {
  return String(process.env.SMS_PROVIDER || 'test').trim().toLowerCase();
}
function smsTestMode() {
  return smsProvider() === 'test';
}
function positiveInt(value, fallback, min, max) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}
function smsCodeTtlSeconds() {
  return positiveInt(process.env.SMS_CODE_TTL_SECONDS, 600, 30, 3600);
}
function smsMaxAttempts() {
  return positiveInt(process.env.SMS_CODE_MAX_ATTEMPTS, 5, 1, 10);
}
function smsResendCooldownSeconds() {
  // 0 är tillåtet i automatiska tester; standard 60 sekunder i drift.
  const n = Number.parseInt(process.env.SMS_RESEND_COOLDOWN_SECONDS, 10);
  if (!Number.isFinite(n)) return 60;
  return Math.max(0, Math.min(3600, n));
}

// Normalisera svenskt mobilnummer till 07XXXXXXXX. +46/0046 accepteras.
function normalizeSwedishMobile(value) {
  let n = String(value || '').replace(/[\s\-().]/g, '');
  if (n.startsWith('0046')) n = '0' + n.slice(4);
  else if (n.startsWith('+46')) n = '0' + n.slice(3);
  else if (n.startsWith('46') && n.length === 11) n = '0' + n.slice(2);
  return n;
}
function isValidSwedishMobile(value) {
  return /^07\d{8}$/.test(normalizeSwedishMobile(value));
}
function toE164SwedishMobile(value) {
  const n = normalizeSwedishMobile(value);
  return isValidSwedishMobile(n) ? '+46' + n.slice(1) : '';
}
function maskMobile(value) {
  const n = normalizeSwedishMobile(value);
  return n ? '••••••' + n.slice(-4) : '';
}
function generateSmsCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}
function hashSmsCode(userId, phone, code) {
  const secret = process.env.SMS_CODE_SECRET || process.env.JWT_SECRET || 'dev-secret-byt-mig-i-produktion';
  return crypto.createHmac('sha256', secret)
    .update(`${userId}:${normalizeSwedishMobile(phone)}:${String(code || '')}`)
    .digest('hex');
}
function smsCodeMatches(userId, phone, code, expectedHash) {
  const actual = Buffer.from(hashSmsCode(userId, phone, code), 'hex');
  const expected = Buffer.from(String(expectedHash || ''), 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

async function postForm(url, params, username, password) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64'),
    },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(10000),
  });
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!res.ok) {
    const detail = data.message || data.error || data.raw || `HTTP ${res.status}`;
    throw new Error(`SMS-leverantören avvisade utskicket: ${detail}`);
  }
  return data;
}

async function sendSmsCode(phone, code) {
  const provider = smsProvider();
  const to = toE164SwedishMobile(phone);
  if (!to) throw new Error('Ogiltigt svenskt mobilnummer');
  const minutes = Math.max(1, Math.round(smsCodeTtlSeconds() / 60));
  const message = `Din Dclean-kod är ${code}. Koden gäller i ${minutes} minuter. Dela den inte med någon.`;

  if (provider === 'test') {
    console.log(`[SMS TEST] Kod ${code} till ${maskMobile(phone)} (ingen riktig SMS skickades)`);
    return { provider: 'test', test_mode: true, status: 'simulated' };
  }

  if (provider === 'twilio') {
    const accountSid = process.env.TWILIO_ACCOUNT_SID || '';
    const authToken = process.env.TWILIO_AUTH_TOKEN || '';
    const from = process.env.TWILIO_FROM_NUMBER || process.env.SMS_FROM || '';
    const messagingServiceSid = process.env.TWILIO_MESSAGING_SERVICE_SID || '';
    if (!accountSid || !authToken || (!from && !messagingServiceSid)) {
      throw new Error('Twilio är inte konfigurerat: sätt TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN och TWILIO_FROM_NUMBER eller TWILIO_MESSAGING_SERVICE_SID');
    }
    const params = { To: to, Body: message };
    if (messagingServiceSid) params.MessagingServiceSid = messagingServiceSid;
    else params.From = from;
    const data = await postForm(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
      params, accountSid, authToken);
    return { provider: 'twilio', test_mode: false, status: data.status || 'sent', reference: data.sid || '' };
  }

  if (provider === 'elks' || provider === '46elks') {
    const username = process.env.ELKS_USERNAME || '';
    const password = process.env.ELKS_PASSWORD || '';
    const from = process.env.ELKS_FROM || process.env.SMS_FROM || 'Dclean';
    if (!username || !password || !from) {
      throw new Error('46elks är inte konfigurerat: sätt ELKS_USERNAME, ELKS_PASSWORD och ELKS_FROM');
    }
    const data = await postForm('https://api.46elks.com/a1/sms',
      { from, to, message }, username, password);
    return { provider: 'elks', test_mode: false, status: data.status || 'sent', reference: data.id || '' };
  }

  throw new Error(`Okänd SMS_PROVIDER "${provider}". Använd test, twilio eller elks.`);
}

module.exports = {
  smsProvider, smsTestMode, smsCodeTtlSeconds, smsMaxAttempts,
  smsResendCooldownSeconds, normalizeSwedishMobile, isValidSwedishMobile,
  maskMobile, generateSmsCode, hashSmsCode, smsCodeMatches, sendSmsCode,
};
