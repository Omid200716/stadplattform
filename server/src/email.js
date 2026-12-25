// E-postkoder för kund- och arbetarkonton: kontoaktivering (alternativ
// till SMS-kod) och lösenordsåterställning (glömt lösenord).
//
// Standard är TESTLÄGE (EMAIL_PROVIDER=test eller tom): inget riktigt
// e-postmeddelande skickas. Koden returneras till frontend som testkod och
// loggas på servern, så hela registreringsflödet kan testas lokalt/gratis.
//
// Riktig koppling (gratisnivåer finns hos båda):
// - Resend: EMAIL_PROVIDER=resend + RESEND_API_KEY och EMAIL_FROM
//   (avsändare på verifierad domän, t.ex. "Dclean <hej@dclean.se>").
// - Brevo: EMAIL_PROVIDER=brevo + BREVO_API_KEY och EMAIL_FROM
//   (avsändaradress verifierad hos Brevo).
//
// Själva koden lagras aldrig i klartext i databasen – index.js sparar
// endast en HMAC-hash av koden.
const crypto = require('crypto');

function emailProvider() {
  return String(process.env.EMAIL_PROVIDER || 'test').trim().toLowerCase();
}
function emailTestMode() {
  return emailProvider() === 'test';
}
function positiveInt(value, fallback, min, max) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}
function emailCodeTtlSeconds() {
  return positiveInt(process.env.EMAIL_CODE_TTL_SECONDS, 900, 60, 7200);
}
function emailMaxAttempts() {
  return positiveInt(process.env.EMAIL_CODE_MAX_ATTEMPTS, 5, 1, 10);
}
function emailResendCooldownSeconds() {
  // 0 är tillåtet i automatiska tester; standard 60 sekunder i drift.
  const n = Number.parseInt(process.env.EMAIL_RESEND_COOLDOWN_SECONDS, 10);
  if (!Number.isFinite(n)) return 60;
  return Math.max(0, Math.min(3600, n));
}

// Lösenordsåterställning kan ställas in separat; annars gäller samma
// värden som för aktiveringskoden.
function passwordResetCodeTtlSeconds() {
  return positiveInt(process.env.PASSWORD_RESET_CODE_TTL_SECONDS,
    emailCodeTtlSeconds(), 60, 7200);
}
function passwordResetMaxAttempts() {
  return positiveInt(process.env.PASSWORD_RESET_CODE_MAX_ATTEMPTS,
    emailMaxAttempts(), 1, 10);
}
function passwordResetResendCooldownSeconds() {
  const n = Number.parseInt(process.env.PASSWORD_RESET_RESEND_COOLDOWN_SECONDS, 10);
  if (!Number.isFinite(n)) return emailResendCooldownSeconds();
  return Math.max(0, Math.min(3600, n));
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}
function isValidEmail(value) {
  const e = normalizeEmail(value);
  // Interna kontoadresser (@dclean.local, genererade när e-post saknas)
  // kan inte ta emot kod – de räknas inte som riktig e-post här.
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && !e.endsWith('@dclean.local');
}
function maskEmail(value) {
  const e = normalizeEmail(value);
  const at = e.indexOf('@');
  if (at < 1) return '';
  return e[0] + '•••' + e.slice(at);
}
function generateEmailCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}
function codeSecret() {
  return process.env.EMAIL_CODE_SECRET || process.env.SMS_CODE_SECRET ||
    process.env.JWT_SECRET || 'dev-secret-byt-mig-i-produktion';
}
// purpose skiljer kodtyperna åt i hashen: en aktiveringskod kan aldrig
// användas som lösenordskod (eller tvärtom), även om siffrorna råkar
// vara desamma. Aktivering behåller det gamla 'email:'-prefixet så
// redan utfärdade koder fortsätter fungera efter uppgraderingen.
function hashEmailCode(userId, email, code, purpose = 'activation') {
  const prefix = purpose === 'password_reset' ? 'password-reset' : 'email';
  return crypto.createHmac('sha256', codeSecret())
    .update(`${prefix}:${userId}:${normalizeEmail(email)}:${String(code || '')}`)
    .digest('hex');
}
function emailCodeMatches(userId, email, code, expectedHash, purpose = 'activation') {
  const actual = Buffer.from(hashEmailCode(userId, email, code, purpose), 'hex');
  const expected = Buffer.from(String(expectedHash || ''), 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}
const hashPasswordResetCode = (userId, email, code) =>
  hashEmailCode(userId, email, code, 'password_reset');
const passwordResetCodeMatches = (userId, email, code, expectedHash) =>
  emailCodeMatches(userId, email, code, expectedHash, 'password_reset');

// "Dclean <hej@dclean.se>" -> { name, email }; ren adress accepteras också.
function parseFrom(value) {
  const m = String(value || '').match(/^\s*(.*?)\s*<\s*([^>]+)\s*>\s*$/);
  if (m) return { name: m[1] || 'Dclean', email: normalizeEmail(m[2]) };
  return { name: 'Dclean', email: normalizeEmail(value) };
}

async function postJson(url, payload, headers) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  });
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!res.ok) {
    const detail = data.message || data.error?.message || data.error || data.raw || `HTTP ${res.status}`;
    throw new Error(`E-postleverantören avvisade utskicket: ${detail}`);
  }
  return data;
}

// Skickar en 6-siffrig kod. options.purpose: 'activation' (standard) eller
// 'password_reset'; options.ttlSeconds styr giltighetstiden i texten.
async function sendEmailCode(email, code, name = '', options = {}) {
  const provider = emailProvider();
  const to = normalizeEmail(email);
  if (!isValidEmail(to)) throw new Error('Ogiltig e-postadress');
  const isReset = options.purpose === 'password_reset';
  const ttlSeconds = Number(options.ttlSeconds) > 0 ? Number(options.ttlSeconds)
    : (isReset ? passwordResetCodeTtlSeconds() : emailCodeTtlSeconds());
  const minutes = Math.max(1, Math.round(ttlSeconds / 60));
  const codeLabel = isReset ? 'kod för att återställa lösenordet' : 'aktiveringskod';
  const actionText = isReset
    ? 'Skriv in koden i appen och välj ett nytt lösenord.'
    : 'Skriv in koden i appen för att aktivera ditt konto.';
  const ignoreText = isReset
    ? 'Om du inte begärde ett nytt lösenord kan du ignorera det här mejlet – ditt lösenord ändras inte.'
    : 'Om du inte skapade ett konto hos Dclean kan du ignorera det här mejlet.';
  const subject = isReset ? `Återställ ditt Dclean-lösenord: ${code}` : `Din Dclean-kod: ${code}`;
  const text = `Hej${name ? ' ' + name : ''}!\n\n` +
    `Din ${codeLabel} för Dclean är ${code}. Koden gäller i ${minutes} minuter.\n\n` +
    `${actionText} Dela den inte med någon.\n${ignoreText}\n\n/Dclean`;
  const html = `<p>Hej${name ? ' ' + name : ''}!</p>` +
    `<p>Din ${codeLabel} för <strong>Dclean</strong> är:</p>` +
    `<p style="font-size:28px;letter-spacing:4px"><strong>${code}</strong></p>` +
    `<p>Koden gäller i ${minutes} minuter. ${actionText} Dela den inte med någon.</p>` +
    `<p>${ignoreText}</p><p>/Dclean</p>`;

  if (provider === 'test') {
    console.log(`[E-POST TEST] ${isReset ? 'Lösenordskod' : 'Kod'} ${code} till ${maskEmail(to)} (inget riktigt mejl skickades)`);
    return { provider: 'test', test_mode: true, status: 'simulated' };
  }

  const from = parseFrom(process.env.EMAIL_FROM || '');
  if (!isValidEmail(from.email)) {
    throw new Error('EMAIL_FROM måste vara en verifierad avsändaradress, t.ex. "Dclean <hej@dclean.se>"');
  }

  if (provider === 'resend') {
    const apiKey = process.env.RESEND_API_KEY || '';
    if (!apiKey) throw new Error('Resend är inte konfigurerat: sätt RESEND_API_KEY och EMAIL_FROM');
    const data = await postJson('https://api.resend.com/emails',
      { from: `${from.name} <${from.email}>`, to: [to], subject, text, html },
      { Authorization: `Bearer ${apiKey}` });
    return { provider: 'resend', test_mode: false, status: 'sent', reference: data.id || '' };
  }

  if (provider === 'brevo') {
    const apiKey = process.env.BREVO_API_KEY || '';
    if (!apiKey) throw new Error('Brevo är inte konfigurerat: sätt BREVO_API_KEY och EMAIL_FROM');
    const data = await postJson('https://api.brevo.com/v3/smtp/email',
      { sender: { name: from.name, email: from.email }, to: [{ email: to }], subject, textContent: text, htmlContent: html },
      { 'api-key': apiKey, accept: 'application/json' });
    return { provider: 'brevo', test_mode: false, status: 'sent', reference: data.messageId || '' };
  }

  throw new Error(`Okänd EMAIL_PROVIDER "${provider}". Använd test, resend eller brevo.`);
}

// Generellt e-postutskick (t.ex. uppdragserbjudande till arbetare).
// Samma leverantörer som koderna: test loggar bara, brevo/resend skickar
// riktigt om API-nyckel + verifierad EMAIL_FROM finns.
async function sendEmailMessage({ to, subject, text, html = '' } = {}) {
  const provider = emailProvider();
  const addr = normalizeEmail(to);
  if (!isValidEmail(addr)) throw new Error('Ogiltig e-postadress');
  const subj = String(subject || 'Dclean').slice(0, 200);
  const bodyText = String(text || '');
  const bodyHtml = html || `<p>${bodyText.replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/\n/g, '<br>')}</p>`;
  if (provider === 'test') {
    console.log(`[E-POST TEST] "${subj}" till ${maskEmail(addr)} (inget riktigt mejl skickades)`);
    return { provider: 'test', test_mode: true, status: 'simulated' };
  }
  const from = parseFrom(process.env.EMAIL_FROM || '');
  if (!isValidEmail(from.email)) {
    throw new Error('EMAIL_FROM måste vara en verifierad avsändaradress, t.ex. "Dclean <hej@dclean.se>"');
  }
  if (provider === 'resend') {
    const apiKey = process.env.RESEND_API_KEY || '';
    if (!apiKey) throw new Error('Resend är inte konfigurerat: sätt RESEND_API_KEY och EMAIL_FROM');
    const data = await postJson('https://api.resend.com/emails',
      { from: `${from.name} <${from.email}>`, to: [addr], subject: subj, text: bodyText, html: bodyHtml },
      { Authorization: `Bearer ${apiKey}` });
    return { provider: 'resend', test_mode: false, status: 'sent', reference: data.id || '' };
  }
  if (provider === 'brevo') {
    const apiKey = process.env.BREVO_API_KEY || '';
    if (!apiKey) throw new Error('Brevo är inte konfigurerat: sätt BREVO_API_KEY och EMAIL_FROM');
    const data = await postJson('https://api.brevo.com/v3/smtp/email',
      { sender: { name: from.name, email: from.email }, to: [{ email: addr }],
        subject: subj, textContent: bodyText, htmlContent: bodyHtml },
      { 'api-key': apiKey, accept: 'application/json' });
    return { provider: 'brevo', test_mode: false, status: 'sent', reference: data.messageId || '' };
  }
  throw new Error(`Okänd EMAIL_PROVIDER "${provider}". Använd test, resend eller brevo.`);
}

async function sendPasswordResetCode(email, code, name = '') {
  return sendEmailCode(email, code, name,
    { purpose: 'password_reset', ttlSeconds: passwordResetCodeTtlSeconds() });
}

module.exports = {
  emailProvider, emailTestMode, emailCodeTtlSeconds, emailMaxAttempts,
  emailResendCooldownSeconds, passwordResetCodeTtlSeconds,
  passwordResetMaxAttempts, passwordResetResendCooldownSeconds,
  normalizeEmail, isValidEmail, maskEmail,
  generateEmailCode, hashEmailCode, emailCodeMatches, sendEmailCode, sendEmailMessage,
  hashPasswordResetCode, passwordResetCodeMatches, sendPasswordResetCode,
};
