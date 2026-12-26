import { locale, translateText } from './i18n.js';

const BASE = import.meta.env.VITE_API_URL || '';

/* Session: kund/arbetare sparas i localStorage (kvar efter omstart).
   Admin och testinloggning sparas bara i sessionStorage, så appen
   aldrig loggar in som admin av sig själv när den öppnas igen.
   Utloggning/utgången session rensar båda + bokningsutkast. */
const SESSION_TOKEN_KEY = 'dclean-session-token';
export function getToken() {
  try {
    const s = sessionStorage.getItem(SESSION_TOKEN_KEY);
    if (s && s.trim()) return s.trim();
  } catch { /* privat läge */ }
  const t = localStorage.getItem('token');
  return t ? t.trim() : null;
}
export function setToken(t, { session = false } = {}) {
  const v = t ? String(t).trim() : '';
  try { sessionStorage.removeItem(SESSION_TOKEN_KEY); } catch { /* privat läge */ }
  localStorage.removeItem('token');
  if (!v) return;
  if (session) { try { sessionStorage.setItem(SESSION_TOKEN_KEY, v); } catch { localStorage.setItem('token', v); } }
  else localStorage.setItem('token', v);
}
export function clearSession() {
  setToken(null);
  try { sessionStorage.removeItem('dclean-booking-draft'); } catch { /* privat läge */ }
}

function sessionExpired(path) {
  if (path.startsWith('/api/auth/login') || path.startsWith('/api/auth/register')) return;
  clearSession();
  try { window.dispatchEvent(new Event('dclean:session-expired')); } catch { /* ingen window */ }
}

export async function api(path, options = {}) {
  // Timeout: en hängande request ska aldrig ge en vy som "aldrig laddar".
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), options.timeoutMs || 30000);
  let res;
  try {
    res = await fetch(BASE + path, {
      ...options,
      signal: options.signal || ctrl.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(getToken() ? { Authorization: 'Bearer ' + getToken() } : {}),
        ...(options.headers || {}),
      },
      body: options.body && typeof options.body !== 'string' && !(options.body instanceof FormData)
        ? JSON.stringify(options.body) : options.body,
    });
  } catch (err) {
    const e = new Error(err?.name === 'AbortError'
      ? 'Servern svarar långsamt. Vänta en stund och försök igen.'
      : 'Kunde inte nå servern. Kontrollera uppkopplingen och försök igen.');
    e.code = 'NETWORK'; throw e;
  } finally { clearTimeout(timer); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) sessionExpired(path);
    const e = new Error(translateText(data.error || data.message || 'Något gick fel. Försök igen.')); e.status = res.status; e.code = data.code || ''; e.data = data; throw e;
  }
  return data;
}

export async function apiUpload(path, formData) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + getToken() },
    body: formData,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { if (res.status === 401) sessionExpired(path);
    const e = new Error(translateText(data.error || data.message || 'Uppladdningen misslyckades')); e.status = res.status; throw e; }
  return data;
}

/** Bygg query-string av icke-tomma värden: qs({postal:'21145', q:''}) -> '?postal=21145' */
export function qs(params = {}) {
  const p = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && String(v).trim() !== '') p.set(k, String(v).trim());
  });
  const s = p.toString();
  return s ? '?' + s : '';
}

export const kr = (n) => Number(n || 0).toLocaleString(locale(), { maximumFractionDigits: 0 }) + ' kr';

export const STATUS_LABEL = {
  pending: 'Väntar på städare', accepted: 'Accepterad', in_progress: 'Pågår',
  completed: 'Slutförd', reviewed: 'Slutförd & betygsatt', cancelled: 'Avbokad',
  on_the_way: 'På väg', arrived: 'På plats', paused: 'Pausad',
  approved: 'Godkänd', rejected: 'Nekad',
};

export const PAYMENT_STATUS_LABEL = {
  held: 'Hållen av Dclean',
  awaiting_confirmation: 'Släpps automatiskt efter 48h',
  disputed: 'Fryst – reklamation granskas',
  partially_refunded: 'Prisavdrag beslutat – resten släppt',
  released: 'I saldo – lön den 27:e',
  paid: 'Utbetald',
  pending: 'Väntar',
  pending_payout: 'Väntar på utbetalning',
  due: 'Att betala ut',
  unpaid: 'Ej utbetald',
  simulated: 'Simulerad (test)',
  completed: 'Genomförd',
  refunded: 'Återbetald',
  failed: 'Misslyckad',
};

export const paymentStatusLabel = (s) => PAYMENT_STATUS_LABEL[s] || s || '–';

export function fmtDate(d) {
  if (!d) return '–';
  const date = new Date(String(d).length <= 10 ? d + 'T12:00:00' : d);
  if (Number.isNaN(date.getTime())) return String(d);
  return date.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

/** languages/skills/badges kan komma som array eller kommaseparerad sträng. */
export function toList(v) {
  if (Array.isArray(v)) return v.map(s => (s && typeof s === 'object' ? s : String(s).trim())).filter(Boolean);
  if (typeof v === 'string') {
    try { const p = JSON.parse(v); if (Array.isArray(p)) return toList(p); } catch { /* vanlig sträng */ }
    return v.split(',').map(s => s.trim()).filter(Boolean);
  }
  return [];
}

export function initials(name = '') {
  return String(name || '').trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase()).join('') || '?';
}

const AVATAR_COLORS = ['#0d9488', '#0f766e', '#14b8a6', '#059669', '#0e7490', '#15803d', '#115e59', '#0891b2'];
export function avatarColor(seed = '') {
  let h = 0;
  for (const c of String(seed)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
