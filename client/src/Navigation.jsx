import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import Icon from './Icon.jsx';
import { getLang, locale } from './i18n.js';

const MODES = [
  ['walking', 'Till fots'], ['bicycling', 'Cykel'],
  ['driving', 'Bil'], ['transit', 'Kollektivtrafik'],
];
const validPoint = (p) => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng));
const point = (p) => validPoint(p) ? { lat: Number(p.lat), lng: Number(p.lng) } : null;
const haversineKm = (a, b) => {
  if (!a || !b) return null;
  const rad = d => d * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
};
const fmtKm = (km) => km == null ? '–' : km < 1
  ? `${Math.max(10, Math.round(km * 1000 / 10) * 10)} m`
  : `${km.toLocaleString(locale(), { maximumFractionDigits: 1 })} km`;
const fmtMin = (min) => {
  if (min == null) return '–';
  const m = Math.max(1, Math.round(min));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} tim ${m % 60} min`;
};

/* OpenStreetMap-rutor utan externt kartbibliotek. Rutten/pinnarna ritas
   ovanpå med SVG. Google Maps JS används i stället om klientnyckel finns. */
function tileXY(lat, lng, zoom) {
  const n = 2 ** zoom;
  const x = ((lng + 180) / 360) * n;
  const latRad = lat * Math.PI / 180;
  const y = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n;
  return { x, y };
}
function OsmMap({ origin, destination, route, center, zoom, follow }) {
  const ref = useRef(null);
  const [size, setSize] = useState({ w: 800, h: 520 });
  useEffect(() => {
    if (!ref.current) return;
    const update = () => setSize({ w: ref.current.clientWidth || 800, h: ref.current.clientHeight || 520 });
    update();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(ref.current);
    window.addEventListener('resize', update);
    return () => { ro?.disconnect(); window.removeEventListener('resize', update); };
  }, []);
  const c = tileXY(center.lat, center.lng, zoom);
  const project = (p) => {
    const t = tileXY(p.lat, p.lng, zoom);
    return { x: size.w / 2 + (t.x - c.x) * 256, y: size.h / 2 + (t.y - c.y) * 256 };
  };
  const tiles = [];
  const minTx = Math.floor(c.x - size.w / 512) - 1, maxTx = Math.ceil(c.x + size.w / 512) + 1;
  const minTy = Math.floor(c.y - size.h / 512) - 1, maxTy = Math.ceil(c.y + size.h / 512) + 1;
  const maxTile = 2 ** zoom;
  for (let tx = minTx; tx <= maxTx; tx++) for (let ty = minTy; ty <= maxTy; ty++) {
    if (ty < 0 || ty >= maxTile) continue;
    const wrapped = ((tx % maxTile) + maxTile) % maxTile;
    tiles.push(<img key={`${tx}-${ty}`} alt="" draggable="false"
      src={`https://tile.openstreetmap.org/${zoom}/${wrapped}/${ty}.png`}
      style={{ left: size.w / 2 + (tx - c.x) * 256, top: size.h / 2 + (ty - c.y) * 256 }} />);
  }
  const pts = (route?.length ? route : [origin, destination].filter(Boolean)).map(project);
  const o = origin && project(origin), d = destination && project(destination);
  return (
    <div ref={ref} className="nav-map" role="img" aria-label="Karta med rutt till kundens adress">
      <div className="nav-tiles">{tiles}</div>
      <svg className="nav-route" viewBox={`0 0 ${size.w} ${size.h}`} preserveAspectRatio="none" aria-hidden="true">
        {pts.length > 1 && <polyline points={pts.map(p => `${p.x},${p.y}`).join(' ')} />}
      </svg>
      {o && <div className={'nav-pin origin' + (follow ? ' pulse' : '')} style={{ left: o.x, top: o.y }} title="Din position"><span /></div>}
      {d && <div className="nav-pin destination" style={{ left: d.x, top: d.y }} title="Kundens adress"><Icon name="pin" size={30} /></div>}
      <div className="nav-attribution">© OpenStreetMap contributors</div>
    </div>
  );
}

function GoogleMap({ origin, destination, route }) {
  const ref = useRef(null);
  const key = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
  useEffect(() => {
    let cancelled = false;
    const draw = () => {
      if (cancelled || !window.google?.maps || !ref.current || !destination) return;
      const map = new window.google.maps.Map(ref.current, { center: destination, zoom: 14, mapTypeControl: false, streetViewControl: false });
      const bounds = new window.google.maps.LatLngBounds();
      new window.google.maps.Marker({ map, position: destination, title: 'Kundens adress' });
      bounds.extend(destination);
      if (origin) { new window.google.maps.Marker({ map, position: origin, title: 'Din position' }); bounds.extend(origin); }
      const path = route?.length ? route : [origin, destination].filter(Boolean);
      if (path.length > 1) {
        new window.google.maps.Polyline({ map, path, strokeColor: '#0f766e', strokeWeight: 6, strokeOpacity: 0.9 });
        path.forEach(p => bounds.extend(p));
        map.fitBounds(bounds, 48);
      }
    };
    if (window.google?.maps) draw();
    else if (key) {
      const existing = document.querySelector('script[data-dclean-google-maps]');
      if (existing) existing.addEventListener('load', draw, { once: true });
      else {
        const s = document.createElement('script');
        s.dataset.dcleanGoogleMaps = '1';
        s.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(key);
        s.async = true; s.onload = draw;
        document.head.appendChild(s);
      }
    }
    return () => { cancelled = true; };
  }, [key, origin?.lat, origin?.lng, destination?.lat, destination?.lng, JSON.stringify(route || [])]); // eslint-disable-line
  return <div ref={ref} className="nav-map" aria-label="Google Maps med rutt till kundens adress" />;
}

export default function NavigationModal({ booking, user, onClose, showToast, reload }) {
  const destination0 = point(booking);
  const [mode, setMode] = useState(() => localStorage.getItem('dclean-nav-mode') || 'driving');
  const [current, setCurrent] = useState(() => point(booking.live?.location));
  const [nav, setNav] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState(14);
  const [centerMode, setCenterMode] = useState('fit');
  const [busy, setBusy] = useState(false);
  const lastRouteAt = useRef(0);
  const destination = point(nav?.destination) || destination0;
  const origin = current || point(nav?.origin);
  const route = (nav?.route_points || []).map(point).filter(Boolean);
  const remainingKm = haversineKm(origin, destination);
  const arrived = remainingKm != null && remainingKm <= 0.15;
  const isWorker = user?.role === 'worker' && booking.worker_id === user.id;
  const googleKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;

  const loadRoute = async (pos = current, travelMode = mode, force = false) => {
    if (!force && Date.now() - lastRouteAt.current < 25000) return;
    lastRouteAt.current = Date.now();
    setLoading(true);
    try {
      const q = new URLSearchParams({ mode: travelMode, lang: getLang() });
      if (pos) { q.set('lat', String(pos.lat)); q.set('lng', String(pos.lng)); }
      const data = await api(`/api/bookings/${booking.id}/navigation?${q}`);
      setNav(data); setError('');
      if (!pos && data.origin) setCurrent(point(data.origin));
    } catch (err) { setError(err.message); }
    setLoading(false);
  };

  useEffect(() => { loadRoute(current, mode, true); }, []); // eslint-disable-line
  useEffect(() => {
    localStorage.setItem('dclean-nav-mode', mode);
    loadRoute(current, mode, true);
  }, [mode]); // eslint-disable-line
  useEffect(() => {
    if (!navigator.geolocation) return;
    const watch = navigator.geolocation.watchPosition((p) => {
      const pos = { lat: p.coords.latitude, lng: p.coords.longitude };
      setCurrent(pos);
      loadRoute(pos, mode);
    }, () => {}, { enableHighAccuracy: true, maximumAge: 10000, timeout: 10000 });
    return () => navigator.geolocation.clearWatch(watch);
  }, [mode]); // eslint-disable-line
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('nav-open');
    return () => { document.removeEventListener('keydown', onKey); document.body.classList.remove('nav-open'); };
  }, [onClose]);

  const center = useMemo(() => {
    if (centerMode === 'me' && origin) return origin;
    if (centerMode === 'destination' && destination) return destination;
    if (origin && destination) return { lat: (origin.lat + destination.lat) / 2, lng: (origin.lng + destination.lng) / 2 };
    return destination || origin || { lat: 55.605, lng: 13.0038 };
  }, [centerMode, origin?.lat, origin?.lng, destination?.lat, destination?.lng]); // eslint-disable-line
  useEffect(() => {
    if (centerMode !== 'fit' || !origin || !destination) return;
    const km = haversineKm(origin, destination) || 1;
    setZoom(km < 0.7 ? 16 : km < 2 ? 15 : km < 5 ? 14 : km < 12 ? 13 : km < 30 ? 11 : 9);
  }, [centerMode, origin?.lat, origin?.lng, destination?.lat, destination?.lng]); // eslint-disable-line

  const act = async (action, body, msg) => {
    setBusy(true);
    try {
      await api(`/api/bookings/${booking.id}/${action}`, { method: 'POST', body });
      showToast?.(msg); reload?.();
      if (action === 'checkin') onClose();
      else loadRoute(current, mode, true);
    } catch (err) { showToast?.(err.message); }
    setBusy(false);
  };
  const eta = nav?.duration_minutes != null ? new Date(Date.now() + nav.duration_minutes * 60000) : null;
  const address = nav?.destination?.address || [booking.address, booking.postal_code, booking.city].filter(Boolean).join(', ');

  return (
    <div className="nav-backdrop" role="dialog" aria-modal="true" aria-label="Navigering till kundens adress">
      <div className="nav-shell">
        <header className="nav-header">
          <button type="button" className="btn ghost small" onClick={onClose}><Icon name="arrowLeft" size={16} /> Tillbaka</button>
          <div className="nav-title">
            <strong>Hitta adressen</strong>
            <span>{address || 'Kundens adress'}</span>
          </div>
          <button type="button" className="btn ghost small" onClick={() => loadRoute(current, mode, true)} disabled={loading}>
            <Icon name="refresh" size={16} /> Uppdatera
          </button>
        </header>

        <div className="nav-modes" role="tablist" aria-label="Färdsätt">
          {MODES.map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={mode === id}
              className={mode === id ? 'active' : ''} onClick={() => setMode(id)}>
              <Icon name={id === 'driving' ? 'car' : id === 'transit' ? 'clock' : 'pin'} size={16} /> {label}
            </button>
          ))}
        </div>

        <div className="nav-map-wrap">
          {destination && (googleKey
            ? <GoogleMap origin={origin} destination={destination} route={route} />
            : <OsmMap origin={origin} destination={destination} route={route} center={center} zoom={zoom} follow={centerMode === 'me'} />)}
          {!destination && <div className="nav-map nav-map-empty">Adressens plats saknas ännu. Kontrollera adressen eller kontakta admin.</div>}
          <div className="nav-controls">
            <button type="button" onClick={() => { setCenterMode('me'); setZoom(z => Math.max(z, 15)); }}><Icon name="pin" size={16} /> Min position</button>
            <button type="button" onClick={() => setCenterMode('fit')}>Visa hela rutten</button>
            <button type="button" onClick={() => { setCenterMode('destination'); setZoom(16); }}>Kundens adress</button>
            {!googleKey && <>
              <button type="button" aria-label="Zooma in" onClick={() => setZoom(z => Math.min(18, z + 1))}>+</button>
              <button type="button" aria-label="Zooma ut" onClick={() => setZoom(z => Math.max(5, z - 1))}>−</button>
            </>}
          </div>
          {arrived && <div className="nav-arrived"><Icon name="check" size={18} /> Du är framme vid adressen</div>}
        </div>

        <section className="nav-panel">
          {error && <p className="warn-box">{error}</p>}
          <div className="nav-summary">
            <div><span>Avstånd</span><strong>{fmtKm(nav?.distance_km ?? remainingKm)}</strong></div>
            <div><span>Restid</span><strong>{loading && !nav ? 'Hämtar…' : fmtMin(nav?.duration_minutes)}</strong></div>
            <div><span>Ankomst</span><strong>{eta ? eta.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) : '–'}</strong></div>
          </div>
          <p className="muted small-text">
            {nav?.provider === 'google'
              ? 'Rutt och vägbeskrivning från Google Directions, direkt i Dclean.'
              : 'Ungefärlig rutt i Dclean (fågelväg med marginal). Koppla Google Directions för gatuvägbeskrivning steg för steg.'}
            {nav?.destination?.approximate ? ' Adressnålen är ungefärlig tills exakt plats bekräftas.' : ''}
            {!origin ? ' Tillåt platsåtkomst för att se din position och rutt härifrån.' : ''}
          </p>

          {(nav?.steps || []).length > 0 && (
            <ol className="nav-steps">
              {nav.steps.map((s, i) => (
                <li key={i}><span>{i + 1}</span><div><strong>{s.instruction}</strong>
                  <small>{[s.distance_text, s.duration_text].filter(Boolean).join(' · ')}</small></div></li>
              ))}
            </ol>
          )}

          <div className="nav-actions">
            {isWorker && booking.status === 'accepted' && !booking.checkin_at && booking.live?.phase !== 'on_the_way' && (
              <button type="button" className="btn" disabled={busy}
                onClick={() => act('on-the-way', { share_location: Boolean(current), ...(current || {}),
                  ...(nav?.duration_minutes ? { eta_minutes: Math.round(nav.duration_minutes) } : {}) },
                  'Kunden har fått notis om att du är på väg!')}>
                Jag är på väg
              </button>
            )}
            {isWorker && booking.status === 'accepted' && !booking.checkin_at && (
              <button type="button" className="btn" disabled={busy}
                onClick={() => act('checkin', current || {}, 'Incheckad! Visa ditt ID-kort för kunden vid dörren.')}>
                <Icon name="check" size={16} /> Jag är framme – checka in
              </button>
            )}
            {nav?.external_url && (
              <a className="btn nav-google-primary" href={nav.external_url} target="_blank" rel="noreferrer">
                <Icon name="pin" size={19} /> Öppna i Google Maps
              </a>
            )}
            <span className="muted small-text">Google Maps öppnar vägbeskrivning direkt. Kartan ovan är Dcleans inbyggda karta.</span>
          </div>
        </section>
      </div>
    </div>
  );
}
