// Kommunikation i appen: chatt + samtal mellan kund och accepterad
// arbetare, kopplade till bokningen.
//
// - Chatten öppnas när arbetaren accepterat uppdraget (betalningen hålls
//   då av plattformen) och stängs efter avslutat arbete +
//   reklamationsfönstret (48h). Är en reklamation öppen hålls chatten
//   öppen tills admin avgjort ärendet.
// - Text och bilder. Telefonnummer, e-post och länkar stoppas med varning
//   och loggas (anti-kringgående) – privata nummer visas aldrig.
// - Notiser + Socket.IO ('booking-chat'/'booking-call') till motparten.
// - Admin kan läsa chatten vid tvist (öppen eller tidigare reklamation),
//   men skriver inte i kund–arbetare-chatten (admin har egen tråd).
// - Ring-knapp: riktigt röstsamtal genom appen med WebRTC (ljudet går
//   direkt mellan webbläsarna, krypterat med DTLS-SRTP). Signaleringen
//   (offer/answer/ICE) går via befintlig Socket.IO och valideras mot
//   bokningen/samtalsloggen – privata nummer används aldrig.
//   VOICE_PROVIDER=webrtc (standard) | test (simulerad samtalsskärm).
//   Saknas WebRTC/mikrofon i klienten faller samtalet tillbaka till
//   testläge för just det samtalet (provider= 'test'i loggen).
//   STUN/TURN konfigureras via .env (se README "Röstsamtal i appen").

const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { db } = require('./db');

const voiceProvider = () => {
  const v = String(process.env.VOICE_PROVIDER || 'webrtc').trim().toLowerCase();
  return ['webrtc', 'test'].includes(v) ? v : 'webrtc';
};
const voiceTestMode = () => voiceProvider() === 'test';

// ICE-servrar till klienten (skickas bara till inloggade parter på en
// bokning via chattsvaret, aldrig i publik /api/config).
// - STUN_URLS: kommaseparerad, standard Googles publika STUN.
// - TURN_URLS + TURN_USERNAME + TURN_CREDENTIAL: egen/gratis TURN.
// - WEBRTC_ICE_SERVERS: valfri JSON-array som ersätter allt ovan.
function splitUrls(v) {
  return String(v || '').split(', ').map(x => x.trim()).filter(Boolean);
}
function iceServers() {
  if (process.env.WEBRTC_ICE_SERVERS) {
    try {
      const parsed = JSON.parse(process.env.WEBRTC_ICE_SERVERS);
      if (Array.isArray(parsed) && parsed.length) return parsed;
    } catch { /* faller tillbaka till STUN/TURN nedan */ }
  }
  const stun = splitUrls(process.env.STUN_URLS);
  const servers = [{ urls: stun.length ? stun
    : ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  const turn = splitUrls(process.env.TURN_URLS);
  if (turn.length) {
    servers.push({ urls: turn,
      username: process.env.TURN_USERNAME || '',
      credential: process.env.TURN_CREDENTIAL || ''});
  }
  return servers;
}
function voiceConfig() {
  const test = voiceTestMode();
  return { provider: voiceProvider(), test_mode: test,
    webrtc: { enabled: !test, ice_servers: test ? [] : iceServers(),
      turn_configured: splitUrls(process.env.TURN_URLS).length > 0
        || Boolean(process.env.WEBRTC_ICE_SERVERS) },
    note: test
      ? 'Testläge: samtalet simuleras i appen, inget riktigt samtal kopplas och inga nummer visas.'
      : 'Röstsamtal genom appen (WebRTC) – ljudet går direkt mellan er, inga telefonnummer visas eller används.'};
}

function parseDbTime(v) {
  if (!v) return null;
  const d = new Date(String(v).replace('', 'T') + (String(v).includes('T') ? '': 'Z'));
  return Number.isNaN(d.getTime()) ? null : d;
}
function sqlTime(date) { return date.toISOString().slice(0, 19).replace('T', ''); }

// Chattens läge för en bokning.`now`kan simuleras i test.
function chatState(booking, now = new Date()) {
  if (!booking) return { open: false, reason: 'Bokningen finns inte', closes_at: ''};
  if (booking.status === 'cancelled')
    return { open: false, reason: 'Bokningen är avbokad – chatten är stängd.', closes_at: ''};
  if (!booking.worker_id || booking.status === 'pending')
    return { open: false, reason: 'Chatten öppnas när en städare accepterat uppdraget.', closes_at: ''};
  if (['accepted', 'in_progress'].includes(booking.status))
    return { open: true, reason: '', closes_at: ''};
  if (['completed', 'reviewed'].includes(booking.status)) {
    const deadline = parseDbTime(booking.confirmation_deadline);
    if (booking.dispute_status === 'open')
      return { open: true, reason: 'Öppen reklamation – chatten är öppen tills admin avgjort ärendet.',
        closes_at: ''};
    if (deadline && now <= deadline)
      return { open: true, reason: 'Chatten är öppen under reklamationsfönstret (48h efter avslutat arbete).',
        closes_at: deadline.toISOString() };
    return { open: false,
      reason: 'Chatten är stängd – arbetet är avslutat och reklamationsfönstret har gått ut. Kontakta Dclean admin vid behov.',
      closes_at: deadline ? deadline.toISOString() : ''};
  }
  return { open: false, reason: 'Chatten är stängd.', closes_at: ''};
}

function chatMessageRow(m) {
  return {
    id: m.id, booking_id: m.booking_id, sender_id: m.sender_id,
    sender_role: m.sender_role, sender_name: m.sender_name || '',
    recipient_id: m.recipient_id, body: m.body,
    has_image: Boolean(m.image),
    image_url: m.image ?`/api/bookings/${m.booking_id}/chat/images/${m.id}`: '',
    is_read: Boolean(m.is_read), created_at: m.created_at,
  };
}
function callRow(c) {
  if (!c) return null;
  return { ...c, simulated_answer: Boolean(c.simulated_answer),
    test_mode: c.provider === 'test', webrtc: c.provider === 'webrtc'};
}
// Ringande samtal som ingen svarat på inom 60s markeras som missade.
function expireRingingCalls(bookingId) {
  db.prepare(`UPDATE booking_calls SET status= 'missed', ended_at=datetime('now')
    WHERE booking_id=? AND status= 'ringing'
      AND started_at <= datetime('now', '-60 seconds')`).run(bookingId);
}

function registerChatRoutes(app, deps) {
  const { auth, requireRole, notify, io, contactViolation, CONTACT_WARNING } = deps;

  const chatDir = path.join(__dirname, '..', 'uploads', 'chat');
  fs.mkdirSync(chatDir, { recursive: true });
  const chatUpload = multer({
    storage: multer.diskStorage({
      destination: chatDir,
      filename: (req, file, cb) => cb(null,
'chat-'+ req.user.id +'-'+ Date.now() + path.extname(file.originalname).toLowerCase()),
    }),
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
      const ok = ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype);
      cb(ok ? null : new Error('Chattbilden måste vara JPG, PNG eller WEBP'), ok);
    },
  });

  // Behörighet: kund/arbetare på bokningen, eller admin vid tvist.
  function loadBooking(req, res, { write = false } = {}) {
    const booking = db.prepare('SELECT * FROM bookings WHERE id=? ').get(req.params.id);
    if (!booking) { res.status(404).json({ error: 'Bokningen finns inte'}); return null; }
    const isCustomer = req.user.role === 'customer'&& booking.customer_id === req.user.id;
    const isWorker = req.user.role === 'worker'&& booking.worker_id === req.user.id;
    if (isCustomer || isWorker) return { booking, isCustomer, isWorker, isAdmin: false };
    if (req.user.role === 'admin') {
      if (write) {
        res.status(403).json({ error: 'Admin skriver i den separata admin-tråden, inte i kund–arbetare-chatten.'});
        return null;
      }
      const complaints = db.prepare('SELECT COUNT(*) c FROM complaints WHERE booking_id=? ')
        .get(booking.id).c;
      if (booking.dispute_status !== 'open'&& complaints === 0) {
        res.status(403).json({
          error: 'Admin kan läsa kund–arbetare-chatten vid tvist/reklamation.',
          code: 'CHAT_ADMIN_DISPUTE_ONLY'});
        return null;
      }
      return { booking, isCustomer: false, isWorker: false, isAdmin: true };
    }
    res.status(403).json({ error: 'Detta är inte din bokning'});
    return null;
  }
  function otherParty(booking, userId) {
    const otherId = booking.customer_id === userId ? booking.worker_id : booking.customer_id;
    return otherId ? db.prepare('SELECT id, name, role, photo, worker_code FROM users WHERE id=? ').get(otherId) : null;
  }
  function emitTo(userIds, event, payload) {
    [...new Set(userIds.filter(Boolean))].forEach(uid => io.to('user: '+ uid).emit(event, payload));
  }

  // ---- WebRTC-signalering via Socket.IO ----
  // Signaler (offer/answer/ice/connected) valideras mot samtalsloggen:
  // bara uppringare/uppringd på en aktiv WebRTC-bokning kan signalera,
  // och signalen går bara till motparten. Offer/ICE buffras i minnet
  // per samtal+mottagare så mottagaren kan hämta dem med'webrtc-join'
  // även om samtalsskärmen öppnas efter att uppringaren skickat offer.
  const signalBuffer = new Map(); //`${callId}:${recipientId}`-> [signal]
  const SIGNAL_TYPES = ['offer', 'answer', 'ice', 'connected'];
  function bufferSignal(callId, recipientId, signal) {
    const key = callId +': '+ recipientId;
    const list = signalBuffer.get(key) || [];
    list.push(signal);
    signalBuffer.set(key, list.slice(-100));
  }
  function clearSignals(callId) {
    [...signalBuffer.keys()].forEach(k => {
      if (k.startsWith(callId +': ')) signalBuffer.delete(k);
    });
  }
  function loadCallForSignal(userId, bookingId, callId) {
    const call = db.prepare('SELECT * FROM booking_calls WHERE id=? AND booking_id=? ')
      .get(Number(callId) || 0, Number(bookingId) || 0);
    if (!call || call.provider !== 'webrtc') return null;
    if (![call.caller_id, call.callee_id].includes(userId)) return null;
    return call;
  }
  io.on('connection', (socket) => {
    socket.on('webrtc-join', (payload, ack) => {
      const call = loadCallForSignal(socket.userId, payload?.booking_id, payload?.call_id);
      if (!call) { if (typeof ack === 'function') ack({ ok: false, error: 'Samtalet finns inte'}); return; }
      const key = call.id +': '+ socket.userId;
      const buffered = signalBuffer.get(key) || [];
      signalBuffer.delete(key);
      buffered.forEach(signal => socket.emit('webrtc-signal', signal));
      if (typeof ack === 'function') ack({ ok: true, buffered: buffered.length });
    });
    socket.on('webrtc-signal', (payload, ack) => {
      const fail = (error) => { if (typeof ack === 'function') ack({ ok: false, error }); };
      const type = String(payload?.type || '');
      if (!SIGNAL_TYPES.includes(type)) return fail('Okänd signaltyp');
      const call = loadCallForSignal(socket.userId, payload?.booking_id, payload?.call_id);
      if (!call) return fail('Samtalet finns inte eller är inte ditt');
      if (!['ringing', 'answered'].includes(call.status))
        return fail('Samtalet är avslutat');
      // Offer bara från uppringaren, answer bara från den uppringda.
      if (type === 'offer'&& call.caller_id !== socket.userId)
        return fail('Bara uppringaren kan skicka offer');
      if (type === 'answer'&& call.callee_id !== socket.userId)
        return fail('Bara den uppringda kan skicka answer');
      const data = payload?.data ?? null;
      if (JSON.stringify(data || '').length > 60000) return fail('Signalen är för stor');
      const recipientId = call.caller_id === socket.userId ? call.callee_id : call.caller_id;
      const signal = { booking_id: call.booking_id, call_id: call.id,
        from_user_id: socket.userId, type, data };
      if (type === 'connected') {
        try { db.prepare(`UPDATE booking_calls SET connection_state= 'connected'
          WHERE id=?`).run(call.id); } catch { /* äldre databas */ }
      }
      bufferSignal(call.id, recipientId, signal);
      io.to('user: '+ recipientId).emit('webrtc-signal', signal);
      if (typeof ack === 'function') ack({ ok: true });
    });
  });

  // Hämta chatten (markerar motpartens meddelanden som lästa för deltagare).
  app.get('/api/bookings/:id/chat', auth, (req, res) => {
    const ctx = loadBooking(req, res); if (!ctx) return;
    const { booking } = ctx;
    expireRingingCalls(booking.id);
    if (!ctx.isAdmin) {
      db.prepare(`UPDATE booking_messages SET is_read=1
        WHERE booking_id=? AND channel= 'chat'AND recipient_id=? AND is_read=0`)
        .run(booking.id, req.user.id);
    }
    const messages = db.prepare(`SELECT m.*, u.name sender_name FROM booking_messages m
      JOIN users u ON u.id=m.sender_id
      WHERE m.booking_id=? AND m.channel= 'chat'ORDER BY m.id`).all(booking.id)
      .map(chatMessageRow)
      .map(m => {
        // Gamla systemmeddelanden med kundpris visas aldrig för arbetaren.
        if (req.user.role === 'worker' && /nytt pris|priset (ökar|sänks|justeras)|kunden betalar/i.test(m.body || '')) {
          return { ...m, body: /extra tid/i.test(m.body)
            ? 'Extra tid har hanterats i appen.'
            : 'Tiden har hanterats i appen.' };
        }
        return m;
      });
    const calls = db.prepare('SELECT * FROM booking_calls WHERE booking_id=? ORDER BY id DESC LIMIT 10')
      .all(booking.id).map(callRow);
    const other = ctx.isAdmin ? null : otherParty(booking, req.user.id);
    res.json({
      chat: chatState(booking),
      voice: voiceConfig(),
      other: other ? { id: other.id, name: other.name, role: other.role,
        worker_code: other.worker_code || '',
        photo_url: other.photo ? '/uploads/photos/'+ other.photo : ''} : null,
      messages, calls,
      active_call: calls.find(c => ['ringing', 'answered'].includes(c.status)) || null,
    });
  });

  // Skicka meddelande (text och/eller bild) till motparten.
  app.post('/api/bookings/:id/chat', auth, requireRole('customer', 'worker'),
    chatUpload.single('image'), (req, res) => {
      const ctx = loadBooking(req, res, { write: true }); if (!ctx) return;
      const { booking } = ctx;
      const state = chatState(booking);
      if (!state.open) {
        if (req.file) fs.unlink(path.join(chatDir, req.file.filename), () => {});
        return res.status(409).json({ error: state.reason, code: 'CHAT_CLOSED'});
      }
      const body = String(req.body?.message || '').trim().slice(0, 1000);
      if (!body && !req.file)
        return res.status(400).json({ error: 'Skriv ett meddelande eller bifoga en bild'});
      if (body && contactViolation(req.user.id, 'booking_chat', body, booking.id)) {
        if (req.file) fs.unlink(path.join(chatDir, req.file.filename), () => {});
        return res.status(400).json({ error: CONTACT_WARNING, code: 'CONTACT_BLOCKED'});
      }
      const other = otherParty(booking, req.user.id);
      if (!other) return res.status(409).json({ error: 'Ingen motpart är tilldelad bokningen ännu'});
      const info = db.prepare(`INSERT INTO booking_messages
        (booking_id,sender_id,sender_role,recipient_id,body,channel,image,image_original_name)
        VALUES(?,?,?,?,?, 'chat',?,?)`)
        .run(booking.id, req.user.id, req.user.role, other.id, body,
          req.file ? req.file.filename : '', req.file ? req.file.originalname : '');
      const message = chatMessageRow(db.prepare(`SELECT m.*, u.name sender_name
        FROM booking_messages m JOIN users u ON u.id=m.sender_id WHERE m.id=?`)
        .get(info.lastInsertRowid));
      notify(other.id, `Nytt meddelande från ${req.user.name}`,
`Bokning #${booking.id}: ${body ? body.slice(0, 120) : 'Bild'}`);
      emitTo([other.id, req.user.id], 'booking-chat', { booking_id: booking.id, message });
      res.status(201).json({ ok: true, message, chat: state });
    });

  // Chattbild – endast deltagarna (och admin vid tvist), aldrig publikt.
  app.get('/api/bookings/:id/chat/images/:messageId', auth, (req, res) => {
    const ctx = loadBooking(req, res); if (!ctx) return;
    const m = db.prepare(`SELECT * FROM booking_messages
      WHERE id=? AND booking_id=? AND channel= 'chat'`).get(req.params.messageId, ctx.booking.id);
    if (!m || !m.image) return res.status(404).json({ error: 'Bilden finns inte'});
    res.sendFile(path.join(chatDir, m.image));
  });

  // ---- Samtal i appen (WebRTC, fallback testläge) ----
  // Klienten skickar { mode: 'webrtc'} när webbläsaren stödjer WebRTC
  // och mikrofon; annars { mode: 'test'} och samtalet simuleras.
  // Serverns VOICE_PROVIDER=test tvingar alltid testläge.
  app.post('/api/bookings/:id/chat/call', auth, requireRole('customer', 'worker'), (req, res) => {
    const ctx = loadBooking(req, res, { write: true }); if (!ctx) return;
    const { booking } = ctx;
    const state = chatState(booking);
    if (!state.open) return res.status(409).json({ error: state.reason, code: 'CHAT_CLOSED'});
    expireRingingCalls(booking.id);
    const active = db.prepare(`SELECT * FROM booking_calls WHERE booking_id=?
      AND status IN ('ringing', 'answered') ORDER BY id DESC`).get(booking.id);
    if (active) return res.status(409).json({ error: 'Ett samtal pågår redan för denna bokning', call: callRow(active) });
    const other = otherParty(booking, req.user.id);
    if (!other) return res.status(409).json({ error: 'Ingen motpart är tilldelad bokningen ännu'});
    const requested = String(req.body?.mode || '').toLowerCase();
    const provider = voiceTestMode() || requested === 'test'? 'test': 'webrtc';
    const info = db.prepare(`INSERT INTO booking_calls(booking_id,caller_id,callee_id,provider)
      VALUES(?,?,?,?)`).run(booking.id, req.user.id, other.id, provider);
    const call = callRow(db.prepare('SELECT * FROM booking_calls WHERE id=? ').get(info.lastInsertRowid));
    notify(other.id, `${req.user.name} ringer dig i Dclean`,
`Bokning #${booking.id} – öppna bokningen för att svara. Samtalet sker i appen, inga nummer visas.`);
    emitTo([other.id, req.user.id], 'booking-call', { booking_id: booking.id, call });
    res.status(201).json({ ok: true, call, voice: voiceConfig(),
      note: provider === 'test'
        ? 'Testläge: samtalet simuleras, inget riktigt samtal kopplas.'
        : 'WebRTC-samtal: skicka offer via Socket.IO (webrtc-signal).'});
  });

  function callAction(action) {
    return (req, res) => {
      const ctx = loadBooking(req, res, { write: true }); if (!ctx) return;
      const { booking } = ctx;
      expireRingingCalls(booking.id);
      const call = db.prepare('SELECT * FROM booking_calls WHERE id=? AND booking_id=? ')
        .get(req.params.callId, booking.id);
      if (!call) return res.status(404).json({ error: 'Samtalet finns inte'});
      const now = new Date();
      if (action === 'answer') {
        // Motparten svarar – i testläge kan uppringaren simulera svar så
        // flödet går att testa ensam (markeras simulated_answer).
        const simulate = call.provider === 'test'&& req.body?.simulate === true && call.caller_id === req.user.id;
        if (call.callee_id !== req.user.id && !simulate)
          return res.status(403).json({ error: 'Bara den som blir uppringd kan svara'});
        if (call.status !== 'ringing')
          return res.status(409).json({ error: `Samtalet kan inte besvaras (status: ${call.status})`});
        db.prepare(`UPDATE booking_calls SET status= 'answered', answered_at=?, simulated_answer=?
          WHERE id=?`).run(sqlTime(now), simulate ? 1 : 0, call.id);
      } else if (action === 'decline') {
        if (call.callee_id !== req.user.id)
          return res.status(403).json({ error: 'Bara den som blir uppringd kan avvisa samtalet'});
        if (call.status !== 'ringing')
          return res.status(409).json({ error: `Samtalet kan inte avvisas (status: ${call.status})`});
        db.prepare(`UPDATE booking_calls SET status= 'declined', ended_at=? WHERE id=?`)
          .run(sqlTime(now), call.id);
        clearSignals(call.id);
        notify(call.caller_id, 'Samtalet avvisades',
`Motparten kunde inte svara just nu (bokning #${booking.id}). Skriv i chatten i stället.`);
      } else { // end – båda parter kan avsluta
        if (![call.caller_id, call.callee_id].includes(req.user.id))
          return res.status(403).json({ error: 'Detta är inte ditt samtal'});
        if (!['ringing', 'answered'].includes(call.status))
          return res.status(409).json({ error: `Samtalet är redan avslutat (status: ${call.status})`});
        const answeredAt = parseDbTime(call.answered_at);
        const duration = answeredAt ? Math.max(0, Math.round((now - answeredAt) / 1000)) : 0;
        db.prepare(`UPDATE booking_calls SET status=?, ended_at=?, duration_seconds=? WHERE id=?`)
          .run(call.status === 'answered'? 'ended': 'missed', sqlTime(now), duration, call.id);
        clearSignals(call.id);
      }
      const fresh = callRow(db.prepare('SELECT * FROM booking_calls WHERE id=? ').get(call.id));
      emitTo([booking.customer_id, booking.worker_id], 'booking-call',
        { booking_id: booking.id, call: fresh });
      res.json({ ok: true, call: fresh });
    };
  }
  app.post('/api/bookings/:id/chat/call/:callId/answer', auth, requireRole('customer', 'worker'), callAction('answer'));
  app.post('/api/bookings/:id/chat/call/:callId/decline', auth, requireRole('customer', 'worker'), callAction('decline'));
  app.post('/api/bookings/:id/chat/call/:callId/end', auth, requireRole('customer', 'worker'), callAction('end'));
}

module.exports = { registerChatRoutes, chatState, voiceProvider, voiceTestMode, voiceConfig, iceServers };
