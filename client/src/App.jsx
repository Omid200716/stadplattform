import { Component, useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import qrcode from 'qrcode-generator';
import {
  api, apiUpload, getToken, setToken, clearSession, qs, kr, fmtDate, toList, initials, avatarColor,
  STATUS_LABEL, paymentStatusLabel,
} from './api.js';
import BookingChat from './Chat.jsx';
import NavigationModal from './Navigation.jsx';
import BankIdAuth from './BankIdAuth.jsx';
import AdminLiveMap from './AdminLiveMap.jsx';
import Icon from './Icon.jsx';
import { getLang, setLang, locale, translateText, applyLanguage, installLanguageObserver } from './i18n.js';

/* ============================ små hjälpare ============================ */

const money = (n) => kr(n);
const PHOTO_ROOM_FALLBACK = { kitchen: 'Kök', bathroom: 'Badrum', living_room: 'Vardagsrum',
  bedroom: 'Sovrum', hallway: 'Hall', other: 'Annat' };

/* Privat före/efter-bild: hämtas med inloggning, visas som blob. */
function PrivatePhoto({ photo, onOpen = null }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let objectUrl = ''; let cancelled = false;
    const src = photo?.photo_url || photo?.url || '';
    if (!src) { setFailed(true); return undefined; }
    fetch(src, { headers: { Authorization: 'Bearer ' + getToken() } })
      .then(r => (r.ok ? r.blob() : Promise.reject(new Error('photo'))))
      .then(blob => { if (!cancelled) { objectUrl = URL.createObjectURL(blob); setUrl(objectUrl); } })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [photo?.id, photo?.photo_url]);
  if (failed) return <span className="muted small-text">Bilden kunde inte laddas.</span>;
  if (!url) return <span className="muted small-text">Laddar bild…</span>;
  return <img src={url} alt={photo?.room_label || 'Städbild'}
    onClick={onOpen ? () => onOpen(url) : undefined}
    style={onOpen ? { cursor: 'zoom-in' } : undefined} />;
}

/* SOS: arbetaren larmar admin direkt från uppdraget. */
function SosButton({ b, reload, showToast }) {
  const [busy, setBusy] = useState(false);
  const active = Boolean(b?.sos?.active);
  const send = async () => {
    if (!window.confirm('Skicka SOS till admin? Använd bara vid akut fara eller allvarligt hinder.')) return;
    setBusy(true);
    try {
      let coords = {};
      try {
        const pos = await new Promise((resolve, reject) =>
          navigator.geolocation?.getCurrentPosition(resolve, reject, { timeout: 4000 }));
        coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      } catch { /* position är valfri */ }
      await api(`/api/bookings/${b.id}/sos`, { method: 'POST', body: coords });
      showToast('SOS skickat – admin är kontaktad direkt.');
      reload && reload();
    } catch (err) { showToast(err.message); }
    setBusy(false);
  };
  return (
    <button type="button" className="btn danger" disabled={busy || active} onClick={send}>
      {active ? 'SOS skickat' : busy ? 'Skickar…' : 'SOS'}
    </button>
  );
}

const workerRate = (w) => Number(w?.hourly_rate || w?.suggested_rate || 0) || null;
const distText = (w) => (w?.distance_km === null || w?.distance_km === undefined || w?.distance_km === '')
  ? null : `${Number(w.distance_km).toLocaleString(locale(), { maximumFractionDigits: 1 })} km bort`;
const placeText = (w) => [w?.area, w?.city].filter(Boolean).join(', ') || w?.postal_code || '';
/* Material: städarna är självständiga – Dclean levererar inget material.
   Profilen visar om städaren tar med egna medel/utrustning eller
   använder kundens, plus ev. tillägg per tillfälle. */
const SUPPLIES_MODE_LABEL = {
  own: 'Tar med egna medel & utrustning',
  customer: 'Kunden tillhandahåller medel & utrustning',
  both: 'Egna medel eller kundens – du väljer',
};
const SUPPLIES_CHOICE_LABEL = {
  worker: 'Städaren tar med egna medel & utrustning',
  customer: 'Jag tillhandahåller medel & utrustning',
};
const suppliesOf = (w) => w?.supplies || {
  mode: w?.supplies_mode || 'own',
  label: SUPPLIES_MODE_LABEL[w?.supplies_mode || 'own'],
  fee: Number(w?.supplies_fee) || 0,
  note: w?.supplies_note || '',
  brings_own: (w?.supplies_mode || 'own') !== 'customer',
  uses_customer: (w?.supplies_mode || 'own') !== 'own',
};
const suppliesChip = (w) => {
  const sup = suppliesOf(w);
  return sup.label + (sup.brings_own && sup.fee > 0 ? ` (+${kr(sup.fee)}/tillfälle)` : '');
};
const SERVICE_ICON_NAMES = ['home', 'building', 'sparkles', 'image', 'briefcase'];
const serviceIconName = (s) => {
  if (SERVICE_ICON_NAMES.includes(s?.icon)) return s.icon;
  const n = String(s?.name || '').toLowerCase();
  if (n.includes('fönster')) return 'image';
  if (n.includes('kontor') || n.includes('lokal')) return 'building';
  if (n.includes('stor') || n.includes('flytt')) return 'sparkles';
  return 'home';
};
/* Äldre databaser/notiser kan innehålla emoji i textfält. Visa aldrig dem:
   badges/status får klassisk SVG-ikon eller CSS-punkt + vanlig text. */
const cleanUiText = (v) => String(v ?? '')
  .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{23E9}-\u{23FA}\u{25B6}\u{FE0F}]/gu, '')
  .replace(/\s+/g, ' ').trim();
/* Admin/API-svar kan vara tomma eller delvisa (äldre data, borttagna
   användare, nullfält). Normalisera alltid innan .length/.map/.filter. */
const adminObject = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const adminRows = (v) => (Array.isArray(v)
  ? v.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : []);
const adminCount = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};
const badgeIconName = (badge, label) => {
  if (badge && typeof badge === 'object' && badge.icon && badge.icon !== 'dot') return badge.icon;
  const text = label.toLowerCase();
  if (text.includes('topprankad')) return 'trophy';
  if (text.includes('omtyckt')) return 'star';
  if (text.includes('erfaren proffs')) return 'briefcase';
  if (text.includes('erfarenhet')) return 'graduation';
  if (text.includes('ny städare')) return 'sparkles';
  if (text.includes('guld') || text.includes('silver') || text.includes('brons')) return 'award';
  return null;
};
function BadgeChip({ badge }) {
  const label = cleanUiText(badge && typeof badge === 'object' ? badge.label : badge);
  if (!label) return null;
  const isAvailable = (badge && typeof badge === 'object' && badge.icon === 'dot') || label.toLowerCase().includes('tillgänglig nu');
  const icon = badgeIconName(badge, label);
  return (
    <span className="chip amber">
      {isAvailable ? <span className="avail-dot on" aria-hidden="true" /> : icon ? <Icon name={icon} size={13} /> : null}
      {label}
    </span>
  );
}
function Stars({ value = 0, size = 16 }) {
  const filled = Math.max(0, Math.min(5, Math.round(Number(value) || 0)));
  return (
    <span className="stars-row" aria-label={`${filled} av 5 stjärnor`}>
      {[1, 2, 3, 4, 5].map(n => (
        <span key={n} className={n <= filled ? 'star-on' : 'star-off'}><Icon name="star" size={size} filled={n <= filled} /></span>
      ))}
    </span>
  );
}
/* Insläpp: hemma (ID vid dörren), nyckel/kodlåda (hemliga instruktioner,
   bara accepterad städare) eller fjärrverifiering (position + foto). */
const ENTRY_MODE_LABEL = {
  home: 'Jag är hemma – släpper in (ID-kontroll vid dörren)',
  keybox: 'Nyckel / kodlåda',
  remote: 'Jag är inte hemma – fjärrverifiering',
};
const entryOf = (b) => b?.entry || {
  mode: b?.entry_mode || 'home',
  label: ENTRY_MODE_LABEL[b?.entry_mode || 'home'],
  short_label: ENTRY_MODE_LABEL[b?.entry_mode || 'home'],
  instructions: b?.entry_instructions || '', instructions_visible: Boolean(b?.entry_instructions),
  remote: { pending: false },
};
const bookingSupplies = (b) => b?.supplies || {
  choice: b?.supplies_choice || 'customer',
  label: SUPPLIES_CHOICE_LABEL[b?.supplies_choice || 'customer'],
  fee: Number(b?.supplies_fee) || 0,
  note: b?.supplies_note || '',
  checklist: [], checklist_done_count: 0, checklist_total: 0,
};

function Logo({ onClick }) {
  return (
    <div className="logo" onClick={onClick} role="button" aria-label="Dclean – startsida">
      <img className="logo-img" src="/dclean-icon.jpg" alt="" aria-hidden="true" />
      <span className="logo-word">Dclean<span className="logo-accent">.se</span></span>
    </div>
  );
}

function Avatar({ name, size = '', photoUrl = '' }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => { setBroken(false); }, [photoUrl]);
  if (photoUrl && !broken) {
    return <img className={'avatar avatar-img ' + size} src={photoUrl} alt={name || 'Profilbild'}
      onError={() => setBroken(true)} />;
  }
  return <div className={'avatar avatar-initials ' + size} style={{ background: avatarColor(name) }}
    role="img" aria-label={name || 'Profilbild'}>{initials(name)}</div>;
}


/* ---------- app-sidor: en sak per sida, tydlig tillbaka-knapp ---------- */
function PageHeader({ title, subtitle = '', onBack = null, action = null }) {
  return (
    <div className="page-head">
      {onBack && (
        <button type="button" className="page-back" onClick={onBack} aria-label="Tillbaka">
          <Icon name="arrowLeft" size={20} /><span>Tillbaka</span>
        </button>
      )}
      <div className="page-head-text">
        <h2 className="page-title">{title}</h2>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

function MenuList({ items }) {
  return (
    <div className="menu-list">
      {items.filter(Boolean).map(item => (
        <button key={item.key || item.label} type="button" className={'menu-row' + (item.danger ? ' danger' : '')}
          onClick={item.onClick}>
          <span className="menu-row-icon"><Icon name={item.icon || 'chevronRight'} size={21} /></span>
          <span className="menu-row-text">
            <strong>{item.label}</strong>
            {item.hint && <small>{item.hint}</small>}
          </span>
          {item.badge > 0 && <span className="menu-badge">{item.badge}</span>}
          <Icon name="chevronRight" size={20} />
        </button>
      ))}
    </div>
  );
}

const googleDirectionsUrl = (b) => {
  const destination = (b?.lat != null && b?.lng != null)
    ? `${b.lat},${b.lng}`
    : [b?.address, b?.postal_code, b?.city].filter(Boolean).join(', ');
  if (!destination) return '';
  return 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(destination) + '&travelmode=driving';
};
const canSeeExactAddress = (b, user) => Boolean(b?.address) && (
  user?.role === 'admin'
  || (user?.role === 'customer' && b.customer_id === user.id)
  // Granskade arbetare ser exakt adress redan i erbjudandet (servern
  // skickar den bara till godkända + aktiverade arbetare).
  || user?.role === 'worker'
);
const canChatBooking = (b, user) => Boolean(b?.worker_id)
  && ['accepted', 'in_progress', 'completed', 'reviewed'].includes(b.status)
  && (user?.role === 'admin' || b.customer_id === user.id || b.worker_id === user.id);

function TravelPlanBox({ plan, compact = false }) {
  if (!plan?.legs?.length) return null;
  const status = plan.card_status || (plan.tight ? 'yellow' : 'green');
  const statusText = status === 'red' ? 'Överlappar annat uppdrag'
    : status === 'yellow' ? 'Tight restid – kontrollera' : 'Restiden räcker';
  return (
    <div className={'travel-card travel-' + status}>
      <div className="travel-card-head">
        <strong>Restidskort</strong>
        <span className={'travel-status ' + status}>{statusText}</span>
      </div>
      {plan.legs.map((leg, i) => (
        <div className="travel-leg" key={i}>
          <div className="travel-route">
            <span>{leg.from_address || leg.from_label}</span>
            <Icon name="arrowRight" size={16} />
            <span>{leg.to_address || leg.to_label}</span>
          </div>
          <div className="travel-facts">
            <span>Avstånd <strong>{leg.distance_km ?? '?'} km</strong></span>
            <span>Restid <strong>ca {leg.travel_minutes ?? '?'} min</strong></span>
            <span>Buffert <strong>{leg.buffer_minutes} min</strong></span>
            {leg.gap_minutes !== null && leg.gap_minutes !== undefined && (
              <span>Ledig lucka <strong>{leg.gap_minutes} min</strong></span>)}
            {leg.leave_by_time && <span>Åk senast <strong>{leg.leave_by_time}</strong></span>}
          </div>
        </div>
      ))}
      {!compact && plan.tight && (
        <p className="small-text" style={{ marginTop: 8 }}>
          Välj <strong>Jag hinner – acceptera</strong> om du klarar restiden, eller
          {' '}<strong>För tight – skicka vidare</strong> utan påföljd.
        </p>
      )}
    </div>
  );
}

function OfferPayBox({ breakdown, workerAmount }) {
  const b = breakdown;
  if (!b) return (
    <div className="worker-gross"><span>Du får efter skatt</span><strong>{kr(Math.round((workerAmount||0)*0.68))}</strong></div>);
  return (
    <div className="offer-pay">
      <div className="worker-gross">
        <span>Du får efter skatt</span><strong>{kr(b.estimated_net)}</strong>
      </div>
      <div className="breakdown-rows">
        <div className="price-row"><span>Din del före skatt</span><span>{kr(b.worker_total_gross)}</span></div>
        <div className="price-row"><span>Serviceavgift</span><span>Redan dragen</span></div>
        <div className="price-row"><span>Skatt ({b.estimated_tax_pct} %)</span><span>-{kr(b.estimated_tax)}</span></div>
        <div className="price-row total"><span>Du får efter skatt</span><span>{kr(b.estimated_net)}</span></div>
      </div>
    </div>
  );
}

/* Erbjudande: egen enkel sida, ett tryck för att acceptera. */
function OfferPage({ b, onAccept, onDecline, busy }) {
  return (
    <div className="offer-page">
      <div className="card app-page-card">
        <h3>{b.service_name || 'Städning'}</h3>
        <p className="offer-when">{fmtDate(b.date)} · kl {b.time} · {b.hours} tim</p>
        <p><Icon name="pin" size={17} /> {[b.address, b.postal_code, b.city].filter(Boolean).join(', ')}</p>
        {b.customer_name && <p className="muted">Kund: {b.customer_name}</p>}
        {b.offer?.distance_km !== null && b.offer?.distance_km !== undefined && (
          <p className="muted">Ca {b.offer.distance_km} km från dig</p>)}
      </div>
      <TravelPlanBox plan={b.travel_plan} />
      <OfferPayBox breakdown={b.pay_breakdown || b.offer?.pay_breakdown} workerAmount={b.worker_amount} />
      <p className="muted small-text">Först att acceptera får uppdraget. Att läsa sidan reserverar ingenting.</p>
      <button type="button" className="btn block big-cta" disabled={busy} onClick={onAccept}>
        Jag hinner – acceptera
      </button>
      <button type="button" className="btn ghost block" style={{ marginTop: 10 }}
        disabled={busy} onClick={onDecline}>
        För tight – skicka vidare
      </button>
    </div>
  );
}

/* Smart dagsplanering: rutt, luckor, förslag som fyller luckor. */
function DayPlanPage({ showToast, onOpenJob, onOpenOffer }) {
  const [date, setDate] = useState(() => todayKey());
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = () => api(`/api/worker/day-plan?date=${date}`)
    .then(d => { setData(adminObject(d)); setError(''); }).catch(e => setError(e.message));
  useEffect(() => { load(); }, [date]); // eslint-disable-line
  return (
    <div>
      <div className="calendar-head schedule-head">
        <button type="button" className="btn ghost small icon-btn" aria-label="Föregående dag"
          onClick={() => setDate(d => addDaysKey(d, -1))}><Icon name="chevronLeft" size={18} /></button>
        <strong>{dayLabel(date)}</strong>
        <button type="button" className="btn ghost small" onClick={() => setDate(todayKey())}>Idag</button>
        <button type="button" className="btn ghost small icon-btn" aria-label="Nästa dag"
          onClick={() => setDate(d => addDaysKey(d, 1))}><Icon name="chevronRight" size={18} /></button>
      </div>
      {error && <div className="alert error">{error}</div>}
      {!data && !error && <div className="card">Laddar dagsplan…</div>}
      {data && (<>
        <div className="stats schedule-stats">
          <div className="stat"><div className="num">{data.job_count}</div><div className="muted">Uppdrag</div></div>
          <div className="stat highlight"><div className="num">{kr(Math.round((data.earnings||0)*0.68))}</div><div className="muted">Inkomst efter skatt</div></div>
          <div className="stat"><div className="num">{data.gaps.length}</div><div className="muted">Lediga luckor</div></div>
        </div>
        <h3 className="page-section-title">Dagens rutt</h3>
        {data.jobs.length === 0 && <p className="muted">Inga accepterade uppdrag den här dagen ännu.</p>}
        {data.jobs.map(job => (
          <div key={job.id}>
            <button type="button" className="schedule-job" onClick={() => onOpenJob?.(job)}>
              <span className="schedule-job-time"><strong>{job.time}–{job.end_time}</strong>
                <small>{job.hours} tim</small></span>
              <span className="schedule-job-main"><strong>{job.service_name}</strong>
                <small>{job.exact_address}</small></span>
              <span className="schedule-job-pay"><strong>{kr(job.worker_amount)}</strong></span>
            </button>
            <TravelPlanBox plan={job.travel_plan} compact />
          </div>
        ))}
        {data.gaps.length > 0 && (<>
          <h3 className="page-section-title">Lediga luckor</h3>
          <div className="card">{data.gaps.map((g, i) => (
            <div className="price-row" key={i}><span>{g.start}–{g.end}</span><strong>{g.minutes} min ledigt</strong></div>
          ))}</div>
        </>)}
        <h3 className="page-section-title">Förslag nära dig</h3>
        {data.suggested_jobs.length === 0
          ? <p className="muted">Inga lediga uppdrag passar den här dagen just nu.</p>
          : data.suggested_jobs.map(job => (
            <button type="button" className="booking-summary" key={job.id}
              onClick={() => onOpenOffer?.(job)}>
              <span className="booking-summary-main">
                <span className="booking-summary-top"><strong>{job.service_name}</strong>
                  {job.fits_gap && <span className="badge approved">Passar i luckan {job.fits_gap.start}–{job.fits_gap.end}</span>}
                  {job.travel_plan?.tight && <span className="badge pending">Tight restid</span>}</span>
                <span className="muted">kl {job.time}–{job.end_time} · {job.exact_address}</span>
                <span className="muted">{job.distance_km !== null && job.distance_km !== undefined
                  ? `Ca ${job.distance_km} km · ` : ''}restid ca {job.travel_plan?.total_travel_minutes ?? '?'} min</span>
              </span>
              <span className="booking-summary-side"><strong>{kr(job.worker_amount)}</strong>
                <span>Visa <Icon name="chevronRight" size={17} /></span></span>
            </button>
          ))}
      </>)}
    </div>
  );
}

/* Inkomstmål per månad: egen enkel sida. */
function IncomeGoalPage({ showToast }) {
  const [data, setData] = useState(null);
  const [goal, setGoal] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => api('/api/worker/income-goal').then(d => {
    setData(d); setGoal(d.goal ? String(d.goal) : '');
  }).catch(e => showToast(e.message));
  useEffect(() => { load(); }, []); // eslint-disable-line
  const save = async () => {
    setBusy(true);
    try {
      const d = await api('/api/worker/income-goal', { method: 'PUT', body: { goal: Number(goal) || 0 } });
      setData(d); showToast('Inkomstmålet är sparat.');
    } catch (e) { showToast(e.message); }
    setBusy(false);
  };
  if (!data) return <div className="card">Laddar inkomstmål…</div>;
  return (
    <div>
      <div className="card app-page-card">
        <h3>Mitt inkomstmål</h3>
        <label>Mål per månad (kr efter skatt)</label>
        <input type="number" min="0" max="200000" step="500" value={goal}
          onChange={e => setGoal(e.target.value)} placeholder="T.ex. 15000" />
        <button type="button" className="btn block" style={{ marginTop: 12 }}
          disabled={busy} onClick={save}>Spara mål</button>
      </div>
      {data.goal > 0 ? (<>
        <div className="card">
          <div className="price-row"><span>Klart den här månaden</span><strong>{kr(data.earned_done)}</strong></div>
          <div className="price-row"><span>Accepterat, kommer</span><strong>{kr(data.booked_upcoming)}</strong></div>
          <div className="price-row total"><span>Totalt planerat</span><span>{kr(data.total_planned)} av {kr(data.goal)}</span></div>
          <div className="goal-bar" role="progressbar" aria-valuenow={data.progress_pct}
            aria-valuemin="0" aria-valuemax="100">
            <span style={{ width: data.progress_pct + '%' }} />
          </div>
          <p className="muted">{data.progress_pct} % av målet
            {data.remaining > 0
              ? ` · ${kr(data.remaining)} kvar${data.jobs_needed ? ` · ca ${data.jobs_needed} uppdrag till` : ''}`
              : ' · Målet är nått, bra jobbat!'}</p>
        </div>
      </>) : <p className="muted">Sätt ett mål, till exempel 15 000 kr, så visar appen hur mycket som saknas.</p>}
    </div>
  );
}

/* Admin problemcenter: bara det som kräver åtgärd. */
function AdminProblemCenter({ showToast, onOpenTab }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [waking, setWaking] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let alive = true;
    api('/api/admin/problem-center', { cacheMs: 15000, force: reloadKey > 0,
      onWaking: () => { if (alive) setWaking(true); } })
      .then(d => { if (alive) { setData(adminObject(d)); setError(''); setWaking(false); } })
      .catch(e => { if (alive) { setError(e?.message || 'Problemcentret kunde inte hämtas.'); setWaking(false); } });
    return () => { alive = false; };
  }, [reloadKey]);
  if (error && !data) return (
    <div className="warn-box" role="alert">
      <strong>Problemcentret kunde inte hämtas.</strong> {error}{' '}
      <button type="button" className="btn small" onClick={() => { setError(''); setReloadKey(k => k + 1); }}>Försök igen</button>
    </div>);
  if (!data) return <div className="card" role="status">{waking
    ? 'Servern vaknar – det kan ta upp till en minut första gången. Problemcentret laddas automatiskt…'
    : 'Laddar problemcenter…'}</div>;
  const sos = adminRows(data.sos);
  const complaints = adminRows(data.complaints);
  const unassigned = adminRows(data.unassigned);
  const lateSkips = adminRows(data.late_skips);
  const counts = adminObject(data.counts);
  const total = adminCount(counts.total,
    sos.length + complaints.length + unassigned.length + lateSkips.length);
  const when = (x) => [x.date ? fmtDate(x.date) : '', x.time ? `kl ${x.time}` : '']
    .filter(Boolean).join(' ') || 'Tid saknas';
  const place = (x) => [x.address, x.city].filter(Boolean).join(', ');
  const section = (title, items, render, tab) => (
    <div>
      <h3 className="page-section-title">{title} ({items.length})</h3>
      {items.length === 0 ? <p className="muted">Inget här. Allt lugnt.</p>
        : items.map((item, i) => render(item, i))}
      {items.length > 0 && tab && (
        <button type="button" className="btn soft block" onClick={() => onOpenTab?.(tab)}>
          Öppna {title.toLowerCase()}
        </button>)}
    </div>
  );
  return (
    <div>
      <div className="stats">
        <div className="stat highlight"><div className="num">{total}</div><div className="muted">Att åtgärda</div></div>
        <div className="stat"><div className="num">{adminCount(counts.complaints, complaints.length)}</div><div className="muted">Reklamationer</div></div>
        <div className="stat"><div className="num">{adminCount(counts.sos, sos.length)}</div><div className="muted">SOS</div></div>
        <div className="stat"><div className="num">{adminCount(counts.unassigned, unassigned.length)}</div><div className="muted">Utan städare</div></div>
      </div>
      {section('SOS', sos, (x, i) => (
        <div className="card list-card" key={x.id ?? `sos-${i}`}><strong>Uppdrag #{x.booking_id ?? '–'}</strong>
          <div className="muted">{x.worker_name || 'Arbetare saknas'} · {when(x)}{place(x) ? ` · ${place(x)}` : ''}</div>
          {x.note && <p>{x.note}</p>}</div>), 'live')}
      {section('Reklamationer', complaints, (x, i) => (
        <div className="card list-card" key={x.id ?? `complaint-${i}`}><strong>Bokning #{x.booking_id ?? '–'}</strong>
          <div className="muted">{x.customer_name || 'Kund saknas'} · {when(x)}</div>
          <p>{x.description || 'Beskrivning saknas.'}</p></div>), 'complaints')}
      {section('Uppdrag utan städare', unassigned, (b, i) => (
        <div className="card list-card" key={b.id ?? `unassigned-${i}`}><strong>{b.service_name || 'Städning'} #{b.id ?? '–'}</strong>
          <div className="muted">{when(b)}{place(b) ? ` · ${place(b)}` : ''}</div></div>), 'planning')}
      {section('Sena skip', lateSkips, (x, i) => (
        <div className="card list-card" key={x.id ?? `skip-${i}`}><strong>{x.worker_name || 'Arbetare saknas'}</strong>
          <div className="muted">Bokning #{x.booking_id ?? '–'} · {when(x)}
            {x.reason ? ` · ${x.reason}` : ''} · {x.booking_status === 'pending' ? 'ersättare söks' : 'ersättare hittad'}</div></div>), 'scheduling')}
    </div>
  );
}

function BookingSummaryCard({ b, user, onOpen, actionLabel = 'Öppna' }) {
  const other = user?.role === 'worker' ? b.customer_name : b.worker_name;
  return (
    <button type="button" className="booking-summary" onClick={() => onOpen?.(b)}>
      <span className="booking-summary-main">
        <span className="booking-summary-top">
          <strong>{b.service_name || 'Städning'}</strong>
          <span className={'badge ' + (b.viewer_group === 'completed' ? 'completed'
            : b.viewer_group === 'cancelled' ? 'cancelled' : b.status)}>
            {b.viewer_group_label && b.viewer_group !== 'upcoming'
              ? b.viewer_group_label : STATUS_LABEL[b.status] || b.status}
          </span>
          {b.chat_unread > 0 && <span className="menu-badge">{b.chat_unread}</span>}
        </span>
        <span className="muted">{fmtDate(b.date)} · kl {b.time} · {b.hours} tim</span>
        <span className="muted">
          {other ? (user?.role === 'worker' ? `Kund: ${other}` : `Städare: ${other}`) : 'Ingen städare ännu'}
          {b.address ? ` · ${[b.address, b.postal_code, b.city].filter(Boolean).join(', ')}`
            : b.city ? ` · ${b.city}` : ''}
        </span>
        {b.dispatch?.label && b.status === 'pending' && user?.role !== 'worker' && (
          <span className="booking-step-label">{b.dispatch.label}</span>
        )}
        {b.offer && b.status === 'pending' && (
          <span className="booking-step-label">
            Erbjudande{b.offer.distance_km !== null && b.offer.distance_km !== undefined ? ` · ca ${b.offer.distance_km} km` : ''}
            {' '}· du får {kr(b.worker_amount)} · först att acceptera får uppdraget
            {b.travel_plan?.tight ? ' · Tight restid' : ''}
          </span>
        )}
        {b.job_flow && ['accepted', 'in_progress'].includes(b.status) && (
          <span className="booking-step-label">
            Steg {b.job_flow.current_step} av 8 · {b.job_flow.steps?.[b.job_flow.current_step - 1]?.label}
          </span>
        )}
      </span>
      <span className="booking-summary-side">
        <strong>{user?.role === 'worker'
          ? kr(b.pay_breakdown?.estimated_net ?? Math.round((b.worker_amount || 0) * 0.68))
          : kr(b.price)}</strong>
        {user?.role === 'worker' && <span>efter skatt</span>}
        <span>{actionLabel} <Icon name="chevronRight" size={17} /></span>
      </span>
    </button>
  );
}

/* Enkel ordning i profilerna: Kommande / Klara eller Gjorda av dig /
   Avbokade. Kommande närmast först, klara och avbokade senaste först. */
function BookingGroups({ bookings, user, onOpen }) {
  const groupOf = (b) => b.viewer_group
    || (b.status === 'cancelled' ? 'cancelled'
      : ['completed', 'reviewed'].includes(b.status) ? 'completed' : 'upcoming');
  const sorted = (list, asc) => [...list].sort((a, b) => {
    const cmp = `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`);
    return asc ? cmp : -cmp;
  });
  const sections = user?.role === 'worker'
    ? [['upcoming', 'Kommande', 'Inga kommande uppdrag.'],
       ['completed', 'Gjorda av dig', 'Inga gjorda uppdrag ännu.'],
       ['cancelled', 'Avbokade / skip', 'Inga avbokade eller skippade uppdrag.']]
    : [['upcoming', 'Kommande', 'Inga kommande bokningar.'],
       ['completed', 'Klara', 'Inga klara bokningar ännu.'],
       ['cancelled', 'Avbokade', 'Inga avbokade bokningar.']];
  return (
    <div className="booking-groups">
      {sections.map(([key, title, emptyText]) => {
        const items = sorted(bookings.filter(b => groupOf(b) === key), key === 'upcoming');
        return (
          <section key={key} className="booking-group" aria-label={translateText(title)}>
            <h3 className="page-section-title booking-group-title">
              {title} <span className="booking-group-count">{items.length}</span>
            </h3>
            {items.length === 0
              ? <p className="muted booking-group-empty">{emptyText}</p>
              : <div className="booking-list">{items.map(b => (
                  <BookingSummaryCard key={b.id} b={b} user={user} onOpen={onOpen} />
                ))}</div>}
          </section>
        );
      })}
    </div>
  );
}

function BookingActionBar({ b, user, onChat, onOpenChat, onCall, onNavigate, onOpenNav, hideMaps = false }) {
  const showChat = canChatBooking(b, user) && user?.role !== 'admin';
  const showAddress = canSeeExactAddress(b, user);
  const googleUrl = showAddress ? googleDirectionsUrl(b) : '';
  if (!showChat && !showAddress) return null;
  return (
    <div className="booking-action-bar" aria-label="Snabbval för bokningen">
      {showChat && (
        <button type="button" className="btn" onClick={() => (onChat || onOpenChat)?.(b)}>
          <Icon name="message" size={19} /> Skriv meddelande
        </button>
      )}
      {showChat && (
        <button type="button" className="btn soft" onClick={() => onCall?.(b)}>
          <Icon name="phone" size={19} /> Ring i appen
        </button>
      )}
      {!hideMaps && showAddress && googleUrl && (
        <a className="btn" href={googleUrl} target="_blank" rel="noreferrer">
          <Icon name="pin" size={19} /> Öppna i Google Maps
        </a>
      )}
      {!hideMaps && showAddress && (onNavigate || onOpenNav) && user?.role !== 'customer' && (
        <button type="button" className="btn ghost" onClick={() => (onNavigate || onOpenNav)?.(b)}>
          <Icon name="pin" size={19} /> Karta i Dclean
        </button>
      )}
    </div>
  );
}

function ConversationList({ bookings, user, onOpenChat }) {
  const conversations = (bookings || []).filter(b => canChatBooking(b, user));
  if (!conversations.length) {
    return <Empty icon="message" title="Inga meddelanden ännu"
      text="När en bokning är accepterad kan du skriva och ringa här i appen. Privata nummer visas aldrig." />;
  }
  return (
    <div className="conversation-list">
      {conversations.map(b => {
        const other = user?.role === 'worker' ? b.customer_name : b.worker_name;
        return (
          <button key={b.id} type="button" className="conversation-row" onClick={() => onOpenChat(b)}>
            <Avatar name={other || 'Dclean'} size="sm"
              photoUrl={user?.role === 'customer' ? b.worker_photo_url : ''} />
            <span className="conversation-text">
              <strong>{other || 'Motparten'}</strong>
              <small>{b.service_name || 'Städning'} · {fmtDate(b.date)} kl {b.time}</small>
            </span>
            {b.chat_unread > 0 && <span className="menu-badge">{b.chat_unread}</span>}
            <Icon name="chevronRight" size={20} />
          </button>
        );
      })}
    </div>
  );
}

function SettingsPage({ lang, changeLang, onHelp, onLogout, onSupport, showToast }) {
  const [showPassword, setShowPassword] = useState(false);
  return (
    <div className="card app-page-card">
      <h3>Språk</h3>
      <div className="segmented" role="group" aria-label="Språk / Language">
        <button type="button" className={lang === 'sv' ? 'active' : ''} onClick={() => changeLang('sv')}>Svenska</button>
        <button type="button" className={lang === 'en' ? 'active' : ''} onClick={() => changeLang('en')}>English</button>
      </div>
      {onSupport && (
        <button type="button" className="btn block" style={{ marginTop: 18 }} onClick={onSupport}>
          <Icon name="sparkles" size={18} /> AI-assistent & support
        </button>
      )}
      <button type="button" className="btn soft block" style={{ marginTop: 12 }} onClick={onHelp}>
        <Icon name="info" size={18} /> Hjälp – så fungerar Dclean
      </button>
      <button type="button" className="btn ghost block" style={{ marginTop: 12 }}
        onClick={() => setShowPassword(v => !v)}>
        <Icon name="key" size={18} /> {showPassword ? 'Dölj byt lösenord' : 'Byt lösenord'}
      </button>
      {showPassword && (
        <div style={{ marginTop: 14 }}>
          <ChangePasswordForm showToast={showToast} onDone={() => setShowPassword(false)} />
        </div>
      )}
      <button type="button" className="btn ghost block" style={{ marginTop: 12 }} onClick={onLogout}>
        <Icon name="logout" size={18} /> Logga ut
      </button>
    </div>
  );
}

function RatingLine({ w }) {
  if (!w?.rating_count) return <span className="rating-line"><Icon name="star" size={15} /> Ny städare</span>;
  return (
    <span className="rating-line">
      <span className="star"><Icon name="star" size={15} filled /></span> {Number(w.rating_avg || 0).toFixed(1).replace('.', ',')}
      <span className="muted"> ({w.rating_count} {w.rating_count === 1 ? 'recension' : 'recensioner'})</span>
    </span>
  );
}

function LevelBadge({ level, showNext = false }) {
  if (!level) return null;
  return (
    <span className={'level-badge level-' + level.key} title={
      level.next_level ? `Nästa nivå ${cleanUiText(level.next_level.label || level.next_level.name)}: ${level.next_level.text}` : 'Högsta nivån'}>
      <Icon name="award" size={14} /> {level.name}
      {showNext && level.next_level && <span className="level-next"> · nästa {level.next_level.name}: {level.next_level.text}</span>}
    </span>
  );
}

function VisibilityExplain({ visibility, compact = false }) {
  if (!visibility) return null;
  const factors = Array.isArray(visibility.factors) ? visibility.factors : [];
  return (
    <div className="visibility-box">
      <div className="visibility-head">
        <div>
          <strong>Synlighet i Rekommenderade</strong>
          <p className="muted small-text">{visibility.explanation}</p>
        </div>
        <div className="visibility-score">{visibility.score}<span>/100</span></div>
      </div>
      <div className="visibility-bar" aria-hidden="true">
        <span style={{ width: `${Math.max(0, Math.min(100, visibility.score || 0))}%` }} />
      </div>
      {visibility.is_new && <p className="muted small-text">Ny arbetare: introduktionspoäng och daglig rotation hjälper dig få första jobben.</p>}
      {!compact && factors.length > 0 && (
        <div className="visibility-factors">
          {factors.map(f => (
            <div className="visibility-factor" key={f.key}>
              <span><strong>{f.label}</strong><small className="muted">{f.detail}</small></span>
              <strong>{f.points}/{f.max}</strong>
            </div>
          ))}
        </div>
      )}
      <p className="muted small-text">Tips: bra feedback, slutförda jobb, snabb accept, pålitlighet och att vara tillgänglig höjer poängen. Avståndet räknas per kund.</p>
    </div>
  );
}

/* Månadslön den 27:e: lönespecifikationer på egna enkla sidor. */
const PAYSLIP_STATUS_LABEL = {
  pending: 'Samlas till lönedagen', ready: 'Lönespec klar', paid: 'Utbetald',
};
const periodLabel = (period) => period
  ? new Date(period + '-02T12:00:00').toLocaleDateString(locale(), { month: 'long', year: 'numeric' })
  : '–';

function PayslipsPage({ onOpen }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    api('/api/worker/payslips').then(setData).catch(() => setData({ payslips: [] }));
  }, []);
  if (!data) return <p className="muted">Hämtar lönespecifikationer…</p>;
  const slips = (data.payslips || []).filter(p => (p.totals?.jobs || p.jobs || 0) > 0
    || p.period === data.current_period);
  return (
    <>
      <div className="info-box">
        <strong>Lön den 27:e varje månad.</strong> Brytdatum den 20:e: uppdrag som släppts
        till saldot senast den 20:e betalas den 27:e samma månad, efter den 20:e den 27:e
        nästa månad. Är 27:e helg eller bankhelgdag betalas lönen vardagen före.
        Nästa lönedag: <strong>{fmtDate(data.next_payday)}</strong>.
      </div>
      {slips.length === 0
        ? <Empty icon="wallet" title="Inga lönespecifikationer ännu"
            text="När ditt första uppdrag släppts till saldot dyker lönespecifikationen upp här." />
        : slips.map(p => {
          const t = p.totals || p;
          return (
            <button type="button" key={p.period} className="card list-card payslip-row"
              onClick={() => onOpen(p.period)}>
              <span>
                <strong>{periodLabel(p.period)}</strong>
                <small className="muted">Lönedag {fmtDate(p.pay_date)} · {t.jobs || 0} uppdrag</small>
              </span>
              <span className="payslip-row-amount">
                <strong>{kr(t.estimated_net)}</strong>
                <small className="muted">efter skatt</small>
                <span className={'badge ' + p.status}>{PAYSLIP_STATUS_LABEL[p.status] || p.status}</span>
              </span>
            </button>
          );
        })}
    </>
  );
}

function PayslipDetailPage({ period, user }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    api(`/api/worker/payslips/${period}`).then(setData).catch(() => {});
  }, [period]);
  if (!data?.payslip) return <p className="muted">Hämtar lönespecifikation…</p>;
  const p = data.payslip;
  const t = p.totals || {};
  const entries = p.entries || [];
  return (
    <div className="payslip-print">
      <div className="card payslip-head">
        <div>
          <strong>Lönespecifikation {periodLabel(p.period)}</strong>
          <div className="muted small-text">{user?.name}{user?.worker_code ? ` · ${user.worker_code}` : ''}</div>
          <div className="muted small-text">
            Löneperiod {fmtDate(p.period_start)} – {fmtDate(p.cutoff_date)} (brytdatum 20:e)
          </div>
          <div className="muted small-text">
            Lönedag {fmtDate(p.pay_date)}{p.pay_date_adjusted ? ' (27:e är helg/bankhelgdag)' : ''}
          </div>
        </div>
        <span className={'badge ' + p.status}>{PAYSLIP_STATUS_LABEL[p.status] || p.status}</span>
      </div>
      <div className="worker-gross">
        <span>Du får efter skatt</span>
        <strong>{kr(t.estimated_net)}</strong>
      </div>
      <div className="card">
        <div className="breakdown-rows">
          <div className="price-row"><span>Uppdrag</span><span>{t.jobs || 0}</span></div>
          <div className="price-row total"><span>Din del före skatt</span><span>{kr(t.worker_total_gross)}</span></div>
          <div className="price-row"><span>Serviceavgift för månaden (redan dragen)</span><span>{kr(t.service_fee)}</span></div>
          <div className="price-row"><span>Skatt ({p.estimated_tax_pct ?? 32} %)</span><span>-{kr(t.estimated_tax)}</span></div>
          <div className="price-row total"><span>Du får efter skatt</span><span>{kr(t.estimated_net)}</span></div>
          {t.awaiting_jobs > 0 && (
            <div className="price-row"><span>Väntar 48h/reklamation (ej med i lönen än)</span>
              <span>{t.awaiting_jobs} uppdrag · {kr(t.awaiting_amount)}</span></div>
          )}
        </div>
      </div>
      <h3 className="page-section-title">Uppdrag i perioden</h3>
      {entries.length === 0
        ? <p className="muted">Inga uppdrag i den här löneperioden ännu.</p>
        : (
          <div className="table-wrap"><table className="payslip-table">
            <thead><tr>
              <th>Datum</th><th>Uppdrag</th><th>Du får efter skatt</th><th>Status</th>
            </tr></thead>
            <tbody>
              {entries.map(e => (
                <tr key={`${e.booking_id}-${e.period}`}>
                  <td>{fmtDate(e.date)}{e.time ? ` kl ${e.time}` : ''}</td>
                  <td>{e.service_name} · {e.customer_name} · #{e.booking_id}</td>
                  <td><strong>{kr(e.breakdown.estimated_net)}</strong></td>
                  <td><span className={'badge ' + e.status}>
                    {e.status === 'paid' ? 'Utbetald'
                      : e.status === 'pending' ? 'Med i lönen'
                      : paymentStatusLabel(e.status)}</span></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      <button type="button" className="btn block no-print" onClick={() => window.print()}>
        Skriv ut / spara som PDF
      </button>
    </div>
  );
}

/* Admin: lönekörning den 27:e per månad. */
function AdminPayroll({ showToast }) {
  const [period, setPeriod] = useState(() => monthKey(new Date()));
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = (p = period) => api(`/api/admin/payroll?period=${p}`)
    .then(d => setData(adminObject(d))).catch(e => showToast(e.message));
  useEffect(() => { load(period); }, [period]); // eslint-disable-line
  const processDue = async () => {
    setBusy(true);
    try {
      const d = await api('/api/admin/payroll/process-due', { method: 'POST', body: {} });
      showToast(d.paid_total > 0
        ? `Lönen körd: ${kr(d.paid_total)} utbetalt (testläge).`
        : 'Ingen förfallen lön att köra just nu.');
      load();
    } catch (e) { showToast(e.message); } finally { setBusy(false); }
  };
  const markPaid = async (w) => {
    setBusy(true);
    try {
      const d = await api(`/api/admin/payroll/${period}/workers/${w.worker_id}/mark-paid`,
        { method: 'POST', body: {} });
      showToast(`${kr(d.amount)} markerat utbetalt till ${w.worker_name} (testläge).`);
      load();
    } catch (e) { showToast(e.message); } finally { setBusy(false); }
  };
  const downloadCsv = async () => {
    try {
      const res = await fetch(`/api/admin/payroll/${period}/export.csv`,
        { headers: { Authorization: 'Bearer ' + getToken() } });
      if (!res.ok) throw new Error('CSV-exporten misslyckades');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `dclean-lon-${period}.csv`; a.click();
      URL.revokeObjectURL(url);
    } catch (e) { showToast(e.message); }
  };
  const t = adminObject(data?.totals);
  const payrollWorkers = adminRows(data?.workers);
  return (
    <>
      <p className="muted">Lön betalas den <strong>27:e</strong> (vardagen före om 27:e är
        helg/bankhelgdag). Brytdatum den 20:e: släppt senast 20:e ingår i månadens lön,
        efter 20:e i nästa månads. Skatt 32 % dras automatiskt.
        Utbetalning körs i testläge.</p>
      <div className="card payroll-admin-controls">
        <label>Löneperiod
          <input type="month" value={period} onChange={e => setPeriod(e.target.value)} />
        </label>
        {data && (
          <span className="muted">
            {fmtDate(data.period_start)} – {fmtDate(data.cutoff_date)} · lönedag{' '}
            <strong>{fmtDate(data.pay_date)}</strong>
            {data.pay_date_adjusted ? ' (27:e helg/bankhelgdag)' : ''}
            {data.due ? ' · förfallen' : ' · inte förfallen än'}
          </span>
        )}
        <span className="payroll-admin-actions">
          <button type="button" className="btn" disabled={busy} onClick={processDue}>
            Kör förfallen lön
          </button>
          <button type="button" className="btn ghost" onClick={downloadCsv}>
            Exportera CSV
          </button>
        </span>
      </div>
      {!data ? <p className="muted">Hämtar lönekörning…</p> : (
        <>
          <div className="stats">
            <div className="stat"><div className="num">{payrollWorkers.length}</div><div className="muted">Arbetare</div></div>
            <div className="stat"><div className="num">{t.jobs || 0}</div><div className="muted">Uppdrag</div></div>
            <div className="stat highlight"><div className="num">{kr(t.worker_total_gross)}</div><div className="muted">Brutto att betala</div></div>
            <div className="stat"><div className="num">{kr(t.service_fee)}</div><div className="muted">Serviceavgifter</div></div>
            <div className="stat"><div className="num">{kr(t.estimated_tax)}</div><div className="muted">Skatt</div></div>
            <div className="stat"><div className="num">{kr(t.paid_amount)}</div><div className="muted">Utbetalt</div></div>
            <div className="stat"><div className="num">{kr(t.pending_amount)}</div><div className="muted">Väntar lönedagen</div></div>
          </div>
          {payrollWorkers.length === 0
            ? <Empty icon="wallet" title="Ingen lön den här perioden"
                text="När uppdrag släppts till saldo före brytdatumet dyker arbetarna upp här." />
            : (
              <div className="table-wrap"><table>
                <thead><tr>
                  <th>Arbetare</th><th>Uppdrag</th><th>Kunder betalade</th>
                  <th>Serviceavgift</th><th>Brutto</th><th>Skatt</th>
                  <th>Kvar*</th><th>Konto</th><th>Status</th><th>Åtgärd</th>
                </tr></thead>
                <tbody>
                  {payrollWorkers.map((w, wi) => (
                    <tr key={w.worker_id ?? wi}>
                      <td><strong>{w.worker_name}</strong>
                        {w.worker_code ? <><br /><small className="muted">{w.worker_code}</small></> : null}</td>
                      <td>{adminObject(w.totals).jobs}</td>
                      <td>{kr(adminObject(w.totals).customer_paid)}</td>
                      <td>{kr(adminObject(w.totals).service_fee)}</td>
                      <td><strong>{kr(adminObject(w.totals).worker_total_gross)}</strong></td>
                      <td>{kr(adminObject(w.totals).estimated_tax)}</td>
                      <td>{kr(adminObject(w.totals).estimated_net)}</td>
                      <td>{w.bank_masked || w.swish_masked || <span className="muted">Saknas</span>}</td>
                      <td><span className={'badge ' + w.status}>
                        {PAYSLIP_STATUS_LABEL[w.status] || w.status}</span></td>
                      <td>{w.status !== 'paid' && adminObject(w.totals).pending_amount > 0
                        ? <button type="button" className="btn small" disabled={busy}
                            onClick={() => markPaid(w)}>Markera betald</button>
                        : <span className="muted">{w.status === 'paid' ? 'Klar' : '–'}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            )}
        </>
      )}
    </>
  );
}

function PaymentBreakdownCard({ item, upcoming = false }) {
  const b = item?.breakdown;
  if (!b) return null;
  const status = item.payout_status || item.status;
  return (
    <div className="card payment-card">
      <div className="payment-card-head">
        <div>
          <strong>{item.service_name || 'Städning'}</strong>
          <div className="muted small-text">{fmtDate(item.date)}{item.time ? ` kl ${item.time}` : ''}
            {item.customer_name ? ` · ${item.customer_name}` : ''} · #{item.id}</div>
        </div>
        {status && <span className={'badge ' + status}>{paymentStatusLabel(status)}</span>}
      </div>
      <div className="worker-gross">
        <span>{upcoming ? 'Kommande arvode efter skatt' : 'Du får efter skatt'}</span>
        <strong>{kr(b.estimated_net)}</strong>
      </div>
      <div className="breakdown-rows">
        <div className="price-row total"><span>Din del före skatt</span><span>{kr(b.worker_total_gross)}</span></div>
        <div className="price-row"><span>Serviceavgift</span><span>Redan dragen</span></div>
        <div className="price-row"><span>Skatt ({b.estimated_tax_pct} %)</span><span>-{kr(b.estimated_tax)}</span></div>
        <div className="price-row total"><span>Du får efter skatt</span><span>{kr(b.estimated_net)}</span></div>
      </div>
      <p className="muted small-text">        {item.auto_payout_date && status === 'awaiting_confirmation'
          ? ` Släpps till saldot efter 48h och betalas med lönen ${fmtDate(item.auto_payout_date)} om kunden inte reklamerar.` : ''}
        {(item.pay_date || item.payout_date) && status !== 'awaiting_confirmation'
          ? ` Lönedag ${fmtDate(item.pay_date || item.payout_date)}.` : ''}</p>
    </div>
  );
}

function Heart({ active, onClick }) {
  return (
    <button type="button" className={'heart' + (active ? ' on' : '')} aria-label={active ? 'Ta bort favorit' : 'Spara som favorit'}
      title={active ? 'Ta bort favorit' : 'Spara som favorit'}
      onClick={(e) => { e.stopPropagation(); onClick(); }}>
      <Icon name="heart" size={19} filled={!!active} />
    </button>
  );
}

/** Toggle favorit; returnerar nytt läge eller kastar. */
async function toggleFavoriteApi(workerId) {
  const d = await api(`/api/favorites/${workerId}`, { method: 'POST' });
  return !!d.is_favorite;
}

/* Arbetarkalender: veckoschema som standard, datum kan öppnas/blockeras.
   Samma vy används av arbetaren (redigerbar), kunden (välj ledig dag)
   och admin (kontroll). Klassiska SVG-ikoner, inga emoji. */
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const WEEKDAY_NAMES = { 0: 'Söndag', 1: 'Måndag', 2: 'Tisdag', 3: 'Onsdag', 4: 'Torsdag', 5: 'Fredag', 6: 'Lördag' };
const dateKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/* Bokningar följer alltid svensk tid (Europe/Stockholm), även om
   mobilen står på en annan tidszon. Idag = bara framtida tider. */
const stockholmNow = () => {
  const parts = {};
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric',
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).forEach(x => { parts[x.type] = x.value; });
  return { date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute) };
};
const todayKey = () => stockholmNow().date;
const isPastSlot = (date, time) => {
  if (!date || !time) return false;
  const now = stockholmNow();
  if (date !== now.date) return date < now.date;
  const [h, m] = String(time).split(':').map(Number);
  return (h * 60 + m) <= now.minutes;
};
const nextFutureTime = () => {
  const now = stockholmNow();
  const mins = Math.min(23 * 60 + 30, Math.ceil((now.minutes + 31) / 30) * 30);
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
};
const parseDateKey = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
const addDaysKey = (s, n) => { const d = parseDateKey(s); d.setDate(d.getDate() + n); return dateKey(d); };
const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const monthLabel = (d) => d.toLocaleDateString(locale(), { month: 'long', year: 'numeric' });
const dayLabel = (s) => parseDateKey(s).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
const defaultWeeklySchedule = () => Object.fromEntries([0, 1, 2, 3, 4, 5, 6]
  .map(d => [String(d), { enabled: true, start: '08:00', end: '18:00' }]));

function AvailabilityCalendar({ calendar, selectedDate, onSelectDate, editable = false,
  rangeStart, rangeEnd, onDayPress, compact = false }) {
  const today = todayKey();
  const [month, setMonth] = useState(() => {
    const base = selectedDate || calendar?.from || today;
    const d = parseDateKey(base); return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  useEffect(() => {
    if (!selectedDate) return;
    const d = parseDateKey(selectedDate);
    if (monthKey(d) !== monthKey(month)) setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
    // Byt bara månad när vald dag ändras utifrån.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate]);
  const byDate = new Map((calendar?.days || []).map(d => [d.date, d]));
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7; // måndag först
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < offset; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(dateKey(new Date(month.getFullYear(), month.getMonth(), d)));
  const move = (n) => setMonth(m => new Date(m.getFullYear(), m.getMonth() + n, 1));
  return (
    <div className={'availability-calendar' + (compact ? ' compact' : '')}>
      <div className="calendar-head">
        <button type="button" className="btn ghost small icon-btn" aria-label="Föregående månad"
          disabled={monthKey(month) <= today.slice(0, 7)} onClick={() => move(-1)}>
          <Icon name="chevronLeft" size={18} />
        </button>
        <strong>{monthLabel(month)}</strong>
        <button type="button" className="btn ghost small icon-btn" aria-label="Nästa månad" onClick={() => move(1)}>
          <Icon name="chevronRight" size={18} />
        </button>
      </div>
      <div className="calendar-weekdays" aria-hidden="true">
        {['Mån', 'Tis', 'Ons', 'Tor', 'Fre', 'Lör', 'Sön'].map(d => <span key={d}>{d}</span>)}
      </div>
      <div className="calendar-grid">
        {cells.map((date, i) => {
          if (!date) return <span className="calendar-cell empty" key={'e' + i} />;
          const info = byDate.get(date) || { date, status: date < today ? 'past' : 'available', bookings: [] };
          const inRange = rangeStart && rangeEnd && date >= rangeStart && date <= rangeEnd;
          const selected = date === selectedDate || date === rangeStart || date === rangeEnd;
          const blocked = info.status === 'blocked';
          const booked = info.status === 'booked';
          const disabled = info.is_past || info.is_past_time || date < today || (!editable && blocked);
          const title = `${dayLabel(date)}: ${booked ? 'bokad ' + (info.bookings || []).map(b => b.time).join(', ')
            : blocked ? 'blockerad' : info.window_start ? `ledig ${info.window_start}-${info.window_end}` : info.status}`;
          return (
            <button type="button" key={date} title={title} aria-label={title} disabled={disabled}
              className={'calendar-cell status-' + info.status + (date === today ? ' today' : '') +
                (selected ? ' selected' : '') + (inRange ? ' in-range' : '')}
              onClick={() => (onDayPress ? onDayPress(date, info) : onSelectDate?.(date, info))}>
              <span className="calendar-daynum">{Number(date.slice(8))}</span>
              {booked && <span className="calendar-mark"><Icon name="briefcase" size={12} /></span>}
              {blocked && date >= today && <span className="calendar-mark"><Icon name="x" size={12} /></span>}
              {info.status === 'available' && <span className="calendar-dot" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      <div className="calendar-legend">
        <span><i className="legend-dot available" /> Ledig</span>
        <span><i className="legend-dot blocked" /> Blockerad</span>
        <span><i className="legend-dot booked" /> Bokad</span>
        <span><i className="legend-dot today" /> Idag</span>
      </div>
      {!calendar?.master_available && calendar && (
        <p className="muted small-text">Huvudströmbrytaren är avstängd: arbetaren tar inga nya uppdrag förrän den slås på igen.</p>
      )}
    </div>
  );
}



/* Bokade timmar: kommande uppdrag/timmar och beräknat arvode per
   dag/vecka/månad. Arvodet kommer in i saldot först när uppdraget
   är klart och betalningen har släppts. */
const formatBookedHours = (hours) => {
  const n = Number(hours) || 0;
  return `${n.toLocaleString(locale(), { maximumFractionDigits: 2 })} tim`;
};
function BookedHoursSummary({ summary, title = 'Bokade timmar' }) {
  if (!summary) return null;
  const periods = [
    ['day', 'Idag'],
    ['week', 'Denna vecka'],
    ['month', 'Denna månad'],
  ];
  return (
    <section className="booked-hours-summary" aria-label={translateText(title)}>
      <div className="booked-hours-head">
        <h3>{title}</h3>
        <span>{translateText('Arvodet kommer in i saldot först när uppdraget är klart och släppt.')}</span>
      </div>
      <div className="booked-hours-grid">
        {periods.map(([key, label]) => {
          const item = summary[key] || {};
          return (
            <article className="card booked-hours-card" key={key}>
              <div className="booked-hours-card-head">
                <strong>{label}</strong>
                <span>{item.jobs || 0} {translateText('uppdrag')} · {formatBookedHours(item.hours)}</span>
              </div>
              <div className="booked-hours-rows">
                <div>
                  <span>{translateText('Kommande')}</span>
                  <strong>{item.booked_jobs || 0} {translateText('uppdrag')} · {formatBookedHours(item.booked_hours)}</strong>
                </div>
                <div>
                  <span>{translateText('Beräknat arvode kommande')}</span>
                  <strong>{kr(item.estimated_fee_upcoming || 0)}</strong>
                </div>
                <div>
                  <span>{translateText('Klart')}</span>
                  <strong>{item.completed_jobs || 0} {translateText('uppdrag')} · {formatBookedHours(item.completed_hours)}</strong>
                </div>
                <div>
                  <span>{translateText('Arvode i saldo')}</span>
                  <strong>{kr(item.balance_fee || 0)}</strong>
                </div>
                {item.pending_release_fee > 0 && (
                  <div>
                    <span>{translateText('Klart, väntar släppning')}</span>
                    <strong>{kr(item.pending_release_fee)}</strong>
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

/* Schema: dag/vecka/månad med uppdrag, lediga luckor (restidsbuffert
   inräknad) och inkomst. Tryck på uppdrag öppnar stegflödet. */
function WorkerSchedulePage({ showToast, onOpenJob, onOpenCalendar }) {
  const [view, setView] = useState('week');
  const [date, setDate] = useState(() => todayKey());
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = () => {
    api(`/api/worker/schedule?view=${view}&date=${date}`)
      .then(d => { setData(d); setError(''); })
      .catch(err => setError(err.message));
  };
  useEffect(() => { load(); }, [view, date]); // eslint-disable-line
  const move = (dir) => {
    if (view === 'day') setDate(d => addDaysKey(d, dir));
    else if (view === 'week') setDate(d => addDaysKey(d, dir * 7));
    else {
      const d = parseDateKey(date);
      d.setMonth(d.getMonth() + dir);
      setDate(dateKey(d));
    }
  };
  const title = !data ? 'Mitt schema'
    : view === 'day' ? dayLabel(data.from)
    : view === 'month' ? monthLabel(parseDateKey(data.from))
    : `${fmtDate(data.from)} – ${fmtDate(data.to)}`;
  return (
    <div className="worker-schedule">
      <div className="segmented schedule-view-switch" role="group" aria-label="Schemavy">
        {[['day', 'Dag'], ['week', 'Vecka'], ['month', 'Månad']].map(([key, label]) => (
          <button key={key} type="button" className={view === key ? 'active' : ''}
            onClick={() => setView(key)}>{label}</button>
        ))}
      </div>
      <div className="calendar-head schedule-head">
        <button type="button" className="btn ghost small icon-btn" aria-label="Föregående" onClick={() => move(-1)}>
          <Icon name="chevronLeft" size={18} />
        </button>
        <strong>{title}</strong>
        <button type="button" className="btn ghost small" onClick={() => setDate(todayKey())}>Idag</button>
        <button type="button" className="btn ghost small icon-btn" aria-label="Nästa" onClick={() => move(1)}>
          <Icon name="chevronRight" size={18} />
        </button>
      </div>
      {error && <div className="alert error">{error}</div>}
      {!data && !error && <div className="card">Laddar schema…</div>}
      {data && (<>
        <BookedHoursSummary summary={data.booked_hours_summary} />
        <p className="muted small-text">
          Restiden beräknas mellan adresserna plus {data.travel_buffer_minutes} min buffert.
          Du kan fylla dagen och veckan – överlapp stoppas alltid, och vid tight
          övergång visar restidskortet gult och du väljer ”Jag hinner – acceptera” eller ”För tight – skicka vidare”.
        </p>
        {view === 'month' && data.weeks?.length > 0 && (
          <div className="card">
            <h3>Timmar och beräknat arvode per vecka</h3>
            {data.weeks.map(w => (
              <div className="price-row" key={w.from}>
                <span>{fmtDate(w.from)} – {fmtDate(w.to)} · {w.job_count} uppdrag
                  {' · '}{formatBookedHours(w.hours)}
                  {w.booked_jobs ? ` · ${translateText('Kommande')} ${formatBookedHours(w.booked_hours)}` : ''}
                  {w.completed_jobs ? ` · ${translateText('Klart')} ${formatBookedHours(w.completed_hours)}` : ''}</span>
                <strong>{kr(w.estimated_fee_upcoming || 0)}</strong>
              </div>
            ))}
          </div>
        )}
        <div className="schedule-days">
          {data.days.filter(d => view !== 'month' || d.job_count > 0 || d.is_today).map(day => (
            <section className={'card schedule-day' + (day.is_today ? ' today' : '')} key={day.date}>
              <div className="schedule-day-head">
                <strong>{dayLabel(day.date)}{day.is_today ? ' · Idag' : ''}</strong>
                <span className="muted">{day.window_start ? `${day.window_start}–${day.window_end}` : 'Ledig dag'}
                  {day.job_count ? ` · ${day.job_count} uppdrag · ${formatBookedHours((day.booked_minutes + day.completed_minutes) / 60)}` : ''}
                  {day.booked_jobs ? ` · ${translateText('Kommande')} ${formatBookedHours(day.booked_hours)} · ${kr(day.estimated_fee_upcoming)}` : ''}
                  {day.completed_jobs ? ` · ${translateText('Klart')} ${formatBookedHours(day.completed_hours)}` : ''}</span>
              </div>
              {day.jobs.length === 0 && <p className="muted">Inga uppdrag.</p>}
              {day.jobs.map(job => (
                <button type="button" className="schedule-job" key={job.id}
                  onClick={() => onOpenJob?.(job)}>
                  <span className="schedule-job-time">
                    <strong>{job.time}–{job.end_time}</strong>
                    <small>{job.travel_plan?.tight ? 'tight restid' : `restid ca ${job.travel_plan?.total_travel_minutes ?? '?'} min`}</small>
                  </span>
                  <span className="schedule-job-main">
                    <strong>{job.service_name}</strong>
                    <small>{job.customer_name}{job.exact_address ? ` · ${job.exact_address}` : job.city ? ` · ${job.city}` : ''} · {job.hours} tim
                      {job.job_flow ? ` · Steg ${job.job_flow.current_step} av 8` : ''}</small>
                  </span>
                  <span className="schedule-job-pay"><strong>{kr(job.worker_amount)}</strong>
                    <small>{['completed', 'reviewed'].includes(job.status)
                      ? 'Gjort av dig' : STATUS_LABEL[job.status] || job.status}</small></span>
                </button>
              ))}
              {day.gaps?.filter(g => g.minutes >= 60).length > 0 && (
                <p className="muted small-text schedule-gaps">
                  Lediga luckor: {day.gaps.filter(g => g.minutes >= 60)
                    .map(g => `${g.start}–${g.end}`).join(' · ')}
                </p>
              )}
            </section>
          ))}
        </div>
        {onOpenCalendar && (
          <button type="button" className="btn soft block" onClick={onOpenCalendar}>
            <Icon name="calendar" size={18} /> Ändra arbetsdagar och blockerade dagar
          </button>
        )}
      </>)}
    </div>
  );
}

/* Skip av accepterat uppdrag med tydliga tidsramar. */
function SkipJobBox({ b, user, reload, showToast, onDone }) {
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const isAdmin = user?.role === 'admin';
  if (!b || b.status !== 'accepted' || !b.worker_id) return null;
  if (!isAdmin && b.worker_id !== user?.id) return null;
  const skip = b.skip || {};
  const doSkip = async (sick = false) => {
    setBusy(true);
    try {
      const d = await api(isAdmin ? `/api/admin/bookings/${b.id}/release` : `/api/bookings/${b.id}/skip`,
        { method: 'POST', body: { reason: sick ? (reason || 'Sjuk') : reason, sick } });
      showToast(d.sick
        ? 'Krya på dig! Ersättare söks automatiskt och admin är varnad.'
        : d.warning
        ? 'Uppdraget skippades med varning – pålitlighetspoäng registrerad. Ersättare söks automatiskt.'
        : 'Uppdraget har öppnats för andra arbetare. Kunden och admin är notifierade.');
      setConfirming(false);
      onDone?.(d);
      reload?.();
    } catch (err) { showToast(err.message); }
    setBusy(false);
  };
  return (
    <div className={'card skip-box' + (skip.window === 'late' ? ' warn' : '')}>
      <h3>{isAdmin ? 'Släpp / omfördela uppdrag' : 'Kan du inte arbeta den här tiden?'}</h3>
      <p className="muted">{isAdmin
        ? 'Admin kan alltid släppa uppdraget. Det skickas då som erbjudande till andra närliggande arbetare och kunden notifieras.'
        : skip.label}</p>
      {!isAdmin && skip.window === 'admin_only' ? (<>
        <p className="muted small-text">Mindre än 2 timmar till start. Är du sjuk hittar vi ersättare automatiskt och varnar admin. Annars kontakta admin, eller SOS vid akut fara.</p>
        <button type="button" className="btn danger" disabled={busy} onClick={() => doSkip(true)}>
          Jag är sjuk – hitta ersättare
        </button>
      </>) : !confirming ? (
        <button type="button" className="btn ghost" onClick={() => setConfirming(true)}>
          {isAdmin ? 'Släpp uppdraget till andra arbetare'
            : skip.window === 'late' ? 'Skippa uppdraget (med varning)' : 'Skippa uppdraget gratis'}
        </button>
      ) : (<>
        <label>Anledning (valfritt)</label>
        <input value={reason} onChange={e => setReason(e.target.value)}
          placeholder="T.ex. sjuk, familjeskäl, annat arbete" maxLength={300} />
        <p className="muted small-text">
          {skip.window === 'late' && !isAdmin
            ? 'Det är mindre än 24 timmar till start: skip ger varning och pålitlighetspoäng som påverkar din synlighet.'
            : 'Uppdraget öppnas direkt för andra närliggande arbetare. Kunden behåller samma tid och pris.'}
        </p>
        <div className="row-actions">
          <button type="button" className="btn danger" disabled={busy} onClick={() => doSkip(false)}>
            Ja, skippa uppdraget
          </button>
          {!isAdmin && (
            <button type="button" className="btn ghost" disabled={busy} onClick={() => doSkip(true)}>
              Jag är sjuk
            </button>)}
          <button type="button" className="btn ghost" disabled={busy}
            onClick={() => setConfirming(false)}>Avbryt</button>
        </div>
      </>)}
    </div>
  );
}

/* Admin: erbjudanden, skip och e-postkö. */
function AdminScheduling({ showToast }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = () => api('/api/admin/scheduling')
    .then(d => { setData(d); setError(''); })
    .catch(err => setError(err.message));
  useEffect(() => { load(); }, []); // eslint-disable-line
  if (error) return <div className="alert error">{error}</div>;
  if (!data) return <p className="muted">Hämtar schemaläggning…</p>;
  const offerLabel = { sent: 'Skickat', seen: 'Läst (reserverar inget)', accepted: 'Accepterat',
    taken: 'Taget av annan', expired: 'Utgånget', withdrawn: 'Tillbakadraget/nej', declined: 'Nej/skippat' };
  const skipLabel = { free: 'Gratis (>24h)', late: 'Sen skip (varning)', admin: 'Admin släppte' };
  const config = adminObject(data.config);
  const counts = adminObject(data.counts);
  const offerCounts = adminObject(counts.offers);
  const skipCounts = adminObject(counts.skips);
  const emailCounts = adminObject(counts.email);
  const offers = adminRows(data.offers);
  const skips = adminRows(data.skips);
  const emailOutbox = adminRows(data.email_outbox);
  return (
    <>
      <p className="muted">
        Restid beräknas per adress + {config.travel_buffer_minutes ?? 30} min buffert ·
        tight kräver ”Jag hinner – acceptera” ·
        erbjudanderadie {config.quick_offer_radius_km ?? '–'} km ·
        erbjudande gäller {config.quick_offer_ttl_minutes ?? '–'} min ·
        skip gratis &gt;24h, varning 24–2h, &lt;2h bara admin/SOS.
      </p>
      <div className="stats">
        <div className="stat"><div className="num">{(offerCounts.sent || 0) + (offerCounts.seen || 0)}</div><div className="muted">Erbjudanden väntar svar</div></div>
        <div className="stat"><div className="num">{offerCounts.accepted || 0}</div><div className="muted">Accepterade erbjudanden</div></div>
        <div className="stat"><div className="num">{offerCounts.taken || 0}</div><div className="muted">Tagna av annan arbetare</div></div>
        <div className="stat"><div className="num">{skipCounts.late || 0}</div><div className="muted">Sena skip (varning)</div></div>
        <div className="stat"><div className="num">{(emailCounts.sent || 0) + (emailCounts.test || 0)}</div><div className="muted">E-post skickad/testloggad</div></div>
        <div className="stat"><div className="num">{emailCounts.failed || 0}</div><div className="muted">E-post misslyckades</div></div>
      </div>
      <div className="row-actions" style={{ marginBottom: 14 }}>
        <button type="button" className="btn small soft" onClick={async () => {
          try {
            const d = await api('/api/admin/email-outbox/process', { method: 'POST', body: {} });
            showToast(`E-postkö bearbetad: ${d.sent} skickade, ${d.test} test, ${d.failed} fel`);
            load();
          } catch (err) { showToast(err.message); }
        }}>Bearbeta e-postkö</button>
        <button type="button" className="btn small ghost" onClick={load}>Uppdatera</button>
      </div>
      <h3 className="page-section-title">Erbjudanden (snabbokning)</h3>
      {offers.length === 0
        ? <Empty icon="briefcase" title="Inga erbjudanden ännu" text="Snabbokningar skickas här till närliggande lediga arbetare." />
        : (
          <div className="table-wrap"><table>
            <thead><tr><th>Bokning</th><th>Arbetare</th><th>Tid</th><th>Adress</th><th>Avstånd/prioritet</th><th>Arbetaren får</th><th>Status</th><th>E-post</th></tr></thead>
            <tbody>
              {offers.map((o, oi) => (
                <tr key={o.id ?? oi}>
                  <td>#{o.booking_id} · omgång {o.round}</td>
                  <td>{o.worker_name}</td>
                  <td>{fmtDate(o.date)} kl {o.time} · {o.hours} tim</td>
                  <td>{[o.address, o.postal_code, o.city].filter(Boolean).join(', ')}</td>
                  <td>{o.distance_km !== null && o.distance_km !== undefined ? `${o.distance_km} km` : '–'}
                    {o.priority_score ? ` · prio ${o.priority_score}` : ''}</td>
                  <td>{kr(o.worker_amount)}</td>
                  <td><span className="badge">{o.response === 'declined' ? 'Nej/skippat' : offerLabel[o.status] || o.status}</span></td>
                  <td>{o.email_status}{o.email_error ? ` – ${o.email_error}` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      <h3 className="page-section-title">Skip och omfördelning</h3>
      {skips.length === 0
        ? <p className="muted">Inga skip ännu.</p>
        : skips.map((sk, ski) => (
          <div className="card list-card" key={sk.id ?? ski}>
            <strong>Bokning #{sk.booking_id}</strong> · {sk.worker_name} · {fmtDate(sk.date)} kl {sk.time}
            <div className="muted">
              {skipLabel[sk.window] || sk.window}
              {sk.hours_before !== null && sk.hours_before !== undefined ? ` · ${sk.hours_before} tim före start` : ''}
              {sk.penalty_points ? ` · ${sk.penalty_points} pålitlighetspoäng` : ''}
              {sk.reason ? ` · ${sk.reason}` : ''} · {fmtDate(sk.created_at)}
            </div>
          </div>
        ))}
      <h3 className="page-section-title">E-postkö</h3>
      {emailOutbox.length === 0
        ? <p className="muted">Ingen e-post i kön.</p>
        : emailOutbox.slice(0, 30).map((m, mi) => (
          <div className="card list-card" key={m.id ?? mi}>
            <strong>{m.subject}</strong>
            <div className="muted">{m.to_email} · bokning #{m.booking_id} · {m.status}
              {m.provider ? ` via ${m.provider}` : ''}{m.error ? ` · ${m.error}` : ''}</div>
          </div>
        ))}
    </>
  );
}

function WorkerCalendarPanel({ user, showToast, onMasterChange }) {
  const today = todayKey();
  const [calendar, setCalendar] = useState(null);
  const [weekly, setWeekly] = useState(defaultWeeklySchedule());
  const [range, setRange] = useState({ start: '', end: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const from = today;
  const to = addDaysKey(today, 89);
  const load = async () => {
    try {
      const data = await api(`/api/worker/calendar?from=${from}&to=${to}`);
      setCalendar(data);
      setWeekly(data.weekly_schedule || defaultWeeklySchedule());
    } catch (err) { setError(err.message); }
  };
  useEffect(() => { load(); }, []);
  const save = async (payload, message) => {
    setBusy(true); setError('');
    try {
      const data = await api('/api/worker/calendar', { method: 'PUT', body: { ...payload, from, to } });
      setCalendar(data.calendar);
      setWeekly(data.calendar.weekly_schedule || defaultWeeklySchedule());
      setRange({ start: '', end: '' });
      showToast?.(message);
    } catch (err) { setError(err.message); showToast?.(err.message); }
    finally { setBusy(false); }
  };
  const pressDay = async (date, info) => {
    if (busy || date < today) return;
    if (range.start && !range.end && date !== range.start) {
      const [start, end] = [range.start, date].sort();
      setRange({ start, end });
      return;
    }
    if (range.start && range.end) { setRange({ start: date, end: '' }); return; }
    if (range.start === date) {
      // Andra trycket på samma dag växlar just den dagen direkt.
      setRange({ start: '', end: '' });
      const next = info.status === 'blocked' ? 'available' : 'blocked';
      await save({ dates: [date], status: next },
        next === 'blocked' ? `${dayLabel(date)} är blockerad` : `${dayLabel(date)} är öppen`);
      return;
    }
    // Första trycket väljer periodens start; tryck på en annan dag
    // för slutdatum, eller använd periodknapparna nedan.
    setRange({ start: date, end: '' });
  };
  const selectedDates = () => {
    if (!range.start) return [];
    const out = []; let d = range.start; const end = range.end || range.start;
    while (d <= end && out.length < 92) { out.push(d); d = addDaysKey(d, 1); }
    return out;
  };
  const monthRange = () => {
    const base = parseDateKey(range.start || today);
    const start = dateKey(new Date(base.getFullYear(), base.getMonth(), 1));
    const end = dateKey(new Date(base.getFullYear(), base.getMonth() + 1, 0));
    return { from: start < today ? today : start, to: end };
  };
  if (!calendar && !error) return <div className="card">Laddar kalender…</div>;
  return (
    <div className="worker-calendar-panel">
      <div className="card">
        <h3><Icon name="calendar" size={19} /> Min kalender</h3>
        <p className="muted">Tryck på en dag för att blockera eller öppna den. Välj en dag, tryck sedan
          på en annan dag för att markera en period. Bokade dagar kan inte blockeras.</p>
        {error && <div className="alert error">{error}</div>}
        <AvailabilityCalendar calendar={calendar} editable rangeStart={range.start} rangeEnd={range.end}
          onDayPress={pressDay} />
        <div className="calendar-actions">
          <span className="muted small-text">
            {range.start ? `Vald period: ${range.start}${range.end && range.end !== range.start ? ' till ' + range.end : ''}`
              : 'Ingen period vald – tryck på en dag för att växla den direkt.'}
          </span>
          <div className="row-actions">
            <button type="button" className="btn small" disabled={busy || !range.start}
              onClick={() => save({ dates: selectedDates(), status: 'blocked' }, 'Perioden är blockerad')}>Blockera period</button>
            <button type="button" className="btn small secondary" disabled={busy || !range.start}
              onClick={() => save({ dates: selectedDates(), status: 'available' }, 'Perioden är öppen')}>Öppna period</button>
            <button type="button" className="btn small ghost" disabled={busy || !range.start}
              onClick={() => save({ dates: selectedDates(), status: 'default' }, 'Dagarna följer veckoschemat igen')}>Återställ</button>
          </div>
        </div>
        <div className="calendar-bulk">
          <strong>Snabbval för månaden</strong>
          <div className="row-actions">
            <button type="button" className="btn small ghost" disabled={busy}
              onClick={() => save({ bulk: { action: 'block_weekends', ...monthRange() } }, 'Helgerna är blockerade')}>Blockera helger</button>
            <button type="button" className="btn small ghost" disabled={busy}
              onClick={() => save({ bulk: { action: 'open_weekdays', ...monthRange() } }, 'Vardagarna är öppna')}>Öppna vardagar</button>
            <button type="button" className="btn small ghost" disabled={busy}
              onClick={() => save({ bulk: { action: 'clear_blocks', ...monthRange() } }, 'Blockeringarna är borttagna')}>Rensa blockeringar</button>
          </div>
        </div>
      </div>
      <div className="card">
        <h3><Icon name="clock" size={19} /> Veckoschema</h3>
        <p className="muted">Detta gäller varje vecka om du inte öppnar eller blockerar en enskild dag i kalendern.</p>
        <div className="weekly-schedule">
          {WEEKDAY_ORDER.map(day => {
            const rule = weekly[String(day)] || { enabled: true, start: '08:00', end: '18:00' };
            const update = (patch) => setWeekly(w => ({ ...w, [String(day)]: { ...rule, ...patch } }));
            return (
              <div className="weekly-row" key={day}>
                <label className="checkline">
                  <input type="checkbox" checked={!!rule.enabled}
                    onChange={e => update({ enabled: e.target.checked })} />
                  <span>{WEEKDAY_NAMES[day]}</span>
                </label>
                <input type="time" value={rule.start} disabled={!rule.enabled}
                  onChange={e => update({ start: e.target.value })} aria-label={`${WEEKDAY_NAMES[day]} starttid`} />
                <span className="muted">till</span>
                <input type="time" value={rule.end} disabled={!rule.enabled}
                  onChange={e => update({ end: e.target.value })} aria-label={`${WEEKDAY_NAMES[day]} sluttid`} />
              </div>
            );
          })}
        </div>
        <button type="button" className="btn" disabled={busy}
          onClick={() => save({ weekly_schedule: weekly }, 'Veckoschemat är sparat')}>Spara veckoschema</button>
        <p className="muted small-text">Huvudströmbrytaren ”Tillgänglig för nya uppdrag” i översikten pausar
          alla nya jobb, även på öppna kalenderdagar.</p>
        {onMasterChange && <span className="sr-only">Master available: {user?.available ? 'on' : 'off'}</span>}
      </div>
    </div>
  );
}

function WorkerCard({ w, user, onOpen, onBook, onFavoriteChange, showToast, setView, selectable, selected, onSelect }) {
  const rate = workerRate(w);
  const dist = distText(w);
  const badges = toList(w.badges);
  const skills = toList(w.skills).slice(0, 3);
  const canFav = !user || user.role === 'customer';

  const fav = async () => {
    if (!user) { showToast('Logga in som kund för att spara favoriter'); setView('login'); return; }
    try {
      const now = await toggleFavoriteApi(w.id);
      onFavoriteChange?.(w.id, now);
      showToast(now ? ` ${w.name} sparad som favorit` : `${w.name} borttagen från favoriter`);
    } catch (err) { showToast( err.message); }
  };

  return (
    <div className={'card hoverable worker-card' + (selectable ? ' selectable' : '') + (selected ? ' active' : '')}
      onClick={() => (selectable ? onSelect?.(w) : onOpen?.(w.id))} role="button" tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter') (selectable ? onSelect?.(w) : onOpen?.(w.id)); }}>
      {canFav && !selectable && <Heart active={!!w.is_favorite} onClick={fav} />}
      {w.cover_url && <div className="worker-cover"><img src={w.cover_url} alt="" loading="lazy" /></div>}
      <div className="worker-head">
        <Avatar name={w.name} photoUrl={w.photo_url} />
        <div style={{ minWidth: 0 }}>
          <div className="worker-name">{w.name} {w.bankid_verified && <span className="verified-badge" title="BankID-verifierad"><Icon name="shield" size={15} /></span>} <LevelBadge level={w.level} /></div>
          {w.headline && <div className="worker-headline">{w.headline}</div>}
          <RatingLine w={w} />
          <div className="muted">
            {placeText(w)}{dist ? ` ·  ${dist}` : ''}
          </div>
        </div>
      </div>

      {w.bio && <p className="muted" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{w.bio}</p>}

      <div className="chips">
        {w.completed_jobs > 0 && <span className="chip teal"><Icon name="check" size={13} /> {w.completed_jobs} slutförda jobb</span>}
        {w.experience_years > 0 && <span className="chip">{w.experience_years} års erfarenhet</span>}
        {badges.map((b, i) => <BadgeChip badge={b} key={(b && b.key) || cleanUiText(b?.label || b) || i} />)}
        {skills.map(s => <span className="chip" key={s}>{s}</span>)}
        <span className="chip teal">{suppliesChip(w)}</span>
        {w.availability_on_date && <span className="chip teal"><Icon name="calendar" size={13} /> Ledig {w.availability_on_date.date}</span>}
        {w.is_new_worker && <span className="chip teal">Ny – introduktion</span>}
        {w.reliability_pct != null && <span className="chip">{w.reliability_pct} % pålitlighet</span>}
        {w.avg_response_minutes != null && <span className="chip">Svarar ca {w.avg_response_minutes} min</span>}
      </div>

      <div className="worker-foot">
        <div>
          {rate
            ? <span className="price">{kr(rate)}<span className="per"> / timme</span></span>
            : <span className="muted">Pris enligt tjänst</span>}
          <div className="muted small-text">
            <span className={'avail-dot ' + (w.available ? 'on' : 'off')} />
            {w.available ? 'Tillgänglig' : 'Upptagen just nu'}
          </div>
        </div>
        {selectable
          ? <span className={'badge ' + (selected ? 'approved' : 'pending')}>{selected ? <><Icon name="check" size={13} /> Vald</> : 'Välj'}</span>
          : onBook && (
            <button type="button" className="btn small" onClick={(e) => { e.stopPropagation(); onBook(w); }}>
              Boka
            </button>
          )}
      </div>
    </div>
  );
}

/* Position: kundens geolocation (med tillstånd) för närmaste städare. */
function useMyPosition(showToast) {
  const [pos, setPos] = useState(null);
  const [locating, setLocating] = useState(false);
  const locate = () => {
    if (!navigator.geolocation) { showToast?.('Din webbläsare stöder inte position – använd postnummer i stället.'); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setPos({ lat: Math.round(p.coords.latitude * 10000) / 10000, lng: Math.round(p.coords.longitude * 10000) / 10000 });
        setLocating(false);
        showToast?.('Position hittad – visar närmaste städare först.');
      },
      () => { setLocating(false); showToast?.('Kunde inte hämta position. Tillåt platsåtkomst eller använd postnummer.'); },
      { timeout: 8000, maximumAge: 300000 },
    );
  };
  return { pos, setPos, locating, locate };
}

/* Enkel kartvy utan API-nyckel: städarna placeras som nålar utifrån
   deras ungefärliga position relativt kunden (mitten). Klickbar nål
   öppnar profilen. Riktig karta kan kopplas via Google Maps (se README). */
function WorkerMap({ workers, center, onOpen, selectedId, onSelect }) {
  const pts = (workers || []).filter(w => w.lat != null && w.lng != null);
  if (!pts.length) return (
    <div className="map-empty"> Ingen positionsdata för städarna ännu – sortera med postnummer eller tryck på ”Använd min position”.</div>
  );
  const cLat = center?.lat ?? pts.reduce((a, w) => a + w.lat, 0) / pts.length;
  const cLng = center?.lng ?? pts.reduce((a, w) => a + w.lng, 0) / pts.length;
  const spanLat = Math.max(0.02, ...pts.map(w => Math.abs(w.lat - cLat))) * 1.25;
  const spanLng = Math.max(0.03, ...pts.map(w => Math.abs(w.lng - cLng))) * 1.25;
  const xy = (lat, lng) => ({
    left: `${50 + ((lng - cLng) / spanLng) * 46}%`,
    top: `${50 - ((lat - cLat) / spanLat) * 44}%`,
  });
  return (
    <div className="map-view" role="img" aria-label="Karta över städare nära dig">
      <div className="map-grid" />
      {center?.lat != null && (
        <div className="map-pin me" style={xy(cLat, cLng)} title="Du är här"><span>Du</span></div>
      )}
      {pts.map(w => (
        <button key={w.id} type="button"
          className={'map-pin worker' + (selectedId === w.id ? ' selected' : '')}
          style={xy(w.lat, w.lng)}
          title={`${w.name}${distText(w) ? ' · ' + distText(w) : ''} · ${kr(workerRate(w) || 0)}/tim`}
          onClick={() => (onSelect ? onSelect(w) : onOpen?.(w.id))}>
          <span className="pin-avatar">{w.photo_url
            ? <img src={w.photo_url} alt="" /> : initials(w.name)}</span>
          <span className="pin-label">{w.name.split(' ')[0]}{distText(w) ? ` · ${distText(w).replace(' bort', '')}` : ''}</span>
        </button>
      ))}
      <div className="map-note">Ungefärliga områden – exakt adress visas först vid bekräftad bokning.</div>
    </div>
  );
}

/* Ansökningsstatus: meddelanden från admin (komplettering/avslag) +
   skicka in igen efter komplettering. */
function ApplicationStatus({ user, setUser, showToast }) {
  const [app, setApp] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => api('/api/me/application').then(setApp).catch(() => {});
  // Obs: useEffect får inte returnera load()s Promise – React tolkar den
  // som cleanup-funktion och kraschar ("destroy is not a function") vid
  // avmontering, t.ex. vid utloggning från arbetarpanelen.
  useEffect(() => { load(); }, [user.status, user.completion_requested_at]); // eslint-disable-line
  if (!app || user.role === 'admin' || user.status === 'approved') return null;
  const resubmit = async () => {
    setBusy(true);
    try {
      const d = await api('/api/me/resubmit-application', { method: 'POST', body: { message: note } });
      if (d.user && setUser) setUser(d.user);
      showToast('Ansökan inskickad igen – admin granskar den på nytt.');
      setNote(''); load();
    } catch (err) { showToast( err.message); }
    setBusy(false);
  };
  return (
    <div className={'card application-status' + (app.needs_completion ? ' needs' : '')} style={{ marginTop: 16, maxWidth: 760 }}>
      <h3>{app.needs_completion ? 'Admin begär komplettering'
        : user.status === 'rejected' ? 'Din ansökan avslogs'
        : app.resubmitted_at ? 'Kompletterad ansökan inskickad – väntar på ny granskning'
        : ' Din ansökan granskas av admin'}</h3>
      {app.completion_message && app.needs_completion && (
        <div className="warn-box" style={{ whiteSpace: 'pre-line' }}>{app.completion_message}</div>
      )}
      {user.status === 'rejected' && app.admin_note && (
        <div className="warn-box">Motivering: {app.admin_note}</div>
      )}
      <p className="muted" style={{ marginTop: 8 }}>
        Komplettera profilen och dokumenten nedan. När allt är klart trycker du på ”Skicka in igen”
        så hamnar ansökan tillbaka i admins granskningskö.
      </p>
      {adminRows(app.messages).length > 0 && (
        <div className="app-messages">
          {adminRows(app.messages).slice(0, 4).map(m => (
            <div key={m.id} className="app-message">
              <strong>{m.type === 'completion_request' ? 'Kompletteringsbegäran'
                : m.type === 'rejection' ? 'Avslag'
                : m.type === 'approval' ? 'Godkänd' : 'Inskickad igen'}</strong>
              <span className="muted"> · {fmtDate(m.created_at)}</span>
              {m.message && <div style={{ whiteSpace: 'pre-line' }}>{m.message}</div>}
            </div>
          ))}
        </div>
      )}
      {!app.resubmitted_at || app.needs_completion || user.status === 'rejected' ? (
        <>
          <label>Meddelande till admin <span className="opt">(valfritt)</span></label>
          <input value={note} onChange={e => setNote(e.target.value)}
            placeholder="T.ex. CV och ID är nu uppladdade" />
          <button className="btn" style={{ marginTop: 14 }} disabled={busy} onClick={resubmit}>
            {busy ? 'Skickar…' : 'Skicka in igen för granskning'}
          </button>
        </>
      ) : null}
    </div>
  );
}

/* Jobbgalleri: arbetaren laddar upp bilder från utförda jobb. */

function scrollToSection(id) {
  window.setTimeout(() => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 120);
}

/* ===== Tvåstegsregistrering, steg 2: checklista + progress % =====
   Steg 1 (registrering) är enkelt. Efter inloggning kompletteras profilen
   här; påminnelser skickas tills allt obligatoriskt är klart. Arbetare är
   osynlig/kan inte ta jobb och kund kan inte boka förrän 100 % (befintliga
   konton är undantagna och låses inte ute). */
function ProfileCompletion({ user, setUser, onGoProfile }) {
  const [pc, setPc] = useState(user.profile_completion || null);
  useEffect(() => {
    let alive = true;
    api('/api/me/profile-completion').then(d => {
      if (!alive) return;
      setPc(d.profile_completion);
      if (d.user && setUser && d.profile_completion?.percent !== user.profile_completion?.percent) setUser(d.user);
    }).catch(() => {});
    return () => { alive = false; };
  }, [user.id, user.phone_verified, user.bankid_verified, user.photo, user.profile_completed_at]); // eslint-disable-line
  if (!pc || pc.required_complete) return null;
  const isWorker = user.role === 'worker';
  return (
    <div className="card" style={{ marginTop: 16, maxWidth: 760, borderColor: 'var(--amber, #f59e0b)' }}>
      <h3> Steg 2: Komplettera din profil – {pc.percent} % klart</h3>
      <p className="muted" style={{ marginTop: 6 }}>
        {isWorker
          ? 'Du syns inte i katalogen och kan inte ta uppdrag förrän alla obligatoriska punkter är klara (och admin godkänt ansökan).'
          : 'Du kan inte boka städning förrän alla obligatoriska punkter är klara.'}
        {' '}Vi påminner dig tills profilen är komplett.
      </p>
      <label style={{ marginTop: 14 }}>Profil komplett till {pc.percent} %</label>
      <div className="meter"><div className="fill" style={{ width: pc.percent + '%' }} /></div>
      <ul className="checklist">
        {(pc.items || []).map(item => (
          <li key={item.key}>
            <span className={item.done ? 'ok' : 'miss'}><Icon name={item.done ? 'check' : 'x'} size={15} /></span>
            <span style={item.done ? {} : { fontWeight: 600 }}>
              {item.label}{item.done ? '' : ' – saknas'}
              {!item.done && item.hint && <span className="muted" style={{ fontWeight: 400 }}> · {item.hint}</span>}
            </span>
          </li>
        ))}
      </ul>
      <button type="button" className="btn" style={{ marginTop: 10 }} onClick={() => {
        if (onGoProfile) onGoProfile(pc.missing || []);
        setTimeout(() => scrollToSection((pc.missing || []).includes('bankid') ? 'bankid-verify' : 'profile-form'), 80);
      }}>
        Komplettera nu <Icon name="arrowRight" size={14} />
      </button>
    </div>
  );
}

function GalleryManager({ showToast }) {
  const [items, setItems] = useState([]);
  const [caption, setCaption] = useState('');
  const load = () => api('/api/worker/gallery').then(d => setItems(Array.isArray(d) ? d : [])).catch(() => {});
  // Se ApplicationStatus: returnera aldrig en Promise från useEffect.
  useEffect(() => { load(); }, []); // eslint-disable-line
  const upload = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    const fd = new FormData(); fd.append('photo', file); fd.append('caption', caption);
    try { await apiUpload('/api/worker/gallery', fd); showToast('Bilden är nu på din profil'); setCaption(''); load(); }
    catch (err) { showToast( err.message); }
    e.target.value = '';
  };
  const remove = async (g) => {
    try { await api(`/api/worker/gallery/${g.id}`, { method: 'DELETE' }); load(); }
    catch (err) { showToast( err.message); }
  };
  return (
    <div className="card" style={{ maxWidth: 760, marginBottom: 18 }}>
      <h3> Mitt jobbgalleri</h3>
      <p className="muted" style={{ margin: '6px 0 12px' }}>
        Visa bilder från jobb du gjort – skinande kök, badrum och golv säljer in dig till nya kunder.
        Bilderna syns på din publika profil. Ladda bara upp bilder du har rätt att visa (inga kunder eller adresser).
      </p>
      <div className="form-grid">
        <div><label style={{ marginTop: 0 }}>Bildtext <span className="opt">(valfritt)</span></label>
          <input value={caption} onChange={e => setCaption(e.target.value)} placeholder="T.ex. Kök efter storstädning" /></div>
        <div><label style={{ marginTop: 0 }}>Bild (JPG/PNG)</label>
          <input type="file" accept=".jpg,.jpeg,.png,.webp" onChange={upload} /></div>
      </div>
      {items.length === 0
        ? <p className="muted" style={{ marginTop: 10 }}>Inga galleribilder ännu.</p>
        : (
          <div className="gallery-grid">
            {items.map(g => (
              <figure key={g.id} className="gallery-item">
                <img src={g.url} alt={g.caption || 'Jobbbild'} />
                {g.caption && <figcaption>{g.caption}</figcaption>}
                <button type="button" className="gallery-del" aria-label="Ta bort bild" onClick={() => remove(g)}><Icon name="x" size={15} /></button>
              </figure>
            ))}
          </div>
        )}
    </div>
  );
}

function Empty({ icon = 'search', title, text }) {
  return <div className="empty card"><div className="big"><Icon name={icon} size={36} /></div><h3>{title}</h3>{text && <p>{text}</p>}</div>;
}

/* Sista skyddsnät: om en vy kraschar ska användaren få en begriplig
   svensk felsida i stället för en helt vit sida. */
class ViewErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    // Säker felsökning: bara feltyp/meddelande + komponentstack, aldrig
    // props, formulärdata, tokens eller användaruppgifter.
    const safe = (v, max) => String(v || '').replace(/\s+/g, ' ').slice(0, max);
    console.error('Dclean-vyn kraschade:', {
      view: safe(this.props.resetKey, 80),
      name: safe(error?.name, 80),
      message: safe(error?.message, 300),
      componentStack: safe(info?.componentStack, 1200),
    });
  }

  componentDidUpdate(prevProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="card" style={{ maxWidth: 640, margin: '32px auto', textAlign: 'center' }}>
        <div style={{ fontSize: 44 }} aria-hidden="true"></div>
        <h2>Något gick fel på den här sidan</h2>
        <p className="muted" style={{ marginTop: 8 }}>
          Dina uppgifter är sparade. Gå tillbaka till startsidan eller ladda om sidan och försök igen.
        </p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap', marginTop: 18 }}>
          <button type="button" className="btn" onClick={this.props.onHome}> Till startsidan</button>
          <button type="button" className="btn ghost" onClick={() => window.location.reload()}><Icon name="refresh" size={15} /> Ladda om sidan</button>
        </div>
      </div>
    );
  }
}


/* ================= Live-plats & planering ================= */
const LOCATION_SOURCE_LABEL = {
  google: 'Google Maps', postal: 'postnummer (ungefärlig)',
  city: 'stad (ungefärlig)', browser: 'bekräftad med din position',
  live: 'live-plats', saved: 'sparad adress',
};
function SavedPlace({ location, city, postalCode }) {
  if (!location) return <span className="muted">Sparad plats saknas ännu – spara adress/postnummer så sparas platsen samtidigt.</span>;
  return (
    <span>
      <Icon name="pin" size={14} /> Sparad plats: {[city || location.city, postalCode || location.postal_code].filter(Boolean).join(' ') || 'på kartan'}
      {location.source ? ` · ${LOCATION_SOURCE_LABEL[location.source] || location.source}` : ''}
      {location.updated_at ? ` · uppdaterad ${fmtDate(location.updated_at)}` : ''}
    </span>
  );
}

/* Frivillig live-plats. Arbetare: för närmaste bokningar/planering.
   Kund: endast under pågående bokning (servern kontrollerar).
   watchPosition stryps till var 15:e sekund / 50 m. */
function LiveLocationCard({ user, setUser, showToast, compact = false }) {
  const [sharing, setSharing] = useState(Boolean(user.live_location?.sharing));
  const [reminder, setReminder] = useState(null);
  const [busy, setBusy] = useState(false);
  const watchRef = useRef(null);
  const lastSentRef = useRef({ at: 0, lat: null, lng: null });
  const isWorker = user.role === 'worker';

  const sendPos = async (lat, lng) => {
    const now = Date.now();
    const last = lastSentRef.current;
    const moved = last.lat === null ? 999
      : Math.hypot(lat - last.lat, lng - last.lng) * 111;
    if (now - last.at < 15000 && moved < 0.05) return;
    lastSentRef.current = { at: now, lat, lng };
    const d = await api('/api/me/live-location', { method: 'POST', body: { lat, lng } });
    if (d?.live_location && setUser) {
      setUser(u => ({ ...u, live_location: d.live_location }));
    }
    if (d?.city_changed) showToast('Ny stad upptäckt – planeringen använder nu din nya live-plats.');
    setReminder(null);
  };
  const startWatch = () => {
    if (!navigator.geolocation) { showToast('Webbläsaren stöder inte position.'); return; }
    if (watchRef.current !== null) navigator.geolocation.clearWatch(watchRef.current);
    watchRef.current = navigator.geolocation.watchPosition(
      (p) => { sendPos(p.coords.latitude, p.coords.longitude).catch(err => showToast(err.message)); },
      () => showToast('Kunde inte hämta live-plats. Tillåt platsåtkomst i webbläsaren.'),
      { enableHighAccuracy: false, maximumAge: 30000, timeout: 15000 },
    );
  };
  const stop = async () => {
    if (watchRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchRef.current); watchRef.current = null;
    }
    setSharing(false);
    try {
      const d = await api('/api/me/live-location', { method: 'POST', body: { sharing: false } });
      if (d?.live_location && setUser) setUser(u => ({ ...u, live_location: d.live_location }));
      showToast('Live-plats stoppad. Koordinaterna är raderade.');
    } catch (err) { showToast(err.message); }
  };
  const start = async () => {
    setBusy(true);
    try {
      if (!navigator.geolocation) throw new Error('Webbläsaren stöder inte position.');
      const p = await new Promise((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject,
          { enableHighAccuracy: false, maximumAge: 30000, timeout: 15000 }));
      await sendPos(p.coords.latitude, p.coords.longitude);
      setSharing(true); startWatch();
      showToast('Live-plats aktiv – admin kan planera närmaste bokningar.');
    } catch (err) {
      showToast(err.message || 'Kunde inte aktivera live-plats. Tillåt platsåtkomst.');
    }
    setBusy(false);
  };
  useEffect(() => {
    if (isWorker) {
      api('/api/me/live-location/reminder').then(setReminder).catch(() => {});
    }
    if (sharing) startWatch();
    return () => {
      if (watchRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchRef.current);
      }
    };
  }, []); // eslint-disable-line
  const snooze = async () => {
    try {
      await api('/api/me/live-location/reminder', { method: 'POST', body: { snooze_minutes: 120 } });
      setReminder(null);
      showToast('Påminnelsen pausad i 2 timmar.');
    } catch (err) { showToast(err.message); }
  };
  const showReminder = isWorker && reminder?.needs_reminder && !sharing;
  if (compact && !showReminder && !sharing) return null;
  return (
    <div className={showReminder ? 'warn-box live-reminder' : 'info-box live-location-card'}>
      <strong><Icon name="pin" size={16} /> {showReminder ? 'Aktivera live-plats' : 'Live-plats'}</strong>
      <p className="muted" style={{ margin: '6px 0 0' }}>
        {sharing
          ? <>Live-plats är <strong>på</strong>{user.live_location?.city ? ` · ${user.live_location.city}` : ''}
              {user.live_location?.last_seen_at ? ` · senast ${fmtDate(user.live_location.last_seen_at)}` : ''}.
              Admin ser exakt plats för planering; kund ser bara ungefärlig plats vid accepterad bokning.</>
          : isWorker
            ? 'Appen behöver kolla din live-plats för att ge dig närmaste bokningar och för adminplanering. '
              + 'Det är frivilligt – utan live-plats används din sparade adress, och du kan stoppa när som helst.'
            : 'Dela live-plats endast under pågående bokning, så städaren hittar rätt. Du kan stoppa när som helst.'}
        {showReminder && reminder.upcoming_booking
          ? ` Du har ett uppdrag ${fmtDate(reminder.upcoming_booking.date)} kl ${reminder.upcoming_booking.time}.` : ''}
        {showReminder && reminder.stale ? ' Din senaste live-plats är äldre än 30 minuter.' : ''}
      </p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
        {sharing
          ? <button type="button" className="btn ghost small" onClick={stop}>Stoppa live-plats</button>
          : <button type="button" className="btn small" disabled={busy} onClick={start}>
              {busy ? 'Aktiverar…' : 'Aktivera live-plats'}
            </button>}
        {showReminder && (
          <button type="button" className="btn ghost small" onClick={snooze}>Påminn mig senare</button>
        )}
      </div>
    </div>
  );
}

/* Planeringskarta: Google Maps JS om VITE_GOOGLE_MAPS_API_KEY finns,
   annars inbyggd nålkarta (fungerar utan nyckel). */
function PlanningMap({ pins }) {
  const ref = useRef(null);
  const key = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';
  const pts = (pins || []).filter(x => x.lat != null && x.lng != null);
  useEffect(() => {
    if (!key || !ref.current || !pts.length) return undefined;
    let cancelled = false;
    const draw = () => {
      if (cancelled || !window.google?.maps || !ref.current) return;
      const center = { lat: pts[0].lat, lng: pts[0].lng };
      const map = new window.google.maps.Map(ref.current, { center, zoom: 11 });
      const bounds = new window.google.maps.LatLngBounds();
      pts.forEach(pin => {
        const pos = { lat: pin.lat, lng: pin.lng };
        bounds.extend(pos);
        new window.google.maps.Marker({ map, position: pos, title: pin.label,
          label: pin.kind === 'booking' ? 'B' : pin.kind === 'worker' ? 'A' : 'K' });
      });
      if (pts.length > 1) map.fitBounds(bounds);
    };
    if (window.google?.maps) draw();
    else {
      const script = document.createElement('script');
      script.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(key);
      script.async = true; script.onload = draw;
      document.head.appendChild(script);
    }
    return () => { cancelled = true; };
  }, [key, JSON.stringify(pts)]); // eslint-disable-line
  if (!pts.length) return <div className="map-empty">Inga platser att visa ännu – när adresser sparas eller live-plats aktiveras syns nålar här.</div>;
  if (key) return <div ref={ref} className="map-view planning-map" aria-label="Planeringskarta" />;
  const cLat = pts.reduce((a, x) => a + x.lat, 0) / pts.length;
  const cLng = pts.reduce((a, x) => a + x.lng, 0) / pts.length;
  const spanLat = Math.max(0.02, ...pts.map(x => Math.abs(x.lat - cLat))) * 1.3;
  const spanLng = Math.max(0.03, ...pts.map(x => Math.abs(x.lng - cLng))) * 1.3;
  return (
    <div className="map-view planning-map" role="img" aria-label="Planeringskarta">
      <div className="map-grid" />
      {pts.map((pin, i) => (
        <div key={pin.kind + pin.id + i} className={'planning-pin ' + pin.kind}
          title={pin.label}
          style={{ left: `${50 + ((pin.lng - cLng) / spanLng) * 46}%`,
            top: `${50 - ((pin.lat - cLat) / spanLat) * 44}%` }}>
          <Icon name="pin" size={18} /><span>{pin.short}</span>
        </div>
      ))}
      <div className="map-note">Inbyggd karta – koppla Google Maps för gatukarta (se README).</div>
    </div>
  );
}

function AdminPlanning({ showToast, reloadAll }) {
  const [data, setData] = useState(null);
  const [date, setDate] = useState('');
  const [busyId, setBusyId] = useState(null);
  const load = () => api('/api/admin/planning' + (date ? `?date=${date}` : ''))
    .then(d => setData(adminObject(d))).catch(err => showToast(err.message));
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [date]); // eslint-disable-line
  const assign = async (bookingId, workerId, worker = null) => {
    const tight = worker?.availability?.requires_travel_confirmation;
    if (tight && !window.confirm(
      `Restiden är tight för ${worker.name}. ${worker.availability.travel_plan?.label || 'Kontrollera att arbetaren hinner.'}\nTilldela ändå?`)) return;
    setBusyId(bookingId);
    try {
      await api(`/api/admin/bookings/${bookingId}/assign`, { method: 'POST',
        body: { worker_id: workerId, travel_confirmed: Boolean(tight) } });
      showToast('Arbetaren tilldelad bokningen.');
      load(); reloadAll?.();
    } catch (err) { showToast(err.message); }
    setBusyId(null);
  };
  if (!data) return <p className="muted">Hämtar planering…</p>;
  const planBookings = adminRows(data.bookings);
  const planWorkers = adminRows(data.workers);
  const planCustomers = adminRows(data.customers);
  const routePlans = adminRows(data.route_plans);
  const planCounts = adminObject(data.counts);
  const pins = [
    ...planBookings.filter(b => b.location).map(b => ({
      kind: 'booking', id: b.id, lat: b.location.lat, lng: b.location.lng,
      short: `#${b.id}`, label: `Bokning #${b.id} ${b.customer_name || ''} ${b.date} ${b.time}` })),
    ...planWorkers.filter(w => w.position).map(w => ({
      kind: 'worker', id: w.id, lat: w.position.lat, lng: w.position.lng,
      short: String(w.name || 'Arbetare').split(' ')[0],
      label: `${w.name || 'Arbetare'} · ${w.position.source === 'live' ? 'live-plats' : 'sparad adress'}` })),
    ...planCustomers.filter(c => c.position).map(c => ({
      kind: 'customer', id: c.id, lat: c.position.lat, lng: c.position.lng,
      short: String(c.name || 'Kund').split(' ')[0], label: `Kund ${c.name || ''}` })),
  ];
  const liveOff = planWorkers.filter(w => w.available && !adminObject(w.live_location).fresh);
  return (
    <>
      <div className="planning-toolbar">
        <div>
          <h3 style={{ margin: 0 }}>Planering</h3>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            Bokningar, kunder och arbetare på kartan. Förslag sorteras på närmaste
            arbetare (live-plats först, annars sparad adress) som är ledig i kalendern.
          </p>
        </div>
        <label>Datum <input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
        {date && <button className="btn ghost small" onClick={() => setDate('')}>Visa kommande</button>}
      </div>
      <div className="stats">
        <div className="stat"><div className="num">{adminCount(planCounts.bookings, planBookings.length)}</div><div className="muted">Bokningar i planeringen</div></div>
        <div className="stat highlight"><div className="num">{adminCount(planCounts.unassigned)}</div><div className="muted">Otilldelade – behöver arbetare</div></div>
        <div className="stat"><div className="num">{adminCount(planCounts.workers_live)}</div><div className="muted">Arbetare med färsk live-plats</div></div>
        <div className="stat"><div className="num">{adminCount(planCounts.workers_live_off_or_stale, liveOff.length)}</div><div className="muted">Tillgängliga utan färsk live-plats</div></div>
      </div>
      <PlanningMap pins={pins} />
      {liveOff.length > 0 && (
        <div className="warn-box" style={{ marginTop: 16 }}>
          <strong>Live-plats av eller gammal:</strong>{' '}
          {liveOff.map(w => `${w.name || 'Arbetare'} (${adminObject(w.live_location).sharing ? 'gammal' : 'av'}`
            + `${adminObject(w.live_location).last_seen_at ? ', senast ' + fmtDate(adminObject(w.live_location).last_seen_at) : ''})`).join(' · ')}
          <div className="muted small-text">De får en påminnelse i appen. Utan live-plats planeras de från sparad adress.</div>
        </div>
      )}
      <h3 style={{ marginTop: 24 }}>Smart ruttplanering per arbetare</h3>
      {routePlans.length === 0
        ? <p className="muted">Inga tilldelade uppdrag den valda dagen ännu.</p>
        : routePlans.map((plan, pi) => (
          <div className="card list-card" key={plan.worker_id ?? pi}>
            <strong>{plan.worker_name}</strong>
            <span className="muted"> · {plan.date} · totalt ca {plan.total_distance_km} km · ca {plan.total_travel_minutes} min restid</span>
            <ol className="route-stops">
              {adminRows(plan.stops).map((stop, si) => (
                <li key={stop.booking_id ?? si}>
                  <strong>kl {stop.time}</strong> #{stop.booking_id} {stop.customer_name} – {stop.address}, {stop.postal_code} {stop.city}
                  <span className="muted">
                    {stop.distance_from_prev_km != null ? ` · ${stop.distance_from_prev_km} km från förra stoppet` : ''}
                    {stop.travel_minutes != null ? ` · ca ${stop.travel_minutes} min resa` : ''}
                    {stop.leave_by ? ` · åk senast kl ${fmtClock(stop.leave_by)}` : ''}
                    {stop.tight ? ' · TIGHT SCHEMA' : ''}
                  </span>
                </li>
              ))}
            </ol>
            <p className="muted small-text">Föreslagen ordning (närmaste först): {(Array.isArray(plan.suggested_order) ? plan.suggested_order : []).map(id => '#' + id).join(' → ') || '–'}</p>
            {(Array.isArray(plan.warnings) ? plan.warnings : []).map((w, i) => <p key={i} className="warn-box">{w}</p>)}
          </div>
        ))}
      <h3 style={{ marginTop: 24 }}>Bokningar & närmaste arbetare</h3>
      {planBookings.length === 0
        ? <Empty icon="calendar" title="Inga bokningar att planera" text="Kommande bokningar dyker upp här med förslag på närmaste lediga arbetare." />
        : planBookings.map((b, bi) => (
          <div className="card list-card" key={b.id ?? bi}>
            <div className="booking">
              <div>
                <strong>#{b.id} {b.service_name}</strong> · {fmtDate(b.date)} kl {b.time} · {b.hours} tim
                <p className="muted" style={{ marginTop: 4 }}>
                  {b.customer_name} · {[b.address, b.postal_code, b.city].filter(Boolean).join(', ')}
                  {b.worker_name ? ` · Arbetare: ${b.worker_name}` : ' · Otilldelad'}
                </p>
                <p className="muted small-text"><SavedPlace location={b.location} city={b.city} postalCode={b.postal_code} /></p>
              </div>
              <span className={'badge ' + b.status}>{STATUS_LABEL[b.status] || b.status}</span>
            </div>
            {adminRows(b.suggestions).length > 0 ? (
              <div className="planning-suggestions">
                {adminRows(b.suggestions).map((w, wi) => (
                  <div className="planning-suggestion" key={w.id ?? wi}>
                    <div>
                      <strong>{w.name}</strong>
                      <span className="muted">
                        {w.distance_km != null ? ` · ${Number(w.distance_km).toLocaleString(locale(), { maximumFractionDigits: 1 })} km` : ' · avstånd okänt'}
                        {w.travel ? ` · ca ${w.travel.minutes} min resa` : ''}
                        {` · ${w.position?.source === 'live' ? 'live-plats' : 'sparad adress'}${w.position?.city ? ' i ' + w.position.city : ''}`}
                        {` · ledig ${w.availability?.window?.start || ''}–${w.availability?.window?.end || ''}`}
                        {w.rating_count ? ` · betyg ${Number(w.rating_avg).toFixed(1).replace('.', ',')}` : ''}
                        {w.availability?.requires_travel_confirmation ? ' · tight restid – kräver bekräftelse' : ''}
                      </span>
                    </div>
                    <button className="btn small" disabled={busyId === b.id || b.worker_id === w.id}
                      onClick={() => assign(b.id, w.id, w)}>
                      {b.worker_id === w.id ? 'Tilldelad' : 'Tilldela'}
                    </button>
                  </div>
                ))}
              </div>
            ) : <p className="muted" style={{ marginTop: 8 }}>Ingen ledig arbetare i kalendern den tiden.</p>}
          </div>
        ))}
      <div className="two-col" style={{ marginTop: 24 }}>
        <div>
          <h3>Arbetare</h3>
          {planWorkers.map((w, wi) => (
            <div className="card list-card" key={w.id ?? wi}>
              <strong>{w.name}</strong> <span className="muted">{w.worker_code}</span>
              <p className="muted" style={{ marginTop: 4 }}>
                {adminObject(w.live_location).fresh
                  ? `Live-plats på${adminObject(w.live_location).city ? ' · ' + adminObject(w.live_location).city : ''} · senast ${fmtDate(adminObject(w.live_location).last_seen_at)}`
                  : adminObject(w.live_location).sharing ? 'Live-plats gammal (>30 min)' : 'Live-plats av'}
                {w.available ? ' · Tillgänglig' : ' · Pausad'}
              </p>
              <p className="muted small-text"><SavedPlace location={w.saved_location} city={w.city} postalCode={w.postal_code} /></p>
            </div>
          ))}
        </div>
        <div>
          <h3>Kunder</h3>
          {planCustomers.slice(0, 30).map((c, ci) => (
            <div className="card list-card" key={c.id ?? ci}>
              <strong>{c.name}</strong>
              <p className="muted" style={{ marginTop: 4 }}>{[c.address, c.postal_code, c.city].filter(Boolean).join(', ') || 'Adress saknas'}</p>
              <p className="muted small-text"><SavedPlace location={c.position} city={c.city} postalCode={c.postal_code} /></p>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

/* ============================ App ============================ */


/* Flyttbar AI-knapp: ligger ovanför bottenmenyn, kan dras med finger/mus,
   snappar till närmaste kant och minns platsen. Ett vanligt tryck öppnar
   AI-hjälpen; dragning öppnar den inte. */
function DraggableAiButton({ onOpen }) {
  const SIZE = 64, EDGE = 10, TOP_MIN = 76;
  const btnRef = useRef(null);
  const dragRef = useRef(null);
  const suppressClickRef = useRef(false);
  const [pos, setPos] = useState(null); // {x,y} px, null = standardplats
  const [dragging, setDragging] = useState(false);

  const bottomReserve = () => (window.innerWidth <= 760 ? 92 : 24);
  const clamp = (x, y) => ({
    x: Math.min(Math.max(x, EDGE), Math.max(EDGE, window.innerWidth - SIZE - EDGE)),
    y: Math.min(Math.max(y, TOP_MIN), Math.max(TOP_MIN, window.innerHeight - SIZE - bottomReserve())),
  });
  const placeFromSaved = (saved) => {
    const maxY = Math.max(TOP_MIN, window.innerHeight - SIZE - bottomReserve());
    const y = TOP_MIN + (maxY - TOP_MIN) * Math.min(1, Math.max(0, Number(saved?.yRatio) || 0));
    const x = saved?.side === 'left' ? EDGE : window.innerWidth - SIZE - EDGE;
    return clamp(x, y);
  };

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('dclean-ai-button-pos') || 'null');
      if (saved && (saved.side === 'left' || saved.side === 'right')) setPos(placeFromSaved(saved));
    } catch { /* privat läge */ }
    const onResize = () => setPos(prev => {
      if (!prev) return prev;
      const side = prev.x + SIZE / 2 < window.innerWidth / 2 ? 'left' : 'right';
      return clamp(side === 'left' ? EDGE : window.innerWidth - SIZE - EDGE, prev.y);
    });
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const onPointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    const rect = btnRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragRef.current = {
      id: e.pointerId, startX: e.clientX, startY: e.clientY,
      originX: rect.left, originY: rect.top, moved: false,
    };
    btnRef.current.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.startX, dy = e.clientY - d.startY;
    if (!d.moved && Math.hypot(dx, dy) < 7) return;
    d.moved = true;
    setDragging(true);
    setPos(clamp(d.originX + dx, d.originY + dy));
  };
  const endDrag = (e) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (!d.moved) return;
    suppressClickRef.current = true;
    setTimeout(() => { suppressClickRef.current = false; }, 350);
    setPos(prev => {
      const cur = prev || clamp(d.originX, d.originY);
      const side = cur.x + SIZE / 2 < window.innerWidth / 2 ? 'left' : 'right';
      const snapped = clamp(side === 'left' ? EDGE : window.innerWidth - SIZE - EDGE, cur.y);
      const maxY = Math.max(TOP_MIN, window.innerHeight - SIZE - bottomReserve());
      const yRatio = maxY > TOP_MIN ? (snapped.y - TOP_MIN) / (maxY - TOP_MIN) : 0;
      try { localStorage.setItem('dclean-ai-button-pos', JSON.stringify({ side, yRatio })); } catch { /* privat läge */ }
      return snapped;
    });
  };

  return (
    <button ref={btnRef} type="button"
      className={'ai-fab' + (dragging ? ' dragging' : '')}
      style={pos ? { left: pos.x, top: pos.y, right: 'auto', bottom: 'auto' } : undefined}
      aria-label="AI-hjälp – tryck för att öppna, dra för att flytta"
      title="AI-hjälp – dra för att flytta"
      onPointerDown={onPointerDown} onPointerMove={onPointerMove}
      onPointerUp={endDrag} onPointerCancel={endDrag}
      onClick={() => { if (!suppressClickRef.current) onOpen(); }}>
      <Icon name="sparkles" size={24} />
      <span>AI</span>
    </button>
  );
}

export default function App() {
  const [user, setUser] = useState(null);
  const [view, setView] = useState('home');
  const [toast, setToast] = useState('');
  const [notifications, setNotifications] = useState([]);
  const [showNotif, setShowNotif] = useState(false);
  const [profileWorkerId, setProfileWorkerId] = useState(null);
  const [bookingPreset, setBookingPreset] = useState(null); // {workerId, workerName}
  const [adminTab, setAdminTab] = useState('problems');
  const [panelPage, setPanelPage] = useState('home');
  const [lang, setLangState] = useState(getLang());
  const [showHelp, setShowHelp] = useState(false);
  const [jobOffer, setJobOffer] = useState(null);
  const [impersonation, setImpersonation] = useState(null);
  const [testAccountsEnabled, setTestAccountsEnabled] = useState(false);
  const [booting, setBooting] = useState(() => Boolean(getToken()));
  const [bootError, setBootError] = useState('');
  const changeLang = (next) => { setLang(next); setLangState(next); applyLanguage(next); };
  useEffect(() => { installLanguageObserver(); }, []);
  useEffect(() => {
    const onExpired = () => { setUser(null); setImpersonation(null); setJobOffer(null); setNotifications([]); setView('login'); showToast('Sessionen har gått ut. Logga in igen.'); };
    window.addEventListener('dclean:session-expired', onExpired);
    return () => window.removeEventListener('dclean:session-expired', onExpired);
  }, []); // eslint-disable-line
  useEffect(() => { applyLanguage(lang); }, [lang, view, user?.id]);
  const toastTimer = useRef(null);

  const showToast = (msg) => { msg = translateText(cleanUiText(msg));
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 5000);
  };

  const restoreSession = useCallback(() => {
    const tokenAtStart = getToken();
    if (!tokenAtStart) { setBooting(false); return; }
    setBooting(true); setBootError('');
    api('/api/me').then(d => {
      if (getToken() !== tokenAtStart) return; // in-/utloggning hann före
      const u = d.user || d; setUser(u);
      setImpersonation(d.impersonation || null);
      if (d.test_accounts_enabled !== undefined) setTestAccountsEnabled(Boolean(d.test_accounts_enabled));
      setPanelPage('home');
      if (u?.role === 'admin') { setAdminTab('problems'); setView('admin'); }
      else if (u?.role) setView(panelView(u));
      setBooting(false);
    }).catch((e) => {
      if (getToken() !== tokenAtStart) return;
      if (e.status === 401) { clearSession(); setUser(null); setImpersonation(null); setView('login'); setBooting(false); showToast('Sessionen har gått ut. Logga in igen.'); }
      else setBootError(e.message || 'Kunde inte nå servern.');
    });
  }, []); // eslint-disable-line
  useEffect(() => {
    api('/api/config').then(d => setTestAccountsEnabled(Boolean(d.testAccountsEnabled))).catch(() => {});
    restoreSession();
  }, [restoreSession]);

  useEffect(() => {
    if (!user) return;
    api('/api/notifications').then(d => setNotifications(Array.isArray(d) ? d : [])).catch(() => {});
    const socket = io({ auth: { token: getToken() } });
    socket.on('notification', (n) => {
      setNotifications(prev => [n, ...prev]);
      showToast( n.title);
      window.dispatchEvent(new Event('dclean:refresh'));
    });
    socket.on('job-offer', (offer) => { setJobOffer(offer);
      window.dispatchEvent(new Event('dclean:refresh')); });
    socket.on('booking-live', (payload) => {
      window.dispatchEvent(new CustomEvent('dclean:booking-live', { detail: payload }));
      window.dispatchEvent(new Event('dclean:refresh'));
    });
    socket.on('job-offer-taken', (taken) => {
      setJobOffer(prev => (prev && prev.booking_id === taken.booking_id ? null : prev));
      showToast('Uppdraget accepterades av en annan arbetare.');
    });
    return () => socket.disconnect();
  }, [user?.id]);

  useEffect(() => {
    if (user?.role === 'admin' && view !== 'admin') setView('admin');
  }, [user?.role, view]);
  const logout = () => { clearSession(); setUser(null); setImpersonation(null); setJobOffer(null); setView('home'); setPanelPage('home'); setAdminTab('problems'); setNotifications([]); setBookingPreset(null); setShowHelp(false); setShowNotif(false); };
  const applySession = (data, page = 'home') => {
    setToken(data.token, { session: data.user.role === 'admin' || Boolean(data.impersonation) }); setUser(data.user);
    setImpersonation(data.impersonation || null);
    setNotifications([]); setJobOffer(null); setBookingPreset(null);
    setPanelPage(page);
    setView(data.user.role === 'admin' ? 'admin' : panelView(data.user));
    window.scrollTo({ top: 0 });
  };
  const startTestAccount = async (role) => {
    try {
      const data = await api(`/api/admin/test-accounts/${role}/session`, { method: 'POST' });
      applySession(data);
      showToast(role === 'customer' ? 'Testläge: du är testkund nu. Boka en städning!' : 'Testläge: du är testarbetare nu. Se Lediga uppdrag!');
    } catch (err) { showToast(err.message); }
  };
  const switchTestAccount = async (role) => {
    try {
      const data = await api('/api/test-session/switch', { method: 'POST', body: { role } });
      applySession(data, role === 'worker' ? 'available' : 'home');
      showToast(role === 'worker' ? 'Testläge: testarbetare – här är uppdragen!' : 'Testläge: testkund.');
    } catch (err) { showToast(err.message); }
  };
  const returnToAdmin = async () => {
    try {
      const data = await api('/api/test-session/return-to-admin', { method: 'POST' });
      applySession(data); setAdminTab('problems');
      showToast('Tillbaka i adminpanelen.');
    } catch (err) { showToast(err.message); }
  };
  const unread = notifications.filter(n => !n.is_read).length;
  const openNotif = async () => {
    setShowNotif(s => !s);
    if (!showNotif && unread) {
      await api('/api/notifications/read-all', { method: 'PUT' }).catch(() => {});
      setNotifications(prev => prev.map(n => ({ ...n, is_read: 1 })));
    }
  };
  const panelView = (u = user) => (u?.role === 'admin' ? 'admin' : u?.role === 'worker' ? 'worker' : 'customer');
  const goHomeSection = (id) => {
    setView('home');
    setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' }), 60);
  };
  const goView = (next) => { setView(next); window.scrollTo({ top: 0 }); };
  const goPanel = (page) => {
    setPanelPage(page);
    setView(panelView());
    window.scrollTo({ top: 0 });
  };
  const bottomItems = !user ? [
    { key: 'home', icon: 'home', label: 'Hem', active: view === 'home', onClick: () => goView('home') },
    { key: 'workers', icon: 'users', label: 'Städare', active: view === 'worker-profile', onClick: () => goHomeSection('stadare') },
    { key: 'jobba', icon: 'briefcase', label: 'Jobba', active: view === 'register-worker', onClick: () => goView('register-worker') },
    { key: 'login', icon: 'login', label: 'Logga in', active: view === 'login', onClick: () => goView('login') },
    { key: 'register', icon: 'plus', label: 'Boka', active: view === 'register-customer', onClick: () => goView('register-customer') },
  ] : user.role === 'admin' ? [
    { key: 'problems', icon: 'alert', label: 'Problem', active: adminTab === 'problems', onClick: () => { setAdminTab('problems'); goView('admin'); } },
    { key: 'planning', icon: 'pin', label: 'Planering', active: ['planning', 'live-map', 'live', 'scheduling'].includes(adminTab), onClick: () => { setAdminTab('planning'); goView('admin'); } },
    { key: 'bookings', icon: 'calendar', label: 'Bokningar', active: ['bookings', 'complaints', 'payments', 'payroll'].includes(adminTab), onClick: () => { setAdminTab('bookings'); goView('admin'); } },
    { key: 'customers', icon: 'users', label: 'Kunder', active: adminTab === 'customers', onClick: () => { setAdminTab('customers'); goView('admin'); } },
    { key: 'workers', icon: 'briefcase', label: 'Arbetare', active: ['workers', 'applications', 'reviews'].includes(adminTab), onClick: () => { setAdminTab('workers'); goView('admin'); } },
    { key: 'konto', icon: 'user', label: 'Konto', active: ['account', 'settings', 'support', 'audit', 'overview'].includes(adminTab), badge: unread, onClick: () => { setAdminTab('account'); goView('admin'); } },
  ] : user.role === 'customer' ? [
    { key: 'home', icon: 'home', label: 'Hem', active: view === 'customer' && panelPage === 'home', onClick: () => goPanel('home') },
    { key: 'bookings', icon: 'calendar', label: 'Bokningar', active: view === 'customer' && ['mine', 'detail', 'book', 'booked', 'recurring'].includes(panelPage), onClick: () => goPanel('mine') },
    { key: 'messages', icon: 'message', label: 'Meddelanden', active: view === 'customer' && ['messages', 'chat'].includes(panelPage), badge: unread, onClick: () => goPanel('messages') },
    { key: 'konto', icon: 'user', label: 'Konto', active: view === 'customer' && ['account', 'profile', 'address', 'addresses', 'payment', 'security', 'settings', 'favorites', 'support'].includes(panelPage), onClick: () => goPanel('account') },
  ] : [
    { key: 'jobs', icon: 'briefcase', label: 'Uppdrag', active: view === 'worker' && ['home', 'mine', 'available', 'detail', 'messages', 'chat'].includes(panelPage), badge: unread, onClick: () => goPanel('home') },
    { key: 'schedule', icon: 'calendar', label: 'Schema', active: view === 'worker' && ['schedule', 'calendar', 'dayplan'].includes(panelPage), onClick: () => goPanel('schedule') },
    { key: 'saldo', icon: 'wallet', label: 'Saldo', active: view === 'worker' && ['income', 'payslips', 'payslip', 'history', 'goal'].includes(panelPage), onClick: () => goPanel('income') },
    { key: 'konto', icon: 'user', label: 'Konto', active: view === 'worker' && ['account', 'profile', 'price', 'reviews', 'idcard', 'docs', 'address', 'payment', 'security', 'settings', 'visibility', 'support'].includes(panelPage), onClick: () => goPanel('account') },
  ];
  const openWorker = (id) => { setProfileWorkerId(id); setView('worker-profile'); window.scrollTo({ top: 0 }); };

  const bookWorker = (w) => {
    if (user && user.role !== 'customer') { showToast('Bara kundkonton kan boka städning.'); return; }
    setBookingPreset({ workerId: w.id, workerName: w.name });
    if (user) { setPanelPage('book'); setView('customer'); window.scrollTo({ top: 0 }); }
    else { showToast(`Logga in eller skapa kundkonto för att boka ${w.name}`); setView('register-customer'); }
  };

  const bookQuick = () => {
    if (user && user.role !== 'customer') { showToast('Bara kundkonton kan boka städning.'); return; }
    setBookingPreset({ quick: true });
    if (user) { setPanelPage('book'); setView('customer'); window.scrollTo({ top: 0 }); }
    else setView('register-customer');
  };
  const onAuthed = (u) => {
    setUser(u); setImpersonation(null);
    if (u.role === 'admin') setAdminTab('problems');
    setPanelPage(u.role === 'customer' && bookingPreset ? 'book' : 'home');
    setView(u.role === 'customer' && bookingPreset ? 'customer' : panelView(u));
    window.scrollTo({ top: 0 });
  };

  return (
    <>
      <header className="top">
        <div className="top-inner">
          <Logo onClick={() => user?.role === 'admin' ? (setAdminTab('problems'), setView('admin')) : user ? goPanel('home') : setView('home')} />
          <nav className="top-nav">
            {!user && (<>
              <button className={'nav-link' + (view === 'home' ? ' active' : '')} onClick={() => setView('home')}>Hem</button>
              <button className="nav-link" onClick={() => goHomeSection('stadare')}>Städare</button>
              <button className="nav-link" onClick={() => setView('register-worker')}>Jobba</button>
              <button className="nav-link" onClick={() => setView('login')}>Logga in</button>
              <button className="btn small top-book-btn" onClick={() => setView('register-customer')}>Boka städning</button>
            </>)}
            {user?.role === 'customer' && (<>
              <button className={'nav-link' + (view === 'customer' && panelPage === 'home' ? ' active' : '')} onClick={() => goPanel('home')}>Hem</button>
              <button className={'nav-link' + (view === 'customer' && ['mine','detail','book','recurring'].includes(panelPage) ? ' active' : '')} onClick={() => goPanel('mine')}>Bokningar</button>
              <button className={'nav-link' + (view === 'customer' && ['messages','chat'].includes(panelPage) ? ' active' : '')} onClick={() => goPanel('messages')}>Meddelanden</button>
              <button className={'nav-link' + (['account','profile','address','payment','security','settings','support','idcard','docs','price','reviews','visibility','favorites'].includes(panelPage) ? ' active' : '')} onClick={() => goPanel('account')}>Konto</button>
            </>)}
            {user?.role === 'worker' && (<>
              <button className={'nav-link' + (view === 'worker' && ['home','mine','available','detail','messages','chat'].includes(panelPage) ? ' active' : '')} onClick={() => goPanel('home')}>Uppdrag</button>
              <button className={'nav-link' + (view === 'worker' && ['schedule','calendar','dayplan'].includes(panelPage) ? ' active' : '')} onClick={() => goPanel('schedule')}>Schema</button>
              <button className={'nav-link' + (view === 'worker' && ['income','payslips','payslip','history','goal'].includes(panelPage) ? ' active' : '')} onClick={() => goPanel('income')}>Saldo</button>
              <button className={'nav-link' + (['account','profile','address','payment','security','settings','support','idcard','docs','price','reviews','visibility','favorites'].includes(panelPage) ? ' active' : '')} onClick={() => goPanel('account')}>Konto</button>
            </>)}
            {user?.role === 'admin' && (<>
              <button className={'nav-link' + (view === 'admin' && ['problems'].includes(adminTab) ? ' active' : '')} onClick={() => { setAdminTab('problems'); setView('admin'); }}>Problem</button>
              <button className={'nav-link' + (view === 'admin' && ['planning','live-map','live','scheduling'].includes(adminTab) ? ' active' : '')} onClick={() => { setAdminTab('planning'); setView('admin'); }}>Planering</button>
              <button className={'nav-link' + (view === 'admin' && ['bookings','complaints','payments','payroll'].includes(adminTab) ? ' active' : '')} onClick={() => { setAdminTab('bookings'); setView('admin'); }}>Bokningar</button>
              <button className={'nav-link' + (view === 'admin' && ['customers'].includes(adminTab) ? ' active' : '')} onClick={() => { setAdminTab('customers'); setView('admin'); }}>Kunder</button>
              <button className={'nav-link' + (view === 'admin' && ['workers','applications','reviews'].includes(adminTab) ? ' active' : '')} onClick={() => { setAdminTab('workers'); setView('admin'); }}>Arbetare</button>
              <button className={'nav-link' + (view === 'admin' && ['account','overview','support','audit','settings'].includes(adminTab) ? ' active' : '')} onClick={() => { setAdminTab('account'); setView('admin'); }}>Konto</button>
            </>)}
            {user && (<>
              <span className="top-bell-wrap" style={{ position: 'relative' }}>
                <button className="bell" onClick={openNotif} aria-label="Notifikationer"><Icon name="bell" size={21} />
                  {unread > 0 && <span className="dot">{unread}</span>}
                </button>
                {showNotif && (
                  <div className="notif-panel">
                    {notifications.length === 0 && <div className="notif muted">Inga notifikationer ännu.</div>}
                    {notifications.map(n => (
                      <div key={n.id} className={'notif' + (n.is_read ? '' : ' unread')}>
                        <strong>{cleanUiText(n.title)}</strong>
                        <div className="muted">{cleanUiText(n.body)}</div>
                      </div>
                    ))}
                  </div>
                )}
              </span>
              <Avatar name={user.name} size="sm" photoUrl={user.photo_url} />
              <span className="muted top-user-name" style={{ fontWeight: 600 }}>{user.name}</span>
              <span className="chip green" title="Inloggad roll">{impersonation ? 'Testläge · ' : 'Inloggad som '}{user.role === 'admin' ? 'Admin' : user.role === 'worker' ? 'Arbetare' : 'Kund'}</span>
              <button className="btn ghost small top-logout" onClick={logout}><Icon name="logout" size={16} /> Logga ut</button>
            </>)}
          </nav>
          <div className="lang-switch" role="group" aria-label="Språk / Language">
            <button type="button" className={lang === 'sv' ? 'active' : ''} onClick={() => changeLang('sv')}>SV</button>
            <span aria-hidden="true">|</span>
            <button type="button" className={lang === 'en' ? 'active' : ''} onClick={() => changeLang('en')}>EN</button>
          </div>
          <button type="button" className="header-help-btn" aria-label="Hjälp"
            title="Hjälp" onClick={() => setShowHelp(true)}><Icon name="info" size={20} /></button>
        </div>
      </header>
      {impersonation && user && user.role !== 'admin' && (
        <div className="test-mode-bar" role="status">
          <strong>Testläge: {user.role === 'customer' ? 'Testkund' : 'Testarbetare'}</strong>
          <span className="test-mode-actions">
            {user.role === 'customer'
              ? <button type="button" className="btn small" onClick={() => switchTestAccount('worker')}>Testa som arbetare</button>
              : <button type="button" className="btn small" onClick={() => switchTestAccount('customer')}>Testa som kund</button>}
            <button type="button" className="btn small soft" onClick={returnToAdmin}>Tillbaka till admin</button>
          </span>
        </div>
      )}

      <main>
        {booting && !user ? (
          <section className="boot-splash" aria-live="polite">
            <div className="boot-card">
              <strong>Dclean</strong>
              {bootError ? (<>
                <p>{bootError}</p>
                <button type="button" className="btn" onClick={restoreSession}>Försök igen</button>
                <button type="button" className="btn ghost" onClick={() => { clearSession(); setBooting(false); setBootError(''); setView('login'); }}>Logga in igen</button>
              </>) : <p>Öppnar din panel…</p>}
            </div>
          </section>
        ) : (
        <ViewErrorBoundary resetKey={`${view}:${adminTab}:${panelPage}:${user?.id || ''}`}
          onHome={() => user?.role === 'admin' ? (setAdminTab('problems'), setView('admin')) : user ? goPanel('home') : goView('home')}>
          {view === 'home' && <Home user={user} setView={setView} onOpenWorker={openWorker} onBookWorker={bookWorker} onQuickBook={bookQuick} showToast={showToast} />}
          {view === 'worker-profile' && profileWorkerId && (
            <WorkerProfile workerId={profileWorkerId} user={user} setView={setView}
              onBack={() => setView('home')} onBookWorker={bookWorker} showToast={showToast} />
          )}
          {view === 'login' && <Auth mode="login" onAuthed={onAuthed} setView={setView} showToast={showToast} />}
          {view === 'register-customer' && <Auth mode="register" registerRole="customer" onAuthed={onAuthed} setView={setView} showToast={showToast} />}
          {view === 'register-worker' && <Auth mode="register" registerRole="worker" onAuthed={onAuthed} setView={setView} showToast={showToast} />}
          {view === 'customer' && user?.role === 'customer' && (
            <CustomerPanel key={user.id} user={user} setUser={setUser} showToast={showToast}
              page={panelPage} setPage={setPanelPage}
              settings={{ lang, changeLang, onHelp: () => setShowHelp(true), onLogout: logout, onSupport: () => goPanel('support'), showToast }}
              preset={bookingPreset} clearPreset={() => setBookingPreset(null)} onOpenWorker={openWorker} />
          )}
          {view === 'worker' && user?.role === 'worker' && (
            <WorkerPanel key={user.id} user={user} setUser={setUser} showToast={showToast}
              page={panelPage} setPage={setPanelPage}
              settings={{ lang, changeLang, onHelp: () => setShowHelp(true), onLogout: logout, onSupport: () => goPanel('support'), showToast }} />
          )}
          {view === 'admin' && user?.role === 'admin' && (
            <AdminPanel showToast={showToast} tab={adminTab} setTab={setAdminTab} user={user} onLogout={logout}
              testAccountsEnabled={testAccountsEnabled} onTestAccount={startTestAccount}
              settings={{ lang, changeLang, onHelp: () => setShowHelp(true),
                onLogout: logout, onSupport: () => { setAdminTab('support'); setView('admin'); }, showToast }} />
          )}
          {((view === 'customer' && user?.role !== 'customer')
            || (view === 'worker' && user?.role !== 'worker')
            || (view === 'admin' && user?.role !== 'admin')
            || (view === 'worker-profile' && !profileWorkerId)
            || !['home','worker-profile','login','register-customer','register-worker','customer','worker','admin'].includes(view)) && (
            <section className="boot-splash"><div className="boot-card">
              <strong>Sidan hittades inte</strong>
              <p>Vi tar dig till rätt startsida.</p>
              <button type="button" className="btn" onClick={() => user?.role === 'admin'
                ? (setAdminTab('problems'), setView('admin')) : user ? goPanel('home') : goView('home')}>Till startsidan</button>
            </div></section>
          )}
        </ViewErrorBoundary>
        )}
      </main>

      <nav className="mobile-bottom-nav" aria-label="Mobilmeny" style={{ gridTemplateColumns: `repeat(${bottomItems.length}, minmax(0, 1fr))` }}>
        {bottomItems.map(item => (
          <button key={item.key} type="button" className={(item.active ? 'active' : '') + (item.danger ? ' danger' : '')}
            aria-current={item.active ? 'page' : undefined} onClick={item.onClick}>
            <span className="mobile-nav-icon" aria-hidden="true"><Icon name={item.icon} size={22} />
              {item.badge > 0 && <span className="mobile-nav-badge">{item.badge}</span>}
            </span>
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      {user && user.role !== 'admin' && panelPage !== 'support' && panelPage !== 'chat' && (
        <DraggableAiButton onOpen={() => goPanel('support')} />
      )}

      {user?.role !== 'admin' && (<footer className="foot">
        <div className="inner">
          <span><strong>Dclean</strong> – snabb och smidig städning för hem, kontor och lokal.</span>
          <span>Grundat av Omid Nikzad, systemutvecklare. Betalningen släpps först när arbetet är slutfört.</span>
        </div>
      </footer>)}
      {jobOffer && user?.role === 'worker' && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Nytt städuppdrag">
          <div className="modal-card offer-popup">
            <h2>Nytt städuppdrag nära dig!</h2>
            <p className="offer-popup-main">
              <strong>{jobOffer.service_name}</strong> · {fmtDate(jobOffer.date)} kl {jobOffer.time} · {jobOffer.hours} tim
            </p>
            <p className="muted">
              {jobOffer.exact_address || jobOffer.area}
              {jobOffer.distance_km !== null && jobOffer.distance_km !== undefined
                ? ` · ca ${jobOffer.distance_km} km från dig` : ''}
            </p>
            <TravelPlanBox plan={jobOffer.travel_plan} />
            <OfferPayBox breakdown={jobOffer.pay_breakdown} workerAmount={jobOffer.worker_amount} />
            <p className="muted small-text">
              Först att acceptera får uppdraget. Att läsa erbjudandet reserverar ingenting.
              {jobOffer.expires_at ? ` Gäller till ${fmtDate(jobOffer.expires_at)}.` : ''}
            </p>
            <button type="button" className="btn block big-cta" onClick={async () => {
              try {
                await api(`/api/bookings/${jobOffer.booking_id}/accept`, {
                  method: 'POST',
                  body: { travel_confirmed: Boolean(jobOffer.travel_plan?.requires_confirmation) },
                });
                setJobOffer(null);
                showToast('Uppdraget är ditt! Det ligger nu i ditt schema.');
                goPanel('schedule');
              } catch (err) { showToast(err.message); setJobOffer(null); }
            }}>Jag hinner – acceptera</button>
            <button type="button" className="btn ghost block" style={{ marginTop: 10 }}
              onClick={async () => {
                try {
                  if (jobOffer.offer_id) {
                    await api(`/api/worker/offers/${jobOffer.offer_id}/decline`, {
                      method: 'POST', body: { reason: 'För tight restid' },
                    });
                  } else {
                    await api(`/api/bookings/${jobOffer.booking_id}/decline-offer`, {
                      method: 'POST', body: { reason: 'För tight restid' },
                    });
                  }
                  showToast('Skickat vidare utan påföljd.');
                } catch (err) { showToast(err.message); }
                setJobOffer(null);
              }}>För tight – skicka vidare</button>
            <button type="button" className="btn ghost block" style={{ marginTop: 10 }}
              onClick={async () => {
                if (jobOffer.offer_id) {
                  await api(`/api/worker/offers/${jobOffer.offer_id}/seen`, { method: 'POST' }).catch(() => {});
                }
                setJobOffer(null);
                goPanel('available');
              }}>Visa senare under Lediga uppdrag</button>
          </div>
        </div>
      )}
      {showHelp && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Hjälp">
          <div className="modal-card help-card">
            <h2>Hjälp – så fungerar Dclean</h2>
            <h3>Boka städning</h3>
            <p>Logga in med Mobilt BankID eller e-post. Du måste vara minst 18 år.
              Välj städare själv eller snabbokning till närmaste lediga. Betalningen hålls
              tills arbetet är klart.</p>
            <h3>Jobba hos Dclean</h3>
            <p>Registrera dig som arbetare, komplettera profilen och vänta på admins godkännande.
              Du väljer egna tider i kalendern och tar med eget material eller använder kundens,
              enligt bokningen.</p>
            <h3>Trygghetsgaranti</h3>
            <p>Inte nöjd? Reklamera i appen inom 48 timmar med beskrivning och bild.
              Utbetalningen fryses och admin beslutar om omstädning, prisavdrag eller full utbetalning.</p>
            <h3>Säkerhet</h3>
            <p>All kommunikation sker i appen – privata telefonnummer byts aldrig.
              Arbetaren har SOS-knapp under uppdraget. Vid akut fara ring alltid 112.</p>
            <h3>Språk och påminnelser</h3>
            <p>Byt språk med SV | EN. Du får påminnelser i appen före bokningen
              med tid och materialchecklista.</p>
             {user && user.role !== 'admin' && (
              <button type="button" className="btn block" style={{ marginTop: 18 }}
                onClick={() => { setShowHelp(false); goPanel('support'); }}>
                <Icon name="sparkles" size={18} /> Fråga AI-assistenten
              </button>
            )}
            <button type="button" className="btn ghost block" style={{ marginTop: 10 }} onClick={() => setShowHelp(false)}>Stäng</button>
          </div>
        </div>
      )}
      {user?.must_change_password && (
        <MustChangePassword user={user} setUser={setUser} showToast={showToast} onLogout={logout} />
      )}
      {toast && <div className="toast">{toast}</div>}
    </>
  );
}

/* ============================ Startsida ============================ */

/* RUT-kalkylator: pris före/efter 50 % RUT-avdrag. */
function RutCalculator({ services }) {
  const [hours, setHours] = useState(3);
  const [rate, setRate] = useState(349);
  const [perMonth, setPerMonth] = useState(2);
  useEffect(() => {
    const hem = (services || []).find(x => /hemstäd/i.test(x.name)) || (services || [])[0];
    if (hem?.price_per_hour) setRate(hem.price_per_hour);
  }, [services]);
  const gross = Math.round(hours * rate);
  const rut = Math.round(gross * 0.5);
  const net = gross - rut;
  return (
    <section className="rut-card reveal" aria-label="RUT-kalkylator">
      <div className="rut-text">
        <h2> Räkna ut ditt pris med RUT</h2>
        <p>Med <strong>RUT-avdrag</strong> betalar du bara <strong>hälften av arbetskostnaden</strong> för hemstädning.
          Dra i reglagen och se vad städningen kostar före och efter RUT.</p>
        <p className="muted small-text">Uppskattning: RUT ger 50 % av arbetskostnaden om du har rätt till avdraget.
          Priserna i appen visas före RUT.</p>
      </div>
      <div className="rut-controls">
        <label>Antal timmar: <strong>{hours} tim</strong></label>
        <input type="range" min="1" max="8" step="0.5" value={hours}
          onChange={e => setHours(Number(e.target.value))} aria-label="Antal timmar" />
        <label>Timpris: <strong>{kr(rate)}/tim</strong></label>
        <input type="range" min="250" max="600" step="10" value={rate}
          onChange={e => setRate(Number(e.target.value))} aria-label="Timpris" />
        <label>Tillfällen per månad</label>
        <select value={perMonth} onChange={e => setPerMonth(Number(e.target.value))}>
          <option value={1}>1 gång (var fjärde vecka)</option>
          <option value={2}>2 gånger (varannan vecka)</option>
          <option value={4}>4 gånger (varje vecka)</option>
        </select>
      </div>
      <div className="rut-result">
        <div className="price-row"><span>Pris före RUT</span><span>{kr(gross)}</span></div>
        <div className="price-row rut-save"><span>RUT-avdrag (50 %)</span><span>-{kr(rut)}</span></div>
        <div className="price-row total"><span>Du betalar</span><span>{kr(net)}</span></div>
        <p className="muted small-text">Cirka {kr(Math.round(net / hours))}/tim efter RUT ·
          {' '}{kr(net * perMonth)}/månad vid {perMonth} tillfälle{perMonth > 1 ? 'n' : ''}</p>
        <p className="rut-note"> Återkommande bokning ger dessutom 3–10 % rabatt.</p>
      </div>
    </section>
  );
}

function Home({ user, setView, onOpenWorker, onBookWorker, onQuickBook, showToast }) {
  const [services, setServices] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState({ postal: user?.postal_code || '', q: '', sort: 'recommended', serviceId: '', date: '', time: '10:00', hours: 2 });
  const [showMap, setShowMap] = useState(false);
  const { pos, locating, locate } = useMyPosition(showToast);
  useEffect(() => {
    if (pos) { setFilters(f => ({ ...f, sort: 'nearest' })); setShowMap(true); }
  }, [pos]); // eslint-disable-line
  // Mjuka in-animationer när sektioner scrollas fram
  useEffect(() => {
    const els = document.querySelectorAll('.reveal:not(.in)');
    if (!('IntersectionObserver' in window)) { els.forEach(el => el.classList.add('in')); return; }
    const io = new IntersectionObserver((es) => es.forEach(e => {
      if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
    }), { threshold: 0.08 });
    els.forEach(el => io.observe(el));
    return () => io.disconnect();
  });

  useEffect(() => { api('/api/services').then(d => setServices(adminRows(d))).catch(() => {}); }, []);

  const loadWorkers = (f = filters) => {
    setLoading(true); setError('');
    api('/api/workers' + qs({ postal: f.postal, sort: f.sort, q: f.q, serviceId: f.serviceId, date: f.date, time: f.date ? f.time : '', hours: f.hours,
      lat: pos?.lat, lng: pos?.lng }))
      .then(d => setWorkers(Array.isArray(d) ? d : (d.workers || [])))
      .catch(err => { setWorkers([]); setError(err.message); })
      .finally(() => setLoading(false));
  };
  // Ladda om vid sortering/tjänstbyte direkt; text/postnummer via Sök-knappen.
  useEffect(() => { loadWorkers(); }, [filters.sort, filters.serviceId, pos]); // eslint-disable-line

  const setF = (k) => (e) => setFilters(f => {
    const next = { ...f, [k]: e.target.value };
    if (k === 'date' && isPastSlot(next.date, next.time)) next.time = nextFutureTime();
    return next;
  });
  const search = (e) => {
    e?.preventDefault();
    if (filters.postal && filters.sort === 'recommended') loadWorkers();
    else loadWorkers();
    document.getElementById('stadare')?.scrollIntoView({ behavior: 'smooth' });
  };
  const favChanged = (id, now) => setWorkers(ws => ws.map(w => (w.id === id ? { ...w, is_favorite: now } : w)));

  return (
    <>
      <section className="hero">
        <img className="hero-logo" src="/dclean-logo.jpg" alt="Dclean.se – Digital Cleaning" />
        <p className="hero-kicker">Dclean · Hem · Kontor · Lokal</p>
        <h1>Snabb &amp; billig städning,<br />bokad på en minut</h1>
        <p>Dclean kopplar dig med granskade städare nära dig. Välj din egen favorit bland profiler med betyg och recensioner – eller låt oss skicka den närmaste lediga direkt. Du betalar tryggt i appen och pengarna släpps först när jobbet är klart.</p>
        <form className="search-bar" onSubmit={search}>
          <div className="field">
            <label htmlFor="hero-postal">Postnummer</label>
            <input id="hero-postal" inputMode="numeric" placeholder="T.ex. 211 45" value={filters.postal} onChange={setF('postal')} />
          </div>
          <div className="field">
            <label htmlFor="hero-q">Sök städare</label>
            <input id="hero-q" placeholder="Namn, område, färdighet…" value={filters.q} onChange={setF('q')} />
          </div>
          <button className="btn coral" type="submit"> Sök</button>
        </form>
        <div className="hero-cta">
          <button type="button" className="btn coral" onClick={() => {
            document.getElementById('stadare')?.scrollIntoView({ behavior: 'smooth' });
          }}> Välj städare själv</button>
          <button type="button" className="btn hero-ghost" onClick={onQuickBook}> Snabbokning – närmaste lediga</button>
          <button type="button" className="btn hero-ghost" onClick={locate} disabled={locating}>
            {locating ? 'Hittar position…' : pos ? 'Position aktiv' : 'Använd min position'}
          </button>
        </div>
        <div className="hero-points">
          <span><Icon name="check" size={14} /> Granskade &amp; godkända städare</span><span><Icon name="check" size={14} /> Hem, kontor &amp; lokal</span><span><Icon name="check" size={14} /> Betyg från riktiga kunder</span><span><Icon name="check" size={14} /> Betalning släpps efter slutfört jobb</span>
        </div>
      </section>

      <h2 className="section reveal">Våra tjänster</h2>
      <p className="muted">Priserna gäller vid ”Snabbast möjligt”. Väljer du en egen städare gäller städarens timpris.</p>
      <div className="grid">
        {services.map(s => (
          <div className="card hoverable" key={s.id} onClick={() => {
            setFilters(f => ({ ...f, serviceId: String(s.id) }));
            document.getElementById('stadare')?.scrollIntoView({ behavior: 'smooth' });
          }}>
            <div className="service-icon"><Icon name={serviceIconName(s)} size={30} /></div>
            <h3>{s.name}</h3>
            <p className="muted">{s.description}</p>
            <p className="price" style={{ marginTop: 12 }}>{kr(s.price_per_hour)}<span className="per"> / timme</span></p>
          </div>
        ))}
      </div>

      <RutCalculator services={services} />

      <h2 className="section reveal" id="stadare">Våra städare{pos ? ' nära dig' : ''}</h2>
      <p className="muted">Rekommenderade sorteras rättvist efter feedback, slutförda jobb, pålitlighet, svarstid, nivå, avstånd och tillgänglighet. Nya städare får introduktionspoäng och rotation så de kan få sina första jobb. Du kan också välja billigast, bäst betyg eller närmast.</p>
      <p className="muted">Alla städare är granskade och godkända av admin innan de får ta uppdrag. Klicka på ett kort för profil, jobbgalleri och recensioner – eller snabboka så skickas uppdraget automatiskt till närmaste lediga.</p>

      <form className="filters" onSubmit={search}>
        <div className="f">
          <label>Postnummer (för avstånd)</label>
          <input inputMode="numeric" placeholder="211 45" value={filters.postal} onChange={setF('postal')} />
        </div>
        <div className="f">
          <label>Sök</label>
          <input placeholder="Namn, område, språk…" value={filters.q} onChange={setF('q')} />
        </div>
        <div className="f">
          <label>Tjänst</label>
          <select value={filters.serviceId} onChange={setF('serviceId')}>
            <option value="">Alla tjänster</option>
            {services.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <div className="f">
          <label>Datum (ledig i kalender)</label>
          <input type="date" min={todayKey()} value={filters.date} onChange={setF('date')} />
        </div>
        <div className="f">
          <label>Tid</label>
          <input type="time" value={filters.time} onChange={setF('time')} disabled={!filters.date}
            min={filters.date === todayKey() ? nextFutureTime() : undefined} />
        </div>
        <div className="f">
          <label>Timmar</label>
          <input type="number" min="1" max="12" step="0.5" value={filters.hours} onChange={setF('hours')} disabled={!filters.date} />
        </div>
        <div className="f">
          <label>Sortera</label>
          <select value={filters.sort} onChange={setF('sort')}>
            <option value="recommended">Rekommenderade</option>
            <option value="cheapest">Billigast</option>
            <option value="best_rated">Bäst betyg</option>
            <option value="nearest">Närmast</option>
          </select>
        </div>
        <button className="btn" type="submit">Sök städare</button>
        <button className="btn soft" type="button" onClick={locate} disabled={locating}>
          {locating ? 'Hittar…' : 'Närmast mig'}
        </button>
        <button className="btn ghost" type="button" onClick={() => setShowMap(v => !v)}>
          {showMap ? 'Visa lista' : 'Visa karta'}
        </button>
        {(filters.q || filters.serviceId || filters.postal || filters.date) && (
          <button className="btn ghost" type="button" onClick={() => {
            const cleared = { postal: '', q: '', sort: 'recommended', serviceId: '', date: '', time: '10:00', hours: 2 };
            setFilters(cleared);
            loadWorkers(cleared);
          }}>
            Rensa
          </button>
        )}
      </form>

      {showMap && !loading && workers.length > 0 && (
        <WorkerMap workers={workers} center={pos} onOpen={onOpenWorker} />
      )}
      {error && <div className="error">Kunde inte hämta städare: {error}</div>}
      {loading
        ? <p className="muted" style={{ marginTop: 22 }}>Hämtar städare…</p>
        : workers.length === 0
          ? <div style={{ marginTop: 20 }}><Empty title="Inga städare hittades" text="Prova ett annat postnummer eller rensa filtren." /></div>
          : (
            <div className="grid">
              {workers.map(w => (
                <WorkerCard key={w.id} w={w} user={user} onOpen={onOpenWorker} onBook={onBookWorker}
                  onFavoriteChange={favChanged} showToast={showToast} setView={setView} />
              ))}
            </div>
          )}

      <section className="guarantee-card reveal" aria-label="Trygghetsgaranti">
        <div className="guarantee-icon"><Icon name="shield" size={34} /></div>
        <div>
          <h2>Dclean Trygghetsgaranti</h2>
          <p>Alla kunder och arbetare är minst 18 år och identiteten verifieras med Mobilt BankID.
            Betalningen hålls tills arbetet är klart. Är du inte nöjd reklamerar du i appen inom
            48 timmar med beskrivning och bild – utbetalningen fryses och admin granskar
            före/efter-bilder och beslutar om omstädning, prisavdrag eller full utbetalning.</p>
          <p className="muted">Arbetaren har SOS-knapp under uppdraget som larmar admin direkt.
            Du får påminnelser före städningen med tid och materialchecklista.</p>
        </div>
      </section>
      <h2 className="section reveal">Så fungerar det</h2>
      <div className="steps">
        <div className="card reveal"><div className="step-num">1</div><h3>Boka på ditt sätt</h3><p className="muted"><strong>Välj städare själv</strong> bland profiler med betyg, galleri och recensioner – eller <strong>snabboka</strong> så går uppdraget automatiskt till närmaste lediga. Betalningen godkänns och reserveras säkert vid bokning.</p></div>
        <div className="card reveal"><div className="step-num">2</div><h3>Städaren kommer</h3><p className="muted">Din valda städare får uppdraget direkt – vid snabbokning accepterar första lediga städare nära dig. Varje städare har ett personligt Dclean-ID som du kontrollerar vid dörren, så du vet att rätt person kommer.</p></div>
        <div className="card reveal"><div className="step-num">3</div><h3>Rent &amp; klart</h3><p className="muted">Du behöver inte göra något efteråt. Betalningen släpps automatiskt efter 48 timmar om du inte reklamerar. Feedback är valfri.</p></div>
      </div>

      <section id="jobba" className="cta-band reveal">
        <div>
          <h2>Jobba hos Dclean – tjäna pengar på dina villkor</h2>
          <p>Så enkelt är det att börja: skapa konto, fyll i din profil och ladda upp CV. När admin har granskat och godkänt dig blir kontot aktivt och du kan ta emot uppdrag nära dig. Du bestämmer själv dina tider, sätter ditt timpris med hjälp av vårt prisförslag och får betalt efter varje slutfört jobb – direkt till ditt bankkonto.</p>
          <ul className="checklist light">
            <li><span className="ok"><Icon name="check" size={15} /></span> Bestäm själv när och var du jobbar</li>
            <li><span className="ok"><Icon name="check" size={15} /></span> Sätt ditt eget pris – vi föreslår ett rimligt spann</li>
            <li><span className="ok"><Icon name="check" size={15} /></span> Följ saldo och utbetalningar i appen</li>
          </ul>
        </div>
        <button className="btn coral" onClick={() => setView('register-worker')}>Ansök som städare</button>
      </section>

      <section id="om-oss" className="about card reveal">
        <h2>Om Dclean</h2>
        <p>Dclean föddes ur en enkel idé: det ska vara snabbt, smidigt och tryggt att få professionell städning – och lika enkelt för duktiga städare att hitta uppdrag och tjäna pengar på egna villkor.</p>
        <p>Idén och plattformen skapades av <strong>Omid Nikzad</strong>, systemutvecklare, som byggde Dclean från grunden: bokning, profiler med recensioner, säker betalning och granskning av alla städare innan de får ta uppdrag.</p>
        <p className="muted">Vår vision är att bli det självklara valet för hem-, kontors- och lokalstädning – med kvalitet, transparens och nöjda kunder och städare i centrum.</p>
      </section>
    </>
  );
}

/* ============================ Arbetarprofil ============================ */

function WorkerProfile({ workerId, user, setView, onBack, onBookWorker, showToast }) {
  const [w, setW] = useState(null);
  const [error, setError] = useState('');
  const [lightbox, setLightbox] = useState(null);
  useEffect(() => {
    api(`/api/workers/${workerId}`).then(d => setW(d.worker || d)).catch(err => setError(err.message));
  }, [workerId]);

  if (error) return <><button className="btn ghost small" onClick={onBack}><Icon name="arrowLeft" size={15} /> Tillbaka</button><div className="error">{error}</div></>;
  if (!w) return <p className="muted">Hämtar profil…</p>;

  const rate = workerRate(w);
  const reviews = w.reviews || [];
  const breakdown = w.rating_breakdown || {};
  const maxBar = Math.max(1, ...[5, 4, 3, 2, 1].map(n => Number(breakdown[n] || breakdown[String(n)] || 0)));
  const fav = async () => {
    if (!user) { showToast('Logga in som kund för att spara favoriter'); setView('login'); return; }
    try { const now = await toggleFavoriteApi(w.id); setW({ ...w, is_favorite: now }); showToast(now ? 'Sparad som favorit' : 'Borttagen från favoriter'); }
    catch (err) { showToast( err.message); }
  };

  return (
    <>
      <button className="btn ghost small" onClick={onBack}><Icon name="arrowLeft" size={15} /> Alla städare</button>
      <div className="two-col">
        <div>
          <div className="card profile-card">
            <div className="profile-cover">
              {(w.gallery?.[0]?.url || w.cover_url)
                ? <img src={w.gallery?.[0]?.url || w.cover_url} alt="" />
                : <div className="profile-cover-fallback"></div>}
              <span className={'profile-avail ' + (w.available ? 'on' : 'off')}>
                {w.available ? 'Tillgänglig' : 'Upptagen just nu'}
              </span>
            </div>
            <div className="profile-head">
              <Avatar name={w.name} size="xl" photoUrl={w.photo_url} />
              <div style={{ minWidth: 0 }}>
                <h2 className="page-title">{w.name} {w.bankid_verified && <span className="verified-badge" title="BankID-verifierad"><Icon name="shield" size={15} /></span>} <LevelBadge level={w.level} /></h2>
                {w.headline && <p className="profile-headline">{w.headline}</p>}
                <RatingLine w={w} />
                <p className="muted" style={{ marginTop: 4 }}>
                   {placeText(w) || 'Område ej angivet'}{distText(w) ? ` · ${distText(w)}` : ''}
                </p>
              </div>
            </div>
            <div className="profile-stats">
              <div><strong>{w.rating_count ? <><Icon name="star" size={16} filled /> {Number(w.rating_avg || 0).toFixed(1).replace('.', ',')}</> : 'Ny'}</strong><span>Betyg</span></div>
              <div><strong>{w.completed_jobs || 0}</strong><span>Slutförda jobb</span></div>
              <div><strong>{w.experience_years > 0 ? w.experience_years + ' år' : '–'}</strong><span>Erfarenhet</span></div>
              <div><strong>{w.rating_count || 0}</strong><span>Recensioner</span></div>
            </div>
            {w.level && (
              <div className="level-box">
                <strong>{w.level.name}-städare</strong>
                <span className="muted"> · {w.level.completed_jobs} slutförda jobb · {w.level.rating_count} recensioner
                  {w.level.next_level
                    ? <> · Nästa nivå {cleanUiText(w.level.next_level.label || w.level.next_level.name)}: {w.level.next_level.text}</>
                    : ' · Högsta nivån – visas först i katalogen'}</span>
              </div>
            )}
            {w.bio && <p style={{ marginTop: 18 }}>{w.bio}</p>}
            <div className="chips" style={{ marginTop: 16 }}>
              {toList(w.badges).map((b, i) => <BadgeChip badge={b} key={(b && b.key) || cleanUiText(b?.label || b) || i} />)}
              {w.bankid_verified && <span className="chip teal"> BankID-verifierad</span>}
              {w.phone_verified && <span className="chip teal"> SMS-verifierad</span>}
            </div>
            <div className="form-grid" style={{ marginTop: 10 }}>
              {toList(w.languages).length > 0 && (
                <div><label>Språk</label>
                  <div className="chips">{toList(w.languages).map(l => <span className="chip" key={l}> {l}</span>)}</div>
                </div>
              )}
              {toList(w.skills).length > 0 && (
                <div><label>Färdigheter</label>
                  <div className="chips">{toList(w.skills).map(s => <span className="chip teal" key={s}> {s}</span>)}</div>
                </div>
              )}
            </div>
            <div className="info-box" style={{ marginTop: 18 }}>
              <strong> Material &amp; utrustning</strong>
              <p style={{ margin: '6px 0 0' }}>{suppliesChip(w)}</p>
              {suppliesOf(w).note && <p className="muted" style={{ margin: '6px 0 0' }}>{suppliesOf(w).note}</p>}
              <p className="muted small-text" style={{ margin: '8px 0 0' }}>
                Städarna på Dclean är självständiga och ansvarar för sitt eget material –
                Dclean levererar inga medel eller utrustning. Vid bokning väljer du
                materialalternativ och får en förberedelse-checklista.
                {suppliesOf(w).brings_own && suppliesOf(w).fee > 0
                  ? `Materialtillägget (${kr(suppliesOf(w).fee)}/tillfälle) går oavkortat till städaren.`
                  : ''}
              </p>
            </div>
            {(w.gallery || []).length > 0 && (
              <>
                <h3 style={{ marginTop: 24 }}> Jobbgalleri</h3>
                <div className="gallery-grid profile-gallery">
                  {w.gallery.map(g => (
                    <figure key={g.id} className="gallery-item" onClick={() => setLightbox(g)} role="button" tabIndex={0}
                      onKeyDown={(e) => { if (e.key === 'Enter') setLightbox(g); }}>
                      <img src={g.url} alt={g.caption || 'Bild från utfört jobb'} loading="lazy" />
                      {g.caption && <figcaption>{g.caption}</figcaption>}
                    </figure>
                  ))}
                </div>
              </>
            )}
          </div>
          {lightbox && (
            <div className="lightbox" onClick={() => setLightbox(null)} role="dialog" aria-label="Förstorad bild">
              <img src={lightbox.url} alt={lightbox.caption || 'Bild från utfört jobb'} />
              {lightbox.caption && <p>{lightbox.caption}</p>}
              <button type="button" className="btn ghost small">Stäng</button>
            </div>
          )}

          <div className="card" style={{ marginTop: 20 }}>
            <h3> Feedback från kunder {w.rating_count ? `· betyg ${Number(w.rating_avg || 0).toFixed(1).replace('.', ',')} av 5 (${w.rating_count})` : ''}</h3>
            {w.rating_count > 0 && (
              <div style={{ margin: '14px 0 6px', maxWidth: 420 }}>
                {[5, 4, 3, 2, 1].map(n => {
                  const count = Number(breakdown[n] || breakdown[String(n)] || 0);
                  return (
                    <div className="breakdown-row" key={n}>
                      <span style={{ width: 42 }}><Icon name="star" size={13} filled /> {n}</span>
                      <div className="bar"><div className="fill" style={{ width: `${(count / maxBar) * 100}%` }} /></div>
                      <span className="muted" style={{ width: 28 }}>{count}</span>
                    </div>
                  );
                })}
              </div>
            )}
            {reviews.length === 0
              ? <p className="muted" style={{ marginTop: 10 }}>Inga recensioner ännu – bli den första att boka {w.name.split(' ')[0]}!</p>
              : reviews.map(r => (
                <div className="review-card" key={r.id}>
                  <div className="worker-head">
                    <Avatar name={r.customer_name || 'Kund'} size="sm" />
                    <div>
                      <strong>{r.customer_name || 'Kund'}</strong>
                      <div className="muted small-text">{fmtDate(r.created_at)}</div>
                    </div>
                    <span style={{ marginLeft: 'auto' }}><Stars value={r.stars} /></span>
                  </div>
                  {r.text && <p style={{ marginTop: 10 }}>{r.text}</p>}
                </div>
              ))}
          </div>
        </div>

        <aside className="card sticky-card">
          {rate
            ? <p className="price">{kr(rate)}<span className="per"> / timme</span></p>
            : <p className="muted">Pris enligt vald tjänst</p>}
          <p className="muted" style={{ margin: '8px 0 16px' }}>
            Serviceavgiften ingår i priset. Betalningen reserveras vid bokning och släpps automatiskt till {w.name.split(' ')[0]} 48 timmar efter slutfört arbete om ingen reklamation görs.
          </p>
          <button className="btn block booking-submit" onClick={() => onBookWorker(w)}> Boka {w.name.split(' ')[0]} direkt</button>
          {(!user || user.role === 'customer') && (
            <button className="btn ghost block" style={{ marginTop: 10 }} onClick={fav}>
              <Icon name="heart" size={16} filled={!!w.is_favorite} /> {w.is_favorite ? 'Sparad som favorit' : 'Spara som favorit'}
            </button>
          )}
          <p className="muted small-text" style={{ marginTop: 14 }}><Icon name="check" size={14} /> Granskad och godkänd av admin</p>
          <p className="muted small-text">{suppliesChip(w)}</p>
          {w.calendar && (
            <div style={{ marginTop: 18 }}>
              <h3><Icon name="calendar" size={17} /> Lediga dagar</h3>
              <AvailabilityCalendar calendar={w.calendar} compact />
            </div>
          )}
        </aside>
      </div>
    </>
  );
}

/* ===================== Kontoaktivering: e-post- eller SMS-kod ===================== */

function SmsVerify({ user, setUser, showToast, initialSms = null, initialEmail = null, onVerified = null }) {
  const activated = user.phone_verified || user.email_verified;
  const [method, setMethod] = useState(initialEmail?.sent || initialEmail?.test_code ? 'email'
    : (user.has_email && !initialSms?.sent ? 'email' : 'sms'));
  const [code, setCode] = useState('');
  const [phone, setPhone] = useState(user.phone || '');
  const [email, setEmail] = useState(user.has_email ? user.email : '');
  const [sms, setSms] = useState(initialSms);
  const [mail, setMail] = useState(initialEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retryAfter, setRetryAfter] = useState(0);

  useEffect(() => { setPhone(user.phone || ''); }, [user.phone]);
  useEffect(() => {
    if (!initialSms && !user.phone_verified) {
      api('/api/auth/sms/status')
        .then(d => setSms(prev => prev?.test_code ? prev : d.sms_verification))
        .catch(() => {});
    }
    if (!initialEmail && !user.email_verified) {
      api('/api/auth/email/status')
        .then(d => setMail(prev => prev?.test_code ? prev : d.email_verification))
        .catch(() => {});
    }
  }, []); // eslint-disable-line
  useEffect(() => {
    if (retryAfter <= 0) return undefined;
    const t = setInterval(() => setRetryAfter(v => Math.max(0, v - 1)), 1000);
    return () => clearInterval(t);
  }, [retryAfter > 0]); // eslint-disable-line

  if (activated) {
    return (
      <p style={{ marginTop: 10 }}>
        {user.email_verified && <><span className="badge approved"> E-post aktiverad</span>{' '}</>}
        {user.phone_verified
          ? <span className="badge approved"> SMS-verifierad</span>
          : <span className="badge pending"> SMS ej verifierad – kan göras senare</span>}
        <span className="muted"> Kontot är aktiverat
          {user.email_verified && user.email_verified_at ? ` via e-post (${fmtDate(user.email_verified_at)})` : ''}
          {user.phone_verified && user.phone_verified_at ? ` · mobil ${user.phone_masked || ''} (${fmtDate(user.phone_verified_at)})` : ''}.
        </span>
      </p>
    );
  }

  const isEmail = method === 'email';
  const status = isEmail ? mail : sms;
  const ttlMinutes = Math.max(1, Math.round((status?.code_ttl_seconds || (isEmail ? 900 : 600)) / 60));

  const sendCode = async () => {
    setBusy(true); setError('');
    try {
      const d = isEmail
        ? await api('/api/auth/email/send', { method: 'POST', body: { email } })
        : await api('/api/auth/sms/send', { method: 'POST', body: { phone } });
      const v = isEmail ? d.email_verification : d.sms_verification;
      if (isEmail) setMail(v); else setSms(v);
      setRetryAfter(v?.resend_cooldown_seconds || 0);
      if (d.user && setUser) setUser(d.user);
      showToast(v?.test_mode
        ? 'Testkod skapad – se koden nedan'
        : isEmail ? 'Kod skickad till din e-post' : 'SMS-kod skickad till ditt mobilnummer');
    } catch (err) {
      setError(err.message);
      const match = String(err.message).match(/Vänta (\d+) sekunder/);
      if (match) setRetryAfter(Number(match[1]));
    }
    setBusy(false);
  };

  const verify = async (e) => {
    e.preventDefault(); e.stopPropagation();
    setBusy(true); setError('');
    try {
      const d = isEmail
        ? await api('/api/auth/email/verify', { method: 'POST', body: { code } })
        : await api('/api/auth/sms/verify', { method: 'POST', body: { code } });
      if (d.user && setUser) setUser(d.user);
      if (isEmail) setMail(d.email_verification); else setSms(d.sms_verification);
      showToast('Kontot är aktiverat');
      if (onVerified) onVerified(d.user || user);
    } catch (err) { setError(err.message); }
    setBusy(false);
  };

  return (
    <div className="info-box" style={{ marginTop: 14 }}>
      <h3 style={{ marginTop: 0 }}> Aktivera kontot med kod</h3>
      <p className="muted">
        {user.role === 'worker'
          ? 'Du måste aktivera kontot innan du kan ta städuppdrag.'
          : 'Du måste aktivera kontot innan du kan boka städning.'}
        {' '}Välj kod via e-post eller SMS – koden har 6 siffror och gäller i {ttlMinutes} minuter.
        Mobilnumret ska finnas i profilen och kan SMS-verifieras senare.
      </p>
      <div className="role-cards" style={{ marginTop: 10 }}>
        <button type="button" className={'mode-card' + (isEmail ? ' active' : '')}
          onClick={() => { setMethod('email'); setError(''); setCode(''); }}>
          <h4> Kod via e-post</h4><p className="muted">Gratis och direkt</p>
        </button>
        <button type="button" className={'mode-card' + (!isEmail ? ' active' : '')}
          onClick={() => { setMethod('sms'); setError(''); setCode(''); }}>
          <h4> Kod via SMS</h4><p className="muted">Till ditt mobilnummer</p>
        </button>
      </div>
      {status?.test_mode && status?.test_code && (
        <p style={{ marginTop: 10 }}>
          <span className="badge pending">TESTLÄGE</span>{' '}
          Din testkod är <strong style={{ fontSize: 20, letterSpacing: 2 }}>{status.test_code}</strong>
          <span className="muted"> (inget riktigt {isEmail ? 'mejl' : 'SMS'} skickades)</span>
        </p>
      )}
      {status?.error && <div className="error" style={{ marginTop: 10 }}>{status.error}</div>}
      {error && <div className="error" style={{ marginTop: 10 }}>{error}</div>}
      <div className="form-grid" style={{ marginTop: 12 }}>
        <div>
          <label>{isEmail ? 'E-postadress' : 'Mobilnummer'}</label>
          {isEmail
            ? <input type="email" autoComplete="email" value={email}
                onChange={e => setEmail(e.target.value)} placeholder="namn@exempel.se" />
            : <input inputMode="tel" autoComplete="tel" value={phone}
                onChange={e => setPhone(e.target.value)} placeholder="07X-XXX XX XX" />}
        </div>
        <div>
          <label>&nbsp;</label>
          <button type="button" className="btn soft block" disabled={busy || retryAfter > 0} onClick={sendCode}>
            {retryAfter > 0 ? `Skicka ny kod om ${retryAfter} s`
              : status?.sent ? `Skicka ny ${isEmail ? 'e-postkod' : 'SMS-kod'}`
              : `Skicka ${isEmail ? 'e-postkod' : 'SMS-kod'}`}
          </button>
        </div>
      </div>
      <form onSubmit={verify}>
        <div className="form-grid" style={{ marginTop: 4 }}>
          <div>
            <label>6-siffrig kod</label>
            <input inputMode="numeric" autoComplete="one-time-code" maxLength="6" pattern="[0-9]{6}"
              value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="123456" required />
          </div>
          <div>
            <label>&nbsp;</label>
            <button className="btn block" disabled={busy || code.length !== 6}>
              {busy ? 'Kontrollerar…' : 'Verifiera och aktivera'}
            </button>
          </div>
        </div>
      </form>
      <p className="muted small-text" style={{ marginTop: 8 }}>
        Max {status?.max_attempts || 5} försök per kod. Dela aldrig koden med någon.
      </p>
    </div>
  );
}

/* ============================ Mobilt BankID (testläge) ============================ */

function BankIdVerify({ user, setUser, showToast }) {
  const [busy, setBusy] = useState(false);
  const [session, setSession] = useState(null);
  const [error, setError] = useState('');
  const [idName, setIdName] = useState(user.name || '');
  const [idDob, setIdDob] = useState('');
  const [idTest, setIdTest] = useState('');
  if (user.bankid_verified && user.age_verified) {
    return <p id="bankid-verify" style={{ marginTop: 10, scrollMarginTop: 90 }}><span className="badge approved"> BankID-verifierad</span>
      <span className="muted"> Identiteten är verifierad{user.bankid_verified_at ? ` (${fmtDate(user.bankid_verified_at)})` : ''}.</span></p>;
  }
  const start = async () => {
    setBusy(true); setError('');
    try {
      const d = await api('/api/identity/bankid/start', { method: 'POST', body: {} });
      setSession(d);
      scrollToSection('bankid-verify');
    } catch (err) { setError(err.message); showToast(err.message); }
    setBusy(false);
  };
  const complete = async () => {
    if (!session?.reference) return;
    setBusy(true); setError('');
    try {
      const d = await api('/api/identity/bankid/complete', {
        method: 'POST', body: { reference: session.reference, simulated: true,
          identity: { name: idName, date_of_birth: idDob, test_identity_id: idTest } },
      });
      if (d.user && setUser) setUser(d.user);
      setSession(null);
      showToast('BankID-verifiering klar (testläge)');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) { setError(err.message); showToast(err.message); }
    setBusy(false);
  };
  return (
    <div id="bankid-verify" style={{ marginTop: 12, scrollMarginTop: 90 }}>
      {!session ? (
        <button type="button" className="btn" disabled={busy} onClick={start}>
          {busy ? 'Startar…' : 'Verifiera med Mobilt BankID (test)'}
        </button>
      ) : (
        <div className="info-box" role="dialog" aria-label="Mobilt BankID testläge" style={{ maxWidth: 420 }}>
          <strong>TESTLÄGE – Mobilt BankID</strong>
          <p style={{ margin: '8px 0' }}>
            I skarp drift öppnas BankID-appen här för signering. Inget personnummer eller kod ska skrivas in i Dclean.
          </p>
          <div style={{ display: 'flex', justifyContent: 'center', margin: '12px 0' }}>
            <QrCode payload={session.reference} size={180} />
          </div>
          <p className="muted small-text" style={{ textAlign: 'center' }}>
            Simulerad QR-kod för test. BankID ger namn och ålder (18+ krävs), men inte adress.
          </p>
          <label>Namn från BankID (test)</label>
          <input value={idName} onChange={e => setIdName(e.target.value)} autoComplete="name" />
          <label>Födelsedatum från BankID (test)</label>
          <input type="date" value={idDob} onChange={e => setIdDob(e.target.value)} />
          <label>Testidentitet <span className="opt">(simulerar unik person, valfritt)</span></label>
          <input value={idTest} onChange={e => setIdTest(e.target.value)} autoComplete="off" />
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
            <button type="button" className="btn" disabled={busy} onClick={complete}>
              {busy ? 'Verifierar…' : 'Bekräfta test-signering'}
            </button>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => setSession(null)}>
              Avbryt
            </button>
          </div>
        </div>
      )}
      {error && <div className="error" role="alert" style={{ marginTop: 10 }}>{error}</div>}
      <p className="muted small-text" style={{ marginTop: 6 }}>
        Verifierad identitet ökar förtroendet hos kunder och admin. Signering sker alltid i BankID-appen – aldrig med kod i Dclean.
      </p>
    </div>
  );
}

/* ============================ Inloggning / registrering ============================ */

function Auth({ mode, registerRole = 'customer', onAuthed, setView, showToast }) {
  const [form, setForm] = useState({
    name: '', email: '', password: '', phone: '',
  });
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [terms, setTerms] = useState(null);
  const [showTerms, setShowTerms] = useState(false);
  useEffect(() => { if (mode === 'register') api('/api/terms').then(setTerms).catch(() => {}); }, [mode]);
  const [testMode, setTestMode] = useState(false);
  useEffect(() => { if (mode === 'login') api('/api/config')
    .then(d => setTestMode(Boolean(d.testAccountsEnabled))).catch(() => {}); }, [mode]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingSms, setPendingSms] = useState(null); // {user, sms, email, method}
  const [activationMethod, setActivationMethod] = useState('email');
  const [showForgot, setShowForgot] = useState(false);
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));
  const isWorker = registerRole === 'worker'; // rollen är fast per flöde, ingen växling i formuläret

  const submit = async (e) => {
    e.preventDefault(); setError(''); setBusy(true);
    try {
      let body;
      if (mode === 'login') {
        body = { identifier: form.email, password: form.password };
      } else {
        // Steg 1: namn, mobil, e-post, lösenord, villkor. Aktiveringskoden
        // kommer direkt efter (e-post eller SMS); resten är steg 2.
        body = { name: form.name, password: form.password, role: registerRole, phone: form.phone,
          accept_terms: acceptTerms, activation_method: activationMethod };
        if (form.email.trim()) body.email = form.email.trim();
      }
      const data = await api(mode === 'login' ? '/api/auth/login' : '/api/auth/register', { method: 'POST', body });
      if (!data.token) throw new Error('Ogiltig eller saknad inloggning. Logga in igen.');
      const user = data.user;
      // Admin sparas bara för fliken (sessionStorage) – ingen auto-admin vid omstart.
      setToken(data.token, { session: user.role === 'admin' });

      if (mode === 'register' && !user.account_activated) {
        setPendingSms({ user, sms: data.sms_verification, email: data.email_verification,
          method: data.activation_method || activationMethod });
      } else {
        onAuthed(user);
      }
    } catch (err) { setError(err.message); }
    setBusy(false);
  };

  if (showForgot) {
    return <ForgotPassword initialEmail={form.email} showToast={showToast}
      onBack={() => setShowForgot(false)} />;
  }

  if (pendingSms) {
    return (
      <div className="card form-card wide">
        <h2>Nästan klart, {pendingSms.user.name.split(' ')[0]}!</h2>
        <p className="muted" style={{ marginTop: 4 }}>
          Steg 1 är klart! Bekräfta koden som skickades till {pendingSms.method === 'email'
            ? (pendingSms.email?.email_masked || 'din e-post')
            : (pendingSms.sms?.phone_masked || 'ditt mobilnummer')}.
          Sedan kompletterar du profilen i steg 2 med checklistan i din panel.
        </p>
        <SmsVerify
          user={pendingSms.user}
          setUser={(u) => setPendingSms(p => ({ ...p, user: u }))}
          showToast={showToast}
          initialSms={pendingSms.method === 'sms' ? pendingSms.sms : null}
          initialEmail={pendingSms.method === 'email' ? pendingSms.email : null}
          onVerified={(u) => onAuthed(u)}
        />
        <button type="button" className="btn ghost block" style={{ marginTop: 16 }}
          onClick={() => onAuthed(pendingSms.user)}>
          Fortsätt utan att verifiera nu
        </button>
        <p className="muted small-text" style={{ marginTop: 8, textAlign: 'center' }}>
          Du kan börja komplettera profilen direkt, men {pendingSms.user.role === 'worker'
            ? 'du syns inte i katalogen och kan inte ta uppdrag förrän kontot är aktiverat med kod, profilen är 100 % komplett och admin godkänt ansökan.'
            : 'du kan inte boka städning förrän kontot är aktiverat med kod och profilen är 100 % komplett.'}
        </p>
      </div>
    );
  }

  return (
    <div className={'card form-card' + (mode === 'register' ? ' wide' : '')}>
      <h2>{mode === 'login' ? 'Välkommen tillbaka'
        : isWorker ? 'Jobba hos Dclean – skapa arbetarkonto'
        : 'Boka städning – skapa kundkonto'}</h2>
      <p className="muted" style={{ marginTop: 4 }}>
        {mode === 'login' ? 'Logga in med mobilnummer, e-post eller användarnamn.'
          : isWorker ? 'Ansök som städare: namn, mobilnummer, e-post och lösenord. Du får en aktiveringskod direkt via e-post eller SMS. Efter inloggning kompletterar du profil, CV och uppgifter (steg 2) – admin granskar och godkänner ansökan innan du kan ta uppdrag.'
          : 'Enkelt att börja som kund: namn, mobilnummer, e-post och lösenord. Du får en aktiveringskod direkt via e-post eller SMS, och kompletterar adress och betalning efter inloggning (steg 2).'}
      </p>
      {mode === 'login' && testMode && (
        <div className="info-box test-login-note">
          <strong>Testa hela appen:</strong> logga in som admin, tryck sedan
          <strong> Testa som kund</strong> eller <strong>Testa som arbetare</strong> överst i adminpanelen.
          Inget extra lösenord behövs.
        </div>
      )}
      {mode === 'login' ? (<>
        {/* One BankID button for login: the identity itself finds the
            existing account, whether it is a customer or a worker. */}
        <BankIdAuth role="customer" purpose="login" onAuthed={onAuthed} showToast={showToast} />
        <div className="auth-divider"><span>eller med e-post</span></div>
      </>) : (<>
        <BankIdAuth role={registerRole} purpose="register" onAuthed={onAuthed} showToast={showToast} />
        <div className="auth-divider"><span>eller registrera med e-post</span></div>
      </>)}
      {error && <div className="error" role="alert">{error}</div>}
      <form onSubmit={submit}>
        {mode === 'register' && (
          <>
            <div className="form-grid">
              <div><label>Namn</label><input value={form.name} onChange={set('name')} required autoComplete="name" /></div>
              <div><label>Mobilnummer <span className="opt">(krävs i profilen)</span></label>
                <input value={form.phone} onChange={set('phone')} autoComplete="tel" inputMode="tel" required placeholder="07X-XXX XX XX" /></div>
            </div>
          </>
        )}
        <div className="form-grid">
          <div><label>{mode === 'login' ? 'Mobilnummer, e-post eller användarnamn'
              : activationMethod === 'email' ? 'E-post (aktiveringskod skickas hit)'
              : <>E-post <span className="opt">(valfritt vid SMS-aktivering)</span></>}</label>
            <input type={mode === 'login' ? 'text' : 'email'} value={form.email} onChange={set('email')}
              required={mode === 'login' || activationMethod === 'email'} autoComplete="username"
              placeholder={mode === 'login' ? '07X-XXX XX XX' : 'namn@exempel.se'} /></div>
          <div><label>Lösenord</label><input type="password" value={form.password} onChange={set('password')} required minLength={mode === 'register' ? 6 : undefined} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} placeholder={mode === 'register' ? 'Minst 6 tecken' : ''} />
            {mode === 'login' && (
              <button type="button" className="forgot-link" onClick={() => setShowForgot(true)}>
                Glömt lösenord?
              </button>
            )}</div>
        </div>

        {mode === 'register' && (
          <>
            <label style={{ marginTop: 16 }}>Aktivera kontot med…</label>
            <div className="role-cards">
              <button type="button" className={'mode-card' + (activationMethod === 'email' ? ' active' : '')}
                onClick={() => setActivationMethod('email')}>
                <h4> Kod via e-post</h4><p className="muted">Gratis och direkt</p>
              </button>
              <button type="button" className={'mode-card' + (activationMethod === 'sms' ? ' active' : '')}
                onClick={() => setActivationMethod('sms')}>
                <h4> Kod via SMS</h4><p className="muted">Till mobilnumret</p>
              </button>
            </div>
          </>
        )}

        {mode === 'register' && (
          <div className="info-box" style={{ marginTop: 16 }}>
             <strong>Så funkar det:</strong> vi skickar en aktiveringskod direkt – välj e-post eller SMS ovan. Mobilnumret sparas i profilen och kan SMS-verifieras senare.
            {' Efter inloggning kompletterar du profilen i '}
            <strong>steg 2</strong>
            {isWorker
              ? ' med en checklista (profilbild, CV, adress/område, erfarenhet, färdigheter, timpris, bank/Swish och Mobilt BankID). Du syns i katalogen och kan ta uppdrag först när profilen är 100 % komplett och admin godkänt ansökan.'
              : ' med en checklista (adress, betalning/Swish och Mobilt BankID). Du kan boka städning först när profilen är 100 % komplett.'}
          </div>
        )}

        {mode === 'register' && (
          <div className="info-box" style={{ marginTop: 16 }}>
            <label className="switch" style={{ marginTop: 0 }}>
              <input type="checkbox" checked={acceptTerms} onChange={e => setAcceptTerms(e.target.checked)} required />
              Jag godkänner användarvillkoren: bokningar via Dclean i 12 månader, ingen direktbetalning utanför plattformen.
            </label>
            <button type="button" className="btn ghost small" style={{ marginTop: 8 }}
              onClick={() => setShowTerms(v => !v)}>{showTerms ? 'Dölj villkor' : 'Läs villkoren'}</button>
            {showTerms && (
              <div style={{ marginTop: 10, whiteSpace: 'pre-line' }}>
                {terms?.text || 'Bokningar som inleds via Dclean ska genomföras och betalas via Dclean i 12 månader. Vid brott kan kontot stängas av och serviceavgiften krävas in.'}
              </div>
            )}
          </div>
        )}

        <button className="btn block" style={{ marginTop: 20 }} disabled={busy || (mode === 'register' && !acceptTerms)}>
          {busy ? 'Vänta…' : mode === 'login' ? 'Logga in'
            : isWorker
              ? (activationMethod === 'email' ? 'Skapa arbetarkonto & få kod via e-post' : 'Skapa arbetarkonto & få SMS-kod')
              : (activationMethod === 'email' ? 'Skapa kundkonto & få kod via e-post' : 'Skapa kundkonto & få SMS-kod')}
        </button>
      </form>

      <p className="muted" style={{ marginTop: 16, textAlign: 'center' }}>
        {mode === 'login'
          ? <>Ny här? <a href="#" onClick={(e) => { e.preventDefault(); setView('register-customer'); }}>Skapa kundkonto</a>
              {' · '}<a href="#" onClick={(e) => { e.preventDefault(); setView('register-worker'); }}>Skapa arbetarkonto</a></>
          : <>{isWorker ? 'Vill du boka städning i stället?' : 'Vill du jobba som städare i stället?'}{' '}
              <a href="#" onClick={(e) => { e.preventDefault(); setView(isWorker ? 'register-customer' : 'register-worker'); }}>
                {isWorker ? 'Skapa kundkonto' : 'Skapa arbetarkonto'}</a>
              <br />Har du redan konto? <a href="#" onClick={(e) => { e.preventDefault(); setView('login'); }}>Logga in</a></>}
      </p>
    </div>
  );
}

/* ============================ Arbetar-ID & ID-kort ============================ */

function QrCode({ payload, size = 168 }) {
  if (!payload) return null;
  try {
    const qr = qrcode(0, 'M');
    qr.addData(payload);
    qr.make();
    const svg = qr.createSvgTag({ cellSize: 4, margin: 8, scalable: true });
    return <div className="qr-code" style={{ width: size, height: size }}
      dangerouslySetInnerHTML={{ __html: svg }} aria-label="QR-kod för ID-verifiering" />;
  } catch { return <p className="muted">QR-koden kunde inte visas – använd engångskoden nedan.</p>; }
}

// Digitalt ID-kort: vändbart kort (tryck/klicka eller Enter/Blanksteg).
// Framsida: foto, namn, unikt Dclean-ID, QR + roterande engångskod.
// Baksida: foto, nivå, betyg, erfarenhet, språk, område, giltighet,
// medlem sedan. Kunden verifierar framsidan vid dörren.
function WorkerIdCard({ user, showToast }) {
  const [card, setCard] = useState(null);
  const [error, setError] = useState('');
  const [seconds, setSeconds] = useState(null);
  const [flipped, setFlipped] = useState(false);
  const load = () => api('/api/worker/id-card').then(d => {
    const c = d?.id_card || d || {};
    setCard(c); setError('');
    setSeconds(c.code_expires_in_seconds ?? null);
  }).catch(err => {
    setError(err?.message || 'ID-kortet kunde inte hämtas.');
    if (!card) showToast && showToast(err?.message || 'ID-kortet kunde inte hämtas.');
  });
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, []); // eslint-disable-line
  useEffect(() => {
    if (seconds === null) return undefined;
    if (seconds <= 0) { load(); return undefined; }
    const t = setTimeout(() => setSeconds(v => (v === null ? null : v - 1)), 1000);
    return () => clearTimeout(t);
  }, [seconds]); // eslint-disable-line

  if (!card && error) {
    return (
      <div className="card app-page-card id-card-state">
        <h3>ID-kortet kunde inte visas</h3>
        <p className="muted">{error}</p>
        <button type="button" className="btn block" onClick={load}>
          <Icon name="refresh" size={17} /> Försök igen
        </button>
      </div>
    );
  }
  if (!card) return <div className="card app-page-card id-card-state"><p className="muted">Hämtar ditt ID-kort…</p></div>;

  const name = card.name || user?.name || 'Städare';
  const workerCode = card.worker_code || card.dclean_id || user?.worker_code || '–';
  const rawPhoto = card.photo_url || card.photo || user?.photo_url || '';
  const photoUrl = !rawPhoto ? ''
    : /^(https?:|data:|\/)/.test(String(rawPhoto)) ? String(rawPhoto)
    : '/uploads/photos/' + String(rawPhoto).replace(/^photos\//, '');
  const blocked = Boolean(card.id_card_blocked || card.id_card_status === 'blocked');
  const approved = card.status === 'approved' || user?.status === 'approved';
  const statusLabel = blocked ? 'ID spärrat' : approved ? 'Godkänd städare' : 'Väntar på godkännande';
  const ratingCount = Number(card.rating_count) || 0;
  const rating = ratingCount
    ? `${(Number(card.rating_avg) || 0).toFixed(1).replace('.', ',')} av 5 (${ratingCount})`
    : 'Inga betyg ännu';
  const experienceYears = Number(card.experience_years) || 0;
  const experience = experienceYears > 0
    ? `${String(experienceYears).replace('.', ',')} år` : 'Ny på Dclean';
  const validity = blocked ? 'Spärrat'
    : card.validity === 'active' || approved ? 'Aktivt – gäller tills vidare' : 'Väntar på godkännande';
  const memberSince = card.member_since ? fmtDate(String(card.member_since).slice(0, 10)) : '–';
  const levelName = card.level?.name || card.level_name || 'Brons';
  const levelKey = card.level?.key || 'bronze';
  const languages = toList(card.languages).join(', ') || '–';
  const area = card.area || card.city || user?.area || user?.city || '–';
  const oneTimeCode = String(card.one_time_code || '').replace(/\D/g, '').padStart(6, '–');
  const qrPayload = card.qr_payload || (!blocked && workerCode !== '–' && card.one_time_code
    ? `DCLEAN-ID|${workerCode}|${card.one_time_code}` : '');

  const flip = () => setFlipped(v => !v);
  const onCardClick = (e) => {
    if (e.target.closest('button, a, input, select, textarea')) return;
    flip();
  };
  const onCardKey = (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); }
  };

  const facts = [
    ['Nivå', `${levelName}${Number(card.completed_jobs) ? ` · ${card.completed_jobs} jobb` : ''}`],
    ['Betyg', rating],
    ['Erfarenhet', experience],
    ['Språk', languages],
    ['Område', area],
    ['Status', statusLabel],
    ['Medlem sedan', memberSince],
    ['Giltighet', validity],
  ];

  return (
    <div className="id-card-wrap">
      <div
        className={'id-flip' + (flipped ? ' flipped' : '') + (blocked ? ' blocked' : '')}
        role="button" tabIndex={0} aria-pressed={flipped}
        aria-label={flipped ? 'Vänd ID-kortet till framsidan' : 'Vänd ID-kortet till baksidan'}
        onClick={onCardClick} onKeyDown={onCardKey}
      >
        <div className="id-flip-inner">
          <div className="id-face id-front" aria-hidden={flipped}>
            <div className="id-card-top">
              <span className="id-card-brand">Dclean</span>
              <span className={'badge ' + (blocked ? 'disputed' : 'approved')}>{statusLabel}</span>
            </div>
            <div className="id-card-main">
              <Avatar name={name} size="xl" photoUrl={photoUrl} />
              <div className="id-front-info">
                <h3>{name}</h3>
                <div className="worker-code">{workerCode}</div>
                <p className="muted">{area}{ratingCount ? ` · betyg ${rating}` : ''}</p>
                <p className="muted small-text">
                  {card.bankid_verified ? 'BankID-verifierad · ' : ''}
                  {card.account_activated ? (card.email_verified ? 'E-post aktiverad' : 'SMS-verifierad') : 'Ej aktiverad'}
                </p>
              </div>
              {!blocked && qrPayload && <QrCode payload={qrPayload} size={124} />}
            </div>
            {blocked
              ? <p className="warn-box">Ditt ID-kort är spärrat av admin{card.block_reason ? ': ' + card.block_reason : ''}. Kontakta Dclean.</p>
              : (
                <div className="id-card-code">
                  <span>Engångskod till kunden:</span>
                  <strong>{oneTimeCode}</strong>
                  <span className="muted">ny kod om {seconds ?? '–'} s</span>
                  <button type="button" className="btn ghost small" onClick={(e) => { e.stopPropagation(); load(); }}>
                    <Icon name="refresh" size={15} /> Ny kod
                  </button>
                </div>
              )}
            <p className="id-flip-hint"><Icon name="refresh" size={14} /> Tryck på kortet för att se baksidan</p>
          </div>

          <div className="id-face id-back" aria-hidden={!flipped}>
            <div className="id-card-top">
              <span className="id-card-brand">Dclean</span>
              <span className={'badge ' + (blocked ? 'disputed' : 'approved')}>{statusLabel}</span>
            </div>
            <div className="id-back-head">
              <Avatar name={name} size="lg" photoUrl={photoUrl} />
              <div>
                <h3>{name}</h3>
                <div className="worker-code">{workerCode}</div>
                {card.headline && <p className="muted">{card.headline}</p>}
              </div>
              <span className={'id-level-chip level-' + levelKey}>
                <Icon name="award" size={15} /> {levelName}
              </span>
            </div>
            <dl className="id-facts">
              {facts.map(([label, value]) => (
                <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
              ))}
            </dl>
            <p className="id-flip-hint"><Icon name="refresh" size={14} /> Tryck på kortet för att se framsidan</p>
          </div>
        </div>
      </div>
      <button type="button" className="btn soft block id-flip-button" onClick={flip} aria-pressed={flipped}>
        <Icon name="refresh" size={17} /> {flipped ? 'Visa framsidan' : 'Visa baksidan'}
      </button>
      {error && <p className="muted small-text">Kunde inte uppdatera koden just nu. Kortet ovan visas ändå.</p>}
      <p className="muted small-text id-card-note">
        Visa ID-kortet vid dörren. Kunden kontrollerar foto, namn, ID och engångskod innan arbetet startar.
        Endast du får utföra uppdraget – att skicka en ersättare är förbjudet och leder till avstängning.
      </p>
    </div>
  );
}

// Kundens verifiering vid dörren: QR-innehåll eller ID + engångskod.
function VerifyIdentity({ b, reload, showToast }) {
  const [code, setCode] = useState(b.worker_code || '');
  const [otp, setOtp] = useState('');
  const [qr, setQr] = useState('');
  const [busy, setBusy] = useState(false);
  const verify = async () => {
    setBusy(true);
    try {
      await api(`/api/bookings/${b.id}/verify-identity`, {
        method: 'POST',
        body: qr.trim() ? { qr_payload: qr.trim() } : { worker_code: code.trim(), one_time_code: otp.trim() },
      });
      showToast('Identitet verifierad – rätt städare är på plats!');
      reload();
    } catch (err) { showToast( err.message); }
    setBusy(false);
  };
  return (
    <div className="verify-box">
      <h3> Kontrollera städaren vid dörren</h3>
      <div className="verify-who">
        <Avatar name={b.worker_name || 'Städare'} photoUrl={b.worker_photo_url} />
        <div>
          <strong>{b.worker_name}</strong>
          <div className="worker-code small">{b.worker_code || ''}</div>
          <span className="muted small-text">
            {b.checkin_at ? `Incheckad ${fmtDate(b.checkin_at)}` : ' Städaren har inte checkat in ännu'}
            {b.checkin_distance_m !== null && b.checkin_distance_m !== undefined
              ? ` · ca ${b.checkin_distance_m} m från adressen` : ''}
          </span>
        </div>
      </div>
      <p className="muted small-text">
        Jämför personen med foto och namn, och be hen visa ID-kortet i appen.
        Skriv engångskoden från kortet – eller klistra in QR-kodens innehåll.
        Släpp inte in någon annan person.
      </p>
      <div className="form-grid">
        <div><label>Arbetar-ID</label>
          <input value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="DC-2026-0001" /></div>
        <div><label>Engångskod (6 siffror)</label>
          <input value={otp} onChange={e => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
            inputMode="numeric" placeholder="123456" /></div>
        <div className="full"><label>Eller QR-kodens innehåll <span className="opt">(om du skannat den)</span></label>
          <input value={qr} onChange={e => setQr(e.target.value)} placeholder="DCLEAN-ID|DC-2026-0001|123456" /></div>
      </div>
      <button className="btn" style={{ marginTop: 12 }} disabled={busy || (!qr.trim() && otp.length !== 6)} onClick={verify}>
         Verifiera identitet
      </button>
    </div>
  );
}


/* ============================ Live-uppdrag ============================ */

const PAUSE_REASON_FALLBACK = {
  no_access: 'Kommer inte in (låst port/dörr, kod saknas)',
  customer_not_home: 'Kunden är inte hemma / svarar inte',
  missing_supplies: 'Städmaterial eller utrustning saknas på plats',
  equipment_problem: 'Utrustning fungerar inte (t.ex. dammsugare)',
  safety: 'Säkerhetsproblem på plats',
  illness: 'Sjukdom eller akut hinder',
  other: 'Annat hinder (beskriv nedan)',
};
const LIVE_STEPS = [
  ['booked', 'calendar', 'Bokad'],
  ['on_the_way', 'car', 'På väg'],
  ['arrived', 'pin', 'På plats'],
  ['in_progress', 'sparkles', 'Städning pågår'],
  ['completed', 'check', 'Klar'],
];
const fmtDuration = (sec) => {
  if (sec === null || sec === undefined) return '–';
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  if (h) return `${h} tim ${m} min`;
  if (m) return `${m} min ${String(r).padStart(2, '0')} s`;
  return `${r} s`;
};
const fmtClock = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
};
const getCoords = () => new Promise((resolve) => {
  if (!navigator.geolocation) return resolve(null);
  navigator.geolocation.getCurrentPosition(
    (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
    () => resolve(null), { timeout: 8000, maximumAge: 30000 });
});

/* Enkel live-karta: hemmet i mitten, städarens ungefärliga position som nål. */
function LiveMap({ b }) {
  const loc = b.live?.location;
  if (!loc) return null;
  const home = (b.lat != null && b.lng != null) ? { lat: b.lat, lng: b.lng } : null;
  const cLat = home?.lat ?? loc.lat, cLng = home?.lng ?? loc.lng;
  const spanLat = Math.max(0.015, Math.abs(loc.lat - cLat)) * 1.4;
  const spanLng = Math.max(0.02, Math.abs(loc.lng - cLng)) * 1.4;
  const xy = (lat, lng) => ({
    left: `${Math.min(94, Math.max(6, 50 + ((lng - cLng) / spanLng) * 44))}%`,
    top: `${Math.min(88, Math.max(12, 50 - ((lat - cLat) / spanLat) * 42))}%`,
  });
  return (
    <div className="map-view live-map" role="img" aria-label="Live-karta: städaren på väg till dig">
      <div className="map-grid" />
      {home && <div className="map-pin me" style={xy(home.lat, home.lng)} title="Hemma hos dig"><Icon name="home" size={16} /><span>Du</span></div>}
      <div className="map-pin worker live-pin" style={xy(loc.lat, loc.lng)}>
        <span className="pin-avatar">{b.worker_photo_url
          ? <img src={b.worker_photo_url} alt="" /> : initials(b.worker_name || 'S')}</span>
        <span className="pin-label"> {(b.worker_name || 'Städare').split(' ')[0]}
          {b.live?.distance_km != null ? ` · ${String(b.live.distance_km).replace('.', ',')} km` : ''}</span>
      </div>
      <div className="map-note">Ungefärlig position (delas frivilligt av städaren, stoppas vid ankomst).</div>
    </div>
  );
}

/* Live-vy för ett uppdrag: steg, ETA/karta, progress, paus, admin-kontakt.
   Uppdateras via Socket.IO + periodisk hämtning. */
function LiveTracker({ user, b: initial, reload, showToast, onOpenChat, onCall }) {
  const [data, setData] = useState(null);
  const [msg, setMsg] = useState('');
  const [adminMsg, setAdminMsg] = useState('');
  const [eta, setEta] = useState('');
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const [showNav, setShowNav] = useState(false);
  const [pauseOpen, setPauseOpen] = useState(false);
  const [pauseReason, setPauseReason] = useState('Kunden är inte hemma');
  const [pauseNote, setPauseNote] = useState('');
  const [extraOpen, setExtraOpen] = useState(false);
  const [extraMinutes, setExtraMinutes] = useState(30);
  const [entryEditOpen, setEntryEditOpen] = useState(false);
  const [entryEditMode, setEntryEditMode] = useState(entryOf(initial).mode);
  const [entryEditInstructions, setEntryEditInstructions] = useState(entryOf(initial).instructions || '');
  const [skipConfirm, setSkipConfirm] = useState(false);
  const [ordinaryConfirm, setOrdinaryConfirm] = useState(false);
  const [continueConfirm, setContinueConfirm] = useState(false);
  const [remotePhoto, setRemotePhoto] = useState(null);
  const b = data?.booking || initial;
  const entry = entryOf(b);
  const isWorker = user.role === 'worker' && b.worker_id === user.id;
  const isCustomer = user.role === 'customer' && b.customer_id === user.id;
  const isAdmin = user.role === 'admin';
  const live = b.live || {};
  const phase = live.phase || b.live_phase || 'booked';
  const flow = b.job_flow || {
    current_step: ['completed', 'reviewed', 'cancelled'].includes(b.status) ? 8
      : b.status === 'in_progress' ? 5
      : b.identity_verified_at ? 4
      : b.checkin_at ? 3 : b.on_the_way_at ? 2 : 1,
    total_steps: 8,
    steps: [
      ['accepted', 'Uppdrag accepterat'], ['on_the_way', 'På väg'],
      ['arrived', 'Framme och insläpp'], ['before_photos', 'Före-bilder'],
      ['cleaning', 'Städning pågår'], ['after_photos', 'Efter-bilder'],
      ['finish', 'Klart med städningen'], ['summary', 'Sammanfattning'],
    ].map(([key, label], i) => ({ number: i + 1, key, label, state: 'locked' })),
    before_photos: { count: b.photo_counts?.before || 0, consent: Boolean(b.photo_consent) },
    after_photos: { count: b.photo_counts?.after || 0, consent: Boolean(b.photo_consent) },
    early_finish: null,
  };
  const step = flow.current_step || 1;
  const steps = (flow.steps || []).map(s => ({
    ...s, state: s.number < step ? 'done' : s.number === step ? 'current' : 'locked',
  }));
  const currentLabel = steps[step - 1]?.label || 'Uppdrag';
  const tr = b.time_request || null;
  const noAccess = b.no_access || null;
  const remote = entry.remote || {};
  const delay = b.delay || {};
  const early = flow.early_finish || null;

  const load = useCallback(() => {
    api(`/api/bookings/${initial.id}/live`).then(setData).catch(() => {});
  }, [initial.id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const onUpdate = (e) => {
      const payload = e.detail || {};
      const bid = payload.booking?.id ?? payload.bookingId ?? payload.booking_id;
      if (Number(bid) === Number(initial.id)) { load(); reload && reload(); }
    };
    window.addEventListener('dclean:booking-live', onUpdate);
    const poll = setInterval(() => { if (!document.hidden) load(); }, 15000);
    return () => { window.removeEventListener('dclean:booking-live', onUpdate); clearInterval(poll); };
  }, [initial.id, load, reload]);
  useEffect(() => { setSkipConfirm(false); setOrdinaryConfirm(false); setContinueConfirm(false); }, [step]);
  useEffect(() => {
    if (!(b.status === 'in_progress' && step === 5 && phase !== 'paused')) return undefined;
    const t = setInterval(() => setTick(v => v + 1), 1000);
    return () => clearInterval(t);
  }, [b.status, step, phase]);

  // Arbetaren delar position automatiskt medan hen är på väg/på plats.
  useEffect(() => {
    if (!isWorker || !['accepted', 'in_progress'].includes(b.status) || step >= 6) return undefined;
    if (!navigator.geolocation) return undefined;
    let last = 0;
    const send = (pos) => {
      const now = Date.now();
      if (now - last < 15000) return;
      last = now;
      api(`/api/bookings/${b.id}/live-location`, {
        method: 'POST',
        body: { lat: pos.coords.latitude, lng: pos.coords.longitude },
      }).then(() => load()).catch(() => {});
    };
    const watch = navigator.geolocation.watchPosition(send, () => {},
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
    return () => navigator.geolocation.clearWatch(watch);
  }, [isWorker, b.id, b.status, step, load]);

  const act = async (path, body = {}, success = '', method = 'POST') => {
    setBusy(true);
    try {
      const out = await api(`/api/bookings/${b.id}${path}`, { method, body });
      if (success) showToast(success);
      setMsg(''); setAdminMsg('');
      load(); reload && reload();
      return out;
    } catch (err) {
      showToast(err.message);
      load();
      return null;
    } finally { setBusy(false); }
  };
  const actSequence = async (actions, success = '') => {
    setBusy(true);
    try {
      let out = null;
      for (const [path, body] of actions) {
        out = await api(`/api/bookings/${b.id}${path}`, { method: 'POST', body: body || {} });
      }
      if (success) showToast(success);
      load(); reload && reload();
      return out;
    } catch (err) {
      showToast(err.message); load(); return null;
    } finally { setBusy(false); }
  };

  if (!['accepted', 'in_progress', 'completed', 'reviewed'].includes(b.status)) return null;

  const workedSeconds = (live.worked_seconds || 0) +
    (b.status === 'in_progress' && step === 5 && phase !== 'paused' ? tick : 0);
  const workedMinutes = Math.floor(workedSeconds / 60);
  const plannedMinutes = Math.round((Number(b.hours) || 0) * 60);
  const progress = plannedMinutes ? Math.min(100, Math.round((workedMinutes / plannedMinutes) * 100)) : 0;
  const fmtDuration = (minutes) => minutes >= 60
    ? `${Math.floor(minutes / 60)} tim ${minutes % 60} min` : `${minutes} min`;
  const materialLabel = b.material_mode === 'worker_brings' ? 'Städaren tar med eget material'
    : b.material_mode === 'customer_provides' ? 'Kunden tillhandahåller material' : 'Material enligt överenskommelse';
  const checklist = Array.isArray(b.preparation_checklist) ? b.preparation_checklist : [];
  const paymentLabel = b.payment_status === 'paid_out' ? 'Utbetald till städaren'
    : b.payment_status === 'released' ? 'Släppt till städaren'
    : b.payment_status === 'awaiting_confirmation' ? 'Släpps automatiskt efter 48 timmar'
    : b.payment_status === 'disputed' ? 'Fryst under reklamation'
    : 'Hålls säkert av Dclean';

  const summaryRows = (
    <div className="job-summary-rows">
      <div><span>Tjänst</span><strong>{b.service_name || 'Städning'} · {b.hours} tim</strong></div>
      <div><span>Datum och tid</span><strong>{fmtDate(b.date)} kl {fmtClock(b.time)}</strong></div>
      <div><span>{isWorker ? 'Kund' : 'Städare'}</span>
        <strong>{isWorker ? (b.customer_name || 'Kund') : (b.worker_name || 'Städare')}
          {!isWorker && b.worker_code ? ` · ${b.worker_code}` : ''}</strong></div>
      <div><span>Adress</span><strong>{b.address || 'Adress visas för accepterad städare'}</strong></div>
      <div><span>Insläpp</span><strong>{entry.label}</strong></div>
      <div><span>Material</span><strong>{materialLabel}</strong></div>
      {isWorker
        ? <div><span>Din del</span><strong>{money(b.worker_amount)} före skatt · serviceavgift redan dragen</strong></div>
        : <div><span>Pris</span><strong>{money(b.price)} totalt · {money(b.worker_amount)} till städaren</strong></div>}
      {b.notes && <div><span>Önskemål</span><strong>{b.notes}</strong></div>}
    </div>
  );

  const contactBar = (hideMaps = false) => (
    <BookingActionBar b={b} user={user} onOpenChat={onOpenChat} onCall={onCall}
      onOpenNav={() => setShowNav(true)} hideMaps={hideMaps} />
  );

  const timeRequestBox = tr && (
    <div className="warn-box job-alert">
      <strong>{tr.type === 'early_finish'
        ? 'Klart tidigare – kunden ska bekräfta prisjusteringen'
        : `Extra tid ${tr.minutes} min väntar på godkännande`}</strong>
      <p className="muted small-text">
        {isWorker
          ? (tr.type === 'early_finish'
            ? <>Arbetad tid {fmtDuration(tr.actual_minutes || workedMinutes)} · debiteras {fmtDuration(tr.billed_minutes || 0)}.</>
            : <>Extra tid {tr.minutes} min. Din del uppdateras när förfrågan godkänns.</>)
          : (tr.type === 'early_finish'
            ? <>Arbetad tid {fmtDuration(tr.actual_minutes || workedMinutes)} · debiteras {fmtDuration(tr.billed_minutes || 0)}.
                Nytt pris {money(tr.new_price)} (åter {money(tr.refund_amount)} till kunden).</>
            : <>Nytt pris {money(tr.new_price)} (+{money(tr.price_delta)}).</>)}
      </p>
      <div className="btn-row">
        {((isCustomer && tr.requested_by_role === 'worker') ||
          (isWorker && tr.requested_by_role === 'customer')) && <>
          <button className="btn" disabled={busy}
            onClick={() => act(`/time-requests/${tr.id}/approve`, {}, 'Godkänt')}>
            {tr.type === 'early_finish' ? 'Bekräfta pris och avslut' : 'Godkänn extra tid'}
          </button>
          <button className="btn ghost" disabled={busy}
            onClick={() => act(`/time-requests/${tr.id}/reject`, {}, 'Avvisat')}>Avvisa</button>
        </>}
        {((isWorker && tr.requested_by_role === 'worker') ||
          (isCustomer && tr.requested_by_role === 'customer')) &&
          <button className="btn ghost" disabled={busy}
            onClick={() => act(`/time-requests/${tr.id}/cancel`, {}, 'Förfrågan avbruten')}>
            Avbryt förfrågan
          </button>}
        {isAdmin && <span className="muted small-text">Admin ser förfrågan – kunden/arbetaren beslutar.</span>}
      </div>
    </div>
  );

  const noAccessBox = noAccess?.active && (
    <div className="warn-box job-alert">
      <strong>Städaren kommer inte in</strong>
      <p className="muted small-text">
        Väntetid sedan {fmtDate(noAccess.started_at)}
        {noAccess.minutes_left > 0 ? ` · ${noAccess.minutes_left} min kvar innan avgift kan tas ut` : ' · väntetiden är slut'}.
        {noAccess.note ? ` ${noAccess.note}` : ''}
      </p>
      <div className="btn-row">
        {(isCustomer || isAdmin) &&
          <button className="btn" disabled={busy}
            onClick={() => act('/no-access/resolve', {}, 'Markerat som löst')}>Problemet är löst</button>}
        {isWorker &&
          <button className="btn" disabled={busy}
            onClick={() => act('/no-access/resolve', {}, 'Markerat som löst')}>Jag kom in</button>}
        {isWorker && noAccess.can_cancel &&
          <button className="btn ghost" disabled={busy}
            onClick={() => act('/no-access/cancel', {}, 'Uppdraget avbrutet – kompensation registrerad')}>
            Avbryt uppdraget
          </button>}
      </div>
    </div>
  );

  const remoteBox = entry.mode === 'remote' && step === 3 && (
    <div className="job-step-box">
      <h3>Fjärrverifiering</h3>
      {remote.pending
        ? <p className="muted">Städaren väntar vid dörren. Kontrollera foto och position och godkänn insläppet.</p>
        : remote.approved
          ? <p className="ok-box">Insläppet är godkänt.</p>
          : <p className="muted">När städaren är framme skickas position och dörrfoto för godkännande.</p>}
      {remote.photo_url && <img className="remote-door-photo" src={remote.photo_url} alt="Foto vid dörren" />}
      {remote.distance_m !== null && remote.distance_m !== undefined &&
        <p className="muted small-text">Ca {remote.distance_m} m från adressen.</p>}
      {isWorker && !remote.approved && <>
        <label className="file-label">Foto vid dörren
          <input type="file" accept="image/*" capture="environment"
            onChange={e => setRemotePhoto(e.target.files?.[0] || null)} />
        </label>
        <p className="muted small-text">Position hämtas automatiskt när du skickar.</p>
      </>}
      {(isCustomer || (isAdmin && remote.admin_can_approve)) && remote.pending &&
        <div className="btn-row">
          <button className="btn" disabled={busy}
            onClick={() => act('/remote-verification/approve', {}, 'Insläpp godkänt')}>Godkänn insläpp</button>
          <button className="btn ghost" disabled={busy}
            onClick={() => act('/remote-verification/reject', {}, 'Insläpp avvisat')}>Avvisa</button>
        </div>}
      {isAdmin && remote.pending && !remote.admin_can_approve &&
        <p className="muted small-text">Admin kan godkänna efter 15 min utan kundens svar.</p>}
    </div>
  );

  const sendRemote = () => {
    if (!remotePhoto) { showToast('Ta ett foto vid dörren först.'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const finish = (coords) => act('/remote-verification', {
        lat: coords?.latitude, lng: coords?.longitude, photo_data_url: reader.result,
      }, 'Skickat för godkännande');
      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(p => finish(p.coords), () => finish(null),
          { enableHighAccuracy: true, timeout: 10000 });
      } else finish(null);
    };
    reader.readAsDataURL(remotePhoto);
  };

  const problemBox = (
    <details className="job-problem">
      <summary>Problem eller hjälp</summary>
      <div className="job-problem-body">
        {isWorker && step <= 3 && !noAccess?.active && (
          <div className="job-step-box">
            <h3>Kommer du inte in?</h3>
            <p className="muted small-text">Starta väntetiden. Kunden och admin får besked direkt.</p>
            <button className="btn ghost" disabled={busy}
              onClick={() => act('/no-access', { note: msg }, 'Kunden och admin har fått besked')}>
              Jag kommer inte in
            </button>
          </div>
        )}
        {(isWorker || isCustomer) && step <= 3 && (
          <div className="job-step-box">
            <h3>Blir du sen?</h3>
            <div className="btn-row">
              {[10, 20, 30].map(min => (
                <button key={min} className="btn ghost" disabled={busy}
                  onClick={() => act('/delay', { minutes: min }, 'Motparten har fått besked')}>
                  Jag blir {min} min sen
                </button>
              ))}
              <button className="btn ghost" disabled={busy}
                onClick={() => act('/delay', { minutes: 0 }, 'Markerat som framme/i tid')}>Jag är framme</button>
            </div>
            {delay.active && <p className="muted small-text">Senast meddelat: ca {delay.minutes} min sen.</p>}
          </div>
        )}
        {isCustomer && step <= 3 && (
          <div className="job-step-box">
            <h3>Ändra insläpp</h3>
            {!entryEditOpen
              ? <button className="btn ghost" onClick={() => setEntryEditOpen(true)}>Ändra insläppssätt</button>
              : <>
                <div className="seg-row" role="group" aria-label="Insläppssätt">
                  {[['home', 'Jag är hemma'], ['keybox', 'Nyckel / kodlåda'], ['remote', 'Fjärrverifiering']]
                    .map(([value, label]) => (
                      <button key={value} type="button"
                        className={'seg-btn' + (entryEditMode === value ? ' active' : '')}
                        onClick={() => setEntryEditMode(value)}>{label}</button>
                    ))}
                </div>
                {entryEditMode === 'keybox' &&
                  <textarea value={entryEditInstructions}
                    onChange={e => setEntryEditInstructions(e.target.value)}
                    placeholder="Instruktioner för nyckel/kodlåda" rows={3} />}
                <div className="btn-row">
                  <button className="btn" disabled={busy} onClick={async () => {
                    const out = await act('/entry', {
                      mode: entryEditMode, instructions: entryEditInstructions,
                    }, 'Insläppet är uppdaterat', 'PUT');
                    if (out) setEntryEditOpen(false);
                  }}>Spara insläpp</button>
                  <button className="btn ghost" onClick={() => setEntryEditOpen(false)}>Avbryt</button>
                </div>
              </>}
          </div>
        )}
        {(isWorker || isCustomer) && step < 8 && (
          <div className="job-step-box">
            <h3>Kontakta admin</h3>
            <textarea value={msg} onChange={e => setMsg(e.target.value)} rows={3}
              placeholder="Skriv vad som har hänt…" />
            <button className="btn ghost" disabled={busy || !msg.trim()}
              onClick={() => act('/contact-admin', { message: msg }, 'Meddelandet är skickat till admin')}>
              Skicka till admin
            </button>
          </div>
        )}
        {isAdmin && (data?.messages || []).filter(m => m.sender_role !== 'admin').length > 0 && (
          <div className="job-step-box">
            <h3>Meddelanden till admin</h3>
            {(data.messages || []).filter(m => m.sender_role !== 'admin').map(m => (
              <div key={m.id} className="admin-message">
                <strong>{m.sender_name} · {fmtDate(m.created_at)}</strong>
                <p>{m.body}</p>
                {!m.reply && <>
                  <textarea value={adminMsg} onChange={e => setAdminMsg(e.target.value)} rows={2}
                    placeholder="Svara…" />
                  <button className="btn ghost" disabled={busy || !adminMsg.trim()}
                    onClick={async () => { setBusy(true);
                      try { await api(`/api/admin/bookings/${b.id}/message`, { method: 'POST',
                        body: { message: adminMsg, recipient: m.sender_role === 'worker' ? 'worker' : 'customer' } });
                        showToast('Svar skickat'); setAdminMsg(''); load(); reload && reload();
                      } catch (err) { showToast(err.message); } finally { setBusy(false); } }}>
                    Svara
                  </button>
                </>}
                {m.reply && <p className="muted small-text">Admin: {m.reply}</p>}
              </div>
            ))}
          </div>
        )}
        {(data?.events || []).length > 0 && (
          <div className="job-step-box">
            <h3>Händelser</h3>
            <ul className="event-list">
              {(data.events || []).slice(-8).reverse().map(ev => (
                <li key={ev.id}><span>{fmtDate(ev.created_at)}</span> {ev.message}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );

  let primary = null;
  if (isWorker && step === 1) {
    primary = { label: 'Jag är på väg', icon: 'car',
      onClick: () => act('/on-the-way', { eta_minutes: eta ? Number(eta) : undefined },
        'Kunden ser att du är på väg') };
  } else if (isWorker && step === 2) {
    primary = { label: 'Framme – checka in', icon: 'pin',
      onClick: () => {
        const send = (coords) => act('/checkin', {
          lat: coords?.latitude, lng: coords?.longitude,
        }, 'Incheckad');
        if (navigator.geolocation) {
          navigator.geolocation.getCurrentPosition(p => send(p.coords), () => send(null),
            { enableHighAccuracy: true, timeout: 10000 });
        } else send(null);
      } };
  } else if (isWorker && step === 3 && entry.mode === 'keybox' && !entry.confirmed) {
    primary = { label: 'Jag är inne – bekräfta insläpp', icon: 'key',
      onClick: () => act('/entry/confirm', {}, 'Insläpp bekräftat') };
  } else if (isWorker && step === 3 && entry.mode === 'remote' && !remote.approved) {
    primary = { label: remote.pending ? 'Skicka igen för godkännande' : 'Skicka för godkännande',
      icon: 'camera', onClick: sendRemote };
  } else if (isWorker && step === 4) {
    const count = flow.before_photos?.count || b.photo_counts?.before || 0;
    primary = { label: 'Starta städningen', icon: 'sparkles', onClick: () => {
      if (b.photo_consent && count === 0 && !skipConfirm) { setSkipConfirm(true); return; }
      actSequence([
        ['/job/before-photos/done', { skip: count === 0 }],
        ['/start', {}],
      ], 'Städningen har startat');
    } };
  } else if (isWorker && step === 5) {
    primary = { label: 'Klart med städningen', icon: 'check',
      onClick: () => act('/job/cleaning/done', {}, 'Städningen är klar – ta efter-bilder') };
  } else if (isWorker && step === 6) {
    const count = flow.after_photos?.count || b.photo_counts?.after || 0;
    primary = { label: 'Fortsätt till avslut', icon: 'arrowRight', onClick: () => {
      if (b.photo_consent && count === 0 && !skipConfirm) { setSkipConfirm(true); return; }
      act('/job/after-photos/done', { skip: count === 0 }, 'Efter-bilder klara');
    } };
  } else if (isWorker && step === 7 && !tr) {
    primary = early
      ? { label: 'Skicka prisjustering till kunden', icon: 'check',
          onClick: () => act('/time-requests', { type: 'early_finish' },
            'Skickat – kunden bekräftar priset') }
      : { label: 'Avsluta uppdraget', icon: 'check',
          onClick: () => act('/complete', {}, 'Uppdraget är avslutat') };
  }

  const stepContent = () => {
    if (step === 1) return <>
      <p className="job-step-lead">
        {isWorker ? 'Uppdraget är ditt. Kontrollera detaljerna och åk när det är dags.'
          : isCustomer ? `${b.worker_name || 'Städaren'} har accepterat. Du kan skriva eller ringa i appen.`
          : 'Uppdraget är accepterat och väntar på att städaren åker.'}
      </p>
      {summaryRows}
      {checklist.length > 0 && <div className="job-step-box">
        <h3>Förberedelse</h3>
        <ul className="check-list">{checklist.map(item => <li key={item}>{item}</li>)}</ul>
      </div>}
      {isWorker && <div className="job-step-box">
        <label>Beräknad restid i minuter <span className="opt">(valfritt)</span></label>
        <input type="number" min="1" max="240" value={eta} onChange={e => setEta(e.target.value)}
          placeholder="T.ex. 20" inputMode="numeric" />
      </div>}
      {contactBar()}
    </>;
    if (step === 2) return <>
      <p className="job-step-lead">
        {isWorker ? 'Kunden ser att du är på väg. Öppna adressen i Google Maps eller kartan i Dclean.'
          : `${b.worker_name || 'Städaren'} är på väg${live.eta_minutes ? ` – ca ${live.eta_minutes} min` : ''}.`}
      </p>
      {summaryRows}
      {delay.active && <p className="warn-box">Meddelad försening: ca {delay.minutes} min.</p>}
      {contactBar()}
    </>;
    if (step === 3) return <>
      <p className="job-step-lead">
        {entry.mode === 'home'
          ? (isWorker ? 'Visa ditt ID-kort vid dörren. Kunden verifierar dig innan nästa steg låses upp.'
            : isCustomer ? 'Kontrollera städarens foto, namn och engångskod vid dörren.'
            : 'Väntar på ID-verifiering vid dörren.')
          : entry.mode === 'keybox'
            ? 'Följ nyckel-/kodlådeinstruktionerna. De visas bara för accepterad städare och admin.'
            : 'Insläppet godkänns med position och dörrfoto.'}
      </p>
      {summaryRows}
      {entry.mode === 'keybox' && <div className="job-step-box">
        <h3>Nyckel / kodlåda</h3>
        <p>{entry.instructions_visible ? entry.instructions : 'Instruktionerna visas för den accepterade städaren.'}</p>
        {entry.confirmed && <p className="ok-box">Insläppet är bekräftat.</p>}
      </div>}
      {remoteBox}
      {isWorker && entry.mode === 'home' && <WorkerIdCard user={user} showToast={showToast} />}
      {isCustomer && entry.mode === 'home' && !b.identity_verified_at &&
        <VerifyIdentity b={b} reload={() => { load(); reload && reload(); }} showToast={showToast} />}
      {b.identity_verified_at && <p className="ok-box">Identiteten är verifierad.</p>}
      {contactBar()}
    </>;
    if (step === 4) return <>
      <p className="job-step-lead">
        {b.photo_consent
          ? 'Ta privata före-bilder av kök, badrum och vardagsrum. De visas bara för dig, kunden och admin vid reklamation.'
          : 'Kunden har inte tillåtit bilder. Steget hoppas över automatiskt när du startar.'}
      </p>
      <BookingPhotos user={user} b={b} reload={() => { load(); reload && reload(); }}
        showToast={showToast} embeddedPhase="before" />
      {isWorker && skipConfirm && <div className="warn-box">
        <strong>Starta utan före-bilder?</strong>
        <p className="muted small-text">Bilder hjälper vid reklamation. Tryck på Starta städningen igen för att hoppa över.</p>
      </div>}
      {!isWorker && <p className="muted">Städaren tar före-bilder och startar sedan städningen.</p>}
    </>;
    if (step === 5) return <>
      <div className="job-timer" aria-live="polite">
        <span>{phase === 'paused' ? 'Pausad' : 'Städning pågår'}</span>
        <strong>{fmtDuration(workedMinutes)}</strong>
        <span>av {fmtDuration(plannedMinutes)} · {progress} %</span>
        <div className="progress-track"><div style={{ width: progress + '%' }} /></div>
      </div>
      {phase === 'paused' && <p className="warn-box">
        Pausad{b.pause_reason ? `: ${b.pause_reason}` : ''}{b.pause_note ? ` – ${b.pause_note}` : ''}
      </p>}
      {isWorker && <p className="job-step-lead">
        Blir du klar snabbt? Tryck på den stora knappen nedan direkt – tiden och priset räknas om och kunden bekräftar.
      </p>}
      {!isWorker && <p className="job-step-lead">Städningen pågår. Du kan skriva eller ringa i appen.</p>}
      {contactBar(true)}
      {isWorker && <div className="job-secondary-row">
        {phase !== 'paused'
          ? <button className="btn ghost" disabled={busy} onClick={() => setPauseOpen(v => !v)}>Paus</button>
          : <button className="btn ghost" disabled={busy}
              onClick={() => act('/resume', {}, 'Städningen fortsätter')}>Återuppta</button>}
        <button className="btn ghost" disabled={busy} onClick={() => setExtraOpen(v => !v)}>Extra tid</button>
        <SosButton b={b} user={user} reload={() => { load(); reload && reload(); }} showToast={showToast} />
      </div>}
      {isWorker && pauseOpen && phase !== 'paused' && <div className="job-step-box">
        <h3>Pausa städningen</h3>
        <label>Anledning</label>
        <select value={pauseReason} onChange={e => setPauseReason(e.target.value)}>
          <option>Kunden är inte hemma</option>
          <option>Material saknas</option>
          <option>Hinder i bostaden</option>
          <option>Behöver instruktioner</option>
          <option>Annat</option>
        </select>
        <textarea value={pauseNote} onChange={e => setPauseNote(e.target.value)} rows={2}
          placeholder="Kommentar (valfritt)" />
        <button className="btn" disabled={busy} onClick={async () => {
          const out = await act('/pause', { reason: pauseReason, note: pauseNote }, 'Städningen är pausad');
          if (out) setPauseOpen(false);
        }}>Bekräfta paus</button>
      </div>}
      {isWorker && extraOpen && <div className="job-step-box">
        <h3>Begär extra tid</h3>
        <div className="seg-row">
          {[30, 60, 90, 120].map(min => (
            <button key={min} type="button"
              className={'seg-btn' + (extraMinutes === min ? ' active' : '')}
              onClick={() => setExtraMinutes(min)}>{min} min</button>
          ))}
        </div>
        <p className="muted small-text">Kunden godkänner prisökningen innan tiden läggs till.</p>
        <button className="btn" disabled={busy} onClick={async () => {
          const out = await act('/time-requests', { type: 'extra_time', minutes: extraMinutes },
            'Förfrågan skickad till kunden');
          if (out) setExtraOpen(false);
        }}>Skicka förfrågan</button>
      </div>}
      {isCustomer && !tr && <div className="job-step-box">
        <h3>Behöver du mer tid?</h3>
        <div className="seg-row">
          {[30, 60, 90, 120].map(min => (
            <button key={min} type="button"
              className={'seg-btn' + (extraMinutes === min ? ' active' : '')}
              onClick={() => setExtraMinutes(min)}>{min} min</button>
          ))}
        </div>
        <button className="btn ghost" disabled={busy}
          onClick={() => act('/time-requests', { type: 'extra_time', minutes: extraMinutes },
            'Förfrågan skickad till städaren')}>Begär extra tid</button>
      </div>}
    </>;
    if (step === 6) return <>
      <p className="job-step-lead">
        Städningen är markerad klar efter {fmtDuration(workedMinutes)}.
        {b.photo_consent ? ' Ta privata efter-bilder innan avslutet.' : ' Kunden har inte tillåtit bilder.'}
      </p>
      <BookingPhotos user={user} b={b} reload={() => { load(); reload && reload(); }}
        showToast={showToast} embeddedPhase="after" />
      {isWorker && skipConfirm && <div className="warn-box">
        <strong>Fortsätta utan efter-bilder?</strong>
        <p className="muted small-text">Tryck på Fortsätt till avslut igen för att hoppa över.</p>
      </div>}
      {isWorker && <button className="btn ghost" disabled={busy}
        onClick={() => act('/job/continue-cleaning', {}, 'Städningen fortsätter')}>
        Fortsätt städa i stället
      </button>}
    </>;
    if (step === 7) return <>
      <p className="job-step-lead">
        {early
          ? 'Du blev klar tidigare. Kunden bekräftar den nya tiden och priset innan uppdraget avslutas.'
          : 'Kontrollera tiden och avsluta uppdraget. Betalningen släpps automatiskt efter 48 timmar om kunden inte reklamerar.'}
      </p>
      <div className="job-summary-rows">
        <div><span>Planerad tid</span><strong>{fmtDuration(plannedMinutes)}</strong></div>
        <div><span>Arbetad tid</span><strong>{fmtDuration(early?.actual_minutes ?? workedMinutes)}</strong></div>
        {early && <>
          <div><span>Debiterad tid</span><strong>{fmtDuration(early.billed_minutes)}</strong></div>
          {!isWorker && <>
            <div><span>Pris före</span><strong>{money(early.current_price)}</strong></div>
            <div><span>Nytt pris</span><strong>{money(early.new_price)}</strong></div>
            <div><span>Tillbaka till kunden</span><strong>{money(early.refund_amount)}</strong></div>
          </>}
          <div><span>{isWorker ? 'Din del före skatt' : 'Till städaren'}</span><strong>{money(early.worker_amount)}</strong></div>
        </>}
        {!early && <>
          {!isWorker && <div><span>Pris</span><strong>{money(b.price)}</strong></div>}
          <div><span>{isWorker ? 'Din del före skatt' : 'Till städaren'}</span><strong>{money(b.worker_amount)}</strong></div>
        </>}
        <div><span>Bilder</span>
          <strong>{b.photo_counts?.before || 0} före · {b.photo_counts?.after || 0} efter</strong></div>
      </div>
      {contactBar(true)}
      {isWorker && early && !tr && <div className="job-secondary-col">
        {!ordinaryConfirm
          ? <button className="btn ghost" disabled={busy} onClick={() => setOrdinaryConfirm(true)}>
              Avsluta till ordinarie pris i stället
            </button>
          : <div className="warn-box">
              <strong>Avsluta till ordinarie tid?</strong>
              <p className="muted small-text">Kunden får då ingen prisjustering för den kortare tiden.</p>
              <div className="btn-row">
                <button className="btn" disabled={busy}
                  onClick={() => act('/complete', { confirm_ordinary_price: true }, 'Uppdraget är avslutat')}>
                  Ja, avsluta ordinarie
                </button>
                <button className="btn ghost" onClick={() => setOrdinaryConfirm(false)}>Avbryt</button>
              </div>
            </div>}
        {!continueConfirm
          ? <button className="btn ghost" disabled={busy} onClick={() => setContinueConfirm(true)}>
              Fortsätt städa
            </button>
          : <div className="warn-box">
              <strong>Fortsätta städa?</strong>
              <p className="muted small-text">Timern startar igen. Väntetiden här räknas inte som arbetstid.</p>
              <div className="btn-row">
                <button className="btn" disabled={busy}
                  onClick={() => act('/job/continue-cleaning', {}, 'Städningen fortsätter')}>
                  Ja, fortsätt städa
                </button>
                <button className="btn ghost" onClick={() => setContinueConfirm(false)}>Avbryt</button>
              </div>
            </div>}
      </div>}
      {isWorker && tr?.type === 'early_finish' &&
        <p className="muted">Väntar på kundens bekräftelse. Du kan avbryta förfrågan ovan och fortsätta städa.</p>}
      {isCustomer && tr?.type === 'early_finish' &&
        <p className="muted">Bekräfta prisjusteringen ovan för att avsluta uppdraget.</p>}
    </>;
    return <>
      <p className="job-step-lead">
        {b.status === 'cancelled' ? 'Uppdraget är avbrutet.'
          : isWorker ? `Uppdraget är avslutat. Betalningen släpps till ditt saldo efter 48 timmar om kunden inte reklamerar och betalas ut med lönen ${b.payment_auto?.auto_payout_date ? fmtDate(b.payment_auto.auto_payout_date) : 'den 27:e'}.`
          : isCustomer ? 'Städningen är klar. Du behöver inte göra något. Reklamera inom 48h om något är fel.'
          : 'Uppdraget är avslutat och betalningen följs upp här.'}
      </p>
      {summaryRows}
      <div className="job-summary-rows">
        <div><span>Arbetad tid</span><strong>{fmtDuration(workedMinutes)}</strong></div>
        <div><span>Betalning</span><strong>{paymentLabel}</strong></div>
        {b.confirmation_deadline && b.payment_status === 'awaiting_confirmation' &&
          <div><span>Släpps till saldo</span><strong>{fmtDate(b.payment_auto?.auto_release_at || b.confirmation_deadline)}</strong></div>}
        {b.payment_auto?.auto_payout_date &&
          <div><span>Lönedag</span><strong>{fmtDate(b.payment_auto.auto_payout_date)}</strong></div>}
        <div><span>Bilder</span>
          <strong>{b.photo_counts?.before || 0} före · {b.photo_counts?.after || 0} efter</strong></div>
      </div>
      <BookingPhotos user={user} b={b} reload={() => { load(); reload && reload(); }}
        showToast={showToast} embeddedPhase="both" />
      {contactBar(true)}
    </>;
  };

  return (
    <section className="card job-flow" aria-label="Uppdragets steg">
      <div className="job-flow-head">
        <div>
          <span className="job-step-count">Steg {step} av 8</span>
          <h2>{currentLabel}</h2>
        </div>
        <span className={'badge ' + b.status}>{STATUS_LABEL[b.status] || b.status}</span>
      </div>
      <ol className="job-steps" aria-label="Alla steg">
        {steps.map(s => (
          <li key={s.key} className={s.state} aria-current={s.state === 'current' ? 'step' : undefined}>
            <span className="job-step-dot">
              {s.state === 'done' ? <Icon name="check" size={14} /> : s.number}
            </span>
            <span>{s.label}</span>
          </li>
        ))}
      </ol>
      {b.sos_active && <div className="warn-box job-alert">
        <strong>SOS är aktivt</strong>
        <p className="muted small-text">{b.sos_message || 'Städaren behöver hjälp.'} Vid fara ring 112.</p>
        {isAdmin && <button className="btn" disabled={busy}
          onClick={() => act('/sos/acknowledge', {}, 'SOS bekräftat')}>Bekräfta SOS</button>}
      </div>}
      {noAccessBox}
      {timeRequestBox}
      <div className="job-step-screen">{stepContent()}</div>
      {problemBox}
      {primary && (
        <div className="job-primary-bar">
          <button className="btn block job-primary" disabled={busy} onClick={primary.onClick}>
            <Icon name={primary.icon || 'arrowRight'} size={20} /> {busy ? 'Vänta…' : primary.label}
          </button>
        </div>
      )}
      {showNav && <NavigationModal booking={b} user={user} reload={reload} onClose={() => setShowNav(false)} showToast={showToast} />}
    </section>
  );
}

function BookingPhotos({ b, user, showToast, reload, embeddedPhase = null }) {
  const [data, setData] = useState(null);
  const [phase, setPhase] = useState(embeddedPhase === 'after' ? 'after' : 'before');
  const [room, setRoom] = useState('kitchen');
  const [caption, setCaption] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [lightbox, setLightbox] = useState(null);
  const isWorker = user?.role === 'worker' && b.worker_id === user.id;
  const isCustomer = user?.role === 'customer' && b.customer_id === user.id;
  const isAdmin = user?.role === 'admin';
  const load = () => api(`/api/bookings/${b.id}/photos`).then(setData).catch(() => setData(null));
  useEffect(() => { load(); }, [b.id, b.status, b.photo_consent, b.photo_counts?.before, b.photo_counts?.after]); // eslint-disable-line
  useEffect(() => {
    if (embeddedPhase === 'before' || embeddedPhase === 'after') setPhase(embeddedPhase);
  }, [embeddedPhase]);
  if (!data || (!isWorker && !isCustomer && !isAdmin)) return null;

  const consent = data.photo_consent;
  const rooms = data.rooms || PHOTO_ROOM_FALLBACK;
  const reminderRooms = data.reminder_rooms || ['kitchen', 'bathroom', 'living_room'];
  const canUploadBefore = isWorker && consent && b.status === 'accepted' && b.checkin_at && b.identity_verified_at;
  const canUploadAfter = isWorker && consent && ((b.status === 'in_progress' && Boolean(b.job_cleaning_done_at)) || ['completed', 'reviewed'].includes(b.status));
  const canUpload = phase === 'before' ? canUploadBefore : canUploadAfter;
  const missing = data.missing_rooms?.[phase] || [];

  const upload = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('photo', file); fd.append('phase', phase);
      fd.append('room', room); fd.append('caption', caption.trim());
      const d = await apiUpload(`/api/bookings/${b.id}/photos`, fd);
      setData(d); setFile(null); setCaption('');
      showToast(`${phase === 'before' ? 'Före' : 'Efter'}-bild på ${rooms[room].toLowerCase()} uppladdad – kunden har fått notis`);
      reload?.();
    } catch (err) { showToast( err.message); }
    setBusy(false);
  };
  const remove = async (photo) => {
    try {
      const d = await api(`/api/bookings/${b.id}/photos/${photo.id}`, { method: 'DELETE' });
      setData(d); showToast('Bilden är borttagen'); reload?.();
    } catch (err) { showToast( err.message); }
  };
  const setConsent = async (value) => {
    setBusy(true);
    try {
      const d = await api(`/api/bookings/${b.id}/photo-consent`, {
        method: 'PUT', body: { photoConsent: value },
      });
      setData(d);
      showToast(value ? 'Fototillstånd givet – städaren kan ta före/efter-bilder'
        : 'Fototillstånd återkallat – inga fler bilder får laddas upp');
      reload?.();
    } catch (err) { showToast( err.message); }
    setBusy(false);
  };

  const section = (ph, title) => {
    const list = data.photos.filter(p => p.phase === ph);
    const miss = data.missing_rooms?.[ph] || [];
    return (
      <div className="photo-section">
        <strong>{title} ({list.length})</strong>
        {consent && miss.length > 0 && (isWorker || isCustomer) && (
          <span className="muted small-text"> ·  Påminnelse, saknar bild: {miss.map(r => rooms[r]).join(', ')}</span>
        )}
        {list.length === 0
          ? <p className="muted small-text" style={{ marginTop: 4 }}>Inga bilder ännu.</p>
          : (
            <div className="booking-photo-grid">
              {list.map(p => (
                <figure key={p.id} className="booking-photo-item">
                  <PrivatePhoto photo={p} onOpen={(url) => setLightbox({ url, photo: p })} />
                  <figcaption>{p.room_label}{p.caption ? ` – ${p.caption}` : ''}</figcaption>
                  {isWorker && !['completed', 'reviewed'].includes(b.status) && (
                    <button type="button" className="gallery-del" title="Ta bort bild"
                      onClick={() => remove(p)} aria-label="Ta bort bild"><Icon name="trash" size={15} /></button>
                  )}
                </figure>
              ))}
            </div>
          )}
      </div>
    );
  };

  const embedded = Boolean(embeddedPhase);
  return (
    <div className={embedded ? 'booking-photos embedded' : 'card list-card booking-photos'}>
      {!embedded && <h3> Före/efter-bilder{' '}
        {consent
          ? <span className="badge approved">Fototillstånd: ja</span>
          : <span className="badge cancelled">Fototillstånd: nej</span>}
      </h3>}
      {!embedded && <p className="muted small-text" style={{ marginTop: 4 }}>
         Privata bilder – syns bara för kunden, den tilldelade städaren och admin
        (t.ex. vid reklamation). Visas aldrig publikt.
      </p>}
      {!consent && (
        <p className="warn-box" style={{ marginTop: 10 }}>
           Kunden har nekat fototillstånd – inga före/efter-bilder får tas eller laddas upp för denna bokning.
        </p>
      )}
      {isCustomer && !['cancelled', 'completed', 'reviewed'].includes(b.status) && (
        <label className="switch" style={{ marginTop: 10 }}>
          <input type="checkbox" checked={consent} disabled={busy}
            onChange={e => setConsent(e.target.checked)} />
          Jag tillåter att städaren tar före/efter-bilder (kök, badrum, vardagsrum)
        </label>
      )}
      {(!embedded || embeddedPhase === 'both' || embeddedPhase === 'before') &&
        section('before', 'Före städning')}
      {(!embedded || embeddedPhase === 'both' || embeddedPhase === 'after') &&
        section('after', 'Efter städning')}

      {isWorker && consent && embeddedPhase !== 'both' && (
        <div className="photo-upload">
          <strong>Ladda upp bild</strong>
          {!embedded && <div className="mode-cards" style={{ gridTemplateColumns: '1fr 1fr', margin: '10px 0' }}>
            <button type="button" className={'mode-card' + (phase === 'before' ? ' active' : '')}
              onClick={() => setPhase('before')}>
              <h4> Före</h4><p className="muted">På plats, efter ID-verifiering, innan start</p>
            </button>
            <button type="button" className={'mode-card' + (phase === 'after' ? ' active' : '')}
              onClick={() => setPhase('after')}>
              <h4> Efter</h4><p className="muted">När arbetet är klart, innan eller efter Avsluta</p>
            </button>
          </div>}
          {missing.length > 0 && (
            <p className="muted small-text"> Kom ihåg: {missing.map(r => rooms[r]).join(', ')} saknar {phase === 'before' ? 'före' : 'efter'}-bild.</p>
          )}
          {!canUpload && (
            <p className="muted small-text">
              {phase === 'before'
                ? 'Före-bilder kan laddas upp när du checkat in och kunden verifierat ditt ID-kort, innan du startar.'
                : 'Efter-bilder kan laddas upp när städningen pågår eller är avslutad.'}
            </p>
          )}
          <div className="form-grid">
            <div><label>Rum</label>
              <select value={room} onChange={e => setRoom(e.target.value)}>
                {Object.entries(rooms).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select></div>
            <div><label>Bildtext <span className="opt">(valfritt)</span></label>
              <input value={caption} onChange={e => setCaption(e.target.value)}
                placeholder="T.ex. diskbänk och spis" /></div>
            <div className="full"><label>Bild (JPG/PNG/WEBP)</label>
              <input type="file" accept=".jpg,.jpeg,.png,.webp,image/*" capture="environment"
                onChange={e => setFile(e.target.files[0] || null)} /></div>
          </div>
          <button type="button" className="btn small" style={{ marginTop: 12 }}
            disabled={busy || !file || !canUpload} onClick={upload}>
            {busy ? 'Laddar upp…' : `Ladda upp ${phase === 'before' ? 'före' : 'efter'}-bild`}
          </button>
          <p className="muted small-text" style={{ marginTop: 8 }}>
            Fotografera bara rummet – inga personer, dokument eller värdesaker.
          </p>
        </div>
      )}

      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox(null)}>
          <img src={lightbox.url} alt="" />
          <p>{lightbox.photo.phase === 'before' ? 'Före' : 'Efter'} – {lightbox.photo.room_label}
            {lightbox.photo.caption ? ` · ${lightbox.photo.caption}` : ''} (tryck för att stänga)</p>
        </div>
      )}
    </div>
  );
}

/* ============================ Bokningskort ============================ */

function BookingCard({ b, children, showCustomer = true, user = null, reload = null, showToast = null }) {
  const payStatus = b.payment_status || b.payout_status;
  const sup = bookingSupplies(b);
  const [checklistBusy, setChecklistBusy] = useState(false);
  const [showNavigation, setShowNavigation] = useState(false);
  const canNavigate = ['accepted', 'in_progress'].includes(b.status)
    && (user?.role === 'admin' || (user?.role === 'worker' && b.worker_id === user.id));
  const canEditChecklist = user?.role === 'customer' && ['pending', 'accepted'].includes(b.status);
  const toggleChecklist = async (key, checked) => {
    const done = new Set((sup.checklist || []).filter(i => i.done).map(i => i.key));
    if (checked) done.add(key); else done.delete(key);
    setChecklistBusy(true);
    try {
      await api(`/api/bookings/${b.id}/supplies-checklist`, { method: 'PUT', body: { items: [...done] } });
      reload?.();
    } catch (err) { showToast?.(' ' + err.message); }
    setChecklistBusy(false);
  };
  return (
    <div className="card list-card">
      <div className="booking">
        <div style={{ minWidth: 240, flex: 1 }}>
          <h3><Icon name={serviceIconName({ icon: b.service_icon, name: b.service_name })} size={18} /> {b.service_name || 'Städning'}{' '}
            <span className={'badge ' + b.status}>{STATUS_LABEL[b.status] || b.status}</span>{' '}
            {b.live && ['on_the_way','arrived','paused'].includes(b.live.phase) &&
              <><span className={'badge live-' + b.live.phase}>{b.live.phase === 'paused' ? ' Pausad' : b.live.phase === 'on_the_way' ? 'På väg' : 'På plats'}</span>{' '}</>}
            {b.mode && <span className="badge">{b.mode === 'manual' ? 'Vald städare' : 'Snabbval'}</span>}{' '}
            {b.is_recurring && <span className="badge recurring"> Återkommande{user?.role !== 'worker' && b.discount_pct ? ` -${b.discount_pct} %` : ''}</span>}
          </h3>
          <p className="muted" style={{ marginTop: 5 }}>
             {fmtDate(b.date)} kl {b.time} · {b.hours} tim
            <br /> {[b.address, b.postal_code, b.city].filter(Boolean).join(', ')}
            {b.distance_km !== null && b.distance_km !== undefined && <> · <strong>{distText(b)}</strong></>}
          </p>
          {user?.role === 'worker' && b.travel_plan && (
            <TravelPlanBox plan={b.travel_plan} />
          )}
          <p className="muted">
            {showCustomer && <>Kund: {b.customer_name} · </>}
            {b.worker_name ? <>Städare: <strong>{b.worker_name}</strong></> : 'Ingen städare ännu – vi letar!'}
          </p>
          {b.worker_name && b.worker_code && (
            <p className="muted"> Arbetar-ID: <strong>{b.worker_code}</strong>
              {b.identity_verified_at
                ? <> · <span className="badge approved"> Identitet verifierad vid dörren</span></>
                : b.status === 'accepted' ? <> · <span className="badge pending">Kontrolleras vid dörren</span></> : null}
              {b.checkin_at && <> ·  Incheckad {fmtDate(b.checkin_at)}
                {b.checkin_distance_m !== null && b.checkin_distance_m !== undefined ? ` (ca ${b.checkin_distance_m} m från adressen)` : ''}</>}
            </p>
          )}
          {b.notes && <p className="muted"> {b.notes}</p>}
          <p className="muted"> Material: <strong>{sup.label}</strong>
            {sup.fee > 0 && <> · materialtillägg {kr(sup.fee)} (går oavkortat till städaren)</>}
            {sup.note && <><br /><span className="small-text">{sup.note}</span></>}
          </p>
          {['pending', 'accepted'].includes(b.status) && (sup.checklist || []).length > 0 && (
            <div className="info-box" style={{ margin: '10px 0' }}>
              <strong> Förberedelse-checklista före städningen</strong>
              <span className="muted"> · {sup.checklist_done_count}/{sup.checklist_total} klara</span>
              {sup.checklist.map(item => (
                <label key={item.key} className="switch" style={{ display: 'flex', marginTop: 8, alignItems: 'flex-start' }}>
                  <input type="checkbox" checked={!!item.done} disabled={!canEditChecklist || checklistBusy}
                    onChange={e => toggleChecklist(item.key, e.target.checked)} />
                  <span>{item.label}</span>
                </label>
              ))}
              <p className="muted small-text" style={{ marginTop: 8 }}>
                {sup.choice === 'customer'
                  ? 'Du tillhandahåller materialet – ställ fram allt innan städaren kommer. Dclean levererar inget material.'
                  : 'Städaren är självständig och tar med eget material – Dclean levererar inget material.'}
                {!canEditChecklist && user?.role === 'worker' ? 'Kunden bockar av punkterna.' : ''}
              </p>
            </div>
          )}
          <p className="muted"> Insläpp: <strong>{entryOf(b).label}</strong>
            {entryOf(b).mode === 'keybox' && (entryOf(b).instructions_visible
              ? <><br /><span className="small-text">Instruktioner (bara för accepterad städare): {entryOf(b).instructions}</span></>
              : <><br /><span className="small-text"> Instruktionerna visas för städaren först när uppdraget accepterats och betalningen hålls.</span></>)}
            {entryOf(b).mode === 'remote' && entryOf(b).remote?.pending &&
              <> · <span className="badge pending"> Fjärrverifiering väntar på godkännande</span></>}
            {b.no_access?.active &&
              <> · <span className="badge disputed"> Kommer inte in – timer igång</span></>}
            {b.delay?.worker?.minutes > 0 && !b.checkin_at &&
              <> · <span className="badge pending"> Städaren ca {b.delay.worker.minutes} min sen</span></>}
            {b.delay?.customer?.minutes > 0 && !b.delay?.customer?.arrived_notice_at &&
              <> · <span className="badge pending"> Kunden ca {b.delay.customer.minutes} min sen</span></>}
            {b.time_request &&
              <> · <span className="badge pending"> {b.time_request.type === 'early_finish' ? 'Klart tidigare väntar på bekräftelse' : `Extra tid ${b.time_request.minutes} min väntar på godkännande`}</span></>}
            {b.actual_worked_minutes != null &&
              <> ·  Klar på {b.actual_worked_minutes} min (prisjusterat)</>}
          </p>
          <p className="muted"> Före/efter-bilder: {b.photo_consent
            ? <><span className="badge approved">Fototillstånd givet</span>
              {b.photo_counts && <> · {b.photo_counts.before} före / {b.photo_counts.after} efter</>}</>
            : <span className="badge cancelled">Kunden har nekat fototillstånd</span>}</p>
          {!b.address && b.status === 'pending' && <p className="muted"> Exakt adress visas för granskade arbetare i erbjudandet. Kontaktuppgifter visas aldrig – all kontakt sker i appen.</p>}
          {b.worker_id && b.status !== 'pending' && (
            <p className="muted"> Kontakt sker via chatt och samtal i appen – privata nummer visas aldrig.
              {b.chat_unread > 0 && <> <span className="badge disputed">{b.chat_unread} olästa chattmeddelanden</span></>}
              {b.chat && !b.chat.open && b.status !== 'cancelled' && <> Chatten är stängd.</>}</p>
          )}
          {b.payment_status === 'awaiting_confirmation' && b.confirmation_deadline && (
            <p className="muted"> Du behöver inte göra något. Betalningen släpps automatiskt {fmtDate(b.confirmation_deadline)} om ingen reklamation görs.</p>
          )}
          {b.dispute_status === 'open' && <p><span className="badge disputed"> Reklamation öppen – utbetalningen är fryst</span></p>}
          {user?.role === 'worker' ? (
            <p style={{ marginTop: 8 }}>
              <strong>Din del: {kr(b.worker_amount)} före skatt</strong>
              <span className="muted"> · serviceavgift redan dragen · {kr(b.pay_breakdown?.estimated_net ?? Math.round((b.worker_amount || 0) * 0.68))} efter skatt</span>
            </p>
          ) : (
            <p style={{ marginTop: 8 }}>
              <strong>{kr(b.price)}</strong>
              {b.discount_amount > 0 && <span className="muted"> (ordinarie arbete {kr(b.base_price)}, återkommande-rabatt -{kr(b.discount_amount)})</span>}
              {sup.fee > 0 && <span className="muted"> · inkl. materialtillägg {kr(sup.fee)}</span>}
              <span className="muted"> · varav serviceavgift {kr(b.commission_amount)} · städaren får {kr(b.worker_amount)}</span>
              {b.tip_amount > 0 && <span className="muted"> ·  dricks {kr(b.tip_amount)}</span>}
            </p>
          )}
          {b.status === 'cancelled' && (
            <p className="muted">{user?.role === 'worker'
              ? (b.cancellation_worker_amount > 0
                ? <>Sen avbokning: du fick {kr(b.cancellation_worker_amount)} i ersättning</>
                : <>Avbokad utan ersättning</>)
              : (b.cancellation_fee > 0
                ? <>Sen avbokning: avgift {kr(b.cancellation_fee)} · städaren fick {kr(b.cancellation_worker_amount)} i ersättning · {kr(b.cancellation_refund)} återbetalades</>
                : <>Avbokad utan avgift{b.cancellation_refund ? ` · ${kr(b.cancellation_refund)} återbetalades` : ''}</>)}</p>
          )}
          {['pending', 'accepted'].includes(b.status) && b.cancellation && (
            <p className="muted small-text">Avbokning: gratis fram till 24 timmar före start
              {b.cancellation.is_late
                ? (user?.role === 'worker'
                  ? <> ·  <strong>Sen avbokning nu ger dig {kr(b.cancellation.worker_compensation_if_cancel_now)} i ersättning</strong></>
                  : <> ·  <strong>Sen avbokning nu: {kr(b.cancellation.fee_if_cancel_now)} i avgift</strong> (städaren får {kr(b.cancellation.worker_compensation_if_cancel_now)}), {kr(b.cancellation.refund_if_cancel_now)} återbetalas</>)
                : ' · just nu gratis att avboka'}</p>
          )}
          {payStatus && <p style={{ marginTop: 6 }}><span className={'badge ' + payStatus}>Betalning: {paymentStatusLabel(payStatus)}</span></p>}
          {canNavigate && (
            <div className="address-actions">
              {canSeeExactAddress(b, user) && googleDirectionsUrl(b) && (
                <a className="btn" href={googleDirectionsUrl(b)} target="_blank" rel="noreferrer">
                  <Icon name="pin" size={18} /> Öppna i Google Maps
                </a>
              )}
              <button type="button" className="btn ghost" onClick={() => setShowNavigation(true)}>
                <Icon name="pin" size={18} /> Karta i Dclean
              </button>
            </div>
          )}
        </div>
        {children && <div className="actions">{children}</div>}
      </div>
      {showNavigation && (
        <NavigationModal booking={b} user={user} onClose={() => setShowNavigation(false)}
          showToast={showToast} reload={reload} />
      )}
    </div>
  );
}

/* ============================ Profilformulär (delat) ============================ */

function ProfileForm({ user, setUser, showToast, section = 'all' }) {
  const [form, setForm] = useState({
    name: user.name || '', phone: user.phone || '', email: user.has_email ? user.email : '', address: user.address || '',
    city: user.city || '', postal_code: user.postal_code || '', area: user.area || '',
    experience_years: user.experience_years ?? '', languages: toList(user.languages).join(', '),
    skills: toList(user.skills).join(', '), bio: user.bio || '', hourly_rate: user.hourly_rate ?? '',
    headline: user.headline || '',
    supplies_mode: user.supplies_mode || user.supplies?.mode || 'own',
    supplies_fee: user.supplies_fee ?? user.supplies?.fee ?? 0,
    supplies_note: user.supplies_note || user.supplies?.note || '',
    bank_holder: user.bank_holder || '', bank_clearing: user.bank_clearing || '',
    bank_account: '', iban: '', swish_number: '',
  });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));
  const isWorker = user.role === 'worker';
  const show = (...names) => section === 'all' || names.includes(section);
  const sectionTitle = { profile: 'Profil', address: 'Adress', payment: 'Betalning',
    security: 'Säkerhet / BankID', price: 'Pris & material' }[section] || 'Min profil';

  const save = async (e) => {
    e.preventDefault(); setBusy(true);
    const body = { name: form.name, phone: form.phone, address: form.address, city: form.city, postal_code: form.postal_code,
      ...(form.email.trim() ? { email: form.email.trim() } : {}),
      bank_holder: form.bank_holder, bank_clearing: form.bank_clearing };
    if (form.bank_account) body.bank_account = form.bank_account;
    if (form.iban) body.iban = form.iban;
    if (form.swish_number) body.swish_number = form.swish_number;
    if (isWorker) {
      Object.assign(body, {
        area: form.area, languages: form.languages, skills: form.skills, bio: form.bio,
        headline: form.headline,
        experience_years: form.experience_years === '' ? null : Number(form.experience_years),
        hourly_rate: form.hourly_rate === '' ? null : Number(form.hourly_rate),
        supplies_mode: form.supplies_mode,
        supplies_fee: form.supplies_mode === 'customer' ? 0 : Number(form.supplies_fee) || 0,
        supplies_note: form.supplies_note,
      });
    }
    try {
      const d = await api('/api/me', { method: 'PUT', body });
      if (setUser) {
        if (d?.user) setUser(d.user);
        else { const me = await api('/api/me').catch(() => null); if (me) setUser(me.user || me); }
      }
      showToast('Profilen sparad');
    } catch (err) { showToast( err.message); }
    setBusy(false);
  };

  const uploadPhoto = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    const fd = new FormData(); fd.append('photo', file);
    try {
      const d = await apiUpload('/api/me/photo', fd);
      if (d?.user && setUser) setUser(d.user);
      showToast('Profilbilden uppdaterad');
    } catch (err) { showToast( err.message); }
    e.target.value = '';
  };

  return (
    <div className="card app-page-card" id="profile-form">
      {show('profile') && (<div className="worker-head">
        <Avatar name={user.name} size="lg" photoUrl={user.photo_url} />
        <div>
          <h3>{sectionTitle}</h3>
          <p className="muted">{user.email}</p>
          <label className="btn soft small" style={{ marginTop: 8, cursor: 'pointer' }}>
             Byt profilbild
            <input type="file" accept=".jpg,.jpeg,.png,.webp" onChange={uploadPhoto} style={{ display: 'none' }} />
          </label>
        </div>
      </div>)}
      <form onSubmit={save}>
        <div className="form-grid">
          {show('profile') && (<>
          <div><label>Namn</label><input value={form.name} onChange={set('name')} required /></div>
          <div><label>Mobilnummer <span className="opt">(krävs i profilen)</span></label><input value={form.phone} onChange={set('phone')} /></div>
          <div className="full"><label>E-post <span className="opt">(aktivering &amp; inloggning – ny adress kräver ny e-postkod)</span></label>
            <input type="email" value={form.email} onChange={set('email')} placeholder="namn@exempel.se" /></div>
          </>)}
          {show('address') && (<>
          <div className="full"><label>Adress <span className="opt">(obligatoriskt i steg 2)</span></label><input value={form.address} onChange={set('address')} /></div>
          <div><label>Postnummer</label><input value={form.postal_code} onChange={set('postal_code')} placeholder="211 45" /></div>
          <div><label>Stad</label><input value={form.city} onChange={set('city')} /></div>
          </>)}
          {isWorker && show('profile') && (
            <>
              <div className="full"><label>Rubrik på profilen <span className="opt">(visas under ditt namn)</span></label>
                <input value={form.headline} onChange={set('headline')} maxLength={120}
                  placeholder="T.ex. Hemstädningsexpert i Malmö centrum" /></div>
              <div><label>Område</label><input value={form.area} onChange={set('area')} placeholder="Var du helst jobbar" /></div>
              <div><label>Erfarenhet (år)</label><input type="number" min="0" max="60" value={form.experience_years} onChange={set('experience_years')} /></div>
              <div><label>Språk</label><input value={form.languages} onChange={set('languages')} placeholder="Svenska, Engelska" /></div>
              <div><label>Färdigheter</label><input value={form.skills} onChange={set('skills')} placeholder="Hemstäd, Fönsterputs" /></div>
            </>
          )}
        </div>
        {isWorker && show('profile') && <><label>Om mig <span className="opt">(minst 30 tecken, obligatoriskt)</span></label><textarea rows="3" value={form.bio} onChange={set('bio')} /></>}
        {isWorker && show('price') && (
          <div className="info-box" style={{ marginTop: 16 }}>
            <strong> Material &amp; utrustning</strong>
            <p className="muted" style={{ margin: '6px 0 0' }}>
              Du är självständig och ansvarar för ditt eget arbetsmaterial.
              Dclean levererar inget material och har inget lager att hämta från.
              Kunden ser ditt val i profilen och väljer vid bokning.
            </p>
            <label>Vad gäller för dina uppdrag?</label>
            <select value={form.supplies_mode} onChange={set('supplies_mode')}>
              <option value="own"> Jag tar med egna medel &amp; utrustning</option>
              <option value="customer"> Kunden tillhandahåller medel &amp; utrustning</option>
              <option value="both"> Båda – kunden väljer vid bokning</option>
            </select>
            {form.supplies_mode !== 'customer' && (
              <>
                <label>Materialtillägg per tillfälle (kr) <span className="opt">(0–300, går oavkortat till dig)</span></label>
                <input type="number" min="0" max="300" step="1" value={form.supplies_fee}
                  onChange={set('supplies_fee')} placeholder="T.ex. 49" style={{ maxWidth: 220 }} />
                <p className="muted small-text">Visas för kunden före bokning. Ingen serviceavgift tas på tillägget.
                  Vid snabbokning gäller standardtillägget 49 kr.</p>
              </>
            )}
            <label>Vad ingår / vad behöver kunden ställa fram? <span className="opt">(visas i profilen)</span></label>
            <textarea rows="2" maxLength={300} value={form.supplies_note} onChange={set('supplies_note')}
              placeholder="T.ex. Tar med rengöringsmedel, trasor och mopp. Dammsugare använder jag gärna kundens." />
          </div>
        )}
        {show('address') && (<>
        <div className="info-box" style={{ marginTop: 16 }}>
           <strong>{isWorker ? 'Ditt arbetsområde på kartan' : 'Din position'}</strong>{' '}
          <SavedPlace location={user.saved_location} city={user.city} postalCode={user.postal_code} />
          <div className="muted" style={{ marginTop: 4 }}>
            När du sparar adress/postnummer/stad sparas platsen samtidigt för närmaste bokningar och planering.
            Exakt adress visas aldrig publikt, bara ungefärligt avstånd.
          </div>
          <div style={{ marginTop: 10 }}>
            <button type="button" className="btn soft small" onClick={() => {
              if (!navigator.geolocation) { showToast('Webbläsaren stöder inte position.'); return; }
              navigator.geolocation.getCurrentPosition(async (p) => {
                try {
                  const d = await api('/api/me', { method: 'PUT', body: {
                    lat: Math.round(p.coords.latitude * 10000) / 10000,
                    lng: Math.round(p.coords.longitude * 10000) / 10000 } });
                  if (d?.user && setUser) setUser(d.user);
                  showToast('Positionen sparad');
                } catch (err) { showToast( err.message); }
              }, () => showToast('Kunde inte hämta position – tillåt platsåtkomst.'));
            }}> Använd min position</button>
          </div>
        </div>
        <div style={{ marginTop: 16 }}>
          <LiveLocationCard user={user} setUser={setUser} showToast={showToast} />
        </div>
        </>)}
        {show('security') && (<>
        <h3 style={{ marginTop: 26 }}> Mobil &amp; identitet</h3>
        <SmsVerify user={user} setUser={setUser} showToast={showToast} />
        <BankIdVerify user={user} setUser={setUser} showToast={showToast} />
        </>)}
        {show('payment') && (<>
        <h3 style={{ marginTop: 26 }}> Bank &amp; Swish <span className="opt">({isWorker ? 'bankkonto eller Swish krävs för utbetalning' : 'Swish krävs för betalning'})</span></h3>
        <p className="muted">
          {isWorker ? 'Hit betalas din ersättning ut efter slutfört arbete.' : 'Används vid återbetalning.'}
          {user.bank_masked ? <> Nuvarande konto: <strong>{user.bank_masked}</strong></> : 'Inget konto sparat ännu.'}
          {' '}Uppgifterna visas alltid maskerade.
        </p>
        <div className="form-grid">
          <div><label>Kontoinnehavare</label><input value={form.bank_holder} onChange={set('bank_holder')} placeholder="Ditt namn" /></div>
          <div><label>Clearingnummer</label><input inputMode="numeric" value={form.bank_clearing} onChange={set('bank_clearing')} placeholder="T.ex. 8000" /></div>
          <div><label>Kontonummer <span className="opt">(lämna tomt för att behålla)</span></label>
            <input inputMode="numeric" value={form.bank_account} onChange={set('bank_account')} placeholder="••••••" /></div>
          <div><label>IBAN <span className="opt">(alternativ)</span></label>
            <input value={form.iban} onChange={set('iban')} placeholder="SE00 0000 0000 0000 0000 0000" /></div>
          <div><label>Swish-nummer <span className="opt">(lämna tomt för att behålla)</span></label>
            <input inputMode="tel" value={form.swish_number} onChange={set('swish_number')}
              placeholder={user.swish_masked || '07X-XXX XX XX'} /></div>
        </div>
        {user.swish_masked && <p className="muted">Nuvarande Swish: <strong>{user.swish_masked}</strong></p>}
        <div className="warn-box">Utbetalningar körs i <strong>testläge</strong> tills Dclean kopplat riktigt bank-/betaltjänstavtal – inga riktiga överföringar görs ännu.</div>
        </>)}
        {section !== 'security' && (
          <button className="btn block sticky-save" disabled={busy}>{busy ? 'Sparar…' : 'Spara'}</button>
        )}
      </form>
    </div>
  );
}

/* ============================ Kundpanel ============================ */

function CustomerPanel({ user, setUser, showToast, preset, clearPreset, onOpenWorker,
  page = 'home', setPage, settings }) {
  const tab = page;
  const setTab = (next) => { setPage?.(next); window.scrollTo({ top: 0 }); };
  const [selectedBookingId, setSelectedBookingId] = useState(null);
  const [chatBookingId, setChatBookingId] = useState(null);
  const [chatAutoCall, setChatAutoCall] = useState(false);
  const [services, setServices] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [config, setConfig] = useState({ stripeEnabled: false, commissionPct: 15 });
  const [addresses, setAddresses] = useState([]);
  const [favorites, setFavorites] = useState([]);
  const [recurring, setRecurring] = useState([]);
  const [tipFor, setTipFor] = useState(null);
  const [tipAmount, setTipAmount] = useState(100);
  const [workers, setWorkers] = useState([]);
  const [workerSort, setWorkerSort] = useState('recommended');
  const [showMap, setShowMap] = useState(false);
  const { pos, locating, locate } = useMyPosition(showToast);
  const [selectedWorker, setSelectedWorker] = useState(null);
  const [lockedWorker, setLockedWorker] = useState(null);
  const [wizardStep, setWizardStep] = useState(1);
  const [bookingSuccess, setBookingSuccess] = useState(null);
  const [workerCalendar, setWorkerCalendar] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reviewFor, setReviewFor] = useState(null);
  const [complaintFor, setComplaintFor] = useState(null);
  const [complaintText, setComplaintText] = useState('');
  const [complaintPhoto, setComplaintPhoto] = useState(null);
  const [stars, setStars] = useState(5);
  const [reviewText, setReviewText] = useState('');
  const today = todayKey();
  const [form, setForm] = useState({
    mode: 'auto', serviceId: '', date: '', time: '10:00', hours: 2,
    addressId: '', address: user.address || '', postal_code: user.postal_code || '',
    city: user.city || '', notes: '', paymentMethod: 'swish', swishNumber: '',
    photoConsent: false, recurring: false, intervalWeeks: 2, suppliesChoice: 'worker',
    entryMode: 'home', entryInstructions: '',
  });

  useEffect(() => {
    try {
      const draft = JSON.parse(sessionStorage.getItem('dclean-booking-draft') || 'null');
      if (draft && typeof draft === 'object') {
        const { entryInstructions, swishNumber, ...safe } = draft;
        setForm(f => ({ ...f, ...safe }));
      }
    } catch {}
  }, []); // eslint-disable-line
  useEffect(() => {
    try {
      const { entryInstructions, swishNumber, ...safe } = form;
      sessionStorage.setItem('dclean-booking-draft', JSON.stringify(safe));
    } catch {}
  }, [form]);
  const loadBookings = () => api('/api/bookings').then(d => setBookings(adminRows(d))).catch(() => {});
  const loadAddresses = () => api('/api/addresses').then(d => {
    const list = Array.isArray(d) ? d : (d.addresses || []);
    setAddresses(list);
    const def = list.find(a => a.is_default) || list[0];
    if (def) setForm(f => (f.addressId ? f : {
      ...f, addressId: String(def.id), address: def.street || '', postal_code: def.postal_code || '', city: def.city || '',
    }));
  }).catch(() => {});
  const loadFavorites = () => api('/api/favorites').then(d => setFavorites(Array.isArray(d) ? d : [])).catch(() => {});
  const loadRecurring = () => api('/api/recurring-bookings').then(d => setRecurring(Array.isArray(d) ? d : [])).catch(() => {});

  useEffect(() => {
    api('/api/services').then(s => { setServices(s); if (s[0]) setForm(f => ({ ...f, serviceId: String(s[0].id) })); }).catch(() => {});
    api('/api/config').then(setConfig).catch(() => {});
    loadBookings(); loadAddresses(); loadFavorites(); loadRecurring();
    const t = setInterval(loadBookings, 10000);
    const onRefresh = () => { loadBookings(); loadRecurring(); };
    const onVisible = () => { if (!document.hidden) onRefresh(); };
    window.addEventListener('dclean:refresh', onRefresh);
    window.addEventListener('focus', onRefresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(t);
      window.removeEventListener('dclean:refresh', onRefresh);
      window.removeEventListener('focus', onRefresh);
      document.removeEventListener('visibilitychange', onVisible); };
  }, []); // eslint-disable-line

  // Förvald städare från startsidan/profilen
  useEffect(() => {
    if (preset?.quick) {
      setLockedWorker(null); setSelectedWorker(null);
      setWizardStep(1); setBookingSuccess(null); setError('');
      setForm(f => ({ ...f, mode: 'auto', recurring: false }));
      setTab('book'); clearPreset?.();
      return;
    }
    if (!preset?.workerId) return;
    const locked = { id: preset.workerId, name: preset.workerName || 'Vald städare' };
    setLockedWorker(locked); setSelectedWorker(locked);
    setWizardStep(1); setBookingSuccess(null); setError('');
    setForm(f => ({ ...f, mode: 'manual' }));
    setTab('book');
    api(`/api/workers/${preset.workerId}`)
      .then(d => { const w = d.worker || d; setSelectedWorker(w); setLockedWorker(w); })
      .catch(() => {});
  }, [preset]);

  // Städarlista för manuellt val – sorterad, med avstånd från adressens postnummer
  useEffect(() => {
    if (form.mode !== 'manual' || tab !== 'book' || wizardStep !== 5) return;
    api('/api/workers' + qs({ postal: form.postal_code, sort: workerSort, serviceId: form.serviceId,
      lat: pos?.lat, lng: pos?.lng }))
      .then(d => setWorkers(Array.isArray(d) ? d : []))
      .catch(() => setWorkers([]));
  }, [form.mode, form.postal_code, form.serviceId, workerSort, pos, tab, wizardStep]);

  // Vald städares kalender: kunden ser lediga/blockerade/bokade dagar.
  useEffect(() => {
    if (!selectedWorker?.id) { setWorkerCalendar(null); return; }
    const from = todayKey();
    api(`/api/workers/${selectedWorker.id}/availability?from=${from}&to=${addDaysKey(from, 89)}` +
      (form.date ? `&date=${form.date}&time=${form.time}&hours=${form.hours}` : ''))
      .then(setWorkerCalendar).catch(() => setWorkerCalendar(null));
  }, [selectedWorker?.id, form.date, form.time, form.hours]);

  // Materialvalet måste passa den valda städarens profil.
  useEffect(() => {
    if (form.mode !== 'manual' || !selectedWorker) return;
    const sup = suppliesOf(selectedWorker);
    if (sup.mode === 'own' && form.suppliesChoice !== 'worker')
      setForm(f => ({ ...f, suppliesChoice: 'worker' }));
    if (sup.mode === 'customer' && form.suppliesChoice !== 'customer')
      setForm(f => ({ ...f, suppliesChoice: 'customer' }));
  }, [form.mode, selectedWorker]); // eslint-disable-line

  const service = services.find(s => s.id === Number(form.serviceId));
  const hours = Number(form.hours) || 0;
  const hourly = form.mode === 'manual'
    ? (workerRate(selectedWorker) || service?.price_per_hour || 0)
    : (service?.price_per_hour || 0);
  const baseTotal = Math.round(hourly * hours); // arbetspris före rabatt
  const recurringDiscountPct = form.recurring && form.mode === 'manual'
    ? ({ 1: 10, 2: 5, 4: 3 }[form.intervalWeeks] || 0) : 0;
  const discountAmount = Math.round(baseTotal * recurringDiscountPct / 100);
  const laborTotal = baseTotal - discountAmount;
  // Materialtillägg: städarens eget vid manuellt val, standard 49 kr vid
  // snabbokning. Går oavkortat till städaren, ingen serviceavgift/RUT.
  const suppliesFee = form.suppliesChoice !== 'worker' ? 0
    : form.mode === 'manual' ? (suppliesOf(selectedWorker).fee || 0)
    : (Number(config.suppliesFeeDefault) || 49);
  const total = laborTotal + suppliesFee;
  const fee = Math.round(laborTotal * (Number(config.commissionPct ?? 15) / 100));
  const suppliesChecklistPreview = (config.suppliesChecklists?.[form.suppliesChoice] || []);
  const selectedDay = workerCalendar?.days?.find(d => d.date === form.date);
  const calendarBlocked = form.mode === 'manual' && selectedWorker && form.date &&
    workerCalendar?.requested && !workerCalendar.requested.available;
  const calendarMessage = calendarBlocked
    ? (workerCalendar.requested.label || 'Städaren är inte ledig den dagen/tiden. Välj en annan dag i kalendern.')
    : '';

  const startBooking = ({ worker = null, mode = 'auto' } = {}) => {
    setError(''); setBookingSuccess(null); setWizardStep(1);
    setLockedWorker(worker); setSelectedWorker(worker);
    setForm(f => ({ ...f, mode: worker ? 'manual' : mode }));
    setTab('book');
  };
  const validateStep = (step) => {
    if (step === 1 && !form.serviceId) return 'Välj en tjänst för att fortsätta.';
    if (step === 2) {
      if (!form.date) return 'Välj datum för städningen.';
      if (form.date < today) return 'Datumet har redan passerat. Välj idag eller ett senare datum.';
      if (!form.time) return 'Välj tid för städningen.';
      if (isPastSlot(form.date, form.time))
        return 'Tiden har redan passerat idag. Välj en senare tid.';
      if (!(hours >= 1 && hours <= 12)) return 'Välj mellan 1 och 12 timmar.';
      if (calendarBlocked) return calendarMessage;
    }
    if (step === 3) {
      if (!form.address.trim()) return 'Fyll i gatuadressen.';
      if (!/^\d{3}\s?\d{2}$/.test(form.postal_code.trim())) return 'Fyll i ett giltigt postnummer, till exempel 211 45.';
      if (!form.city.trim()) return 'Fyll i stad.';
      if (form.entryMode === 'keybox' && !form.entryInstructions.trim())
        return 'Skriv instruktioner för nyckel/kodlåda.';
    }
    if (step === 4 && form.mode === 'manual' && selectedWorker) {
      const sup = suppliesOf(selectedWorker);
      if (form.suppliesChoice === 'worker' && !sup.brings_own)
        return `${selectedWorker.name} tar inte med eget material. Välj att du tillhandahåller material.`;
      if (form.suppliesChoice === 'customer' && !sup.uses_customer)
        return `${selectedWorker.name} använder inte kundens material. Välj att städaren tar med eget.`;
    }
    if (step === 5 && form.mode === 'manual' && !selectedWorker)
      return 'Välj en städare, eller byt till snabbmatchning.';
    if (step === 6) {
      for (const earlier of [1, 2, 3, 4, 5]) { const msg = validateStep(earlier); if (msg) return msg; }
      if (user.profile_completion && !user.profile_completion.required_complete)
        return `Komplettera profilen först (${user.profile_completion.percent} % klart).`;
      if (!total) return 'Priset kunde inte räknas ut. Kontrollera tjänst och timmar.';
    }
    return '';
  };
  const goWizardStep = (step) => { setWizardStep(step); setError(''); window.scrollTo({ top: 0 }); };
  const nextWizardStep = () => {
    const msg = validateStep(wizardStep);
    if (msg) { setError(msg); window.scrollTo({ top: 0 }); return; }
    goWizardStep(Math.min(6, wizardStep + 1));
  };
  const pickAddress = (id) => {
    if (!id) { setForm(f => ({ ...f, addressId: '', address: '', postal_code: '', city: '' })); return; }
    const a = addresses.find(x => String(x.id) === String(id));
    if (a) setForm(f => ({ ...f, addressId: String(a.id), address: a.street || '', postal_code: a.postal_code || '', city: a.city || '' }));
  };

  const book = async (e) => {
    e.preventDefault(); setError('');
    for (const step of [1, 2, 3, 4, 5, 6]) {
      const msg = validateStep(step);
      if (msg) { setWizardStep(step); setError(msg); window.scrollTo({ top: 0 }); return; }
    }
    setBusy(true);
    try {
      if (form.recurring && form.mode === 'manual') {
        const data = await api('/api/recurring-bookings', {
          method: 'POST',
          body: {
            workerId: selectedWorker.id, serviceId: Number(form.serviceId),
            startDate: form.date, time: form.time, hours,
            intervalWeeks: Number(form.intervalWeeks),
            address: form.address, postal_code: form.postal_code, city: form.city,
            notes: form.notes, photoConsent: form.photoConsent, suppliesChoice: form.suppliesChoice,
            entryMode: form.entryMode, entryInstructions: form.entryInstructions,
            paymentMethod: form.paymentMethod,
            ...(pos ? { lat: pos.lat, lng: pos.lng } : {}),
            ...(form.paymentMethod === 'swish' && form.swishNumber ? { swishNumber: form.swishNumber } : {}),
          },
        });
        showToast(`Återkommande bokning skapad med ${recurringDiscountPct} % rabatt! Nästa tillfälle: ${fmtDate(data.recurring?.upcoming?.[0]?.date || form.date)}.`);
        setBookingSuccess({ recurring: data.recurring, workerName: selectedWorker?.name,
          date: data.recurring?.upcoming?.[0]?.date || form.date, time: form.time, total });
        clearPreset?.(); setLockedWorker(null);
        try { sessionStorage.removeItem('dclean-booking-draft'); } catch {}
        setTab('booked'); loadBookings(); loadRecurring();
        setBusy(false);
        return;
      }
      const data = await api('/api/bookings', {
        method: 'POST',
        body: {
          serviceId: Number(form.serviceId), date: form.date, time: form.time, hours,
          address: form.address, postal_code: form.postal_code, city: form.city,
          notes: form.notes, mode: form.mode,
          photoConsent: form.photoConsent, suppliesChoice: form.suppliesChoice,
          entryMode: form.entryMode, entryInstructions: form.entryInstructions,
          paymentMethod: form.paymentMethod,
          ...(pos ? { lat: pos.lat, lng: pos.lng } : {}),
          ...(form.paymentMethod === 'swish' && form.swishNumber ? { swishNumber: form.swishNumber } : {}),
          ...(form.mode === 'manual' ? { workerId: selectedWorker.id } : {}),
        },
      });
      if (data.calendar_warning) showToast(data.calendar_warning);
      else showToast(data.payment?.swish
        ? 'Bokning skapad! ' + data.payment.swish.message
        : data.payment?.simulated
          ? 'Bokning skapad! Betalningen är godkänd och reserverad (testläge) och släpps automatiskt efter städningen.'
          : 'Bokning skapad! Betalningen är godkänd och reserverad och släpps automatiskt efter städningen.');
      setBookingSuccess({ booking: data.booking || data, workerName: selectedWorker?.name,
        date: form.date, time: form.time, total, mode: form.mode,
        eligibleWorkers: data.eligible_workers, warning: data.calendar_warning || '' });
      clearPreset?.(); setLockedWorker(null);
      try { sessionStorage.removeItem('dclean-booking-draft'); } catch {}
      setTab('booked'); loadBookings();
    } catch (err) { setError(err.message); }
    setBusy(false);
  };

  const act = async (id, action) => {
    try { await api(`/api/bookings/${id}/${action}`, { method: 'POST' }); loadBookings(); }
    catch (err) { showToast( err.message); }
  };
  const cancelBooking = async (b) => {
    const c = b.cancellation || {};
    const text = c.is_late
      ? `Sen avbokning (mindre än 24 timmar kvar): avgiften blir ${kr(c.fee_if_cancel_now)} av ${kr(b.price)}. Städaren får ${kr(c.worker_compensation_if_cancel_now)} i ersättning och ${kr(c.refund_if_cancel_now)} återbetalas till dig. Avboka ändå?`
      : 'Avboka bokningen? Det är gratis (mer än 24 timmar kvar eller uppdraget är inte accepterat ännu) och hela beloppet återbetalas.';
    if (!window.confirm(text)) return;
    try {
      const d = await api(`/api/bookings/${b.id}/cancel`, { method: 'POST' });
      showToast(d.cancellation?.fee > 0
        ? `Avbokat. Avgift ${kr(d.cancellation.fee)}, ${kr(d.cancellation.refund)} återbetalas.`
        : 'Avbokat utan avgift – hela beloppet återbetalas.');
      loadBookings(); loadRecurring();
    } catch (err) { showToast( err.message); }
  };
  const rebook = async (bookingId) => {
    try {
      const d = await api(`/api/bookings/${bookingId}/rebook`, { method: 'POST', body: {} });
      showToast(`Bokat igen! ${fmtDate(d.booking.date)} kl ${d.booking.time} med ${d.booking.worker_name || 'din städare'} – ${kr(d.booking.price)} hålls tills jobbet är klart.`);
      setTab('mine'); loadBookings();
    } catch (err) { showToast( err.message); }
  };
  const sendTip = async (bookingId) => {
    try {
      await api(`/api/bookings/${bookingId}/tip`, { method: 'POST', body: { amount: Number(tipAmount) } });
      showToast(`Tack! ${kr(tipAmount)} i dricks går oavkortat till städaren.`);
      setTipFor(null); loadBookings();
    } catch (err) { showToast( err.message); }
  };
  const recurringAct = async (id, action, msg) => {
    try {
      await api(`/api/recurring-bookings/${id}/${action}`, { method: 'POST' });
      showToast(msg); loadRecurring(); loadBookings();
    } catch (err) { showToast( err.message); }
  };
  const sendReview = async () => {
    try {
      await api(`/api/bookings/${reviewFor}/review`, { method: 'POST', body: { stars, text: reviewText } });
      showToast('Tack för feedbacken! Den påverkar inte betalningen.');
      setReviewFor(null); setReviewText(''); loadBookings();
    } catch (err) { showToast( err.message); }
  };
  const confirmSatisfied = async (id) => {
    try {
      await api(`/api/bookings/${id}/confirm-satisfaction`, { method: 'POST' });
      showToast('Tack! Betalningen släpptes i förtid till städaren.');
      loadBookings();
    } catch (err) { showToast( err.message); }
  };
  const sendComplaint = async () => {
    try {
      const fd = new FormData();
      fd.append('description', complaintText);
      if (complaintPhoto) fd.append('photo', complaintPhoto);
      await apiUpload(`/api/bookings/${complaintFor}/complaint`, fd);
      showToast('Reklamationen är skickad. Utbetalningen är fryst tills admin beslutat.');
      setComplaintFor(null); setComplaintText(''); setComplaintPhoto(null);
      loadBookings();
    } catch (err) { showToast( err.message); }
  };
  const bookFav = (w) => startBooking({ worker: w });
  const favChanged = (id, now) => {
    setFavorites(fs => (now ? fs : fs.filter(w => w.id !== id)));
    setWorkers(ws => ws.map(w => (w.id === id ? { ...w, is_favorite: now } : w)));
  };

  const selectedBooking = bookings.find(b => b.id === selectedBookingId) || null;
  const chatBooking = bookings.find(b => b.id === chatBookingId) || selectedBooking;
  const openBooking = (b) => { setSelectedBookingId(b.id); setTab('detail'); };
  const openChat = (b, autoCall = false) => {
    setSelectedBookingId(b.id); setChatBookingId(b.id); setChatAutoCall(autoCall); setTab('chat');
  };
  const nextBooking = bookings.find(b => ['pending', 'accepted', 'in_progress'].includes(b.status));
  const unreadChats = bookings.reduce((sum, b) => sum + (Number(b.chat_unread) || 0), 0);
  const goCompletion = (missing = []) => setTab(
    missing.includes('bankid') ? 'security'
      : missing.includes('address') ? 'address'
      : missing.some(x => ['payment', 'swish', 'bank'].includes(x)) ? 'payment' : 'profile');


  return (
    <div className="app-page">
      {tab === 'home' && (<>
        <PageHeader title={`Hej ${user.name.split(' ')[0]}!`}
          subtitle="Vad vill du göra idag?" />
        {!user.account_activated && <SmsVerify user={user} setUser={setUser} showToast={showToast} />}
        <ProfileCompletion user={user} setUser={setUser} onGoProfile={goCompletion} />
        <button type="button" className="btn block big-cta" onClick={() => startBooking()}>
          <Icon name="plus" size={21} /> Boka städning
        </button>
        {nextBooking && (<>
          <h3 className="page-section-title">Nästa bokning</h3>
          <BookingSummaryCard b={nextBooking} user={user} onOpen={openBooking} />
        </>)}
        {(() => {
          const last = bookings.find(b => b.worker_id && b.worker_name
            && ['completed', 'reviewed', 'accepted'].includes(b.status));
          return last ? (
            <div className="card app-page-card">
              <h3>Boka samma städare igen</h3>
              <p className="muted">{last.worker_name} · {last.service_name || 'Städning'} · {last.hours} tim</p>
              <button type="button" className="btn block" onClick={() => rebook(last.id)}>
                <Icon name="refresh" size={17} /> Boka {last.worker_name.split(' ')[0]} igen med ett tryck
              </button>
            </div>) : null;
        })()}
        <MenuList items={[
          { key: 'favorites', icon: 'heart', label: 'Favoriter', hint: `${favorites.length} sparade städare`, onClick: () => setTab('favorites') },
          { key: 'recurring', icon: 'refresh', label: 'Återkommande', hint: 'Pausa, hoppa över eller avsluta', onClick: () => setTab('recurring') },
        ]} />
      </>)}

      {tab === 'account' && (<>
        <PageHeader title="Konto" subtitle={user.name} onBack={() => setTab('home')} />
        {!user.account_activated && <SmsVerify user={user} setUser={setUser} showToast={showToast} />}
        <ProfileCompletion user={user} setUser={setUser} onGoProfile={goCompletion} />
        <MenuList items={[
          { key: 'profile', icon: 'user', label: 'Profil', hint: 'Namn, mobil och e-post', onClick: () => setTab('profile') },
          { key: 'address', icon: 'pin', label: 'Adress', hint: 'Hemadress och sparad plats', onClick: () => setTab('address') },
          { key: 'addresses', icon: 'home', label: 'Sparade adresser', hint: `${addresses.length} adresser`, onClick: () => setTab('addresses') },
          { key: 'payment', icon: 'wallet', label: 'Betalning', hint: 'Bank och Swish', onClick: () => setTab('payment') },
          { key: 'security', icon: 'shield', label: 'Säkerhet / BankID', hint: 'Mobil, e-post och identitet', onClick: () => setTab('security') },
          { key: 'favorites', icon: 'heart', label: 'Favoriter', onClick: () => setTab('favorites') },
          { key: 'recurring', icon: 'refresh', label: 'Återkommande bokningar', onClick: () => setTab('recurring') },
          { key: 'support', icon: 'sparkles', label: 'AI-assistent & hjälp', hint: 'Frågor, supportärenden och svar', onClick: () => setTab('support') },
          { key: 'settings', icon: 'settings', label: 'Inställningar', hint: 'Språk och hjälp', onClick: () => setTab('settings') },
        ]} />
      </>)}

      {tab === 'support' && (
        <SupportAssistantPage user={user} showToast={showToast} onBack={() => setTab('home')} />
      )}

      {tab === 'messages' && (<>
        <PageHeader title="Meddelanden" subtitle="Skriv eller ring direkt i appen." onBack={() => setTab('home')} />
        <ConversationList bookings={bookings} user={user} onOpenChat={(b) => openChat(b)} />
      </>)}

      {tab === 'chat' && (<>
        <PageHeader title={chatBooking?.worker_name || 'Meddelanden'}
          subtitle={chatBooking ? `${chatBooking.service_name || 'Städning'} · ${fmtDate(chatBooking.date)} kl ${chatBooking.time}` : ''}
          onBack={() => setTab(selectedBookingId ? 'detail' : 'messages')} />
        {chatBooking
          ? <BookingChat b={chatBooking} user={user} showToast={showToast} fullScreen autoCall={chatAutoCall} />
          : <Empty icon="message" title="Välj en konversation" text="Öppna Meddelanden och välj en bokning." />}
      </>)}

      {['profile', 'address', 'payment', 'security'].includes(tab) && (<>
        <PageHeader title={{ profile: 'Profil', address: 'Adress', payment: 'Betalning', security: 'Säkerhet / BankID' }[tab]}
          onBack={() => setTab('account')} />
        <ProfileForm user={user} setUser={setUser} showToast={showToast} section={tab} />
      </>)}

      {tab === 'settings' && (<>
        <PageHeader title="Inställningar" onBack={() => setTab('account')} />
        {settings && <SettingsPage {...settings} />}
      </>)}

      {tab === 'book' && <PageHeader title="Boka städning" subtitle={`Steg ${wizardStep} av 6`}
        onBack={() => wizardStep > 1 ? goWizardStep(wizardStep - 1) : setTab('home')} />}
      {tab === 'booked' && <PageHeader title="Bokning klar" subtitle="Din bokning är skapad." onBack={() => setTab('mine')} />}
      {tab === 'mine' && <PageHeader title="Mina bokningar" subtitle="Tryck på en bokning för detaljer, meddelanden och samtal." onBack={() => setTab('home')}
        action={<button type="button" className="btn small" onClick={() => startBooking()}><Icon name="plus" size={17} /> Ny</button>} />}
      {tab === 'detail' && <PageHeader title="Bokning" subtitle={selectedBooking ? `${fmtDate(selectedBooking.date)} kl ${selectedBooking.time}` : ''} onBack={() => setTab('mine')} />}
      {tab === 'recurring' && <PageHeader title="Återkommande" onBack={() => setTab('account')} />}
      {tab === 'favorites' && <PageHeader title="Favoriter" onBack={() => setTab('account')} />}
      {tab === 'addresses' && <PageHeader title="Sparade adresser" onBack={() => setTab('account')} />}

      {tab === 'booked' && bookingSuccess && (
        <section className="card booking-success">
          <span className="booking-success-icon"><Icon name="check" size={34} /></span>
          <h3>{bookingSuccess.recurring ? 'Återkommande bokning skapad!' : 'Bokningen är skapad!'}</h3>
          <p className="muted">
            {bookingSuccess.workerName
              ? `${bookingSuccess.workerName} har fått din bokning för ${fmtDate(bookingSuccess.date)} kl ${bookingSuccess.time} och kan acceptera den direkt i appen.`
              : bookingSuccess.eligibleWorkers > 0
                ? `Bokningen har skickats till ${bookingSuccess.eligibleWorkers} lediga städare för ${fmtDate(bookingSuccess.date)} kl ${bookingSuccess.time}. Första som accepterar får uppdraget.`
                : `Bokningen är skapad för ${fmtDate(bookingSuccess.date)} kl ${bookingSuccess.time}, men ingen städare kunde nås just nu. Admin ser den direkt och hjälper till.`}
          </p>
          <div className="price-box">
            <div className="price-row"><span>Datum och tid</span><span>{fmtDate(bookingSuccess.date)} kl {bookingSuccess.time}</span></div>
            <div className="price-row total"><span>Totalt</span><span>{kr(bookingSuccess.total)}</span></div>
          </div>
          <p className="muted small-text">Betalningen godkänns och reserveras vid bokning. Efter städningen behöver du inte göra något – den släpps automatiskt efter 48 timmar om du inte reklamerar.</p>
          <button type="button" className="btn block big-cta" onClick={() => setTab('mine')}>Se mina bokningar</button>
          <button type="button" className="btn ghost block" onClick={() => setTab('messages')}>Meddelanden</button>
          <button type="button" className="btn ghost block" onClick={() => setTab('home')}>Till startsidan</button>
        </section>
      )}

      {tab === 'book' && (
        <form className="booking-wizard" onSubmit={book} noValidate>
          <div className="wizard-progress" aria-label={`Steg ${wizardStep} av 6`}>
            <div className="wizard-progress-top">
              <strong>Steg {wizardStep} av 6</strong>
              <span>{['Tjänst', 'Datum & tid', 'Adress & insläpp', 'Material', 'Städare', 'Sammanfattning'][wizardStep - 1]}</span>
            </div>
            <div className="wizard-progress-bar"><span style={{ width: `${wizardStep * 100 / 6}%` }} /></div>
            <div className="wizard-step-dots">
              {['Tjänst', 'Tid', 'Adress', 'Material', 'Städare', 'Klart'].map((label, i) => (
                <button key={label} type="button" disabled={i + 1 > wizardStep}
                  className={i + 1 === wizardStep ? 'active' : i + 1 < wizardStep ? 'done' : ''}
                  onClick={() => goWizardStep(i + 1)}>{label}</button>
              ))}
            </div>
          </div>

          {form.mode === 'manual' && selectedWorker ? (
            <div className="wizard-worker-banner">
              <Avatar name={selectedWorker.name} size="sm" photoUrl={selectedWorker.photo_url} />
              <span><small>{lockedWorker ? 'Vald städare' : 'Städare'}</small><strong>{selectedWorker.name}</strong></span>
              <span className="wizard-worker-price">{workerRate(selectedWorker) ? `${kr(workerRate(selectedWorker))}/tim` : ''}</span>
              {lockedWorker && <span className="badge accepted">Låst val</span>}
            </div>
          ) : (
            <div className="wizard-worker-banner">
              <span className="menu-row-icon"><Icon name="sparkles" size={20} /></span>
              <span><small>Städare</small><strong>Snabbmatchning</strong></span>
              <span className="muted small-text">Närmaste lediga</span>
            </div>
          )}

          {error && <div className="error" role="alert">{error}</div>}

          {wizardStep === 1 && (
            <section className="card wizard-card">
              <h3>Vilken tjänst behöver du?</h3>
              <p className="muted">Välj en tjänst. Du kan ändra allt innan du bekräftar.</p>
              <div className="wizard-choice-grid">
                {services.map(s => (
                  <button key={s.id} type="button"
                    className={'mode-card wizard-service' + (String(form.serviceId) === String(s.id) ? ' active' : '')}
                    onClick={() => setForm(f => ({ ...f, serviceId: String(s.id) }))}>
                    <Icon name={serviceIconName(s)} size={26} />
                    <h4>{s.name}</h4>
                    <p className="muted">{kr(s.price_per_hour)}/tim</p>
                  </button>
                ))}
              </div>
              {services.length === 0 && <p className="muted">Hämtar tjänster…</p>}
            </section>
          )}

          {wizardStep === 2 && (
            <section className="card wizard-card">
              <h3>Datum, tid och timmar</h3>
              {form.mode === 'manual' && selectedWorker && (
                <div className="booking-calendar-box">
                  <h4><Icon name="calendar" size={17} /> {selectedWorker.name}s kalender</h4>
                  <p className="muted small-text">Tryck på en ledig dag. Blockerade dagar går inte att välja.</p>
                  {workerCalendar
                    ? <AvailabilityCalendar calendar={workerCalendar} selectedDate={form.date}
                        onSelectDate={(date) => setForm(f => ({ ...f, date,
                          time: isPastSlot(date, f.time) ? nextFutureTime() : f.time }))} compact />
                    : <p className="muted">Hämtar kalender…</p>}
                  {form.date && selectedDay && (
                    <p className={calendarBlocked ? 'alert error' : 'muted small-text'}>
                      {calendarBlocked ? calendarMessage : `${dayLabel(form.date)}: ledig ${selectedDay.window_start}-${selectedDay.window_end}.`}
                    </p>
                  )}
                </div>
              )}
              <div className="form-grid">
                <div><label>Datum</label>
                  <input type="date" min={today} value={form.date}
                    onChange={e => setForm(f => ({ ...f, date: e.target.value,
                      time: isPastSlot(e.target.value, f.time) ? nextFutureTime() : f.time }))} /></div>
                <div><label>Tid</label>
                  <input type="time" value={form.time}
                    min={form.date === today ? nextFutureTime() : undefined}
                    onChange={e => setForm(f => ({ ...f, time: e.target.value }))} /></div>
              </div>
              <label>Antal timmar</label>
              <div className="wizard-hours">
                {[1, 1.5, 2, 2.5, 3, 4, 5, 6].map(h => (
                  <button key={h} type="button" className={Number(form.hours) === h ? 'active' : ''}
                    onClick={() => setForm(f => ({ ...f, hours: h }))}>{String(h).replace('.', ',')} tim</button>
                ))}
              </div>
              <input type="number" min="1" max="12" step="0.5" value={form.hours} aria-label="Antal timmar"
                onChange={e => setForm(f => ({ ...f, hours: e.target.value }))} />
              {form.date === today && (
                <p className="muted small-text">Idag går det bara att boka tider som ligger framför oss (svensk tid).</p>
              )}
              {form.mode === 'auto' && form.date && (
                <p className="muted small-text">Snabbokningen skickas bara till städare som är lediga {form.date} kl {form.time}.</p>
              )}
            </section>
          )}

          {wizardStep === 3 && (
            <section className="card wizard-card">
              <h3>Adress och insläpp</h3>
              {addresses.length > 0 && (<>
                <label style={{ marginTop: 0 }}>Sparad adress</label>
                <select value={form.addressId} onChange={e => pickAddress(e.target.value)}>
                  <option value="">Ny adress…</option>
                  {addresses.map(a => (
                    <option key={a.id} value={a.id}>{a.label || 'Adress'} – {a.street}, {a.postal_code} {a.city}{a.is_default ? ' (standard)' : ''}</option>
                  ))}
                </select>
              </>)}
              <label>Gatuadress</label>
              <input value={form.address} placeholder="Gata och nummer"
                onChange={e => setForm(f => ({ ...f, address: e.target.value, addressId: '' }))} />
              <div className="form-grid">
                <div><label>Postnummer</label>
                  <input value={form.postal_code} placeholder="211 45" inputMode="numeric"
                    onChange={e => setForm(f => ({ ...f, postal_code: e.target.value }))} /></div>
                <div><label>Stad</label>
                  <input value={form.city} placeholder="Malmö"
                    onChange={e => setForm(f => ({ ...f, city: e.target.value }))} /></div>
              </div>
              <label>Hur kommer städaren in?</label>
              <div className="wizard-choice-list">
                {[
                  ['home', 'Jag är hemma', 'Du släpper in städaren och kontrollerar ID-kortet vid dörren.'],
                  ['keybox', 'Nyckel / kodlåda', 'Instruktionerna visas bara för den accepterade städaren.'],
                  ['remote', 'Jag är inte hemma – fjärrverifiering', 'Städaren checkar in med position och foto; du godkänner i appen.'],
                ].map(([mode, title, text]) => (
                  <button key={mode} type="button" className={'mode-card' + (form.entryMode === mode ? ' active' : '')}
                    onClick={() => setForm(f => ({ ...f, entryMode: mode }))}>
                    <h4>{title}</h4><p className="muted">{text}</p>
                  </button>
                ))}
              </div>
              {form.entryMode === 'keybox' && (<>
                <label>Instruktioner för nyckel/kodlåda</label>
                <textarea rows="3" value={form.entryInstructions}
                  onChange={e => setForm(f => ({ ...f, entryInstructions: e.target.value }))}
                  placeholder="T.ex. Kodlåda vid porten. Lägenhetsnyckeln ligger i lådan." />
                <p className="muted small-text">Visas bara för den accepterade städaren efter betalning. Byt gärna kod efter städningen.</p>
              </>)}
            </section>
          )}

          {wizardStep === 4 && (
            <section className="card wizard-card">
              <h3>Material och önskemål</h3>
              <p className="muted small-text">
                Städarna är självständiga – Dclean levererar inget material.
                {form.mode === 'manual' && selectedWorker
                  ? <> {selectedWorker.name}: <strong>{suppliesChip(selectedWorker)}</strong></>
                  : ' Vid snabbmatchning skickas uppdraget bara till städare som erbjuder ditt val.'}
              </p>
              <div className="wizard-choice-list">
                <button type="button" className={'mode-card' + (form.suppliesChoice === 'worker' ? ' active' : '')}
                  disabled={form.mode === 'manual' && selectedWorker && !suppliesOf(selectedWorker).brings_own}
                  onClick={() => setForm(f => ({ ...f, suppliesChoice: 'worker' }))}>
                  <h4>Städaren tar med eget</h4>
                  <p className="muted">Medel och utrustning ingår{suppliesFee > 0 ? ` · tillägg ${kr(suppliesFee)}` : ' · inget tillägg'}.</p>
                </button>
                <button type="button" className={'mode-card' + (form.suppliesChoice === 'customer' ? ' active' : '')}
                  disabled={form.mode === 'manual' && selectedWorker && !suppliesOf(selectedWorker).uses_customer}
                  onClick={() => setForm(f => ({ ...f, suppliesChoice: 'customer' }))}>
                  <h4>Jag tillhandahåller</h4>
                  <p className="muted">Du ställer fram medel, trasor/mopp och dammsugare. Inget tillägg.</p>
                </button>
              </div>
              {suppliesChecklistPreview.length > 0 && (
                <details className="info-box wizard-details">
                  <summary>Förberedelse-checklista</summary>
                  <ul>{suppliesChecklistPreview.map(item => <li key={item.key}>{item.label}</li>)}</ul>
                </details>
              )}
              <label>Önskemål <span className="opt">(valfritt)</span></label>
              <textarea rows="3" value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                placeholder="T.ex. husdjur hemma, fokus på kök och badrum…" />
              <label className="switch" style={{ marginTop: 16 }}>
                <input type="checkbox" checked={form.photoConsent}
                  onChange={e => setForm(f => ({ ...f, photoConsent: e.target.checked }))} />
                Jag tillåter före/efter-bilder
              </label>
              <p className="muted small-text">Bilderna är privata – bara du, städaren och admin vid reklamation kan se dem.</p>
            </section>
          )}

          {wizardStep === 5 && (
            <section className="card wizard-card">
              <h3>Städare</h3>
              {lockedWorker ? (<>
                <div className="wizard-locked-worker">
                  <Avatar name={lockedWorker.name} size="lg" photoUrl={lockedWorker.photo_url} />
                  <div>
                    <strong>{lockedWorker.name}</strong>
                    <p className="muted">{placeText(lockedWorker) || 'Vald från profilen'}</p>
                    <p className="muted small-text">{suppliesChip(lockedWorker)}</p>
                  </div>
                  <span className="badge accepted">Låst val</span>
                </div>
                <p className="muted">Du bokar direkt med {lockedWorker.name}. Bokningen skickas bara till den här städaren.</p>
              </>) : (<>
                <div className="wizard-choice-list">
                  <button type="button" className={'mode-card' + (form.mode === 'auto' ? ' active' : '')}
                    onClick={() => { setForm(f => ({ ...f, mode: 'auto', recurring: false })); setSelectedWorker(null); }}>
                    <h4>Snabbmatchning</h4>
                    <p className="muted">Vi skickar uppdraget till lediga städare nära dig. Första som accepterar kommer.</p>
                  </button>
                  <button type="button" className={'mode-card' + (form.mode === 'manual' ? ' active' : '')}
                    onClick={() => setForm(f => ({ ...f, mode: 'manual' }))}>
                    <h4>Välj städare själv</h4>
                    <p className="muted">Jämför betyg, område och timpris.</p>
                  </button>
                </div>
                {form.mode === 'manual' && (<>
                  <div className="wizard-worker-tools">
                    <select value={workerSort} onChange={e => setWorkerSort(e.target.value)} aria-label="Sortera städare">
                      <option value="recommended">Rekommenderade</option>
                      <option value="cheapest">Billigast</option>
                      <option value="best_rated">Bäst betyg</option>
                      <option value="nearest">Närmast</option>
                    </select>
                    <button type="button" className="btn soft" onClick={locate} disabled={locating}>
                      {locating ? 'Hittar…' : pos ? 'Position aktiv' : 'Använd min position'}
                    </button>
                    <button type="button" className="btn ghost" onClick={() => setShowMap(v => !v)}>{showMap ? 'Lista' : 'Karta'}</button>
                  </div>
                  {showMap && <WorkerMap workers={workers} center={pos} selectedId={selectedWorker?.id}
                    onSelect={(w) => { setSelectedWorker(w); showToast(`${w.name} vald`); }} />}
                  {workers.length === 0
                    ? <Empty title="Inga städare hittades" text="Välj snabbmatchning så hittar vi en ledig städare åt dig." />
                    : <div className="grid wizard-workers">
                        {(selectedWorker && !workers.some(w => w.id === selectedWorker.id)
                          ? [selectedWorker, ...workers] : workers).map(w => (
                          <WorkerCard key={w.id} w={w} user={user} selectable
                            selected={selectedWorker?.id === w.id}
                            onSelect={(sel) => { setSelectedWorker(sel); showToast(`${sel.name} vald`); }}
                            onFavoriteChange={favChanged} showToast={showToast} setView={() => {}} />
                        ))}
                      </div>}
                </>)}
              </>)}
              {form.mode === 'manual' && selectedWorker && (
                <div className="recurring-box">
                  <label className="switch">
                    <input type="checkbox" checked={form.recurring}
                      onChange={e => setForm(f => ({ ...f, recurring: e.target.checked }))} />
                    Gör till återkommande bokning
                  </label>
                  {form.recurring && (
                    <div className="wizard-hours">
                      {[[1, 'Varje vecka'], [2, 'Varannan vecka'], [4, 'Var fjärde vecka']].map(([w, label]) => (
                        <button key={w} type="button" className={form.intervalWeeks === w ? 'active' : ''}
                          onClick={() => setForm(f => ({ ...f, intervalWeeks: w }))}>{label}</button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {wizardStep === 6 && (
            <section className="card wizard-card">
              <h3>Sammanfattning och pris</h3>
              <div className="wizard-summary">
                <div><span>Tjänst</span><strong>{service?.name || 'Städning'}</strong></div>
                <div><span>Datum och tid</span><strong>{fmtDate(form.date)} kl {form.time} · {String(hours).replace('.', ',')} tim</strong></div>
                <div><span>Adress</span><strong>{form.address}, {form.postal_code} {form.city}</strong></div>
                <div><span>Insläpp</span><strong>{ENTRY_MODE_LABEL[form.entryMode]}</strong></div>
                <div><span>Material</span><strong>{SUPPLIES_CHOICE_LABEL[form.suppliesChoice]}</strong></div>
                <div><span>Städare</span><strong>{form.mode === 'manual' ? selectedWorker?.name : 'Snabbmatchning'}</strong></div>
                {form.recurring && form.mode === 'manual' && (
                  <div><span>Återkommande</span><strong>{form.intervalWeeks === 1 ? 'Varje vecka' : form.intervalWeeks === 2 ? 'Varannan vecka' : 'Var fjärde vecka'}</strong></div>
                )}
              </div>
              <div className="price-box">
                <div className="price-row"><span>Arbete: {kr(hourly)} × {String(hours).replace('.', ',')} tim</span><span>{kr(baseTotal)}</span></div>
                {suppliesFee > 0 && <div className="price-row"><span>Materialtillägg</span><span>{kr(suppliesFee)}</span></div>}
                {discountAmount > 0 && <div className="price-row rut-save"><span>Återkommande-rabatt ({recurringDiscountPct} %)</span><span>-{kr(discountAmount)}</span></div>}
                <div className="price-row muted"><span>Serviceavgift ({config.commissionPct ?? 15} %) – ingår</span><span>{kr(fee)}</span></div>
                <div className="price-row muted"><span>Med RUT-avdrag betalar du ca</span><span>{kr(total - Math.round(laborTotal / 2))}</span></div>
                <div className="price-row total"><span>Totalt att betala</span><span>{kr(total)}</span></div>
              </div>
              <label>Betalningssätt</label>
              <div className="wizard-choice-list two">
                <button type="button" className={'mode-card' + (form.paymentMethod === 'swish' ? ' active' : '')}
                  onClick={() => setForm(f => ({ ...f, paymentMethod: 'swish' }))}>
                  <h4>Swish</h4><p className="muted">Snabbt och enkelt (testläge)</p>
                </button>
                <button type="button" className={'mode-card' + (form.paymentMethod === 'card' ? ' active' : '')}
                  onClick={() => setForm(f => ({ ...f, paymentMethod: 'card' }))}>
                  <h4>Kort</h4><p className="muted">Kortbetalning (testläge)</p>
                </button>
              </div>
              {form.paymentMethod === 'swish' && (<>
                <label>Swish-nummer</label>
                <input inputMode="tel" value={form.swishNumber}
                  onChange={e => setForm(f => ({ ...f, swishNumber: e.target.value }))}
                  placeholder={user.swish_masked || user.phone || '07X-XXX XX XX'} />
              </>)}
              <p className="muted small-text">Beloppet godkänns och reserveras vid bokning och hålls säkert av Dclean. Efter städningen behöver du inte göra något: betalningen släpps automatiskt efter 48 timmar om du inte reklamerar.</p>
              {user.profile_completion && !user.profile_completion.required_complete && (
                <div className="error">Komplettera profilen först ({user.profile_completion.percent} % klart) för att kunna boka.</div>
              )}
            </section>
          )}

          <div className="wizard-nav">
            <button type="button" className="btn ghost"
              onClick={() => wizardStep > 1 ? goWizardStep(wizardStep - 1) : setTab('home')}>
              <Icon name="arrowLeft" size={18} /> Tillbaka
            </button>
            {wizardStep < 6 ? (
              <button type="button" className="btn wizard-next" onClick={nextWizardStep}>
                Nästa <Icon name="chevronRight" size={19} />
              </button>
            ) : (
              <button type="submit" className="btn coral wizard-next"
                disabled={busy || !total || calendarBlocked || (user.profile_completion && !user.profile_completion.required_complete)}>
                {busy ? 'Bokar…' : form.recurring && form.mode === 'manual'
                  ? `Bekräfta återkommande – ${kr(total)}/tillfälle`
                  : `Bekräfta bokning – ${kr(total)}`}
              </button>
            )}
          </div>
        </form>
      )}

      {tab === 'mine' && (bookings.length === 0
        ? <><Empty icon="calendar" title="Inga bokningar ännu" text="Din första städning är bara några klick bort." />
            <button type="button" className="btn block big-cta" onClick={() => startBooking()}>Boka städning</button></>
        : <BookingGroups bookings={bookings} user={user} onOpen={openBooking} />)}

      {tab === 'detail' && (!selectedBooking
        ? <Empty icon="calendar" title="Bokningen hittades inte" text="Gå tillbaka till Mina bokningar." />
        : [selectedBooking].map(b => (
          <div key={b.id}>
            {b.worker_id && ['accepted', 'in_progress', 'completed', 'reviewed'].includes(b.status)
              ? <LiveTracker b={b} user={user} reload={loadBookings} showToast={showToast}
                  onOpenChat={(x) => openChat(x)} onCall={(x) => openChat(x, true)} />
              : <BookingCard b={b} showCustomer={false} user={user} reload={loadBookings} showToast={showToast}>
                  {b.status === 'pending' &&
                    <button className="btn ghost small" onClick={() => cancelBooking(b)}>Avboka</button>}
                </BookingCard>}
            {(b.status === 'accepted' || ['completed', 'reviewed'].includes(b.status) ||
              b.payment_status === 'awaiting_confirmation') && (
              <div className="card list-card job-after-actions">
                <h3>{['completed', 'reviewed'].includes(b.status) ? 'Efter städningen' : 'Bokning'}</h3>
                <div className="btn-row">
                  {b.status === 'accepted' &&
                    <button className="btn ghost" onClick={() => cancelBooking(b)}>Avboka</button>}
                  {b.payment_status === 'awaiting_confirmation' && b.dispute_status !== 'open' && (<>
                    <p className="muted" style={{ width: '100%', margin: 0 }}>
                      Du behöver inte göra något. Betalningen släpps automatiskt efter 48 timmar om du inte reklamerar.
                    </p>
                    <button className="btn ghost" onClick={() => setComplaintFor(b.id)}>Reklamera</button>
                    <button className="btn ghost small" onClick={() => confirmSatisfied(b.id)}>Allt bra (valfritt)</button>
                  </>)}
                  {['completed', 'reviewed'].includes(b.status) && (<>
                    <button className="btn soft" onClick={() => rebook(b.id)}><Icon name="refresh" size={15} /> Boka igen</button>
                    {b.status !== 'reviewed' &&
                      <button className="btn ghost" onClick={() => setReviewFor(b.id)}>Feedback (valfritt)</button>}
                    {b.status === 'reviewed' && !b.tip_amount &&
                      <button className="btn ghost small" onClick={() => { setTipFor(tipFor === b.id ? null : b.id); setTipAmount(50); }}>Dricks (valfritt)</button>}
                  </>)}
                </div>
              </div>
            )}
            {tipFor === b.id && (
              <div className="card list-card">
                <h3>Dricks (valfritt){b.worker_name ? ` till ${b.worker_name}` : ''}</h3>
                <p className="muted">Helt valfritt. Hela dricksen går oavkortat till städaren och påverkar inte den ordinarie utbetalningen.</p>
                <div className="chips" style={{ margin: '12px 0' }}>
                  {[50, 100, 200].map(v => (
                    <button key={v} type="button" className={'btn small ' + (tipAmount === v ? '' : 'ghost')}
                      onClick={() => setTipAmount(v)}>{kr(v)}</button>
                  ))}
                </div>
                <label>Eller eget belopp (10–2 000 kr)</label>
                <input type="number" min="10" max="2000" step="10" value={tipAmount}
                  onChange={e => setTipAmount(e.target.value)} style={{ maxWidth: 220 }} />
                <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
                  <button className="btn" onClick={() => sendTip(b.id)}>Skicka {kr(Number(tipAmount) || 0)} i dricks</button>
                  <button className="btn ghost" onClick={() => setTipFor(null)}>Avbryt</button>
                </div>
              </div>
            )}
            {reviewFor === b.id && (
              <div className="card list-card">
                <h3>Feedback (valfritt): hur var städningen{b.worker_name ? ` med ${b.worker_name}` : ''}?</h3>
                <p className="muted">Enkel 1–5. Feedback påverkar aldrig betalningen.</p>
                <div className="stars">
                  {[1, 2, 3, 4, 5].map(n => (
                    <button key={n} type="button" className={n <= stars ? 'on' : ''} onClick={() => setStars(n)} aria-label={`${n} av 5 stjärnor`}><Icon name="star" size={30} filled={n <= stars} /></button>
                  ))}
                </div>
                <label>Recension</label>
                <textarea rows="2" value={reviewText} onChange={e => setReviewText(e.target.value)} placeholder="Berätta hur det gick…" />
                <button className="btn" style={{ marginTop: 12 }} onClick={sendReview}>Skicka recension</button>
              </div>
            )}
          </div>
        )))}

      {tab === 'detail' && complaintFor && (
        <div className="card list-card">
          <h3> Reklamera städningen (bokning #{complaintFor})</h3>
          <p className="muted">Beskriv vad som inte blev bra. Utbetalningen till städaren fryses tills admin granskat och beslutat: omstädning, prisavdrag eller full utbetalning.</p>
          <label>Vad var du inte nöjd med?</label>
          <textarea rows="3" value={complaintText} onChange={e => setComplaintText(e.target.value)}
            placeholder="T.ex. badrummet var inte städat, golven klibbiga…" />
          <label>Bild <span className="opt">(valfritt, JPG/PNG)</span></label>
          <input type="file" accept=".jpg,.jpeg,.png,.webp" onChange={e => setComplaintPhoto(e.target.files[0] || null)} />
          <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
            <button className="btn" disabled={complaintText.trim().length < 10} onClick={sendComplaint}>Skicka reklamation</button>
            <button className="btn ghost" onClick={() => setComplaintFor(null)}>Avbryt</button>
          </div>
        </div>
      )}

      {tab === 'recurring' && (recurring.length === 0
        ? <Empty icon="refresh" title="Inga återkommande bokningar" text="Välj en städare under Boka och kryssa i ”Gör till återkommande bokning” – varje vecka ger 10 % rabatt, varannan 5 % och var fjärde 3 %." />
        : recurring.map(r => (
          <div className="card list-card" key={r.id}>
            <div className="booking">
              <div style={{ minWidth: 240, flex: 1 }}>
                <h3><Icon name={serviceIconName({ icon: r.service_icon, name: r.service_name })} size={18} /> {r.service_name} med {r.worker_name}{' '}
                  <span className={'badge ' + (r.status === 'active' ? 'approved' : r.status === 'paused' ? 'pending' : 'cancelled')}>
                    {r.status === 'active' ? 'Aktiv' : r.status === 'paused' ? 'Pausad' : 'Avslutad'}
                  </span>{' '}
                  <span className="badge recurring">{r.interval_label} · -{r.discount_pct} %</span>{' '}
                  <span className="badge">{bookingSupplies(r).label}{bookingSupplies(r).fee > 0 ? ` (+${kr(bookingSupplies(r).fee)}/tillfälle)` : ''}</span>
                </h3>
                <p className="muted" style={{ marginTop: 5 }}>
                   Kl {r.time} · {r.hours} tim ·  {[r.address, r.postal_code, r.city].filter(Boolean).join(', ')}
                  <br />Startade {fmtDate(r.start_date)} · påminnelse skickas före varje tillfälle
                </p>
                {r.status !== 'ended' && r.upcoming?.length > 0 && (
                  <div className="upcoming-list">
                    <strong>Kommande tillfällen:</strong>
                    {r.upcoming.map((o, i) => (
                      <span key={o.date} className={'upcoming-chip' + (i === 0 ? ' next' : '') +
                        (o.calendar_status && !['available', 'booked'].includes(o.calendar_status) ? ' conflict' : '')}
                        title={o.calendar_label || ''}>
                        {fmtDate(o.date)} kl {o.time}
                        {o.booking_id ? ` · bokning #${o.booking_id}`
                          : o.calendar_status && o.calendar_status !== 'available' ? ' · konflikt i kalender' : ''}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <div className="actions">
                {r.status === 'active' && (<>
                  <button className="btn ghost small" onClick={() => recurringAct(r.id, 'skip-next', ' Nästa tillfälle hoppas över.')}> Hoppa över nästa</button>
                  <button className="btn ghost small" onClick={() => recurringAct(r.id, 'pause', ' Serien är pausad.')}> Pausa</button>
                  <button className="btn ghost small" onClick={() => { if (window.confirm('Avsluta den återkommande bokningen? Kommande tillfällen avbokas utan avgift.')) recurringAct(r.id, 'end', 'Serien är avslutad.'); }}>Avsluta</button>
                </>)}
                {r.status === 'paused' && (<>
                  <button className="btn small" onClick={() => recurringAct(r.id, 'resume', 'Serien är aktiv igen.')}> Återuppta</button>
                  <button className="btn ghost small" onClick={() => { if (window.confirm('Avsluta den återkommande bokningen?')) recurringAct(r.id, 'end', 'Serien är avslutad.'); }}>Avsluta</button>
                </>)}
              </div>
            </div>
          </div>
        )))}

      {tab === 'favorites' && (favorites.length === 0
        ? <Empty icon="heart" title="Inga favoriter ännu" text="Tryck på hjärtat på en städare så sparas hen här för snabb bokning." />
        : (
          <div className="grid">
            {favorites.map(w => (
              <div key={w.id}>
                <WorkerCard w={{ ...w, is_favorite: true }} user={user}
                  onOpen={onOpenWorker} onBook={bookFav} onFavoriteChange={favChanged}
                  showToast={showToast} setView={() => {}} />
                {w.last_booking && (
                  <button className="btn soft block" style={{ marginTop: 10 }}
                    onClick={() => rebook(w.last_booking.id)}>
                    <Icon name="refresh" size={15} /> Boka igen med ett tryck ({fmtDate(w.last_booking.date)} kl {w.last_booking.time}, {w.last_booking.hours} tim)
                  </button>
                )}
              </div>
            ))}
          </div>
        ))}

      {tab === 'addresses' && <AddressBook addresses={addresses} reload={loadAddresses} showToast={showToast} />}
    </div>
  );
}

function AddressBook({ addresses, reload, showToast }) {
  const empty = { label: '', street: '', postal_code: '', city: '', notes: '', is_default: false };
  const [form, setForm] = useState(empty);
  const [editingId, setEditingId] = useState(null);
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const save = async (e) => {
    e.preventDefault();
    try {
      if (editingId) await api(`/api/addresses/${editingId}`, { method: 'PUT', body: form });
      else await api('/api/addresses', { method: 'POST', body: form });
      showToast('Adressen sparad');
      setForm(empty); setEditingId(null); reload();
    } catch (err) { showToast( err.message); }
  };
  const remove = async (a) => {
    if (!window.confirm(`Ta bort adressen ”${a.label || a.street}”?`)) return;
    try { await api(`/api/addresses/${a.id}`, { method: 'DELETE' }); showToast('Adressen borttagen'); reload(); }
    catch (err) { showToast( err.message); }
  };

  return (
    <div className="two-col" style={{ marginTop: 0 }}>
      <div>
        {addresses.length === 0 && <Empty icon="pin" title="Inga sparade adresser" text="Lägg till hemmet, sommarstugan eller kontoret för snabbare bokning." />}
        {addresses.map(a => (
          <div className="card list-card" key={a.id} style={{ marginTop: addresses.indexOf(a) ? 14 : 0 }}>
            <div className="booking">
              <div>
                <h3>{a.label || 'Adress'} {a.is_default ? <span className="badge approved">Standard</span> : null}</h3>
                <p className="muted">{a.street}, {a.postal_code} {a.city}</p>
                <p className="muted small-text"><SavedPlace location={a.lat != null ? { lat: a.lat, lng: a.lng, source: a.location_source, updated_at: a.location_updated_at, city: a.city, postal_code: a.postal_code } : null} city={a.city} postalCode={a.postal_code} /></p>
                {a.notes && <p className="muted"> {a.notes}</p>}
              </div>
              <div className="actions">
                <button className="btn ghost small" onClick={() => { setEditingId(a.id); setForm({ ...empty, ...a, is_default: !!a.is_default }); }}>Redigera</button>
                <button className="btn ghost small" onClick={() => {
                  if (!navigator.geolocation) { showToast('Webbläsaren stöder inte position.'); return; }
                  navigator.geolocation.getCurrentPosition(async (pos) => {
                    try {
                      await api(`/api/addresses/${a.id}`, { method: 'PUT', body: { ...a,
                        lat: pos.coords.latitude, lng: pos.coords.longitude } });
                      showToast('Platsen bekräftad med din position'); reload();
                    } catch (err) { showToast(err.message); }
                  }, () => showToast('Kunde inte hämta position – tillåt platsåtkomst.'));
                }}>Bekräfta plats</button>
                <button className="btn danger small" onClick={() => remove(a)}>Ta bort</button>
              </div>
            </div>
          </div>
        ))}
      </div>
      <form className="card sticky-card" onSubmit={save}>
        <h3>{editingId ? 'Redigera adress' : 'Ny adress'}</h3>
        <label>Namn</label>
        <input value={form.label} onChange={set('label')} placeholder="Hemma, Kontoret…" />
        <label>Gatuadress</label>
        <input value={form.street} onChange={set('street')} required placeholder="Gata och nummer" />
        <div className="form-grid">
          <div><label>Postnummer</label><input value={form.postal_code} onChange={set('postal_code')} required placeholder="211 45" /></div>
          <div><label>Stad</label><input value={form.city} onChange={set('city')} required placeholder="Malmö" /></div>
        </div>
        <label>Anteckning <span className="opt">(valfritt)</span></label>
        <input value={form.notes} onChange={set('notes')} placeholder="Portkod, våning…" />
        <label className="switch" style={{ marginTop: 16 }}>
          <input type="checkbox" checked={!!form.is_default} onChange={set('is_default')} /> Standardadress
        </label>
        <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
          <button className="btn" type="submit">{editingId ? 'Spara ändringar' : 'Lägg till adress'}</button>
          {editingId && <button className="btn ghost" type="button" onClick={() => { setEditingId(null); setForm(empty); }}>Avbryt</button>}
        </div>
      </form>
    </div>
  );
}

/* ============================ Arbetarpanel ============================ */

async function downloadDocument(doc) {
  const res = await fetch(`/api/documents/${doc.id}/download`, {
    headers: { Authorization: 'Bearer ' + getToken() },
  });
  if (!res.ok) throw new Error('Kunde inte hämta dokumentet');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = doc.original_name || 'dokument'; a.click();
  URL.revokeObjectURL(url);
}

function DocumentUpload({ docs, reload, showToast }) {
  const [docType, setDocType] = useState('cv');
  const upload = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    const fd = new FormData(); fd.append('document', file); fd.append('doc_type', docType);
    try { await apiUpload('/api/worker/documents', fd); showToast('Dokument uppladdat'); reload(); }
    catch (err) { showToast( err.message); }
    e.target.value = '';
  };
  return (
    <div className="card" style={{ maxWidth: 640, marginBottom: 18 }}>
      <h3> Dokument (CV / ID)</h3>
      <p className="muted" style={{ margin: '6px 0 12px' }}>
        Ladda upp CV, ID-handling eller F-skattsedel. PDF/JPG/PNG, max 5 MB. Dokumenten syns bara för admin.
      </p>
      <div className="form-grid">
        <div><label style={{ marginTop: 0 }}>Dokumenttyp</label>
          <select value={docType} onChange={e => setDocType(e.target.value)}>
            <option value="cv">CV</option><option value="id">ID-handling</option>
            <option value="certificate">Certifikat</option><option value="other">Övrigt</option>
          </select></div>
        <div><label style={{ marginTop: 0 }}>Fil</label>
          <input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" onChange={upload} /></div>
      </div>
      {docs.length === 0
        ? <p className="muted" style={{ marginTop: 10 }}>Inga dokument uppladdade ännu.</p>
        : docs.map(d => (
          <p key={d.id} style={{ marginTop: 9 }}> {d.original_name || d.filename || `Dokument ${d.id}`}
            <span className="muted"> ({d.doc_type || 'dokument'})</span>{' '}
            <button type="button" className="btn ghost small"
              onClick={() => downloadDocument(d).catch(err => showToast( err.message))}>Ladda ner</button>
          </p>))}
    </div>
  );
}

function EligibilityBanner({ eligibility }) {
  const reasons = eligibility?.reasons || [];
  if (!reasons.length) return null;
  return (
    <div className="warn-box eligibility-box" role="alert">
      <strong>Du får inga nya uppdrag just nu:</strong>
      <ul>{reasons.map(r => <li key={r.code}>{r.label}</li>)}</ul>
    </div>
  );
}
function WorkerPanel({ user, setUser, showToast, page = 'home', setPage, settings }) {
  const tab = page;
  const setTab = (next) => { setPage?.(next); window.scrollTo({ top: 0 }); };
  const [selectedBookingId, setSelectedBookingId] = useState(null);
  const [chatBookingId, setChatBookingId] = useState(null);
  const [chatAutoCall, setChatAutoCall] = useState(false);
  const [available, setAvailableJobs] = useState([]);
  const [mine, setMine] = useState([]);
  const [income, setIncome] = useState(null);
  const [docs, setDocs] = useState([]);
  const [payslipPeriod, setPayslipPeriod] = useState(null);
  const [isAvailable, setIsAvailable] = useState(!!user.available);
  const [eligibility, setEligibility] = useState(null);

  const loadDocs = () => api('/api/worker/documents').then(d => setDocs(Array.isArray(d) ? d : [])).catch(() => {});
  const load = () => {
    api('/api/worker/eligibility').then(d => setEligibility(d.eligibility || null)).catch(() => {});
    if (user.status === 'approved') {
      api('/api/bookings/available').then(d => setAvailableJobs(Array.isArray(d) ? d : [])).catch(() => {});
      api('/api/bookings').then(d => setMine(Array.isArray(d) ? d : [])).catch(() => {});
      api('/api/worker/income').then(setIncome).catch(() => {});
    }
    loadDocs();
  };
  useEffect(() => {
    load();
    const t = setInterval(load, 10000);
    const onRefresh = () => load();
    const onVisible = () => { if (!document.hidden) load(); };
    window.addEventListener('dclean:refresh', onRefresh);
    window.addEventListener('focus', onRefresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(t);
      window.removeEventListener('dclean:refresh', onRefresh);
      window.removeEventListener('focus', onRefresh);
      document.removeEventListener('visibilitychange', onVisible); };
  }, [user.status, user.phone_verified, user.id]); // eslint-disable-line

  const toggle = async (e) => {
    const v = e.target.checked; setIsAvailable(v);
    try {
      await api('/api/worker/availability', { method: 'PUT', body: { available: v } });
      showToast(v ? 'Du är tillgänglig för uppdrag' : 'Du är pausad och får inga nya uppdrag');
    } catch (err) { setIsAvailable(!v); showToast( err.message); }
  };
  const act = async (id, action, msg, body = {}) => {
    try {
      await api(`/api/bookings/${id}/${action}`, { method: 'POST', body });
      if (msg) showToast(msg); load(); return true;
    } catch (err) { showToast(err.message); load(); return false; }
  };

  const allBookings = [...mine, ...available.filter(b => !mine.some(x => x.id === b.id))];
  const selectedBooking = allBookings.find(b => b.id === selectedBookingId) || null;
  const chatBooking = allBookings.find(b => b.id === chatBookingId) || selectedBooking;
  const openBooking = (b) => { setSelectedBookingId(b.id); setTab('detail'); };
  const openChat = (b, autoCall = false) => {
    setSelectedBookingId(b.id); setChatBookingId(b.id); setChatAutoCall(autoCall); setTab('chat');
  };
  const unreadChats = mine.reduce((sum, b) => sum + (Number(b.chat_unread) || 0), 0);
  const goCompletion = (missing = []) => setTab(
    missing.includes('bankid') ? 'security'
      : missing.includes('address') ? 'address'
      : missing.some(x => ['payment', 'swish', 'bank'].includes(x)) ? 'payment'
      : missing.some(x => ['price', 'supplies'].includes(x)) ? 'price'
      : missing.some(x => ['cv', 'document', 'documents'].includes(x)) ? 'docs' : 'profile');
  const accountMenu = (
    <MenuList items={[
      { key: 'idcard', icon: 'id', label: 'Mitt ID-kort', hint: 'Visa för kunden vid dörren', onClick: () => setTab('idcard') },
      { key: 'messages', icon: 'message', label: 'Meddelanden', hint: 'Skriv eller ring kunden i appen', badge: unreadChats, onClick: () => setTab('messages') },
      { key: 'profile', icon: 'user', label: 'Profil', hint: 'Bild, rubrik, erfarenhet och färdigheter', onClick: () => setTab('profile') },
      { key: 'price', icon: 'wallet', label: 'Pris & material', hint: 'Timpris och materialval', onClick: () => setTab('price') },
      { key: 'calendar', icon: 'calendar', label: 'Kalender', hint: 'Arbetsdagar och blockerade dagar', onClick: () => setTab('calendar') },
      { key: 'docs', icon: 'file', label: 'Dokument & galleri', hint: 'CV, ID och jobbbilder', onClick: () => setTab('docs') },
      { key: 'address', icon: 'pin', label: 'Adress & live-plats', onClick: () => setTab('address') },
      { key: 'payment', icon: 'wallet', label: 'Betalning', hint: 'Bank och Swish för utbetalning', onClick: () => setTab('payment') },
      ...(user.status === 'approved' ? [
        { key: 'visibility', icon: 'sparkles', label: 'Min synlighet', hint: 'Så rankas du för kunder', onClick: () => setTab('visibility') },
        { key: 'reviews', icon: 'star', label: 'Recensioner', onClick: () => setTab('reviews') },
      ] : []),
      { key: 'security', icon: 'shield', label: 'Säkerhet / BankID', onClick: () => setTab('security') },
      { key: 'support', icon: 'sparkles', label: 'AI-assistent & hjälp', hint: 'Frågor, supportärenden och svar', onClick: () => setTab('support') },
      { key: 'settings', icon: 'settings', label: 'Inställningar', hint: 'Språk och hjälp', onClick: () => setTab('settings') },
    ]} />
  );
  const accountPages = (<>
    {tab === 'account' && (<>
      <PageHeader title="Konto" subtitle={user.name} onBack={() => setTab('home')} />
      {accountMenu}
    </>)}
    {['profile', 'address', 'payment', 'security'].includes(tab) && (<>
      <PageHeader title={{ profile: 'Profil', address: 'Adress & live-plats', payment: 'Betalning', security: 'Säkerhet / BankID' }[tab]}
        onBack={() => setTab('account')} />
      <ProfileForm user={user} setUser={setUser} showToast={showToast} section={tab} />
    </>)}
    {tab === 'price' && (<>
      <PageHeader title="Pris & material" onBack={() => setTab('account')} />
      <PriceSettings user={user} setUser={setUser} showToast={showToast} />
      <div style={{ marginTop: 16 }}>
        <ProfileForm user={user} setUser={setUser} showToast={showToast} section="price" />
      </div>
    </>)}
    {tab === 'settings' && (<>
      <PageHeader title="Inställningar" onBack={() => setTab('account')} />
      {settings && <SettingsPage {...settings} />}
    </>)}
    {tab === 'docs' && (<>
      <PageHeader title="Dokument & galleri" onBack={() => setTab('account')} />
      <DocumentUpload docs={docs} reload={loadDocs} showToast={showToast} />
      <GalleryManager showToast={showToast} />
    </>)}
    {tab === 'idcard' && (<>
      <PageHeader title="Mitt ID-kort" onBack={() => setTab('account')} />
      <WorkerIdCard user={user} showToast={showToast} />
    </>)}
    {tab === 'support' && (
      <SupportAssistantPage user={user} showToast={showToast} onBack={() => setTab('home')} />
    )}
  </>);

  /* ---- Pending / nekad: egna sidor, ingen lång scroll ---- */
  if (user.status !== 'approved') {
    return (
      <div className="app-page">
        {tab === 'home' && (<>
          <PageHeader title={`Hej ${user.name.split(' ')[0]}!`} subtitle="Din ansökan" />
          <div className="card app-page-card">
            <h3>{user.status === 'pending' ? 'Din ansökan granskas av admin' : 'Din ansökan nekades'}</h3>
            <p className="muted" style={{ marginTop: 8 }}>
              {user.status === 'pending'
                ? 'Komplettera profilen och ladda upp dokument under tiden. Du kan ta uppdrag först när profilen är 100 % komplett och admin godkänt ansökan.'
                : 'Kontakta admin om du tror att detta är ett misstag. Du kan fortfarande komplettera profilen och ladda upp dokument.'}
            </p>
          </div>
          {!user.account_activated && <SmsVerify user={user} setUser={setUser} showToast={showToast} />}
          <ProfileCompletion user={user} setUser={setUser} onGoProfile={goCompletion} />
          <ApplicationStatus user={user} setUser={setUser} showToast={showToast} />
          <MenuList items={[
            { key: 'profile', icon: 'user', label: 'Komplettera profil', onClick: () => setTab('profile') },
            { key: 'docs', icon: 'file', label: 'Dokument & galleri', onClick: () => setTab('docs') },
            { key: 'calendar', icon: 'calendar', label: 'Kalender', onClick: () => setTab('calendar') },
            { key: 'support', icon: 'sparkles', label: 'AI-assistent & hjälp', onClick: () => setTab('support') },
            { key: 'account', icon: 'settings', label: 'Konto', onClick: () => setTab('account') },
          ]} />
        </>)}
        {tab === 'calendar' && (<>
          <PageHeader title="Kalender" subtitle="Välj arbetsdagar och blockera dagar." onBack={() => setTab('home')} />
          <WorkerCalendarPanel user={user} showToast={showToast} />
        </>)}
        {tab === 'messages' && (<>
          <PageHeader title="Meddelanden" onBack={() => setTab('home')} />
          <Empty icon="message" title="Inga meddelanden ännu"
            text="När du är godkänd och har accepterat ett uppdrag kan du skriva och ringa kunden här i appen." />
        </>)}
        {['mine', 'available', 'detail', 'chat', 'schedule', 'dayplan', 'income',
          'payslips', 'payslip', 'history', 'goal', 'visibility', 'reviews'].includes(tab) && (<>
          <PageHeader title={tab === 'schedule' || tab === 'dayplan' ? 'Schema'
            : ['income','payslips','payslip','history','goal'].includes(tab) ? 'Saldo' : 'Uppdrag'}
            onBack={() => setTab('home')} />
          <Empty icon="briefcase" title="Väntar på godkännande"
            text="Du kan se schema, saldo och uppdrag när admin har godkänt din ansökan och profilen är komplett. Komplettera profilen under Konto så länge." />
        </>)}
        {accountPages}
      </div>
    );
  }

  const balanceAvailable = income?.balance_available ?? income?.total_earned ?? income?.total ?? 0;
  const balancePending = income?.balance_pending ?? 0;
  const totalEarned = income?.total_earned ?? income?.total ?? 0;
  const upcoming = income?.upcoming_payouts || [];
  const incomeBookings = income?.history || income?.bookings || [];
  const monthlySummary = income?.monthly_summary || [];
  const upcomingJobs = income?.upcoming_jobs || [];
  const reviews = income?.reviews || [];


  const nextJob = mine.find(b => ['accepted', 'in_progress'].includes(b.status));
  return (
    <div className="app-page">
      {tab === 'home' && (<>
        <PageHeader title="Uppdrag" subtitle={`Hej ${user.name.split(' ')[0]}! Här är dina uppdrag.`} />
        {!user.account_activated && <SmsVerify user={user} setUser={setUser} showToast={showToast} />}
        <ProfileCompletion user={user} setUser={setUser} onGoProfile={goCompletion} />
        <label className="switch availability-switch">
          <input type="checkbox" checked={isAvailable} onChange={toggle} />
          {isAvailable ? 'Tillgänglig för nya uppdrag' : 'Pausad – inga nya uppdrag'}
        </label>
        <EligibilityBanner eligibility={eligibility} />
        {nextJob && (<>
          <h3 className="page-section-title">Nästa uppdrag</h3>
          <BookingSummaryCard b={nextJob} user={user} onOpen={openBooking} />
          <BookingActionBar b={nextJob} user={user} onChat={(b) => openChat(b)} onCall={(b) => openChat(b, true)} />
        </>)}
        <MenuList items={[
          { key: 'available', icon: 'briefcase', label: 'Lediga uppdrag', hint: available.length ? `${available.length} att acceptera` : 'Inga nya just nu', onClick: () => setTab('available') },
          { key: 'mine', icon: 'calendar', label: 'Mina uppdrag', hint: `${mine.length} uppdrag`, onClick: () => setTab('mine') },
          { key: 'messages', icon: 'message', label: 'Meddelanden', hint: 'Skriv eller ring kunden i appen', badge: unreadChats, onClick: () => setTab('messages') },
          { key: 'idcard', icon: 'id', label: 'Mitt ID-kort', hint: 'Visa för kunden vid dörren', onClick: () => setTab('idcard') },
        ]} />
      </>)}

      {accountPages}

      {tab === 'messages' && (<>
        <PageHeader title="Meddelanden" subtitle="Skriv eller ring kunden direkt i appen." onBack={() => setTab('home')} />
        <ConversationList bookings={mine} user={user} onOpenChat={(b) => openChat(b)} />
      </>)}

      {tab === 'chat' && (<>
        <PageHeader title={chatBooking?.customer_name || 'Meddelanden'}
          subtitle={chatBooking ? `${chatBooking.service_name || 'Städning'} · ${fmtDate(chatBooking.date)} kl ${chatBooking.time}` : ''}
          onBack={() => setTab(selectedBookingId ? 'detail' : 'messages')} />
        {chatBooking
          ? <BookingChat b={chatBooking} user={user} showToast={showToast} fullScreen autoCall={chatAutoCall} />
          : <Empty icon="message" title="Välj en konversation" text="Öppna Meddelanden och välj ett uppdrag." />}
      </>)}

      {tab === 'available' && <PageHeader title="Lediga uppdrag" subtitle="Exakt adress, restidskort och arvode. Ett tryck för att acceptera." onBack={() => setTab('home')} />}
      {tab === 'mine' && <PageHeader title="Mina uppdrag" subtitle="Tryck på ett uppdrag för adress, meddelanden och samtal." onBack={() => setTab('home')}
        action={<button type="button" className="btn small" onClick={() => setTab('available')}>Lediga ({available.length})</button>} />}
      {tab === 'detail' && <PageHeader title="Uppdrag" subtitle={selectedBooking ? `${fmtDate(selectedBooking.date)} kl ${selectedBooking.time}` : ''} onBack={() => setTab(selectedBooking?.worker_id === user.id ? 'mine' : 'available')} />}
      {tab === 'schedule' && <PageHeader title="Mitt schema" subtitle="Uppdrag och lediga luckor per dag, vecka och månad." onBack={() => setTab('home')} />}
      {tab === 'calendar' && <PageHeader title="Kalender" subtitle="Välj arbetsdagar och blockera dagar." onBack={() => setTab('schedule')} />}
      {tab === 'income' && <PageHeader title="Saldo" subtitle="Enkelt och tydligt." onBack={() => setTab('home')} />}
      {tab === 'history' && <PageHeader title="Uppdragshistorik" subtitle="Alla klara uppdrag." onBack={() => setTab('income')} />}
      {tab === 'visibility' && <PageHeader title="Min synlighet" subtitle="Så rankas du för kunder." onBack={() => setTab('account')} />}
      {tab === 'payslips' && <PageHeader title="Lönespecifikationer" subtitle="En specifikation per månad med alla uppdrag." onBack={() => setTab('income')} />}
      {tab === 'payslip' && <PageHeader title="Lönespecifikation" subtitle={periodLabel(payslipPeriod)} onBack={() => setTab('payslips')} />}
      {tab === 'reviews' && <PageHeader title="Recensioner" onBack={() => setTab('account')} />}
      {tab === 'dayplan' && <PageHeader title="Smart dagsplanering" subtitle="Rutt, lediga luckor och förslag som fyller dagen." onBack={() => setTab('schedule')} />}
      {tab === 'goal' && <PageHeader title="Inkomstmål" subtitle="Ditt mål per månad och hur det går." onBack={() => setTab('income')} />}

      {tab === 'schedule' && (<>
        <MenuList items={[
          { key: 'calendar', icon: 'calendar', label: 'Kalender', hint: 'Arbetsdagar och blockerade dagar', onClick: () => setTab('calendar') },
          { key: 'dayplan', icon: 'pin', label: 'Smart dagsplanering', hint: 'Rutt, luckor och förslag', onClick: () => setTab('dayplan') },
          { key: 'goal', icon: 'award', label: 'Inkomstmål', hint: 'Ditt mål per månad', onClick: () => setTab('goal') },
        ]} />
        <WorkerSchedulePage showToast={showToast}
          onOpenCalendar={() => setTab('calendar')}
          onOpenJob={(job) => {
            const found = mine.find(b => b.id === job.id);
            if (found) openBooking(found);
            else { load(); setTab('mine'); }
          }} />
      </>)}
      {tab === 'calendar' && <WorkerCalendarPanel user={{ ...user, available: isAvailable }} showToast={showToast} />}
      {tab === 'dayplan' && (
        <DayPlanPage showToast={showToast}
          onOpenJob={(job) => {
            const found = mine.find(b => b.id === job.id);
            if (found) openBooking(found); else { load(); setTab('mine'); }
          }}
          onOpenOffer={(job) => {
            const found = available.find(b => b.id === job.id);
            if (found) openBooking(found); else { load(); setTab('available'); }
          }} />
      )}
      {tab === 'goal' && <IncomeGoalPage showToast={showToast} />}
      {tab === 'payslips' && (
        <PayslipsPage
          onOpen={(period) => { setPayslipPeriod(period); setTab('payslip'); }} />
      )}
      {tab === 'payslip' && payslipPeriod && (
        <PayslipDetailPage period={payslipPeriod} user={user} />
      )}

      {tab === 'available' && (available.length === 0
        ? <><EligibilityBanner eligibility={eligibility} />
            <Empty icon="briefcase" title="Inga lediga uppdrag just nu" text="Nya uppdrag dyker upp här direkt och du får en notifikation. Se till att du är markerad som tillgänglig!" /></>
        : <div className="booking-list">{available.map(b => (
            <BookingSummaryCard key={b.id} b={b} user={user} onOpen={openBooking} actionLabel="Visa" />
          ))}</div>)}

      {tab === 'mine' && (mine.length === 0
        ? <><Empty icon="calendar" title="Inga uppdrag ännu" text="Acceptera ett ledigt uppdrag eller vänta på att en kund väljer dig." />
            <button type="button" className="btn block big-cta" onClick={() => setTab('available')}>Se lediga uppdrag</button></>
        : <BookingGroups bookings={mine} user={user} onOpen={openBooking} />)}

      {tab === 'detail' && (!selectedBooking
        ? <Empty icon="briefcase" title="Uppdraget hittades inte" text="Gå tillbaka till Uppdrag." />
        : (
          <div>
            {selectedBooking.skipped_by_me && selectedBooking.worker_id !== user.id && (
              <div className="card app-page-card">
                <h3>Skippad av dig</h3>
                <p className="muted">{selectedBooking.service_name || 'Städning'} · {fmtDate(selectedBooking.date)} kl {selectedBooking.time}</p>
                <p className="muted">Du släppte det här uppdraget, så det gick vidare till andra arbetare.</p>
              </div>
            )}
            {selectedBooking.worker_id === user.id && selectedBooking.status === 'accepted' && (
              <SkipJobBox b={selectedBooking} user={user} reload={load} showToast={showToast}
                onDone={() => setTab('available')} />
            )}
            {selectedBooking.worker_id === user.id &&
              ['accepted', 'in_progress', 'completed', 'reviewed'].includes(selectedBooking.status)
              ? <LiveTracker key={selectedBooking.id} b={selectedBooking} user={user} reload={load} showToast={showToast}
                  onOpenChat={(b) => openChat(b)} onCall={(b) => openChat(b, true)} />
              : selectedBooking.skipped_by_me && selectedBooking.worker_id !== user.id
                ? null
                : selectedBooking.status === 'pending' && selectedBooking.worker_id !== user.id
                ? <>{selectedBooking.eligibility_reasons?.length > 0 && (
                    <EligibilityBanner eligibility={{ reasons: selectedBooking.eligibility_reasons }} />)}
                    <OfferPage b={selectedBooking}
                    onAccept={async () => {
                      const ok = await act(selectedBooking.id, 'accept', 'Uppdraget är ditt! Det ligger nu i ditt schema.',
                        { travel_confirmed: Boolean(selectedBooking.travel_plan?.requires_confirmation) });
                      if (ok) setTab('dayplan');
                    }}
                    onDecline={async () => {
                      const ok = await act(selectedBooking.id, 'decline-offer',
                        'Skickat vidare till närmare eller ledigare arbetare, utan påföljd.',
                        { reason: 'För tight restid' });
                      if (ok) setTab('available');
                    }} /></>
                : <BookingCard b={selectedBooking} user={user} reload={load} showToast={showToast} />}
          </div>
        ))}

      {tab === 'income' && (
        <div className="saldo-page">
          <section className="saldo-hero" aria-label="Tjänat efter skatt">
            <span>Tjänat efter skatt</span>
            <strong>{kr(income?.estimated_net_total || 0)}</strong>
          </section>
          <section className="card saldo-next">
            <span className="saldo-label">Nästa lön · {fmtDate(income?.payroll?.next_payday)}</span>
            <strong>{kr(income?.payroll?.current_totals?.estimated_net || 0)}</strong>
            <small>efter skatt</small>
          </section>
          <p className="saldo-month muted">
            Denna månad: {income?.booked_hours_summary?.month?.jobs || 0} uppdrag
            {' · '}{formatBookedHours(income?.booked_hours_summary?.month?.hours)}
          </p>
          <MenuList items={[
            { key: 'payslips', icon: 'file', label: 'Lönespecifikationer', hint: 'Varje månad, alla detaljer', onClick: () => setTab('payslips') },
            { key: 'history', icon: 'briefcase', label: 'Uppdragshistorik', hint: 'Alla klara uppdrag', onClick: () => setTab('history') },
            { key: 'goal', icon: 'award', label: 'Inkomstmål', hint: 'Ditt mål per månad', onClick: () => setTab('goal') },
          ]} />
        </div>
      )}

      {tab === 'history' && (
        incomeBookings.length === 0
          ? <Empty icon="briefcase" title="Inga klara uppdrag ännu" text="När ett uppdrag är klart visas det här." />
          : incomeBookings.map(b => <PaymentBreakdownCard key={b.id} item={b} />)
      )}

      {tab === 'visibility' && (
        income?.visibility
          ? <VisibilityExplain visibility={income.visibility} />
          : <Empty icon="sparkles" title="Synlighet laddas" text="Öppna sidan igen om en stund." />
      )}

      {tab === 'reviews' && (reviews.length === 0
        ? <Empty icon="star" title="Inga recensioner ännu" text="Efter ditt första slutförda uppdrag kan kunden betygsätta dig." />
        : reviews.map(r => (
          <div className="card list-card" key={r.id}>
            <div className="worker-head">
              <Avatar name={r.customer_name || 'Kund'} size="sm" />
              <div><strong>{r.customer_name || 'Kund'}</strong>
                <div className="muted small-text">{fmtDate(r.created_at)}</div></div>
              <span style={{ marginLeft: 'auto' }}><Stars value={r.stars} /></span>
            </div>
            {r.text && <p style={{ marginTop: 10 }}>{r.text}</p>}
          </div>
        )))}

    </div>
  );
}

function PriceSettings({ user, setUser, showToast }) {
  const [suggestion, setSuggestion] = useState(null);
  const [rate, setRate] = useState(user.hourly_rate ?? '');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/api/worker/price-suggestion').then(d => {
      setSuggestion(d);
      setRate(prev => (prev === '' || prev === null ? (d.suggested_rate ?? '') : prev));
    }).catch(() => {});
  }, []); // eslint-disable-line

  const save = async (value) => {
    setBusy(true);
    try {
      const d = await api('/api/me', { method: 'PUT', body: { hourly_rate: value === '' ? null : Number(value) } });
      if (d?.user) setUser(d.user);
      else { const me = await api('/api/me').catch(() => null); if (me) setUser(me.user || me); }
      showToast(value === '' ? 'Prisförslaget används som ditt timpris' : `Ditt timpris är nu ${kr(value)}/tim`);
    } catch (err) { showToast( err.message); }
    setBusy(false);
  };

  const range = suggestion?.range || {};
  const sliderMin = Math.max(50, Math.floor((range.min || 200) * 0.7));
  const sliderMax = Math.ceil((range.max || 500) * 1.4);

  return (
    <div className="two-col" style={{ marginTop: 0 }}>
      <div className="card">
        <h3> Sätt ditt timpris</h3>
        <p className="muted" style={{ marginTop: 6 }}>
          Kunder som väljer dig direkt betalar ditt timpris. Serviceavgiften dras från beloppet – resten är ditt.
          Vid ”Snabbast möjligt” gäller tjänstens pris.
        </p>
        {suggestion ? (
          <>
            <div className="price-box">
              <div className="price-row"><span>Rekommenderat pris för dig</span><strong>{kr(suggestion.suggested_rate)}/tim</strong></div>
              {(range.min || range.max) && (
                <div className="price-row muted"><span>Typiskt spann i ditt område</span><span>{kr(range.min)} – {kr(range.max)}/tim</span></div>
              )}
              <div className="price-row muted"><span>Ditt nuvarande pris</span><span>{user.hourly_rate ? kr(user.hourly_rate) + '/tim' : 'Prisförslag används'}</span></div>
            </div>
            {(suggestion.factors || []).length > 0 && (
              <>
                <label style={{ marginTop: 0 }}>Det här påverkar förslaget</label>
                <ul className="checklist">
                  {suggestion.factors.map((f, i) => (
                    <li key={i}>
                      <span className={String(f.effect).trim().startsWith('-') ? 'miss' : 'ok'}>
                        <Icon name={String(f.effect).trim().startsWith('-') ? 'arrowDown' : 'arrowUp'} size={13} />
                      </span>
                      <span>{f.label} <span className="muted">({f.effect})</span></span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        ) : <p className="muted" style={{ marginTop: 12 }}>Hämtar prisförslag…</p>}
      </div>

      <div className="card sticky-card">
        <label style={{ marginTop: 0 }}>Mitt timpris (kr)</label>
        <input type="number" min="0" value={rate} onChange={e => setRate(e.target.value)} placeholder="T.ex. 320" />
        <input type="range" min={sliderMin} max={sliderMax} step="5"
          value={Number(rate) || suggestion?.suggested_rate || sliderMin}
          onChange={e => setRate(e.target.value)} style={{ marginTop: 14 }} />
        <div style={{ display: 'flex', justifyContent: 'space-between' }} className="muted small-text">
          <span>{kr(sliderMin)}</span><span>{kr(sliderMax)}</span>
        </div>
        <button className="btn block" style={{ marginTop: 16 }} disabled={busy || rate === ''} onClick={() => save(rate)}>
          {busy ? 'Sparar…' : `Spara ${rate ? kr(rate) + '/tim' : 'timpris'}`}
        </button>
        {suggestion?.suggested_rate && (
          <button className="btn soft block" style={{ marginTop: 10 }} disabled={busy}
            onClick={() => { setRate(suggestion.suggested_rate); save(suggestion.suggested_rate); }}>
            Använd förslaget {kr(suggestion.suggested_rate)}/tim
          </button>
        )}
        <p className="muted small-text" style={{ marginTop: 12 }}>
           Ett lägre pris ger fler bokningar, ett högre pris ger mer per uppdrag. Komplett profil, bra betyg och fler slutförda jobb höjer förslaget.
        </p>
      </div>
    </div>
  );
}

/* ============================ Adminpanel ============================ */

const REC_LABEL = {
  approve: ['Rekommenderas: godkänn', 'approved'],
  review: ['Rekommenderas: granska närmare', 'review'],
  reject: ['Rekommenderas: avslå', 'rejected'],
};

const COMPLETION_FALLBACK = {
  cv: 'CV saknas', id: 'ID-handling saknas', photo: 'Profilbild saknas',
  bank: 'Bank-/Swish-uppgifter saknas', experience: 'Beskriv erfarenheten mer',
  bio: 'Profiltexten är för kort', skills: 'Färdigheter/språk saknas',
  sms: 'SMS-verifiering saknas', bankid: 'BankID-verifiering saknas',
  address: 'Adress/postnummer ofullständig', price: 'Timpriset behöver ses över',
};
function ApplicationCard({ app, onDecide, onRequestCompletion, onOpenDetail }) {
  const safeApp = adminObject(app);
  const u = adminObject(safeApp.user?.id ? safeApp.user : safeApp);
  const a = adminObject(safeApp.analysis);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState([]);
  const itemLabels = adminObject(safeApp.completionItems).constructor === Object && Object.keys(adminObject(safeApp.completionItems)).length ? safeApp.completionItems : COMPLETION_FALLBACK;
  const toggleItem = (k) => setItems(prev => (prev.includes(k) ? prev.filter(x => x !== k) : [...prev, k]));
  const requestCompletion = async () => {
    setBusy(true);
    await onRequestCompletion(u.id, items, note);
    setBusy(false);
  };
  const [recText, recClass] = REC_LABEL[a.recommendation] || ['Ingen rekommendation', 'pending'];
  const risk = Number(a.risk_score ?? 0);
  const riskClass = risk < 35 ? 'risk-low' : risk < 65 ? 'risk-mid' : 'risk-high';
  const docs = adminRows(u.documents).length ? adminRows(u.documents) : adminRows(safeApp.documents);
  const profileCompletion = adminObject(safeApp.profile_completion).percent != null
    ? adminObject(safeApp.profile_completion) : adminObject(u.profile_completion);
  const missingLabels = Array.isArray(profileCompletion.missing_labels)
    ? profileCompletion.missing_labels.filter(Boolean) : [];

  const decide = async (status) => {
    setBusy(true);
    await onDecide(u.id, status, note);
    setBusy(false);
  };

  return (
    <div className="card list-card">
      <div className="booking">
        <div className="worker-head">
          <Avatar name={u.name} photoUrl={u.photo_url} />
          <div>
            <h3 style={{ margin: 0 }}>{u.name}{' '}
              <span className="badge">{u.role === 'worker' ? 'Arbetare' : 'Kund'}</span>{' '}
              {u.needs_completion
                ? <span className="badge disputed"> Väntar på komplettering</span>
                : u.resubmitted_at
                  ? <span className="badge released"> Kompletterad – granska igen</span>
                  : <span className="badge pending">Väntar på beslut</span>}{' '}
              {u.bankid_verified
                ? <span className="badge approved"> BankID-verifierad</span>
                : <span className="badge pending"> Ej BankID-verifierad</span>}{' '}
              {u.account_activated
                ? <span className="badge approved">{u.email_verified ? 'E-post aktiverad' : 'SMS-verifierad'}</span>
                : <span className="badge pending"> Ej aktiverad</span>}
              {u.account_activated && !u.phone_verified &&
                <>{' '}<span className="badge pending"> SMS ej verifierad ännu</span></>}
            </h3>
            <p className="muted">{u.email}{u.phone ? ` · ${u.phone}` : ''}</p>
            <p className="muted">
              {[u.area, u.city, u.postal_code].filter(Boolean).join(', ') || 'Ort saknas'}
              {u.role === 'worker' && u.experience_years != null && u.experience_years !== '' && ` · ${u.experience_years} års erfarenhet`}
              {u.role === 'worker' && (u.hourly_rate || u.suggested_rate) && ` · ${kr(u.hourly_rate || u.suggested_rate)}/tim`}
            </p>
          </div>
        </div>
        <span className={'badge ' + recClass} style={{ fontSize: 13.5, padding: '6px 14px' }}>{recText}</span>
      </div>

      {u.bio && <p style={{ marginTop: 12 }}>{u.bio}</p>}
      <div className="chips" style={{ marginTop: 10 }}>
        {toList(u.languages).map(l => <span className="chip" key={'l' + l}> {l}</span>)}
        {toList(u.skills).map(s => <span className="chip teal" key={'s' + s}>{s}</span>)}
        {u.address && <span className="chip"> {u.address}</span>}
      </div>

      <div className="form-grid" style={{ marginTop: 14 }}>
        <div>
          <label style={{ marginTop: 0 }}>Profil (steg 2): {profileCompletion.percent ?? a.completeness ?? '–'} % komplett
            {profileCompletion.legacy_exempt ? ' (befintligt konto – undantaget)' : ''}</label>
          <div className="meter"><div className="fill" style={{ width: `${Number(profileCompletion.percent ?? a.completeness ?? 0)}%` }} /></div>
          {missingLabels.length > 0 && (
            <p className="muted small-text">Saknas: {missingLabels.join(', ')}</p>
          )}
        </div>
        <div>
          <label style={{ marginTop: 0 }}>Ansökningsanalys: {a.completeness ?? '–'} %</label>
          <div className="meter"><div className="fill" style={{ width: `${Number(a.completeness || 0)}%` }} /></div>
        </div>
        <div>
          <label style={{ marginTop: 0 }}>Riskpoäng: {a.risk_score ?? '–'} / 100 {risk < 35 ? '(låg)' : risk < 65 ? '(medel)' : '(hög)'}</label>
          <div className="meter"><div className={'fill ' + riskClass} style={{ width: `${risk}%` }} /></div>
        </div>
      </div>

      <p className="muted small-text" style={{ marginTop: 10 }}>
        Automatisk riskgranskning: ålder {a.age != null ? a.age + ' år' : 'okänd'}
        {a.adult ? ' (18+)' : ' (EJ 18+)'} · identitet {u.identity_linked ? 'kopplad (ett konto per person)' : 'ej kopplad'}
        {a.history ? ` · bokningar kund ${a.history.bookings_as_customer} / arbetare ${a.history.bookings_as_worker}` +
          ` · reklamationer ${a.history.complaints} (${a.history.open_complaints} öppna)` +
          ` · kontaktvarningar ${a.history.contact_warnings} · SOS ${a.history.sos_alerts}` : ''}
      </p>
      {(Array.isArray(a.reasons) ? a.reasons : []).length > 0 && (
        <>
          <label> AI-analys – motiveringar</label>
          <ul style={{ marginLeft: 20 }}>
            {(Array.isArray(a.reasons) ? a.reasons : []).map((r, i) => <li key={i} style={{ padding: '2px 0' }}>{r}</li>)}
          </ul>
        </>
      )}

      {adminRows(a.checklist).length > 0 && (
        <>
          <label>Checklista</label>
          <ul className="checklist">
            {adminRows(a.checklist).map((c, i) => (
              <li key={i}><span className={c.ok ? 'ok' : 'miss'}><Icon name={c.ok ? 'check' : 'x'} size={15} /></span><span>{c.label}</span></li>
            ))}
          </ul>
        </>
      )}

      <label>Dokument ({docs.length})</label>
      {docs.length === 0
        ? <p className="muted">Inga dokument uppladdade.</p>
        : docs.map(d => (
          <p key={d.id} style={{ padding: '2px 0' }}> {d.original_name || d.filename || `Dokument ${d.id}`}
            <span className="muted"> ({d.doc_type || 'dokument'})</span>{' '}
            <button type="button" className="btn ghost small"
              onClick={() => downloadDocument(d).catch(err => alert(err.message))}>Granska</button>
          </p>))}

      {adminRows(safeApp.messages).length > 0 && (
        <>
          <label>Historik</label>
          <div className="app-messages">
            {adminRows(safeApp.messages).slice(0, 4).map(m => (
              <div key={m.id} className="app-message">
                <strong>{m.type === 'completion_request' ? 'Komplettering begärd'
                  : m.type === 'rejection' ? 'Avslag'
                  : m.type === 'approval' ? 'Godkänd' : 'Inskickad igen'}</strong>
                <span className="muted"> · {fmtDate(m.created_at)}</span>
                {m.message && <div style={{ whiteSpace: 'pre-line' }}>{m.message}</div>}
              </div>
            ))}
          </div>
        </>
      )}

      <label>Begär komplettering – vad saknas? <span className="opt">(snabbval, skickas till personen)</span></label>
      <div className="chips">
        {Object.entries(itemLabels).map(([k, label]) => (
          <button key={k} type="button" onClick={() => toggleItem(k)}
            className={'chip chip-btn' + (items.includes(k) ? ' selected' : '')}>
            {items.includes(k) ? <><Icon name="check" size={13} /> </> : ''}{label.split(' – ')[0]}
          </button>
        ))}
      </div>
      <label>Meddelande till personen <span className="opt">(vid komplettering/avslag – personen ser detta)</span></label>
      <textarea rows="2" value={note} onChange={e => setNote(e.target.value)}
        placeholder="T.ex. Hej! Ladda upp CV och ID så godkänner vi dig direkt." />
      <div style={{ display: 'flex', gap: 10, marginTop: 16, flexWrap: 'wrap' }}>
        {onOpenDetail && <button className="btn soft" disabled={busy} onClick={() => onOpenDetail(u)}>
          <Icon name="user" size={16} /> Visa alla uppgifter</button>}
        <button className="btn" disabled={busy} onClick={() => decide('approved')}> Godkänn</button>
        <button className="btn coral" disabled={busy || (!items.length && note.trim().length < 5)}
          onClick={requestCompletion}> Begär komplettering</button>
        <button className="btn danger" disabled={busy || note.trim().length < 5}
          title={note.trim().length < 5 ? 'Skriv en motivering först' : ''}
          onClick={() => decide('rejected')}> Avslå med motivering</button>
      </div>
      <p className="muted small-text" style={{ marginTop: 8 }}>
        Vid komplettering får personen notis + meddelande, kompletterar i appen och skickar in igen till kön.
        Avslag kräver motivering.
      </p>
    </div>
  );
}

function ComplaintCard({ c, onDecide }) {
  const [refundPct, setRefundPct] = useState(25);
  const [preview, setPreview] = useState(null); // {pct, data} – exakt split från servern
  const [previewState, setPreviewState] = useState('idle'); // idle|loading|ok|error
  const [previewError, setPreviewError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [photoUrl, setPhotoUrl] = useState('');
  const pctNumber = Number(refundPct);
  const pctValid = Number.isFinite(pctNumber) && pctNumber >= 1 && pctNumber <= 100;
  /* Förhandsvisning hämtas automatiskt vid ändrad % – beslutsknappen
     aktiveras först när serverns exakta split för just den % visas. */
  useEffect(() => {
    if (c.status !== 'open' || !pctValid) { setPreview(null); setPreviewState('idle'); return undefined; }
    let cancelled = false;
    setPreviewState('loading'); setPreviewError('');
    const t = setTimeout(() => {
      api(`/api/admin/complaints/${c.id}/refund-preview?refund_pct=${encodeURIComponent(pctNumber)}`)
        .then(d => { if (!cancelled) { setPreview({ pct: pctNumber, data: d?.preview || d }); setPreviewState('ok'); } })
        .catch(err => { if (!cancelled) { setPreview(null); setPreviewState('error'); setPreviewError(err.message); } });
    }, 350);
    return () => { cancelled = true; clearTimeout(t); };
  }, [c.id, c.status, pctNumber, pctValid]);
  const previewReady = previewState === 'ok' && preview?.pct === pctNumber;
  const pv = preview?.data?.split || preview?.data?.breakdown || preview?.data || {};
  const pvRefund = pickVal(pv, ['refund_amount', 'customer_refund', 'customer_amount', 'refund', 'amount_refunded']);
  const pvWorker = pickVal(pv, ['worker_amount', 'worker_payout', 'worker_gets', 'payout_amount', 'worker_remaining']);
  const pvCommission = pickVal(pv, ['commission_amount', 'platform_amount', 'service_fee', 'commission']);
  const pvTotal = pickVal(pv, ['price', 'total', 'total_amount', 'booking_price'], c.price);
  useEffect(() => {
    if (!c.photo) return;
    let url = '';
    fetch(c.photo_url, { headers: { Authorization: 'Bearer ' + getToken() } })
      .then(r => (r.ok ? r.blob() : null))
      .then(blob => { if (blob) { url = URL.createObjectURL(blob); setPhotoUrl(url); } })
      .catch(() => {});
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [c.id]); // eslint-disable-line
  const decide = async (resolution) => {
    if (resolution === 'discount' && !previewReady) return;
    setBusy(true);
    await onDecide(c, resolution, pctNumber, note);
    setBusy(false);
  };
  const RES = { recleaning: 'Omstädning', discount: 'Prisavdrag', full_payout: 'Full utbetalning' };
  return (
    <div className="card list-card">
      <h3> Trygghetsgaranti – reklamation bokning #{c.booking_id}{' '}
        <span className={'badge ' + (c.status === 'open' ? 'disputed' : 'approved')}>
          {c.status === 'open' ? 'Öppen – utbetalning fryst' : `Avgjord: ${RES[c.resolution] || c.resolution}`}
        </span>
      </h3>
      <p className="muted" style={{ marginTop: 5 }}>
        {c.service_name} · {fmtDate(c.date)} kl {c.time} · {c.address}, {c.postal_code} {c.city}
        <br />Kund: {c.customer_name} ({c.customer_phone || c.customer_email}) · Städare: {c.worker_name || '–'} ({c.worker_phone || c.worker_email || ''})
        <br />Pris {krExact(c.price)} · städaren skulle få {krExact(c.worker_amount)} · serviceavgift {krExact(c.commission_amount)}
        {c.refund_amount > 0 && <> · återbetalt {krExact(c.refund_amount)}{c.refund_pct ? ` (${c.refund_pct} %)` : ''}</>}
      </p>
      <p className="muted small-text" style={{ marginTop: 6 }}>
        Kvalitetsunderlag: före-bilder {adminRows(c?.booking_photos).filter(x => x.phase === 'before').length} ·
        efter-bilder {adminRows(c?.booking_photos).filter(x => x.phase === 'after').length}.
        Beslut: omstädning, prisavdrag eller full utbetalning.
      </p>
      <p style={{ marginTop: 10 }}>“{c.description}”</p>
      {photoUrl && <img src={photoUrl} alt="Reklamationsbild" style={{ maxWidth: 320, borderRadius: 12, marginTop: 10 }} />}
      {adminRows(c?.booking_photos).length > 0 && (
        <div style={{ marginTop: 14 }}>
          <strong> Arbetarens före/efter-bilder (privata, endast admin/kund/arbetare)</strong>
          {['before', 'after'].map(ph => {
            const list = adminRows(c?.booking_photos).filter(x => x.phase === ph);
            if (!list.length) return null;
            return (
              <div key={ph} className="photo-section">
                <strong>{ph === 'before' ? 'Före' : 'Efter'} ({list.length})</strong>
                <div className="booking-photo-grid">
                  {list.map(x => (
                    <figure key={x.id} className="booking-photo-item">
                      <PrivatePhoto photo={x} />
                      <figcaption>{x.room_label}{x.caption ? ` – ${x.caption}` : ''}</figcaption>
                    </figure>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {c.admin_note && <p className="muted" style={{ marginTop: 8 }}>Adminanteckning: {c.admin_note}</p>}
      {c.status === 'open' && (
        <>
          <label style={{ marginTop: 16 }}>Återbetalning till kunden (% av arbetarens del)</label>
          <div className="refund-presets" role="group" aria-label="Återbetalning i procent">
            {[10, 25, 50, 75, 100].map(pct => (
              <button key={pct} type="button" aria-pressed={pctNumber === pct}
                className={'chip chip-btn refund-preset' + (pctNumber === pct ? ' selected' : '')}
                onClick={() => setRefundPct(pct)}>{pct} %</button>
            ))}
            <span className="refund-custom">
              <input type="number" min="1" max="100" step="1" value={refundPct}
                aria-label="Egen återbetalningsprocent"
                onChange={e => setRefundPct(e.target.value)} />
              <span aria-hidden="true">% egen</span>
            </span>
          </div>
          {!pctValid && <p className="error" role="alert">Ange en procent mellan 1 och 100.</p>}
          <div className="refund-preview" aria-live="polite">
            <strong>Förhandsvisning – exakt fördelning innan du bekräftar</strong>
            {previewState === 'loading' && <p className="muted">Räknar ut fördelningen för {pctNumber} %…</p>}
            {previewState === 'error' && (
              <p className="error" role="alert">
                Kunde inte hämta förhandsvisning: {previewError} Beslut om återbetalning
                kan inte bekräftas förrän fördelningen visas.
              </p>
            )}
            {previewReady && (
              <div className="price-box refund-split">
                <div className="price-row"><span>Bokningens pris</span><span>{krExact(pvTotal)}</span></div>
                {pv.worker_share_amount !== undefined && (
                  <div className="price-row"><span>Arbetarens del (procenten räknas på denna)</span><span>{krExact(pv.worker_share_amount)}</span></div>
                )}
                <div className="price-row"><span>Tillbaka till kunden ({pctNumber} %)</span>
                  <strong>{pvRefund !== undefined ? krExact(pvRefund) : '–'}</strong></div>
                <div className="price-row"><span>Till städaren</span>
                  <strong>{pvWorker !== undefined ? krExact(pvWorker) : '–'}</strong></div>
                <div className="price-row"><span>Serviceavgift till Dclean (behålls alltid helt)</span>
                  <span>{pvCommission !== undefined ? krExact(pvCommission) : '–'}</span></div>
                {pv.remaining_amount !== undefined && (
                  <div className="price-row"><span>Kvar efter återbetalning</span><span>{krExact(pv.remaining_amount)}</span></div>
                )}
              </div>
            )}
          </div>
          <label>Anteckning <span className="opt">(skickas till kund & städare)</span></label>
          <input value={note} onChange={e => setNote(e.target.value)} placeholder="Motivering…" />
          <div className="admin-actions" style={{ marginTop: 14 }}>
            <button className="btn" disabled={busy} onClick={() => decide('recleaning')}>Omstädning</button>
            <button className="btn coral" disabled={busy || !previewReady}
              title={previewReady ? '' : 'Vänta på förhandsvisningen av exakt fördelning'}
              onClick={() => decide('discount')}>
              Bekräfta återbetalning {pctValid ? pctNumber : '–'} %
              {previewReady && pvRefund !== undefined ? ` (${krExact(pvRefund)})` : ''}
            </button>
            <button className="btn ghost" disabled={busy} onClick={() => decide('full_payout')}>Full utbetalning</button>
          </div>
        </>
      )}
    </div>
  );
}


function AdminUserEditForm({ user, onCancel, onSaved, showToast }) {
  const isWorker = user.role === 'worker';
  const [form, setForm] = useState({
    name: user.name || '', email: user.email || '', phone: user.phone || '',
    address: user.address || '', postal_code: user.postal_code || '', city: user.city || '',
    area: user.area || '', bio: user.bio || '', admin_note: user.admin_note || '',
    headline: user.headline || '', experience_years: user.experience_years ?? 0,
    languages: user.languages || '', skills: user.skills || '',
    hourly_rate: user.hourly_rate ?? 0, supplies_mode: user.supplies_mode || 'own',
    supplies_fee: user.supplies_fee ?? 0, supplies_note: user.supplies_note || '',
    available: Boolean(user.available),
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const submit = async (e) => {
    e.preventDefault(); setError(''); setBusy(true);
    try {
      const body = { ...form,
        experience_years: Number(form.experience_years) || 0,
        hourly_rate: Number(form.hourly_rate) || 0,
        supplies_fee: form.supplies_mode === 'customer' ? 0 : Number(form.supplies_fee) || 0,
      };
      const data = await api(`/api/admin/users/${user.id}`, { method: 'PUT', body });
      showToast(`${data.user.name} uppdaterad`);
      onSaved(data.user);
    } catch (err) { setError(err.message); }
    setBusy(false);
  };
  return (
    <form className="admin-edit-form" onSubmit={submit}>
      <h4>Redigera {isWorker ? 'arbetare' : 'kund'}: {user.name}</h4>
      {error && <div className="error" role="alert">{error}</div>}
      <div className="form-grid">
        <div><label>Namn *</label><input value={form.name} onChange={set('name')} required /></div>
        <div><label>Mobilnummer *</label><input value={form.phone} onChange={set('phone')} required inputMode="tel" placeholder="07X-XXX XX XX" /></div>
        <div><label>E-post *</label><input type="email" value={form.email} onChange={set('email')} required /></div>
        <div><label>Adress</label><input value={form.address} onChange={set('address')} placeholder="Gata och nummer" /></div>
        <div><label>Postnummer</label><input value={form.postal_code} onChange={set('postal_code')} inputMode="numeric" placeholder="211 45" /></div>
        <div><label>Ort</label><input value={form.city} onChange={set('city')} /></div>
        <div><label>{isWorker ? 'Arbetsområde' : 'Område'}</label><input value={form.area} onChange={set('area')} /></div>
        {isWorker && <div><label>Rubrik</label><input value={form.headline} onChange={set('headline')} /></div>}
      </div>
      <label>Beskrivning / bio</label>
      <textarea value={form.bio} onChange={set('bio')} rows={3} />
      {isWorker && (
        <>
          <div className="form-grid">
            <div><label>Erfarenhet (år)</label><input type="number" min="0" max="60" step="0.5" value={form.experience_years} onChange={set('experience_years')} /></div>
            <div><label>Timpris (kr)</label><input type="number" min="0" max="2000" value={form.hourly_rate} onChange={set('hourly_rate')} /></div>
            <div><label>Språk</label><input value={form.languages} onChange={set('languages')} placeholder="Svenska, engelska" /></div>
            <div><label>Färdigheter</label><input value={form.skills} onChange={set('skills')} placeholder="Hemstädning, fönsterputs" /></div>
            <div><label>Material</label>
              <select value={form.supplies_mode} onChange={set('supplies_mode')}>
                {Object.entries(SUPPLIES_MODE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select></div>
            <div><label>Materialtillägg (kr/tillfälle)</label>
              <input type="number" min="0" max="300" value={form.supplies_fee} onChange={set('supplies_fee')} disabled={form.supplies_mode === 'customer'} /></div>
          </div>
          <label>Materialnotering</label>
          <input value={form.supplies_note} onChange={set('supplies_note')} />
          <label className="switch admin-available">
            <input type="checkbox" checked={form.available} onChange={set('available')} />
            Tillgänglig för uppdrag
          </label>
        </>
      )}
      <label>Admin-notering (syns bara för admin)</label>
      <textarea value={form.admin_note} onChange={set('admin_note')} rows={2} />
      <p className="muted small-text">Om e-post eller mobilnummer ändras måste personen aktivera kontot med en ny kod. Personen får en notis om ändringen.</p>
      <div className="admin-actions">
        <button className="btn" disabled={busy}>{busy ? 'Sparar…' : 'Spara ändringar'}</button>
        <button type="button" className="btn ghost" disabled={busy} onClick={onCancel}>Avbryt</button>
      </div>
    </form>
  );
}


function AdminUserCreateForm({ role, onCancel, onCreated, showToast }) {
  const isWorker = role === 'worker';
  const [form, setForm] = useState({
    name: '', email: '', phone: '', password: '', address: '', postal_code: '',
    city: '', area: '', bio: '', admin_note: '', status: isWorker ? 'pending' : 'approved',
    headline: '', experience_years: 0, languages: '', skills: '', hourly_rate: 0,
    supplies_mode: 'own', supplies_fee: 0, supplies_note: '', available: true,
    accept_terms: false,
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const submit = async (e) => {
    e.preventDefault(); setError(''); setBusy(true);
    try {
      const body = { ...form, role,
        experience_years: Number(form.experience_years) || 0,
        hourly_rate: Number(form.hourly_rate) || 0,
        supplies_fee: form.supplies_mode === 'customer' ? 0 : Number(form.supplies_fee) || 0,
      };
      const data = await api('/api/admin/users', { method: 'POST', body });
      showToast(`${isWorker ? 'Arbetare' : 'Kund'} skapad: ${data.user.name}`);
      onCreated(data.user);
    } catch (err) { setError(err.message); }
    setBusy(false);
  };
  return (
    <form className="card admin-create-form" onSubmit={submit}>
      <h4>+ Ny {isWorker ? 'arbetare' : 'kund'}</h4>
      <p className="muted">Kontot aktiveras av admin. Ge personen det tillfälliga lösenordet på ett säkert sätt – det visas inte igen.</p>
      {error && <div className="error" role="alert">{error}</div>}
      <div className="form-grid">
        <div><label>Namn *</label><input value={form.name} onChange={set('name')} required autoComplete="name" /></div>
        <div><label>Mobilnummer *</label><input value={form.phone} onChange={set('phone')} required inputMode="tel" placeholder="07X-XXX XX XX" /></div>
        <div><label>E-post *</label><input type="email" value={form.email} onChange={set('email')} required autoComplete="email" /></div>
        <div><label>Tillfälligt lösenord *</label><input type="password" value={form.password} onChange={set('password')} required minLength={6} autoComplete="new-password" placeholder="Minst 6 tecken" /></div>
        <div><label>Adress</label><input value={form.address} onChange={set('address')} placeholder="Gata och nummer" /></div>
        <div><label>Postnummer</label><input value={form.postal_code} onChange={set('postal_code')} inputMode="numeric" placeholder="211 45" /></div>
        <div><label>Ort</label><input value={form.city} onChange={set('city')} /></div>
        <div><label>{isWorker ? 'Arbetsområde' : 'Område'}</label><input value={form.area} onChange={set('area')} /></div>
        <div><label>Status</label>
          <select value={form.status} onChange={set('status')}>
            <option value="approved">Godkänd</option>
            <option value="pending">Väntar / ej godkänd ännu</option>
          </select></div>
        {isWorker && <div><label>Rubrik</label><input value={form.headline} onChange={set('headline')} /></div>}
      </div>
      <label>Beskrivning / bio</label>
      <textarea value={form.bio} onChange={set('bio')} rows={3} />
      {isWorker && (
        <>
          <div className="form-grid">
            <div><label>Erfarenhet (år)</label><input type="number" min="0" max="60" step="0.5" value={form.experience_years} onChange={set('experience_years')} /></div>
            <div><label>Timpris (kr)</label><input type="number" min="0" max="2000" value={form.hourly_rate} onChange={set('hourly_rate')} /></div>
            <div><label>Språk</label><input value={form.languages} onChange={set('languages')} placeholder="Svenska, engelska" /></div>
            <div><label>Färdigheter</label><input value={form.skills} onChange={set('skills')} placeholder="Hemstädning, fönsterputs" /></div>
            <div><label>Material</label>
              <select value={form.supplies_mode} onChange={set('supplies_mode')}>
                {Object.entries(SUPPLIES_MODE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select></div>
            <div><label>Materialtillägg (kr/tillfälle)</label>
              <input type="number" min="0" max="300" value={form.supplies_fee} onChange={set('supplies_fee')} disabled={form.supplies_mode === 'customer'} /></div>
          </div>
          <label>Materialnotering</label>
          <input value={form.supplies_note} onChange={set('supplies_note')} />
          <label className="switch admin-available">
            <input type="checkbox" checked={form.available} onChange={set('available')} />
            Tillgänglig för uppdrag
          </label>
        </>
      )}
      <label>Admin-notering (syns bara för admin)</label>
      <textarea value={form.admin_note} onChange={set('admin_note')} rows={2} />
      <label className="switch admin-available">
        <input type="checkbox" checked={form.accept_terms} onChange={set('accept_terms')} required />
        Personen har godkänt villkoren
      </label>
      <div className="admin-actions">
        <button className="btn" disabled={busy || !form.accept_terms}>{busy ? 'Skapar…' : `Skapa ${isWorker ? 'arbetare' : 'kund'}`}</button>
        <button type="button" className="btn ghost" disabled={busy} onClick={onCancel}>Avbryt</button>
      </div>
    </form>
  );
}

function AdminUserList({ role, users, onStatus, onIdCardBlocked, onRequestCompletion, onSaved, onChanged, showToast, onOpenDetail }) {
  const isWorker = role === 'worker';
  const [q, setQ] = useState('');
  const [status, setStatusFilter] = useState('all');
  const [activation, setActivation] = useState('all');
  const [profile, setProfile] = useState('all');
  const [sort, setSort] = useState('name');
  const [editingId, setEditingId] = useState(null);
  const [creating, setCreating] = useState(false);
  const [deletingUser, setDeletingUser] = useState(null);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [calendarFor, setCalendarFor] = useState(null);
  const [adminCalendar, setAdminCalendar] = useState(null);
  const people = adminRows(users).filter(u => u.role === role);
  const needle = q.trim().toLocaleLowerCase(locale());
  const digits = needle.replace(/\D/g, '');
  const filtered = people.filter(u => {
    if (status !== 'all' && u.status !== status) return false;
    if (activation === 'activated' && !u.account_activated) return false;
    if (activation === 'not-activated' && u.account_activated) return false;
    if (profile === 'complete' && !u.profile_completion?.required_complete) return false;
    if (profile === 'incomplete' && u.profile_completion?.required_complete) return false;
    if (!needle) return true;
    const haystack = [u.name, u.email, u.phone, u.address, u.city, u.postal_code, u.area,
      u.username, u.worker_code].filter(Boolean).join(' ').toLocaleLowerCase(locale());
    return haystack.includes(needle) || (digits.length >= 3 && String(u.phone || '').replace(/\D/g, '').includes(digits));
  }).sort((a, b) => sort === 'name'
    ? String(a.name || '').localeCompare(String(b.name || ''), locale()) || b.id - a.id
    : b.id - a.id);
  const requestCompletion = (u) => {
    const message = window.prompt(`Vad behöver ${u.name} komplettera?`, '');
    if (message === null) return;
    if (message.trim().length < 5) { showToast('Skriv vad som behöver kompletteras'); return; }
    onRequestCompletion(u.id, [], message.trim());
  };
  const reject = (u) => {
    const note = window.prompt(`Motivering till avslag för ${u.name}:`, '');
    if (note === null) return;
    if (note.trim().length < 5) { showToast('Skriv en motivering till avslaget'); return; }
    onStatus(u.id, 'rejected', note.trim());
  };
  const toggleCalendar = async (u) => {
    if (calendarFor === u.id) { setCalendarFor(null); setAdminCalendar(null); return; }
    setCalendarFor(u.id); setAdminCalendar(null);
    try {
      const from = todayKey();
      const data = await api(`/api/admin/workers/${u.id}/calendar?from=${from}&to=${addDaysKey(from, 89)}`);
      setAdminCalendar(data);
    } catch (err) { showToast(err.message); }
  };
  const deleteUser = async () => {
    if (!deletingUser || deleteConfirm.trim() !== 'TA BORT') return;
    setDeleteBusy(true); setDeleteError('');
    try {
      const data = await api(`/api/admin/users/${deletingUser.id}`, { method: 'DELETE' });
      showToast(data.mode === 'anonymized'
        ? ` ${deletingUser.name} borttagen och anonymiserad – bokningshistorik sparad utan personuppgifter`
        : ` ${deletingUser.name} borttagen helt`);
      setDeletingUser(null); setDeleteConfirm('');
      if (onChanged) onChanged(); else if (onSaved) onSaved();
    } catch (err) { setDeleteError(err.message); }
    setDeleteBusy(false);
  };
  return (
    <section className="admin-user-section" aria-label={isWorker ? 'Arbetare' : 'Kunder'}>
      <div className="admin-list-head">
        <div>
          <h3>{isWorker ? 'Arbetare' : 'Kunder'} ({people.length})</h3>
          <p className="muted">Sök på namn, e-post, telefon, adress, ort eller postnummer{isWorker ? ' eller Dclean-ID' : ''}. Redigera kontaktuppgifter direkt i listan.</p>
        </div>
        <div className="admin-list-head-actions">
          <span className="badge approved">{filtered.length} visas</span>
          <button className="btn small" onClick={() => setCreating(v => !v)}>
            {creating ? 'Stäng' : isWorker ? '+ Ny arbetare' : '+ Ny kund'}
          </button>
        </div>
      </div>
      <div className="admin-filters">
        <div className="admin-search">
          <label htmlFor={`admin-search-${role}`}>Sök {isWorker ? 'arbetare' : 'kund'}</label>
          <input id={`admin-search-${role}`} type="search" value={q} onChange={e => setQ(e.target.value)}
            placeholder={isWorker ? 'Namn, telefon, ort eller DC-ID…' : 'Namn, telefon, adress eller ort…'} />
        </div>
        <div><label>Status</label>
          <select value={status} onChange={e => setStatusFilter(e.target.value)}>
            <option value="all">Alla statusar</option><option value="approved">Godkända</option>
            <option value="pending">Väntar</option><option value="rejected">Avslagna</option>
          </select></div>
        <div><label>Aktivering</label>
          <select value={activation} onChange={e => setActivation(e.target.value)}>
            <option value="all">Alla</option><option value="activated">Aktiverade</option>
            <option value="not-activated">Ej aktiverade</option>
          </select></div>
        <div><label>Profil</label>
          <select value={profile} onChange={e => setProfile(e.target.value)}>
            <option value="all">Alla profiler</option><option value="complete">100 % komplett</option>
            <option value="incomplete">Ofullständig</option>
          </select></div>
        <div><label>Sortera</label>
          <select value={sort} onChange={e => setSort(e.target.value)}>
            <option value="name">Namn A–Ö</option><option value="newest">Nyast först</option>
          </select></div>
      </div>
      {creating && (
        <AdminUserCreateForm role={role} showToast={showToast} onCancel={() => setCreating(false)}
          onCreated={(created) => {
            setCreating(false); setQ(created.email || created.name || '');
            setStatusFilter('all'); setActivation('all'); setProfile('all');
            if (onChanged) onChanged(); else if (onSaved) onSaved();
          }} />
      )}
      {filtered.length === 0
        ? <Empty icon={isWorker ? 'users' : 'home'} title={people.length ? 'Ingen träff' : `Inga ${isWorker ? 'arbetare' : 'kunder'} ännu`}
            text={people.length ? 'Prova ett annat namn, telefonnummer eller filter.' : 'Nya registreringar dyker upp här.'} />
        : filtered.map(u => (
          <article className="card admin-user-card" key={u.id}>
            <div className="admin-user-main">
              <Avatar name={u.name} photoUrl={u.photo_url} />
              <div className="admin-user-identity">
                <h4>
                  <button type="button" className="admin-user-name-link"
                    onClick={() => onOpenDetail?.(u)} title="Visa alla uppgifter">
                    {u.name} <Icon name="chevronRight" size={16} />
                  </button>
                </h4>
                <p className="muted small-text">Internt ID #{u.id}
                  {(u.worker_code || u.dclean_id) ? ` · Dclean-ID ${u.worker_code || u.dclean_id}` : ''}
                  {u.blocked || u.is_blocked || u.status === 'blocked' ? ' · Blockerad' : ''}</p>
                <p>{u.email}{u.phone ? <> · <a href={`tel:${u.phone}`}>{u.phone}</a></> : ''}</p>
                <p className="muted">{[u.address, u.postal_code, u.city, u.area].filter(Boolean).join(', ') || 'Adress saknas'}</p>
                {isWorker && <p className="muted">
                  {u.worker_code && <span className="worker-code small">{u.worker_code} · </span>}
                  {u.rating_count ? <><Icon name="star" size={13} filled /> {Number(u.rating_avg).toFixed(1).replace('.', ',')} ({u.rating_count})</> : 'Ny arbetare'}
                  {u.hourly_rate ? ` · ${kr(u.hourly_rate)}/tim` : ''}
                  {` · ${u.available ? 'Tillgänglig' : 'Ej tillgänglig'}`}
                  {u.calendar_summary && <> · Kalender: {u.calendar_summary.available_days_next_30} lediga dagar / 30
                    {u.calendar_summary.blocked_upcoming?.length
                      ? ` · blockerat: ${u.calendar_summary.blocked_upcoming.slice(0, 5).join(', ')}${u.calendar_summary.blocked_upcoming.length > 5 ? '…' : ''}`
                      : ' · inga blockeringar'}</>}
                </p>}
              </div>
              <div className="admin-user-badges">
                <span className={'badge ' + u.status}>{STATUS_LABEL[u.status] || u.status}</span>
                <span className={'badge ' + (u.account_activated ? 'approved' : 'pending')}>
                  {u.account_activated ? (u.email_verified ? 'E-post aktiverad' : 'SMS-verifierad') : 'Ej aktiverad'}
                </span>
                <span className={'badge ' + (u.profile_completion?.required_complete ? 'approved' : 'pending')}>
                  Profil {u.profile_completion?.percent ?? 0} %
                </span>
                {isWorker && u.id_card_blocked && <span className="badge disputed"> ID spärrat</span>}
              </div>
            </div>
            <div className="admin-actions">
              <button className="btn small" onClick={() => onOpenDetail?.(u)}>
                <Icon name="user" size={15} /> Visa detaljer
              </button>
              <button className="btn ghost small" onClick={() => setEditingId(editingId === u.id ? null : u.id)}>
                {editingId === u.id ? 'Stäng redigering' : 'Redigera'}
              </button>
              {u.status !== 'approved' && <button className="btn small" onClick={() => onStatus(u.id, 'approved')}>Godkänn</button>}
              {u.status === 'pending' && <button className="btn ghost small" onClick={() => requestCompletion(u)}>Begär komplettering</button>}
              {u.status !== 'rejected' && <button className="btn danger small" onClick={() => reject(u)}>Neka</button>}
              {isWorker && <button className="btn ghost small" onClick={() => toggleCalendar(u)}>
                <Icon name="calendar" size={15} /> {calendarFor === u.id ? 'Stäng kalender' : 'Kalender'}
              </button>}
              {isWorker && (u.id_card_blocked
                ? <button className="btn ghost small" onClick={() => onIdCardBlocked(u, false)}>Aktivera ID</button>
                : <button className="btn danger small" onClick={() => onIdCardBlocked(u, true)}>Spärra ID</button>)}
              <button className="btn danger small" onClick={() => { setDeletingUser(u); setDeleteConfirm(''); setDeleteError(''); }}>
                <Icon name="trash" size={15} /> Ta bort helt
              </button>
            </div>
            {isWorker && calendarFor === u.id && (
              <div className="admin-calendar-box">
                {adminCalendar
                  ? <>
                      <p className="muted small-text">
                        {adminCalendar.summary.available_days_next_30} lediga dagar kommande 30 dagar ·
                        {' '}{adminCalendar.summary.blocked_days_next_30} blockerade ·
                        {' '}bokade: {adminCalendar.summary.booked_upcoming.map(x => x.date).join(', ') || 'inga'}
                      </p>
                      <AvailabilityCalendar calendar={adminCalendar.calendar} compact />
                    </>
                  : <p className="muted">Hämtar kalender…</p>}
              </div>
            )}
            {editingId === u.id && (
              <AdminUserEditForm user={u} showToast={showToast} onCancel={() => setEditingId(null)}
                onSaved={(updated) => { setEditingId(null); onSaved(updated); }} />
            )}
          </article>
        ))}
      {deletingUser && (
        <div className="admin-modal-backdrop" role="presentation" onClick={() => !deleteBusy && setDeletingUser(null)}>
          <div className="card admin-delete-modal" role="dialog" aria-modal="true"
            aria-label={`Ta bort ${deletingUser.name} helt`} onClick={e => e.stopPropagation()}>
            <h4>Ta bort {deletingUser.name} helt?</h4>
            <p className="muted">
              Kontot tas bort permanent. Om personen har bokningar eller betalningar som måste sparas
              anonymiseras namn, e-post, telefon, adress och andra personuppgifter i stället.
              Detta går inte att ångra.
            </p>
            {deleteError && <div className="error" role="alert">{deleteError}</div>}
            <label>Skriv <strong>TA BORT</strong> för att bekräfta</label>
            <input value={deleteConfirm} onChange={e => setDeleteConfirm(e.target.value)}
              placeholder="TA BORT" autoComplete="off" />
            <div className="admin-actions">
              <button className="btn danger" disabled={deleteBusy || deleteConfirm.trim() !== 'TA BORT'}
                onClick={deleteUser}>{deleteBusy ? 'Tar bort…' : 'Ta bort helt'}</button>
              <button className="btn ghost" disabled={deleteBusy}
                onClick={() => setDeletingUser(null)}>Avbryt</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}


/* ================= Lösenord, AI-support, admin-detalj, audit =================
   Backend byggs parallellt: svar normaliseras defensivt (flera möjliga
   fältnamn) och några POST-vägar har 404-fallback till synonym endpoint. */

const asArray = (d, keys = []) => {
  if (Array.isArray(d)) return d;
  for (const k of keys) if (Array.isArray(d?.[k])) return d[k];
  return [];
};
const pickVal = (o, keys, fallback = undefined) => {
  for (const k of keys) if (o?.[k] !== undefined && o?.[k] !== null && o?.[k] !== '') return o[k];
  return fallback;
};
/* Exakt belopp: öre visas när de finns (reklamationssplit får ej avrundas bort). */
const krExact = (n) => {
  const v = Number(n || 0);
  return v.toLocaleString(locale(), {
    minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2,
  }) + ' kr';
};
const fmtDateTime = (d) => {
  if (!d) return '–';
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return String(d);
  return date.toLocaleString(locale(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};
const yesNo = (v) => (v ? 'Ja' : 'Nej');
/* Prova synonyma endpoints bara när den första saknas (404/405/501). */
async function apiTry(calls) {
  let lastErr = null;
  for (const call of calls) {
    try { return await call(); } catch (err) {
      lastErr = err;
      if (![404, 405, 501].includes(err.status)) throw err;
    }
  }
  throw lastErr;
}
async function copyToClipboard(text, showToast) {
  try {
    await navigator.clipboard.writeText(text);
    showToast?.('Kopierat');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); showToast?.('Kopierat'); }
    catch { showToast?.('Kunde inte kopiera – markera texten manuellt'); }
    ta.remove();
  }
}

function DetailRow({ label, children }) {
  if (children === undefined || children === null || children === '') return null;
  return (
    <div className="detail-row">
      <span className="detail-label">{label}</span>
      <span className="detail-value">{children}</span>
    </div>
  );
}
function DetailSection({ title, icon, children }) {
  return (
    <section className="card detail-section">
      <h3>{icon && <Icon name={icon} size={19} />} {title}</h3>
      {children}
    </section>
  );
}

/* ---------- byt lösenord (tvång efter tillfälligt lösenord + frivilligt) ---------- */
function ChangePasswordForm({ showToast, onDone = null, forced = false }) {
  const [form, setForm] = useState({ current: '', next: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault(); setError('');
    if (form.next.length < 6) { setError('Det nya lösenordet måste vara minst 6 tecken.'); return; }
    if (form.next !== form.confirm) { setError('Lösenorden matchar inte. Kontrollera och försök igen.'); return; }
    if (form.current && form.next === form.current) { setError('Det nya lösenordet måste skilja sig från det tillfälliga/nuvarande.'); return; }
    setBusy(true);
    try {
      const data = await api('/api/auth/change-password', {
        method: 'POST',
        body: { current_password: form.current, old_password: form.current, new_password: form.next, password: form.next },
      });
      // Servern roterar sessionen vid lösenordsbyte – spara nya token,
      // annars loggas man ut direkt av nästa 401.
      if (data.token) setToken(data.token, { session: data.user?.role === 'admin' });
      setForm({ current: '', next: '', confirm: '' });
      showToast?.('Lösenordet är bytt');
      onDone?.(data);
    } catch (err) { setError(err.message); }
    setBusy(false);
  };
  return (
    <form onSubmit={submit}>
      {error && <div className="error" role="alert">{error}</div>}
      <label>{forced ? 'Tillfälligt lösenord (det du loggade in med)' : 'Nuvarande lösenord'}</label>
      <input type="password" value={form.current} onChange={set('current')} required
        autoComplete="current-password" />
      <label>Nytt lösenord</label>
      <input type="password" value={form.next} onChange={set('next')} required minLength={6}
        autoComplete="new-password" placeholder="Minst 6 tecken" />
      <label>Upprepa nytt lösenord</label>
      <input type="password" value={form.confirm} onChange={set('confirm')} required minLength={6}
        autoComplete="new-password" />
      <button className="btn block" style={{ marginTop: 18 }} disabled={busy}>
        <Icon name="key" size={18} /> {busy ? 'Byter…' : 'Byt lösenord'}
      </button>
    </form>
  );
}

function MustChangePassword({ user, setUser, showToast, onLogout }) {
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Byt lösenord">
      <div className="modal-card must-change-card">
        <h2><Icon name="shield" size={24} /> Byt lösenord</h2>
        <p className="muted" style={{ marginTop: 8 }}>
          Hej {user.name?.split(' ')[0]}! Du loggade in med ett tillfälligt lösenord.
          Välj ett eget lösenord för att fortsätta – det tillfälliga slutar gälla direkt.
        </p>
        <ChangePasswordForm forced showToast={showToast}
          onDone={(data) => setUser(data?.user || { ...user, must_change_password: false })} />
        <button type="button" className="btn ghost block" style={{ marginTop: 12 }} onClick={onLogout}>
          <Icon name="logout" size={18} /> Logga ut i stället
        </button>
      </div>
    </div>
  );
}

/* ---------- glömt lösenord: e-postkod ---------- */
function ForgotPassword({ initialEmail = '', onBack, showToast }) {
  const [step, setStep] = useState('email'); // email | code | done
  const [email, setEmail] = useState(initialEmail || '');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);

  const sendCode = async (e) => {
    e.preventDefault(); setError(''); setInfo(''); setBusy(true);
    try {
      const data = await api('/api/auth/forgot-password', { method: 'POST', body: { email: email.trim(), identifier: email.trim() } });
      setInfo(data?.message || 'Om e-postadressen har ett konto har vi skickat en kod dit. Koden gäller en begränsad tid.');
      setStep('code');
    } catch (err) { setError(err.message); }
    setBusy(false);
  };
  const reset = async (e) => {
    e.preventDefault(); setError('');
    if (password.length < 6) { setError('Det nya lösenordet måste vara minst 6 tecken.'); return; }
    if (password !== confirm) { setError('Lösenorden matchar inte. Kontrollera och försök igen.'); return; }
    setBusy(true);
    try {
      await api('/api/auth/reset-password', {
        method: 'POST',
        body: { email: email.trim(), identifier: email.trim(), code: code.trim(), token: code.trim(), new_password: password, password },
      });
      setStep('done');
      showToast?.('Lösenordet är återställt – logga in med det nya');
    } catch (err) { setError(err.message); }
    setBusy(false);
  };

  return (
    <div className="card form-card">
      <PageHeader title="Glömt lösenord?" onBack={onBack} />
      {error && <div className="error" role="alert">{error}</div>}
      {info && step !== 'done' && <div className="success" role="status">{info}</div>}
      {step === 'email' && (
        <form onSubmit={sendCode}>
          <p className="muted">Ange e-postadressen för ditt konto så skickar vi en återställningskod dit.</p>
          <label>E-post</label>
          <input type="email" value={email} onChange={e => setEmail(e.target.value)} required
            autoComplete="email" placeholder="namn@exempel.se" />
          <button className="btn block" style={{ marginTop: 18 }} disabled={busy}>
            <Icon name="mail" size={18} /> {busy ? 'Skickar…' : 'Skicka kod via e-post'}
          </button>
        </form>
      )}
      {step === 'code' && (
        <form onSubmit={reset}>
          <p className="muted">Ange koden från e-postmeddelandet till <strong>{email}</strong> och välj ett nytt lösenord.</p>
          <label>Kod från e-post</label>
          <input value={code} onChange={e => setCode(e.target.value)} required inputMode="numeric"
            autoComplete="one-time-code" placeholder="6-siffrig kod" className="code-input" />
          <label>Nytt lösenord</label>
          <input type="password" value={password} onChange={e => setPassword(e.target.value)} required
            minLength={6} autoComplete="new-password" placeholder="Minst 6 tecken" />
          <label>Upprepa nytt lösenord</label>
          <input type="password" value={confirm} onChange={e => setConfirm(e.target.value)} required
            minLength={6} autoComplete="new-password" />
          <button className="btn block" style={{ marginTop: 18 }} disabled={busy}>
            <Icon name="key" size={18} /> {busy ? 'Återställer…' : 'Återställ lösenord'}
          </button>
          <button type="button" className="btn ghost block" style={{ marginTop: 10 }} disabled={busy}
            onClick={() => { setStep('email'); setCode(''); }}>
            Fick du ingen kod? Skicka igen
          </button>
        </form>
      )}
      {step === 'done' && (
        <>
          <div className="success" role="status">Klart! Ditt lösenord är återställt.</div>
          <button type="button" className="btn block" onClick={onBack}>
            <Icon name="login" size={18} /> Logga in med nytt lösenord
          </button>
        </>
      )}
    </div>
  );
}

/* ---------- support: AI-assistent + mina ärenden ---------- */
const TICKET_STATUS_LABEL = {
  open: 'Öppet', pending: 'Väntar', in_progress: 'Pågår', waiting_user: 'Besvarat – väntar på användaren',
  waiting_customer: 'Väntar på dig', waiting_admin: 'Väntar på admin',
  resolved: 'Löst', closed: 'Stängt',
};
const ticketStatusLabel = (s) => TICKET_STATUS_LABEL[s] || s || 'Öppet';
const ticketMessages = (t) => asArray(t, ['messages', 'replies', 'thread']);
const msgText = (m) => pickVal(m, ['body', 'message', 'text', 'content'], '');
const msgFromAdmin = (m) => Boolean(m?.is_admin) || ['admin', 'support', 'agent'].includes(m?.sender_role || m?.author_role || m?.role);

function TicketThread({ ticket, onReply, replyBusy }) {
  const [draft, setDraft] = useState('');
  const messages = ticketMessages(ticket);
  const closed = ['resolved', 'closed'].includes(ticket.status);
  return (
    <div className="ticket-thread">
      {messages.length === 0 && ticket.message && (
        <div className="chat-bubble"><p>{ticket.message}</p></div>
      )}
      <div className="chat-messages ticket-messages">
        {messages.map((m, i) => (
          <div key={m.id ?? i} className={'chat-bubble' + (msgFromAdmin(m) ? ' from-admin' : ' mine')}>
            <small className="muted">
              {m.sender_name || m.author_name || (msgFromAdmin(m) ? 'Dclean support' : 'Du')}
              {m.created_at ? ` · ${fmtDateTime(m.created_at)}` : ''}
            </small>
            <p>{msgText(m)}</p>
          </div>
        ))}
      </div>
      {!closed && onReply && (
        <form className="chat-compose" onSubmit={async (e) => {
          e.preventDefault();
          if (!draft.trim()) return;
          await onReply(ticket, draft.trim());
          setDraft('');
        }}>
          <input value={draft} onChange={e => setDraft(e.target.value)}
            placeholder="Skriv ett svar…" aria-label="Skriv ett svar" />
          <button className="btn chat-send" disabled={replyBusy || !draft.trim()}>Skicka</button>
        </form>
      )}
      {closed && <p className="muted small-text">Ärendet är {ticketStatusLabel(ticket.status).toLowerCase()}. Skapa ett nytt ärende via AI-assistenten om du behöver mer hjälp.</p>}
    </div>
  );
}

function SupportAssistantPage({ user, showToast, onBack }) {
  const [tab, setTab] = useState('assistant'); // assistant | tickets
  const [messages, setMessages] = useState([{
    role: 'assistant',
    text: `Hej ${user?.name?.split(' ')[0] || ''}! Jag är Dcleans AI-assistent. Fråga mig om bokningar, betalning, reklamation eller ditt konto – kan jag inte hjälpa skapar jag ett ärende till en människa.`,
  }]);
  const [draft, setDraft] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [canEscalate, setCanEscalate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tickets, setTickets] = useState(null);
  const [openTicketId, setOpenTicketId] = useState(null);
  const [replyBusy, setReplyBusy] = useState(false);
  const context = { role: user?.role, page: 'support', lang: getLang() };

  const loadTickets = () => api('/api/support/tickets')
    .then(d => setTickets(adminRows(asArray(d, ['tickets', 'items']))))
    .catch(err => { setTickets([]); showToast?.(err.message); });
  useEffect(() => { if (tab === 'tickets' && tickets === null) loadTickets(); }, [tab]); // eslint-disable-line

  const ask = async (text) => {
    const message = String(text || '').trim();
    if (!message || busy) return;
    setMessages(prev => [...prev, { role: 'user', text: message }]);
    setDraft(''); setSuggestions([]); setBusy(true);
    try {
      const data = await api('/api/support/assistant', { method: 'POST', body: { message, context } });
      const answer = pickVal(data, ['answer', 'reply', 'message', 'text'],
        'Jag kunde inte svara på det just nu. Vill du att jag skapar ett supportärende?');
      setMessages(prev => [...prev, { role: 'assistant', text: answer }]);
      setSuggestions(asArray(data, ['suggestions', 'quick_replies']));
      setCanEscalate(Boolean(data?.can_escalate ?? data?.canEscalate));
    } catch (err) {
      setMessages(prev => [...prev, {
        role: 'assistant',
        text: 'Assistenten är inte tillgänglig just nu. Du kan ändå skapa ett supportärende så hjälper en människa dig.',
      }]);
      setCanEscalate(true);
      showToast?.(err.message);
    }
    setBusy(false);
  };

  const escalate = async () => {
    if (busy) return;
    setBusy(true);
    const lastUser = [...messages].reverse().find(m => m.role === 'user')?.text || '';
    const transcript = messages.map(m => `${m.role === 'user' ? 'Användare' : 'AI-assistent'}: ${m.text}`).join('\n');
    const body = {
      escalate: true, message: lastUser || 'Behöver hjälp av support',
      subject: lastUser ? lastUser.slice(0, 90) : 'Supportärende från AI-assistenten',
      context, conversation: transcript,
    };
    try {
      const data = await apiTry([
        () => api('/api/support/assistant', { method: 'POST', body }),
        () => api('/api/support/tickets', { method: 'POST', body }),
      ]);
      const ticket = data?.ticket || data;
      showToast?.(ticket?.id ? `Supportärende #${ticket.id} skapat – vi svarar här i appen` : 'Supportärende skapat – vi svarar här i appen');
      setMessages(prev => [...prev, {
        role: 'assistant',
        text: ticket?.id
          ? `Klart! Supportärende #${ticket.id} är skapat. Du hittar det under Mina ärenden och får notis när vi svarar.`
          : 'Klart! Supportärendet är skapat. Du hittar det under Mina ärenden och får notis när vi svarar.',
      }]);
      setCanEscalate(false);
      setTickets(null);
    } catch (err) { showToast?.(err.message); }
    setBusy(false);
  };

  const replyTicket = async (ticket, message) => {
    setReplyBusy(true);
    try {
      await apiTry([
        () => api(`/api/support/tickets/${ticket.id}/messages`, { method: 'POST', body: { message } }),
        () => api(`/api/support/tickets/${ticket.id}/reply`, { method: 'POST', body: { message } }),
      ]);
      showToast?.('Svar skickat');
      await loadTickets();
    } catch (err) { showToast?.(err.message); }
    setReplyBusy(false);
  };

  const askedSomething = messages.some(m => m.role === 'user');
  return (
    <div className="app-page">
      <PageHeader title="AI-assistent & hjälp" subtitle="Fråga direkt eller skapa ett supportärende." onBack={onBack} />
      <div className="segmented support-tabs" role="tablist" aria-label="Support">
        <button type="button" role="tab" aria-selected={tab === 'assistant'}
          className={tab === 'assistant' ? 'active' : ''} onClick={() => setTab('assistant')}>
          <Icon name="sparkles" size={17} /> AI-assistent
        </button>
        <button type="button" role="tab" aria-selected={tab === 'tickets'}
          className={tab === 'tickets' ? 'active' : ''} onClick={() => setTab('tickets')}>
          <Icon name="message" size={17} /> Mina ärenden
        </button>
      </div>

      {tab === 'assistant' && (
        <div className="card support-card">
          <div className="chat-messages support-messages" aria-live="polite">
            {messages.map((m, i) => (
              <div key={i} className={'chat-bubble' + (m.role === 'user' ? ' mine' : ' from-admin')}>
                <small className="muted">{m.role === 'user' ? 'Du' : 'Dclean AI-assistent'}</small>
                <p>{m.text}</p>
              </div>
            ))}
            {busy && <div className="chat-bubble from-admin"><p className="muted">Assistenten skriver…</p></div>}
          </div>
          {suggestions.length > 0 && (
            <div className="quick-messages" aria-label="Förslag">
              {suggestions.map((s, i) => {
                const label = typeof s === 'string' ? s : (s.label || s.text || s.message || '');
                if (!label) return null;
                return <button key={i} type="button" disabled={busy} onClick={() => ask(label)}>{label}</button>;
              })}
            </div>
          )}
          <form className="chat-compose" onSubmit={(e) => { e.preventDefault(); ask(draft); }}>
            <input value={draft} onChange={e => setDraft(e.target.value)}
              placeholder="Skriv din fråga…" aria-label="Skriv din fråga" />
            <button className="btn chat-send" disabled={busy || !draft.trim()}>
              <Icon name="arrowUp" size={17} /> Fråga
            </button>
          </form>
          {askedSomething && (
            <button type="button" disabled={busy} onClick={escalate}
              className={'btn block support-escalate' + (canEscalate ? '' : ' soft')}>
              <Icon name="users" size={18} />
              {canEscalate ? 'Skapa supportärende till en människa' : 'Behöver du mänsklig hjälp? Skapa ärende'}
            </button>
          )}
          <p className="muted small-text" style={{ marginTop: 10 }}>
            Vid akut fara ring alltid 112. Dela aldrig lösenord eller BankID-koder i chatten.
          </p>
        </div>
      )}

      {tab === 'tickets' && (
        tickets === null
          ? <p className="muted">Hämtar dina ärenden…</p>
          : tickets.length === 0
            ? <Empty icon="message" title="Inga supportärenden ännu"
                text="Fråga AI-assistenten först – kan den inte hjälpa skapar du ett ärende där med ett tryck." />
            : <div className="ticket-list">
                {tickets.map(t => (
                  <article className="card ticket-card" key={t.id}>
                    <button type="button" className="ticket-head"
                      onClick={() => setOpenTicketId(openTicketId === t.id ? null : t.id)}
                      aria-expanded={openTicketId === t.id}>
                      <span className="ticket-head-text">
                        <strong>#{t.id} {t.subject || t.title || 'Supportärende'}</strong>
                        <small className="muted">{fmtDateTime(t.updated_at || t.created_at)}</small>
                      </span>
                      <span className={'badge ' + (['resolved', 'closed'].includes(t.status) ? 'approved' : 'pending')}>
                        {ticketStatusLabel(t.status)}
                      </span>
                      <Icon name="chevronRight" size={19} />
                    </button>
                    {openTicketId === t.id && (
                      <TicketThread ticket={t} onReply={replyTicket} replyBusy={replyBusy} />
                    )}
                  </article>
                ))}
              </div>
      )}
    </div>
  );
}

/* ---------- admin: supportkö ---------- */
function AdminSupportQueue({ showToast }) {
  const [tickets, setTickets] = useState(null);
  const [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState(null);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => api('/api/admin/support/tickets')
    .then(d => setTickets(adminRows(asArray(d, ['tickets', 'items']))))
    .catch(err => { setTickets([]); showToast?.(err.message); });
  useEffect(() => { load(); }, []); // eslint-disable-line

  const openTicket = async (t) => {
    setSelected(t); setReply('');
    try {
      const d = await api(`/api/admin/support/tickets/${t.id}`);
      setSelected(d?.ticket || d || t);
    } catch { /* listobjektet räcker om detalj-endpoint saknas */ }
    window.scrollTo({ top: 0 });
  };
  const sendReply = async (e) => {
    e.preventDefault();
    if (!reply.trim() || busy) return;
    setBusy(true);
    try {
      await apiTry([
        () => api(`/api/admin/support/tickets/${selected.id}/reply`, { method: 'POST', body: { message: reply.trim() } }),
        () => api(`/api/admin/support/tickets/${selected.id}/messages`, { method: 'POST', body: { message: reply.trim() } }),
      ]);
      showToast?.('Svar skickat till användaren');
      setReply('');
      await load();
      const fresh = await api(`/api/admin/support/tickets/${selected.id}`).catch(() => null);
      if (fresh) setSelected(fresh.ticket || fresh);
    } catch (err) { showToast?.(err.message); }
    setBusy(false);
  };
  const setStatus = async (status) => {
    setBusy(true);
    try {
      await apiTry([
        () => api(`/api/admin/support/tickets/${selected.id}/status`, { method: 'PUT', body: { status } }),
        () => api(`/api/admin/support/tickets/${selected.id}/status`, { method: 'PATCH', body: { status } }),
        () => api(`/api/admin/support/tickets/${selected.id}`, { method: 'PUT', body: { status } }),
      ]);
      setSelected(s => ({ ...s, status }));
      showToast?.(`Ärendet markerat: ${ticketStatusLabel(status)}`);
      load();
    } catch (err) { showToast?.(err.message); }
    setBusy(false);
  };

  if (selected) {
    return (
      <div className="app-page">
        <PageHeader title={`Supportärende #${selected.id}`}
          subtitle={selected.subject || selected.title || ''}
          onBack={() => setSelected(null)} />
        <div className="card">
          <p className="muted">
            {selected.user?.name || selected.user_name || selected.customer_name || selected.worker_name || 'Användare'}
            {(selected.user?.role || selected.user_role || selected.role) ? ` (${selected.user?.role || selected.user_role || selected.role})` : ''}
            {(selected.user?.email || selected.user_email) ? ` · ${selected.user?.email || selected.user_email}` : ''}
            {selected.booking_id ? ` · bokning #${selected.booking_id}` : ''}
            {' · '}{fmtDateTime(selected.created_at)}
          </p>
          <div className="admin-actions" role="group" aria-label="Ärendestatus">
            {['open', 'in_progress', 'waiting_user', 'resolved', 'closed'].map(s => (
              <button key={s} type="button" disabled={busy || selected.status === s}
                className={'btn small' + (selected.status === s ? '' : ' ghost')}
                onClick={() => setStatus(s)}>{ticketStatusLabel(s)}</button>
            ))}
          </div>
          <TicketThread ticket={selected} />
          <form onSubmit={sendReply} style={{ marginTop: 14 }}>
            <label>Svara användaren</label>
            <textarea rows="3" value={reply} onChange={e => setReply(e.target.value)}
              placeholder="Skriv svaret som användaren ser i appen…" />
            <button className="btn block" style={{ marginTop: 12 }} disabled={busy || !reply.trim()}>
              <Icon name="message" size={18} /> {busy ? 'Skickar…' : 'Skicka svar'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const visible = (tickets || []).filter(t => filter === 'all'
    || (filter === 'active' ? !['resolved', 'closed'].includes(t.status) : t.status === filter));
  return (
    <>
      <div className="admin-list-head">
        <div>
          <h3>Supportkö{tickets ? ` (${tickets.length})` : ''}</h3>
          <p className="muted">Ärenden som eskalerats från AI-assistenten. Tryck på ett ärende för att svara.</p>
        </div>
        <button type="button" className="btn ghost small" onClick={load}>
          <Icon name="refresh" size={15} /> Uppdatera
        </button>
      </div>
      <div className="tabs" role="tablist" aria-label="Filtrera ärenden">
        {[['all', 'Alla'], ['active', 'Aktiva'], ['open', 'Öppna'], ['in_progress', 'Pågår'],
          ['waiting_user', 'Besvarade'], ['resolved', 'Lösta'], ['closed', 'Stängda']].map(([id, label]) => (
          <button key={id} type="button" className={filter === id ? 'active' : ''}
            onClick={() => setFilter(id)}>{label}</button>
        ))}
      </div>
      {tickets === null
        ? <p className="muted">Hämtar supportärenden…</p>
        : visible.length === 0
          ? <Empty icon="message" title="Inga ärenden här" text="Nya eskaleringar från AI-assistenten dyker upp i kön direkt." />
          : <div className="ticket-list">
              {visible.map(t => (
                <button type="button" className="card ticket-card ticket-row" key={t.id} onClick={() => openTicket(t)}>
                  <span className="ticket-head-text">
                    <strong>#{t.id} {t.subject || t.title || 'Supportärende'}</strong>
                    <small className="muted">
                      {t.user?.name || t.user_name || t.customer_name || t.worker_name || 'Användare'}
                      {(t.user?.role || t.user_role || t.role) ? ` · ${t.user?.role || t.user_role || t.role}` : ''}
                      {' · '}{fmtDateTime(t.updated_at || t.created_at)}
                    </small>
                    {(t.last_message || t.message || t.messages?.[t.messages.length - 1]?.body) && (
                      <small className="ticket-preview">{t.last_message || t.message || t.messages[t.messages.length - 1].body}</small>
                    )}
                  </span>
                  <span className={'badge ' + (['resolved', 'closed'].includes(t.status) ? 'approved' : 'pending')}>
                    {ticketStatusLabel(t.status)}
                  </span>
                  <Icon name="chevronRight" size={19} />
                </button>
              ))}
            </div>}
    </>
  );
}

/* ---------- admin: auditlogg ---------- */
function AdminAuditLog({ showToast }) {
  const [entries, setEntries] = useState(null);
  const [q, setQ] = useState('');
  const load = () => api('/api/admin/audit-log')
    .then(d => setEntries(adminRows(asArray(d, ['entries', 'logs', 'items', 'audit_log']))))
    .catch(err => { setEntries([]); showToast?.(err.message); });
  useEffect(() => { load(); }, []); // eslint-disable-line
  const needle = q.trim().toLowerCase();
  const visible = (entries || []).filter(e => !needle
    || JSON.stringify(e).toLowerCase().includes(needle));
  const detailText = (e) => {
    const d = pickVal(e, ['details', 'detail', 'description', 'message', 'note', 'metadata', 'meta', 'changes']);
    if (!d) return '';
    if (typeof d === 'string') return d;
    try { return JSON.stringify(d); } catch { return ''; }
  };
  return (
    <>
      <div className="admin-list-head">
        <div>
          <h3>Auditlogg{entries ? ` (${entries.length})` : ''}</h3>
          <p className="muted">Vem gjorde vad och när: lösenordsåtgärder, blockeringar, beslut och ändringar.</p>
        </div>
        <button type="button" className="btn ghost small" onClick={load}>
          <Icon name="refresh" size={15} /> Uppdatera
        </button>
      </div>
      <label htmlFor="audit-search">Sök i loggen</label>
      <input id="audit-search" type="search" value={q} onChange={e => setQ(e.target.value)}
        placeholder="Åtgärd, person, användar-ID…" style={{ maxWidth: 480 }} />
      {entries === null
        ? <p className="muted" style={{ marginTop: 14 }}>Hämtar auditlogg…</p>
        : visible.length === 0
          ? <div style={{ marginTop: 14 }}><Empty icon="file" title="Inga loggposter" text="Adminåtgärder loggas här automatiskt." /></div>
          : <div className="audit-list">
              {visible.map((e, i) => (
                <article className="card audit-row" key={e.id ?? i}>
                  <div className="audit-main">
                    <strong>{pickVal(e, ['action_label', 'action', 'event', 'type'], 'Åtgärd')}</strong>
                    <span className="muted">
                      {pickVal(e, ['actor_name', 'admin_name', 'actor', 'admin', 'user_name'], 'Admin')}
                      {e.actor_id ? ` (#${e.actor_id})` : ''}
                      {(e.target_name || e.target_user_name) ? ` → ${e.target_name || e.target_user_name}` : ''}
                      {(e.target_id || e.target_user_id) ? ` (#${e.target_id || e.target_user_id})` : ''}
                      {e.target_type ? ` · ${e.target_type}` : ''}
                    </span>
                    {detailText(e) && <span className="audit-detail">{detailText(e)}</span>}
                  </div>
                  <span className="muted audit-time">
                    {fmtDateTime(e.created_at || e.timestamp || e.at)}
                    {e.ip_address || e.ip ? <><br />{e.ip_address || e.ip}</> : null}
                  </span>
                </article>
              ))}
            </div>}
    </>
  );
}

/* ---------- admin: användardetalj (egen sida) ---------- */
const SENSITIVE_KEY = /password|passwd|hash|token|secret|personnummer|personal_number|ssn|bank_account|account_number|clearing|iban|otp|code_hash|reset|activation_code/i;
const SHOWN_USER_KEYS = new Set([
  'id', 'name', 'email', 'phone', 'role', 'status', 'worker_code', 'dclean_id', 'customer_code',
  'public_id', 'code', 'username', 'photo_url', 'address', 'postal_code', 'city', 'area', 'bio',
  'headline', 'experience_years', 'languages', 'skills', 'hourly_rate', 'suggested_rate',
  'supplies_mode', 'supplies_fee', 'supplies_note', 'available', 'rating_avg', 'rating_count',
  'account_activated', 'email_verified', 'phone_verified', 'bankid_verified', 'identity_linked',
  'profile_completion', 'admin_note', 'created_at', 'updated_at', 'last_login_at', 'last_login',
  'blocked', 'is_blocked', 'blocked_at', 'block_reason', 'must_change_password',
  'password_changed_at', 'id_card_blocked', 'documents', 'bookings', 'earnings', 'reviews',
  'bank_masked', 'worker_bank_masked', 'swish_masked', 'worker_swish_masked', 'has_bank',
  'has_swish', 'bank_holder', 'needs_completion', 'resubmitted_at', 'completion_message',
]);

function AdminUserDetail({ userId, fallbackUser = null, onBack, showToast, onChanged }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyAction, setBusyAction] = useState('');
  const [tempPassword, setTempPassword] = useState(''); // visas en gång, sparas aldrig
  const [contact, setContact] = useState({ email: '', phone: '' });

  const load = async () => {
    setLoading(true); setError('');
    try {
      const d = await api(`/api/admin/users/${userId}/detail`);
      setData(d);
      const u = d?.user || d;
      setContact({ email: u?.email || '', phone: u?.phone || '' });
    } catch (err) {
      setError(err.message);
      if (fallbackUser) {
        setData({ user: fallbackUser });
        setContact({ email: fallbackUser.email || '', phone: fallbackUser.phone || '' });
      }
    }
    setLoading(false);
  };
  useEffect(() => { load(); }, [userId]); // eslint-disable-line
  useEffect(() => () => setTempPassword(''), []);

  const u = data?.user || data || fallbackUser || {};
  const bookings = asArray(data, ['bookings']) .length ? asArray(data, ['bookings']) : asArray(u, ['bookings']);
  const documents = asArray(data, ['documents', 'docs']).length
    ? asArray(data, ['documents', 'docs']) : asArray(u, ['documents', 'docs']);
  const reviews = asArray(data, ['reviews']).length ? asArray(data, ['reviews']) : asArray(u, ['reviews']);
  const earningsRaw = pickVal(data, ['earnings', 'income'], pickVal(u, ['earnings', 'income'], {}));
  const earnings = earningsRaw && typeof earningsRaw === 'object' && !Array.isArray(earningsRaw) ? earningsRaw : {};
  const payments = asArray(data, ['payments', 'payouts']).length
    ? asArray(data, ['payments', 'payouts'])
    : Array.isArray(earningsRaw) ? earningsRaw
    : asArray(earnings, ['payments', 'payouts', 'bookings']);
  const stats = (data?.stats && typeof data.stats === 'object') ? data.stats : {};
  const isWorker = u.role === 'worker';
  const dcleanId = pickVal(u, ['worker_code', 'dclean_id', 'customer_code', 'public_id', 'code']);
  const isBlocked = Boolean(u.blocked || u.is_blocked || u.blocked_at || u.status === 'blocked');
  const extraEntries = Object.entries(u).filter(([k, v]) => !SHOWN_USER_KEYS.has(k)
    && !SENSITIVE_KEY.test(k) && v !== null && v !== undefined && v !== ''
    && typeof v !== 'object');

  const runAction = async (key, fn, successMsg) => {
    setBusyAction(key);
    try {
      const result = await fn();
      if (successMsg) showToast?.(typeof successMsg === 'function' ? successMsg(result) : successMsg);
      onChanged?.();
      await load();
      return result;
    } catch (err) { showToast?.(err.message); return null; }
    finally { setBusyAction(''); }
  };

  const sendReset = () => {
    if (!window.confirm(`Skicka återställning av lösenord till ${u.name} (${u.email || 'e-post saknas'})?`)) return;
    runAction('reset', () => apiTry([
      () => api(`/api/admin/users/${userId}/send-password-reset`, { method: 'POST', body: {} }),
      () => api(`/api/admin/users/${userId}/password-reset`, { method: 'POST', body: {} }),
      () => api(`/api/admin/users/${userId}/reset-password`, { method: 'POST', body: { send_email: true } }),
    ]), (d) => d?.message || `Återställningskod/länk skickad till ${u.email}`);
  };

  const makeTempPassword = async () => {
    if (!window.confirm(`Skapa ett tillfälligt lösenord för ${u.name}? Det gamla lösenordet slutar gälla och personen måste byta vid nästa inloggning.`)) return;
    setBusyAction('temp');
    try {
      const d = await apiTry([
        () => api(`/api/admin/users/${userId}/temporary-password`, { method: 'POST', body: {} }),
        () => api(`/api/admin/users/${userId}/temp-password`, { method: 'POST', body: {} }),
        () => api(`/api/admin/users/${userId}/reset-password`, { method: 'POST', body: { temporary: true } }),
      ]);
      const pw = pickVal(d, ['temporary_password', 'temp_password', 'password', 'new_password']);
      if (pw) {
        setTempPassword(String(pw));
        showToast?.('Tillfälligt lösenord skapat – visas bara en gång');
      } else {
        showToast?.(d?.message || 'Tillfälligt lösenord skapat och skickat till användaren');
      }
      onChanged?.();
      setData(d => (d?.user
        ? { ...d, user: { ...d.user, must_change_password: true } }
        : { ...d, must_change_password: true }));
    } catch (err) { showToast?.(err.message); }
    setBusyAction('');
  };

  const resendActivation = () => runAction('activation', () => apiTry([
    () => api(`/api/admin/users/${userId}/resend-activation`, { method: 'POST', body: {} }),
    () => api(`/api/admin/users/${userId}/resend-activation-code`, { method: 'POST', body: {} }),
  ]), (d) => d?.message || 'Ny aktiveringskod skickad');

  const toggleBlock = () => {
    if (isBlocked) {
      if (!window.confirm(`Avblockera ${u.name}? Personen kan logga in igen.`)) return;
      runAction('block', () => apiTry([
        () => api(`/api/admin/users/${userId}/unblock`, { method: 'POST', body: {} }),
        () => api(`/api/admin/users/${userId}/status`, {
          method: 'PUT', body: { status: u.status_before_block || 'approved', note: '' },
        }),
      ]), `${u.name} är avblockerad`);
    } else {
      const reason = window.prompt(`Varför blockeras ${u.name}? (syns i auditloggen)`, '');
      if (reason === null) return;
      runAction('block', () => apiTry([
        () => api(`/api/admin/users/${userId}/block`, { method: 'POST', body: { reason: reason.trim() } }),
        () => api(`/api/admin/users/${userId}/status`, {
          method: 'PUT', body: { status: 'blocked', note: reason.trim() },
        }),
      ]), `${u.name} är blockerad och kan inte logga in`);
    }
  };

  const saveContact = async (e) => {
    e.preventDefault();
    /* Befintlig PUT tar hela formuläret: skicka med övriga fält oförändrade
       så inget skrivs över när bara e-post/telefon ändras. */
    const body = {
      name: u.name || '', email: contact.email.trim(), phone: contact.phone.trim(),
      address: u.address || '', postal_code: u.postal_code || '', city: u.city || '',
      area: u.area || '', bio: u.bio || '', admin_note: u.admin_note || '',
      headline: u.headline || '', experience_years: Number(u.experience_years) || 0,
      languages: toList(u.languages).join(', '), skills: toList(u.skills).join(', '),
      hourly_rate: Number(u.hourly_rate) || 0,
      supplies_mode: u.supplies_mode || 'own',
      supplies_fee: Number(u.supplies_fee) || 0, supplies_note: u.supplies_note || '',
      available: Boolean(u.available),
    };
    await runAction('contact',
      () => api(`/api/admin/users/${userId}`, { method: 'PUT', body }),
      'E-post/telefon uppdaterat. Personen kan behöva aktivera kontot med ny kod.');
  };

  if (loading && !data) {
    return (
      <div className="app-page">
        <PageHeader title="Användardetaljer" onBack={onBack} />
        <p className="muted">Hämtar alla uppgifter…</p>
      </div>
    );
  }

  return (
    <div className="app-page admin-detail-page">
      <PageHeader title={u.name || 'Användardetaljer'}
        subtitle={`${isWorker ? 'Arbetare' : u.role === 'admin' ? 'Admin' : 'Kund'} · internt ID #${u.id ?? userId}`}
        onBack={onBack}
        action={<button type="button" className="btn ghost small" onClick={load} disabled={loading}>
          <Icon name="refresh" size={15} /> Uppdatera
        </button>} />
      {error && <div className="error" role="alert">{error} Visar grunduppgifter från listan.</div>}

      <div className="card detail-hero">
        <Avatar name={u.name} photoUrl={u.photo_url} size="lg" />
        <div className="detail-hero-text">
          <h3>{u.name}</h3>
          <p className="muted">{u.email}{u.phone ? ` · ${u.phone}` : ''}</p>
          <div className="chips" style={{ marginTop: 8 }}>
            <span className={'badge ' + (isBlocked ? 'rejected' : u.status)}>
              {isBlocked ? 'Blockerad' : (STATUS_LABEL[u.status] || u.status || '–')}
            </span>
            <span className={'badge ' + (u.account_activated ? 'approved' : 'pending')}>
              {u.account_activated ? 'Aktiverad' : 'Ej aktiverad'}
            </span>
            {u.bankid_verified && <span className="badge approved">BankID-verifierad</span>}
            {u.must_change_password && <span className="badge pending">Måste byta lösenord</span>}
            {isWorker && u.id_card_blocked && <span className="badge disputed">ID-kort spärrat</span>}
          </div>
        </div>
        <div className="detail-ids">
          <div><span>Internt ID</span><strong>#{u.id ?? userId}</strong></div>
          <div><span>Dclean-ID</span><strong className="worker-code">{dcleanId || '–'}</strong></div>
          {u.username && <div><span>Användarnamn</span><strong>{u.username}</strong></div>}
        </div>
      </div>

      <DetailSection title="Alla uppgifter" icon="user">
        <div className="detail-grid">
          <DetailRow label="Namn">{u.name}</DetailRow>
          <DetailRow label="Roll">{isWorker ? 'Arbetare' : u.role === 'admin' ? 'Admin' : 'Kund'}</DetailRow>
          <DetailRow label="E-post">{u.email}</DetailRow>
          <DetailRow label="Mobilnummer">{u.phone}</DetailRow>
          <DetailRow label="Adress">{[u.address, u.postal_code, u.city].filter(Boolean).join(', ')}</DetailRow>
          <DetailRow label="Område">{u.area}</DetailRow>
          <DetailRow label="Rubrik">{u.headline}</DetailRow>
          <DetailRow label="Beskrivning">{u.bio}</DetailRow>
          {isWorker && <>
            <DetailRow label="Timpris">{u.hourly_rate ? `${kr(u.hourly_rate)}/tim` : ''}</DetailRow>
            <DetailRow label="Erfarenhet">{u.experience_years != null && u.experience_years !== '' ? `${u.experience_years} år` : ''}</DetailRow>
            <DetailRow label="Språk">{toList(u.languages).join(', ')}</DetailRow>
            <DetailRow label="Färdigheter">{toList(u.skills).join(', ')}</DetailRow>
            <DetailRow label="Material">{suppliesChip(u)}</DetailRow>
            <DetailRow label="Tillgänglig">{yesNo(u.available)}</DetailRow>
            <DetailRow label="Betyg">{u.rating_count
              ? `${Number(u.rating_avg || 0).toFixed(1).replace('.', ',')} (${u.rating_count} recensioner)` : 'Ny arbetare'}</DetailRow>
          </>}
          <DetailRow label="Profil komplett">{u.profile_completion
            ? `${u.profile_completion.percent ?? 0} %${u.profile_completion.missing_labels?.length
              ? ` · saknas: ${u.profile_completion.missing_labels.join(', ')}` : ''}` : ''}</DetailRow>
          <DetailRow label="Konto aktiverat">{yesNo(u.account_activated)}</DetailRow>
          <DetailRow label="E-post verifierad">{yesNo(u.email_verified)}</DetailRow>
          <DetailRow label="SMS verifierad">{yesNo(u.phone_verified)}</DetailRow>
          <DetailRow label="BankID-verifierad">{yesNo(u.bankid_verified)}</DetailRow>
          <DetailRow label="Identitet kopplad">{u.identity_linked === undefined ? '' : yesNo(u.identity_linked)}</DetailRow>
          <DetailRow label="Bankkonto">{pickVal(u, ['bank_masked', 'worker_bank_masked'])
            || (u.has_bank ? 'Sparat (maskerat)' : '')}</DetailRow>
          <DetailRow label="Swish">{pickVal(u, ['swish_masked', 'worker_swish_masked'])
            || (u.has_swish ? 'Sparat (maskerat)' : '')}</DetailRow>
          <DetailRow label="Registrerad">{u.created_at ? fmtDateTime(u.created_at) : ''}</DetailRow>
          <DetailRow label="Senast uppdaterad">{u.updated_at ? fmtDateTime(u.updated_at) : ''}</DetailRow>
          <DetailRow label="Senaste inloggning">{(u.last_login_at || u.last_login) ? fmtDateTime(u.last_login_at || u.last_login) : ''}</DetailRow>
          <DetailRow label="Admin-notering">{u.admin_note}</DetailRow>
          {isBlocked && <DetailRow label="Blockerad">{`${u.blocked_at ? fmtDateTime(u.blocked_at) : 'Ja'}${u.block_reason ? ` · ${u.block_reason}` : ''}`}</DetailRow>}
          {extraEntries.map(([k, v]) => (
            <DetailRow key={k} label={k.replace(/_/g, ' ')}>
              {typeof v === 'boolean' ? yesNo(v) : String(v)}
            </DetailRow>
          ))}
        </div>
      </DetailSection>

      <DetailSection title="Lösenord & kontoåtgärder" icon="shield">
        <div className="info-box" style={{ marginTop: 0 }}>
          <Icon name="key" size={17} /> <strong>Lösenordet visas aldrig</strong> – inte ens för admin.
          Det lagras endast som en säker hash och kan inte läsas tillbaka.
          {u.password_changed_at ? ` Senast bytt ${fmtDateTime(u.password_changed_at)}.` : ''}
          {u.must_change_password ? ' Personen måste byta lösenord vid nästa inloggning.' : ''}
        </div>
        {tempPassword && (
          <div className="warn-box temp-password-box" role="alert">
            <strong>Tillfälligt lösenord – visas bara en gång:</strong>
            <div className="temp-password-row">
              <code>{tempPassword}</code>
              <button type="button" className="btn small" onClick={() => copyToClipboard(tempPassword, showToast)}>
                Kopiera
              </button>
              <button type="button" className="btn ghost small" onClick={() => setTempPassword('')}>
                Dölj nu
              </button>
            </div>
            <p className="small-text">
              Ge det till personen på ett säkert sätt. Vid nästa inloggning tvingas personen
              välja ett eget lösenord. Lämnar du sidan försvinner det härifrån.
            </p>
          </div>
        )}
        <div className="admin-actions detail-actions">
          <button type="button" className="btn" disabled={!!busyAction} onClick={sendReset}>
            <Icon name="mail" size={17} /> {busyAction === 'reset' ? 'Skickar…' : 'Skicka återställning av lösenord'}
          </button>
          <button type="button" className="btn soft" disabled={!!busyAction} onClick={makeTempPassword}>
            <Icon name="key" size={17} /> {busyAction === 'temp' ? 'Skapar…' : 'Skapa tillfälligt lösenord'}
          </button>
          <button type="button" className="btn ghost" disabled={!!busyAction} onClick={resendActivation}>
            <Icon name="refresh" size={17} /> {busyAction === 'activation' ? 'Skickar…' : 'Skicka aktiveringskod igen'}
          </button>
          <button type="button" disabled={!!busyAction} onClick={toggleBlock}
            className={'btn ' + (isBlocked ? '' : 'danger')}>
            <Icon name="shield" size={17} />
            {busyAction === 'block' ? 'Vänta…' : isBlocked ? 'Avblockera konto' : 'Blockera konto'}
          </button>
        </div>
        <form onSubmit={saveContact} className="detail-contact-form">
          <h4>Ändra e-post / mobilnummer</h4>
          <p className="muted small-text">
            Ändras e-post eller nummer måste personen aktivera kontot med en ny kod.
          </p>
          <div className="form-grid">
            <div><label>E-post</label>
              <input type="email" value={contact.email} required
                onChange={e => setContact(c => ({ ...c, email: e.target.value }))} /></div>
            <div><label>Mobilnummer</label>
              <input value={contact.phone} required inputMode="tel"
                onChange={e => setContact(c => ({ ...c, phone: e.target.value }))} /></div>
          </div>
          <button className="btn" style={{ marginTop: 14 }} disabled={!!busyAction}>
            {busyAction === 'contact' ? 'Sparar…' : 'Spara e-post / telefon'}
          </button>
        </form>
      </DetailSection>

      <DetailSection title={`Bokningar (${bookings.length})`} icon="calendar">
        {bookings.length === 0
          ? <p className="muted">Inga bokningar ännu.</p>
          : <div className="detail-booking-list">
              {bookings.map(b => (
                <div className="detail-booking" key={b.id}>
                  <span className="detail-booking-main">
                    <strong>#{b.id} {b.service_name || 'Städning'}</strong>
                    <small className="muted">
                      {fmtDate(b.date)} kl {b.time} · {b.hours} tim
                      {isWorker
                        ? (b.customer_name ? ` · Kund: ${b.customer_name}` : '')
                        : (b.worker_name ? ` · Städare: ${b.worker_name}` : ' · Ingen städare ännu')}
                      {b.city ? ` · ${b.city}` : ''}
                    </small>
                  </span>
                  <span className={'badge ' + b.status}>{STATUS_LABEL[b.status] || b.status}</span>
                  <strong>{krExact(b.price)}</strong>
                </div>
              ))}
            </div>}
      </DetailSection>

      <DetailSection title={`Dokument (${documents.length})`} icon="file">
        {documents.length === 0
          ? <p className="muted">Inga dokument uppladdade.</p>
          : documents.map(d => (
            <p key={d.id} className="detail-doc-row">
              <span>
                <strong>{d.original_name || d.filename || `Dokument ${d.id}`}</strong>
                <span className="muted"> ({d.doc_type || 'dokument'})
                  {d.created_at ? ` · ${fmtDateTime(d.created_at)}` : ''}
                  {d.status ? ` · ${d.status}` : ''}</span>
              </span>
              <button type="button" className="btn ghost small"
                onClick={() => downloadDocument(d).catch(err => showToast?.(err.message))}>
                Granska
              </button>
            </p>
          ))}
      </DetailSection>

      {isWorker && data?.visibility && (
        <DetailSection title="Synlighet & rankning" icon="star">
          <VisibilityExplain visibility={data.visibility} />
        </DetailSection>
      )}

      <DetailSection title={isWorker ? 'Intäkter & utbetalningar' : 'Betalningar'} icon="wallet">
        <div className="stats detail-stats">
          <div className="stat"><div className="num">{krExact(pickVal(earnings,
            ['total_earned', 'earnings_total', 'total', 'total_spent', 'spent_total'],
            pickVal(stats, ['total_earned', 'total_spent'], 0)))}</div>
            <div className="muted">{isWorker ? 'Totalt intjänat' : 'Totalt betalat'}</div></div>
          <div className="stat"><div className="num">{krExact(pickVal(earnings,
            ['balance_available', 'available_balance', 'balance'], 0))}</div>
            <div className="muted">Tillgängligt saldo</div></div>
          <div className="stat"><div className="num">{krExact(pickVal(earnings,
            ['balance_pending', 'pending_balance', 'balance_frozen_dispute', 'frozen'], 0))}</div>
            <div className="muted">Väntar / fryst</div></div>
          <div className="stat"><div className="num">{krExact(pickVal(earnings,
            ['total_paid_out', 'paid_out', 'payouts_total', 'refunded_total'], 0))}</div>
            <div className="muted">{isWorker ? 'Utbetalt totalt' : 'Återbetalt totalt'}</div></div>
          <div className="stat"><div className="num">{pickVal(stats,
            ['completed_bookings', 'completed_jobs'], bookings.filter(b => ['completed', 'reviewed'].includes(b.status)).length)}</div>
            <div className="muted">Slutförda bokningar</div></div>
          <div className="stat"><div className="num">{pickVal(stats,
            ['open_complaints', 'complaints'], 0)}</div>
            <div className="muted">Reklamationer</div></div>
        </div>
        {payments.length > 0 && (
          <div className="detail-booking-list">
            {payments.map((p, i) => (
              <div className="detail-booking" key={p.id ?? i}>
                <span className="detail-booking-main">
                  <strong>Bokning #{p.booking_id ?? p.id}</strong>
                  <small className="muted">{fmtDate(p.date || p.created_at)}
                    {p.commission_amount != null ? ` · serviceavgift ${krExact(p.commission_amount)}` : ''}
                    {p.worker_amount != null ? ` · till arbetaren ${krExact(p.worker_amount)}` : ''}</small>
                </span>
                <span className={'badge ' + (p.payout_status || p.status)}>
                  {paymentStatusLabel(p.payout_status || p.status)}
                </span>
                <strong>{krExact(p.amount ?? p.price)}</strong>
              </div>
            ))}
          </div>
        )}
      </DetailSection>

      {reviews.length > 0 && (
        <DetailSection title={`Recensioner (${reviews.length})`} icon="star">
          {reviews.map((r, i) => (
            <div key={r.id ?? i} className="review-card">
              <Stars value={r.stars} /> <span className="muted">{fmtDate(r.created_at)}</span>
              <p style={{ marginTop: 5 }}>{r.text}</p>
            </div>
          ))}
        </DetailSection>
      )}
    </div>
  );
}

const normalizeAdminLive = (d) => {
  const live = adminObject(d);
  return { ...live, counts: adminObject(live.counts), active: adminRows(live.active),
    sos_alerts: adminRows(live.sos_alerts), messages: adminRows(live.messages) };
};

function AdminPanel({ showToast, tab: tabProp, setTab: setTabProp, user: adminUser, settings, onLogout, testAccountsEnabled = false, onTestAccount }) {
  const [tabState, setTabState] = useState('planning');
  const tab = tabProp || tabState;
  const setTab = setTabProp || setTabState;
  const [stats, setStats] = useState(null);
  const [users, setUsers] = useState([]);
  const [applications, setApplications] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [payments, setPayments] = useState([]);
  const [reviews, setReviews] = useState([]);
  const [complaints, setComplaints] = useState([]);
  const [liveData, setLiveData] = useState(null);
  const [commission, setCommission] = useState(15);
  const [newService, setNewService] = useState({ name: '', description: '', pricePerHour: 349, icon: 'home' });
  const [services, setServices] = useState([]);
  const [detailUser, setDetailUser] = useState(null); // {id, fallback} – egen detaljsida
  const [loadError, setLoadError] = useState('');

  // Progressiv laddning: bara aktuell fliks data hämtas. Tidigare laddades
  // nio tunga endpoints vid varje flikbyte/fokus – mot synkron Postgres
  // (Supabase) + Render kallstart gav det timeout och felbannern direkt.
  // Problem-fliken (första vyn) hämtar bara problemcentret.
  const [waking, setWaking] = useState(false);
  const [loadingTab, setLoadingTab] = useState('');
  const loadedAtRef = useRef({});
  const hasDataRef = useRef({});
  const ADMIN_TTL_MS = 30000;
  const resourceLoaders = {
    stats: () => api('/api/admin/stats', { cacheMs: ADMIN_TTL_MS }).then(d => {
      const statsData = adminObject(d); setStats(statsData);
      if (statsData.commissionPct != null) setCommission(statsData.commissionPct);
    }),
    users: () => api('/api/admin/users', { cacheMs: ADMIN_TTL_MS }).then(d => setUsers(adminRows(d))),
    applications: () => api('/api/admin/applications', { cacheMs: ADMIN_TTL_MS })
      .then(d => setApplications(adminRows(d))),
    bookings: () => api('/api/bookings?limit=500', { cacheMs: ADMIN_TTL_MS })
      .then(d => setBookings(adminRows(d))),
    payments: () => api('/api/admin/payments', { cacheMs: ADMIN_TTL_MS }).then(d => setPayments(adminRows(d))),
    reviews: () => api('/api/admin/reviews', { cacheMs: ADMIN_TTL_MS }).then(d => setReviews(adminRows(d))),
    complaints: () => api('/api/admin/complaints', { cacheMs: ADMIN_TTL_MS })
      .then(d => setComplaints(adminRows(d))),
    services: () => api('/api/services', { cacheMs: 60000 }).then(d => setServices(adminRows(d))),
    live: () => api('/api/admin/live').then(d => setLiveData(normalizeAdminLive(d))),
  };
  const TAB_RESOURCES = {
    problems: [], planning: [], 'live-map': [], scheduling: [], payroll: [],
    support: [], audit: [], account: [],
    live: ['live'], bookings: ['bookings'], complaints: ['complaints'],
    payments: ['payments'], customers: ['users'], workers: ['users'],
    applications: ['applications'], reviews: ['reviews'],
    overview: ['stats'], settings: ['stats', 'services'],
  };
  const loadTab = useCallback(async (targetTab, { force = false } = {}) => {
    const resources = TAB_RESOURCES[targetTab] || [];
    const now = Date.now();
    const needed = resources.filter(r => force || !loadedAtRef.current[r]
      || now - loadedAtRef.current[r] >= ADMIN_TTL_MS);
    if (!needed.length) return;
    setLoadingTab(targetTab);
    const wakingTimer = setTimeout(() => setWaking(true), 4000);
    const results = await Promise.allSettled(needed.map(r => resourceLoaders[r]()));
    clearTimeout(wakingTimer); setWaking(false); setLoadingTab('');
    let firstError = null;
    results.forEach((res, i) => {
      if (res.status === 'fulfilled') {
        loadedAtRef.current[needed[i]] = Date.now(); hasDataRef.current[needed[i]] = true;
      } else if (!firstError) firstError = res.reason;
    });
    if (firstError) {
      const anyCached = needed.some(r => hasDataRef.current[r]);
      setLoadError(anyCached
        ? 'Kunde inte uppdatera just nu – visar senaste sparade data.'
        : (firstError.message || 'Kunde inte ladda admin-data.'));
    } else setLoadError('');
  }, []); // eslint-disable-line
  // load() används efter mutationer och av Försök igen: tvinga aktuell flik.
  const load = useCallback(() => loadTab(tab, { force: true }), [loadTab, tab]);
  useEffect(() => { setDetailUser(null); loadTab(tab); }, [tab, loadTab]);
  useEffect(() => {
    const onFocus = () => { if (!document.hidden) loadTab(tab); }; // bara om cache är gammal
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    window.addEventListener('dclean:refresh', onFocus);
    return () => { window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('dclean:refresh', onFocus); };
  }, [tab, loadTab]);
  useEffect(() => {
    if (tab !== 'live') return undefined;
    const t = setInterval(() => { if (!document.hidden) loadTab('live', { force: true }); }, 20000);
    return () => clearInterval(t);
  }, [tab, loadTab]);

  const setStatus = async (id, status, note = '') => {
    try {
      await api(`/api/admin/users/${id}/status`, { method: 'PUT', body: { status, note } });
      showToast(status === 'approved' ? 'Ansökan godkänd – personen har fått notis'
        : 'Ansökan avslagen med motivering – personen har fått notis');
      load();
    } catch (err) { showToast( err.message); }
  };
  const requestCompletion = async (id, items, message) => {
    try {
      await api(`/api/admin/users/${id}/request-completion`, { method: 'POST', body: { items, message } });
      showToast('Kompletteringsbegäran skickad – personen får notis och kan skicka in igen');
      load();
    } catch (err) { showToast( err.message); }
  };
  const setIdCardBlocked = async (u, block) => {
    let reason = '';
    if (block) {
      reason = window.prompt(`Varför spärras ID-kortet för ${u.name} (${u.worker_code || ''})?\nT.ex. skickade ersättare utan godkännande.`, '');
      if (reason === null) return;
      if (reason.trim().length < 5) { showToast('Skriv en anledning till spärren'); return; }
    }
    try {
      await api(`/api/admin/users/${u.id}/id-card/${block ? 'block' : 'unblock'}`,
        { method: 'POST', body: block ? { reason: reason.trim() } : {} });
      showToast(block ? `ID-kortet för ${u.name} är spärrat` : `ID-kortet för ${u.name} är aktivt igen`);
      load();
    } catch (err) { showToast( err.message); }
  };
  const markPaid = async (p, method) => {
    const bookingId = p.booking_id ?? p.id;
    try {
      const d = await api(`/api/admin/payouts/${bookingId}/pay`, { method: 'POST', body: { payout_method: method } });
      showToast(`Utbetalning för bokning #${bookingId} gjord via ${d.payout_method === 'test_swish' ? 'Swish' : 'bank'} (test)`);
      load();
    } catch (err) { showToast( err.message); }
  };
  const decideComplaint = async (c, resolution, refundPct, note) => {
    try {
      const d = await api(`/api/admin/complaints/${c.id}/decide`, {
        method: 'POST',
        body: { resolution,
          refund_pct: resolution === 'discount' ? Number(refundPct) : undefined,
          discount_pct: resolution === 'discount' ? Number(refundPct) : undefined, note },
      });
      showToast(resolution === 'discount'
        ? `Återbetalning beslutad: ${krExact(d.refund_amount)} tillbaka till kunden`
        : resolution === 'recleaning' ? 'Omstädning beslutad – jobbet görs om'
        : 'Full utbetalning beslutad');
      load();
    } catch (err) { showToast( err.message); }
  };
  const saveCommission = async () => {
    try {
      await api('/api/admin/settings', { method: 'PUT', body: { commissionPct: Number(commission) } });
      showToast('Serviceavgiften sparad: ' + commission + ' %'); load();
    } catch (e) { showToast( e.message); }
  };
  const addService = async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/services', { method: 'POST', body: newService });
      setNewService({ name: '', description: '', pricePerHour: 349, icon: 'home' });
      showToast('Tjänst tillagd'); load();
    } catch (err) { showToast( err.message); }
  };

  // Huvudvalen (Problem/Planering/Bokningar/Kunder/Arbetare/Konto) ligger
  // i bottenmenyn och toppmenyn. Flikraden visar bara undersidorna för
  // det valda huvudområdet, så admin inte blir en lång rörig lista.
  const allTabs = [
    ['problems', 'Problem', 'problems'],
    ['planning', 'Planering', 'planning'],
    ['live-map', 'Live-karta', 'planning'],
    ['live', `Live-uppdrag${liveData?.counts?.paused ? ` (${liveData.counts.paused} pausade)` : ''}`, 'planning'],
    ['scheduling', 'Erbjudanden & skip', 'planning'],
    ['bookings', loadedAtRef.current.bookings ? `Bokningar (${bookings.length})` : 'Bokningar', 'bookings'],
    ['complaints', `Reklamationer${complaints.filter(c => c.status === 'open').length ? ` (${complaints.filter(c => c.status === 'open').length})` : ''}`, 'bookings'],
    ['payments', 'Betalningar', 'bookings'],
    ['payroll', 'Lön den 27:e', 'bookings'],
    ['customers', loadedAtRef.current.users ? `Kunder (${users.filter(u => u.role === 'customer').length})` : 'Kunder', 'customers'],
    ['workers', loadedAtRef.current.users ? `Arbetare (${users.filter(u => u.role === 'worker').length})` : 'Arbetare', 'workers'],
    ['applications', `Ansökningar${applications.length ? ` (${applications.length})` : ''}`, 'workers'],
    ['reviews', 'Recensioner', 'workers'],
    ['account', 'Konto', 'account'],
    ['overview', 'Översikt', 'account'],
    ['support', 'Supportkö', 'account'],
    ['audit', 'Auditlogg', 'account'],
    ['settings', 'Inställningar & tjänster', 'account'],
  ];
  const adminArea = (allTabs.find(([id]) => id === tab) || [])[2] || 'problems';
  const tabs = allTabs.filter(([, , area]) => area === adminArea);

  const openDetail = (u) => { setDetailUser({ id: u.id, fallback: u }); window.scrollTo({ top: 0 }); };
  if (detailUser) {
    return (
      <AdminUserDetail userId={detailUser.id} fallbackUser={detailUser.fallback}
        showToast={showToast} onChanged={load}
        onBack={() => { setDetailUser(null); load(); window.scrollTo({ top: 0 }); }} />
    );
  }

  return (
    <>
      <h2 className="page-title">Admin</h2>
      <p className="muted">Problem · Planering · Bokningar · Kunder · Arbetare · Konto</p>
      {(waking || (loadingTab === tab && tab !== 'problems')) && !loadError && (
        <div className="card" role="status">{waking
          ? 'Servern vaknar – det kan ta upp till en minut första gången. Sidan laddas automatiskt…'
          : 'Laddar…'}</div>
      )}
      {loadError && (
        <div className="warn-box" role="alert">
          <strong>Kunde inte ladda admin-data.</strong> {loadError}{' '}
          <button type="button" className="btn small" onClick={load}>Försök igen</button>
        </div>
      )}
      {tab === 'problems' && testAccountsEnabled && onTestAccount && (
        <section className="card test-account-card" aria-label="Testa appen">
          <div>
            <h3>Testa hela appen</h3>
            <p className="muted">Ett tryck – inget lösenord. Boka som kund, byt till arbetare och acceptera uppdraget.</p>
          </div>
          <div className="test-account-actions">
            <button type="button" className="btn big-cta" onClick={() => onTestAccount('customer')}>Testa som kund</button>
            <button type="button" className="btn big-cta" onClick={() => onTestAccount('worker')}>Testa som arbetare</button>
          </div>
        </section>
      )}
      <div className="tabs">
        {tabs.map(([id, label]) => (
          <button key={id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      {tab === 'problems' && <AdminProblemCenter showToast={showToast} onOpenTab={setTab} />}
      {tab === 'planning' && <AdminPlanning showToast={showToast} reloadAll={load} />}
      {tab === 'live-map' && <AdminLiveMap showToast={showToast} />}

      {tab === 'overview' && (stats ? (
        <>
          <div className="stats">
            <button type="button" className="stat stat-link" onClick={() => setTab('customers')}><div className="num">{stats.customers ?? users.filter(u => u.role === 'customer').length}</div><div className="muted">Kunder – visa lista <Icon name="arrowRight" size={14} /></div></button>
            <button type="button" className="stat stat-link" onClick={() => setTab('workers')}><div className="num">{stats.workersTotal ?? users.filter(u => u.role === 'worker').length}</div><div className="muted">Arbetare ({stats.workers ?? 0} godkända) – visa lista <Icon name="arrowRight" size={14} /></div></button>
            <div className="stat"><div className="num">{stats.pendingWorkers ?? 0}</div><div className="muted">Arbetaransökningar att granska</div></div>
            <div className="stat"><div className="num">{stats.pendingCustomers ?? 0}</div><div className="muted">Kundansökningar att granska</div></div>
            <div className="stat"><div className="num">{stats.awaitingCompletion ?? 0}</div><div className="muted">Väntar på komplettering från personen</div></div>
            <div className="stat"><div className="num">{stats.resubmitted ?? 0}</div><div className="muted">Kompletterade – granska igen</div></div>
            <div className="stat"><div className="num">{stats.notActivated ?? stats.smsUnverified ?? 0}</div><div className="muted">Konton ej aktiverade (e-post/SMS)</div></div>
            <div className="stat"><div className="num">{stats.incompleteProfiles ?? 0}</div><div className="muted">Ofullständiga profiler (steg 2 ej klart)</div></div>
            <div className="stat"><div className="num">{stats.completeProfiles ?? 0}</div><div className="muted">Profiler 100 % kompletta</div></div>
            <div className="stat"><div className="num">{stats.bookings ?? '–'}</div><div className="muted">Bokningar totalt</div></div>
            <div className="stat"><div className="num">{stats.completedBookings ?? '–'}</div><div className="muted">Slutförda bokningar</div></div>
            <div className="stat"><div className="num">{kr(stats.revenue)}</div><div className="muted">Omsättning</div></div>
            <div className="stat"><div className="num">{kr(stats.commission)}</div><div className="muted">Serviceavgifter ({stats.commissionPct ?? commission} %)</div></div>
            <div className="stat highlight"><div className="num">{kr(stats.heldAmount)}</div><div className="muted">Hålls just nu (pågående jobb)</div></div>
            <div className="stat"><div className="num">{kr(stats.payoutsDue)}</div><div className="muted">Att betala ut till arbetare</div></div>
            <div className="stat"><div className="num">{stats.awaitingConfirmation ?? 0}</div><div className="muted">Automatisk utbetalning (48h)</div></div>
            <div className="stat"><div className="num">{stats.openComplaints ?? 0}</div><div className="muted">Öppna reklamationer ({kr(stats.frozenAmount)} fryst)</div></div>
            <div className="stat"><div className="num">{stats.contactWarnings ?? 0}</div><div className="muted">Stoppade kontaktförsök utanför plattformen</div></div>
            <div className="stat"><div className="num">{stats.blockedIdCards ?? 0}</div><div className="muted">Spärrade arbetar-ID</div></div>
            <div className="stat"><div className="num">{stats.identityChecks ?? 0}</div><div className="muted">ID-verifieringar vid dörren</div></div>
            <div className="stat"><div className="num">{stats.identityRejections ?? 0}</div><div className="muted">Nekade ID-verifieringar (fel person/kod)</div></div>
            <div className="stat"><div className="num"><Icon name="star" size={22} filled /> {Number(stats.avgRating || 0).toFixed(1).replace('.', ',')}</div><div className="muted">Snittbetyg</div></div>
            <div className="stat"><div className="num">{stats.activeRecurring ?? 0}</div><div className="muted">Aktiva återkommande bokningar ({stats.pausedRecurring ?? 0} pausade)</div></div>
            <div className="stat"><div className="num">{kr(stats.tipsTotal)}</div><div className="muted">Dricks till städare totalt</div></div>
            <div className="stat"><div className="num">{kr(stats.cancellationFees)}</div><div className="muted">Sena avbokningsavgifter ({stats.lateCancellations ?? 0} st)</div></div>
            <div className="stat"><div className="num"> {stats.suppliesWorkerBookings ?? 0}</div><div className="muted">Bokningar där städaren tar med eget material ({stats.suppliesCustomerBookings ?? 0} kundens) · tillägg totalt {kr(stats.suppliesFeesTotal)}</div></div>
          </div>
          {((stats.pendingWorkers ?? 0) + (stats.pendingCustomers ?? 0)) > 0 && (
            <div className="warn-box">
               <strong>{(stats.pendingWorkers ?? 0) + (stats.pendingCustomers ?? 0)} ansökan{((stats.pendingWorkers ?? 0) + (stats.pendingCustomers ?? 0)) === 1 ? '' : 'ar'} väntar på beslut.</strong>{' '}
              <a href="#" onClick={(e) => { e.preventDefault(); setTab('applications'); }}>Granska med AI-analys <Icon name="arrowRight" size={14} /></a>
            </div>
          )}
        </>
      ) : <p className="muted">Hämtar statistik…</p>)}

      {tab === 'applications' && (applications.length === 0
        ? <Empty icon="file" title="Inga väntande ansökningar" text="Nya arbetar- och kundansökningar dyker upp här med AI-analys." />
        : (
          <>
            <p className="muted">AI-analysen bedömer kompletthet och risk – beslutet är alltid ditt. Godkänn, begär komplettering med meddelande om vad som saknas, eller avslå med motivering. Personen får alltid notis.</p>
            {applications.map(app => (
              <ApplicationCard key={(app.user || app).id} app={app} onDecide={setStatus}
                onRequestCompletion={requestCompletion} onOpenDetail={openDetail} />
            ))}
          </>
        ))}

      {(tab === 'customers' || tab === 'workers') && (
        <AdminUserList role={tab === 'customers' ? 'customer' : 'worker'} users={users}
          onStatus={setStatus} onIdCardBlocked={setIdCardBlocked}
          onRequestCompletion={requestCompletion} showToast={showToast}
          onOpenDetail={openDetail}
          onSaved={() => load()} onChanged={() => load()} />
      )}

      {tab === 'live' && (
        <>
          <p className="muted">Följ pågående uppdrag live: på väg, på plats, pågår och pausade vid hinder. Svara arbetare/kunder direkt i uppdragets meddelandetråd. Uppdateras automatiskt.</p>
          <div className="stats">
            <div className="stat"><div className="num"> {liveData?.counts?.on_the_way ?? 0}</div><div className="muted">På väg</div></div>
            <div className="stat"><div className="num"> {liveData?.counts?.arrived ?? 0}</div><div className="muted">På plats (ID-kontroll)</div></div>
            <div className="stat"><div className="num"> {liveData?.counts?.in_progress ?? 0}</div><div className="muted">Städning pågår</div></div>
            <div className="stat highlight"><div className="num"> {liveData?.counts?.paused ?? 0}</div><div className="muted">Pausade – hinder på plats</div></div>
            <div className="stat"><div className="num"> {liveData?.counts?.unread_messages ?? 0}</div><div className="muted">Olästa meddelanden</div></div>
          </div>
          {(liveData?.sos_alerts || []).length > 0 && (
            <div className="warn-box sos-admin" role="alert">
              <strong>SOS-larm ({liveData.sos_alerts.length}) – agera direkt</strong>
              {liveData.sos_alerts.map(alert => (
                <div key={alert.id} className="sos-admin-row">
                  <span>
                    <strong>{alert.worker_name}</strong> · bokning #{alert.booking_id} {alert.date} kl {alert.time}
                    {' '}· {alert.address}, {alert.postal_code} {alert.city} · kund {alert.customer_name}
                    {alert.note ? ` · “${alert.note}”` : ''}
                  </span>
                  <button className="btn small" onClick={async () => {
                    try {
                      await api(`/api/admin/sos/${alert.id}/resolve`, { method: 'POST', body: {} });
                      showToast('SOS-larmet markerat som löst.');
                      api('/api/admin/live').then(d => setLiveData(normalizeAdminLive(d))).catch(() => {});
                    } catch (err) { showToast(err.message); }
                  }}>Markera löst</button>
                </div>
              ))}
            </div>
          )}
          {(liveData?.messages || []).filter(m => m.sender_role !== 'admin' && !m.is_read).length > 0 && (
            <div className="warn-box">
               <strong>Olästa meddelanden:</strong>
              {(liveData.messages).filter(m => m.sender_role !== 'admin' && !m.is_read).slice(0, 5).map(m => (
                <p key={m.id} style={{ marginTop: 6 }}>
                  Bokning #{m.booking_id} ({m.service_name}) – {m.sender_name} ({m.sender_role === 'worker' ? 'arbetare' : 'kund'}): ”{m.body}”{' '}
                  <button className="btn ghost small" onClick={async () => {
                    await api(`/api/admin/messages/${m.id}/read`, { method: 'POST' }).catch(() => {});
                    api('/api/admin/live').then(d => setLiveData(normalizeAdminLive(d))).catch(() => {});
                  }}>Markera läst</button>
                </p>
              ))}
              <p className="muted small-text" style={{ marginTop: 6 }}>Svara i uppdragets kort nedan.</p>
            </div>
          )}
          {!liveData ? <p className="muted">Hämtar live-uppdrag…</p>
            : liveData.active.length === 0
              ? <Empty icon="clock" title="Inga pågående uppdrag just nu" text="När en arbetare markerar ”På väg” dyker uppdraget upp här live." />
              : liveData.active.map(b => (
                <div key={b.id}>
                  <LiveTracker b={b} user={{ role: 'admin' }} reload={load} showToast={showToast} />
                </div>
              ))}
        </>
      )}

      {tab === 'scheduling' && <AdminScheduling showToast={showToast} />}

      {tab === 'bookings' && (bookings.length === 0
        ? <Empty icon="calendar" title="Inga bokningar ännu" />
        : bookings.map(b => (
          <div key={b.id}>
            <BookingCard b={b} user={{ role: 'admin' }} reload={load} showToast={showToast} />
            {b.status === 'accepted' && b.worker_id && (
              <SkipJobBox b={b} user={{ role: 'admin' }} reload={load} showToast={showToast} />
            )}
            {b.worker_id && (b.photo_counts?.before > 0 || b.photo_counts?.after > 0) &&
              <BookingPhotos b={b} user={{ role: 'admin' }} showToast={showToast} reload={load} />}
          </div>
        )))}

      {tab === 'complaints' && (complaints.length === 0
        ? <Empty icon="alert" title="Inga reklamationer" text="När en kund reklamerar inom 48 timmar fryses utbetalningen och ärendet dyker upp här för beslut." />
        : complaints.map(c => <ComplaintCard key={c.id} c={c} onDecide={decideComplaint} />))}

      {tab === 'payroll' && <AdminPayroll showToast={showToast} />}

      {tab === 'payments' && (
        <>
          <p className="muted">
            Flöde: <span className="badge held">Hållen</span> under uppdraget <Icon name="arrowRight" size={13} />{' '}
            <span className="badge awaiting_confirmation">Släpps till saldo efter 48h</span> <Icon name="arrowRight" size={13} />{' '}
            <span className="badge released">I saldo</span> samlas till månadslön <Icon name="arrowRight" size={13} />{' '}
            <span className="badge paid">Utbetald</span> den 27:e (brytdatum 20:e) via fliken Lön.
            Utbetalningar körs i <strong>testläge</strong> tills riktigt bank-/betaltjänstavtal kopplats.
          </p>
          {payments.length === 0
            ? <div style={{ marginTop: 16 }}><Empty icon="wallet" title="Inga betalningar ännu" /></div>
            : (
              <div className="table-wrap"><table>
                <thead><tr><th>Bokning</th><th>Kund / Städare</th><th>Datum</th><th>Belopp</th><th>Serviceavgift</th><th>Till arbetaren</th><th>Bankkonto</th><th>Metod</th><th>Status</th><th>Åtgärd</th></tr></thead>
                <tbody>
                  {payments.map(p => {
                    const st = p.payout_status || p.status;
                    const canPay = st === 'released';
                    return (
                      <tr key={p.id}>
                        <td>#{p.booking_id ?? p.id}</td>
                        <td>{p.customer_name || '–'}{p.worker_name ? ` · ${p.worker_name}` : ''}</td>
                        <td>{fmtDate(p.date || p.created_at)}</td>
                        <td><strong>{kr(p.amount ?? p.price)}</strong></td>
                        <td>{kr(p.commission_amount)}</td>
                        <td>{kr(p.worker_amount)}</td>
                        <td>{p.worker_bank_masked || ''}{p.worker_swish_masked ? <><br />{p.worker_swish_masked}</> : ''}
                          {!p.worker_bank_masked && !p.worker_swish_masked && <span className="muted">Saknas</span>}
                          {p.worker_bankid_verified ? <><br /><span className="badge approved"> BankID</span></> : null}</td>
                        <td>{p.payout_method === 'test_swish' ? 'Swish-utbetalning (test)'
                          : p.payout_method === 'test_bank_transfer' ? 'Banköverföring (test)'
                          : p.method === 'swish_test' ? `Swish från kund (test)${p.swish_reference ? ' · ' + p.swish_reference : ''}`
                          : p.method === 'stripe' ? 'Stripe' : 'Simulerad (test)'}</td>
                        <td><span className={'badge ' + st}>{paymentStatusLabel(st)}</span></td>
                        <td>{canPay
                          ? <button type="button" className="btn ghost small"
                              onClick={() => setTab('payroll')}>Körs med lönen 27:e</button>
                          : <span className="muted">{st === 'paid' ? 'Klar'
                            : st === 'disputed' ? 'Fryst – reklamation'
                            : st === 'awaiting_confirmation' ? 'Släpps till saldo efter 48h'
                            : 'Väntar på slutförande'}</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table></div>
            )}
        </>
      )}

      {tab === 'reviews' && (reviews.length === 0
        ? <Empty icon="star" title="Inga recensioner ännu" />
        : reviews.map(r => (
          <div className="card list-card" key={r.id}>
            <div className="booking">
              <div>
                <p><Stars value={r.stars} />{' '}
                  <span className="muted">{r.customer_name} · {r.worker_name} · {fmtDate(r.created_at)}</span></p>
                <p style={{ marginTop: 5 }}>{r.text}</p>
              </div>
              <button className="btn danger small" onClick={async () => {
                try { await api(`/api/admin/reviews/${r.id}`, { method: 'DELETE' }); showToast('Recensionen borttagen'); load(); }
                catch (err) { showToast( err.message); }
              }}>Ta bort</button>
            </div>
          </div>
        )))}

      {tab === 'support' && <AdminSupportQueue showToast={showToast} />}
      {tab === 'audit' && <AdminAuditLog showToast={showToast} />}

      {tab === 'account' && (
        <div className="app-page">
          <PageHeader title="Konto" subtitle={adminUser?.name || 'Admin'} onBack={() => setTab('planning')} />
          <MenuList items={[
            { key: 'overview', icon: 'home', label: 'Översikt', hint: 'Siffror för hela Dclean', onClick: () => setTab('overview') },
            { key: 'support', icon: 'message', label: 'Supportkö', hint: 'Ärenden eskalerade från AI-assistenten', onClick: () => setTab('support') },
            { key: 'audit', icon: 'file', label: 'Auditlogg', hint: 'Vem gjorde vad och när', onClick: () => setTab('audit') },
            { key: 'settings', icon: 'settings', label: 'Inställningar & tjänster', hint: 'Serviceavgift och tjänster', onClick: () => setTab('settings') },
          ]} />
          {settings
            ? <SettingsPage {...settings} />
            : onLogout && (
              <button type="button" className="btn ghost block" onClick={onLogout}>
                <Icon name="logout" size={18} /> Logga ut
              </button>
            )}
        </div>
      )}

      {tab === 'settings' && (
        <>
          {onLogout && (
            <div className="card" style={{ maxWidth: 560, marginBottom: 18 }}>
              <h3>Konto</h3>
              <p className="muted">Inloggad som {adminUser?.name || 'admin'}. Utloggning tar bort din session på den här enheten.</p>
              <button type="button" className="btn ghost block" style={{ marginTop: 14 }} onClick={onLogout}>
                <Icon name="logout" size={18} /> Logga ut
              </button>
            </div>
          )}
          <div className="card" style={{ maxWidth: 560 }}>
            <h3>Serviceavgift (provision)</h3>
            <p className="muted">Andel av varje bokning som plattformen behåller. Ingår i priset kunden ser.</p>
            <label>Serviceavgift (%)</label>
            <input type="number" min="0" max="50" value={commission} onChange={e => setCommission(e.target.value)} />
            <button className="btn" style={{ marginTop: 14 }} onClick={saveCommission}>Spara serviceavgift</button>
          </div>
          <div className="card" style={{ maxWidth: 560, marginTop: 18 }}>
            <h3>Lägg till tjänst</h3>
            <p className="muted">Tjänstens timpris gäller vid ”Snabbast möjligt”-bokningar.</p>
            <form onSubmit={addService}>
              <label>Namn</label>
              <input value={newService.name} onChange={e => setNewService({ ...newService, name: e.target.value })} required />
              <label>Beskrivning</label>
              <input value={newService.description} onChange={e => setNewService({ ...newService, description: e.target.value })} />
              <div className="form-grid">
                <div><label>Pris per timme (kr)</label>
                  <input type="number" value={newService.pricePerHour} onChange={e => setNewService({ ...newService, pricePerHour: e.target.value })} /></div>
                <div><label>Ikon</label>
                  <select value={newService.icon} onChange={e => setNewService({ ...newService, icon: e.target.value })}>
                    <option value="home">Hem</option><option value="building">Kontor / lokal</option>
                    <option value="sparkles">Storstädning</option><option value="image">Fönster</option>
                    <option value="briefcase">Företag</option>
                  </select></div>
              </div>
              <button className="btn" style={{ marginTop: 14 }}>Lägg till tjänst</button>
            </form>
            <div style={{ marginTop: 16 }}>
              {services.map(s => (
                <p key={s.id} style={{ marginTop: 9 }}>{s.name} – {kr(s.price_per_hour)}/tim{' '}
                  <button className="btn ghost small" onClick={async () => {
                    try { await api(`/api/admin/services/${s.id}`, { method: 'DELETE' }); load(); }
                    catch (err) { showToast( err.message); }
                  }}>Ta bort</button>
                </p>
              ))}
            </div>
          </div>
        </>
      )}
    </>
  );
}
