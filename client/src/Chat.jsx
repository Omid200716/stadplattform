import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { api, apiUpload, getToken, initials } from './api.js';
import Icon from './Icon.jsx';
import { locale } from './i18n.js';

/* Chatt + röstsamtal mellan kund och accepterad arbetare, kopplade till
   bokningen. Öppnas efter accept/betalning, stängs efter avslutat arbete
   + reklamationsfönstret (48h / tills öppen reklamation avgjorts).
   Telefon/e-post/länkar stoppas av servern med varning; privata nummer
   visas aldrig.
   Samtal sker genom appen med WebRTC: ljudet går direkt mellan
   webbläsarna (DTLS-SRTP), signaleringen (offer/answer/ICE) går via
   Socket.IO ('webrtc-signal'/'webrtc-join') och valideras av servern
   mot bokningen. STUN/TURN kommer från serverns .env. Saknas WebRTC
   eller mikrofon faller samtalet tillbaka till testläge med simulerad
   samtalsskärm. Admin ser chatten (skrivskyddat) vid tvist. */

const fmtTime = (v) => {
  if (!v) return '';
  const d = new Date(String(v).replace(' ', 'T') + (String(v).includes('T') ? '' : 'Z'));
  return Number.isNaN(d.getTime()) ? ''
    : d.toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};
const cleanSystemText = (m) => {
  const body = String(m?.body || '');
  const isSystem = !m?.sender_id || /^(dclean|system)$/i.test(String(m?.sender_name || ''));
  return isSystem
    ? body.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{23E9}-\u{23FA}\u{25B6}\u{FE0F}]/gu, '').replace(/\s+/g, ' ').trim()
    : body;
};
const fmtCallDuration = (sec) => {
  const s = Math.max(0, Math.round(sec || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const webRtcSupported = () => typeof window !== 'undefined'
  && 'RTCPeerConnection' in window
  && Boolean(navigator.mediaDevices?.getUserMedia);

/* Chattbild hämtas med inloggning (aldrig publik URL). */
function ChatImage({ url }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let objectUrl = '';
    fetch(url, { headers: { Authorization: 'Bearer ' + getToken() } })
      .then(r => (r.ok ? r.blob() : null))
      .then(blob => { if (blob) { objectUrl = URL.createObjectURL(blob); setSrc(objectUrl); } })
      .catch(() => {});
    return () => { if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [url]);
  return src
    ? <img className="chat-image" src={src} alt="Bild i chatten" />
    : <span className="muted small-text"> Bild…</span>;
}

export default function BookingChat({ b, user, showToast, fullScreen = false, autoCall = false }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [image, setImage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [nowTick, setNowTick] = useState(Date.now());
  const [muted, setMuted] = useState(false);
  const [connState, setConnState] = useState(''); // ''|connecting|connected|failed
  const fileRef = useRef(null);
  const autoCallDoneRef = useRef(false);
  const scrollRef = useRef(null);
  const socketRef = useRef(null);
  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  const remoteAudioRef = useRef(null);
  const peerCallIdRef = useRef(null);
  const pendingOfferRef = useRef(null);
  const pendingIceRef = useRef([]);
  const callRef = useRef(null);
  const dataRef = useRef(null);
  const isAdmin = user?.role === 'admin';
  const chat = data?.chat || b.chat || {};
  const messages = data?.messages || [];
  const call = data?.active_call || null;
  const otherName = data?.other?.name
    || (user?.role === 'customer' ? b.worker_name : b.customer_name) || 'Motparten';
  const voice = data?.voice || {};
  const canWebRtc = webRtcSupported() && voice.webrtc?.enabled !== false
    && voice.provider !== 'test';
  callRef.current = call;
  dataRef.current = data;

  const load = () => api(`/api/bookings/${b.id}/chat`)
    .then(d => { setData(d); setError(''); return d; })
    .catch(err => { setError(err.message); return null; });

  const cleanupPeer = () => {
    if (pcRef.current) { try { pcRef.current.close(); } catch { /* redan stängd */ } pcRef.current = null; }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(t => t.stop());
      localStreamRef.current = null;
    }
    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = null;
    peerCallIdRef.current = null;
    pendingOfferRef.current = null;
    pendingIceRef.current = [];
    setMuted(false);
    setConnState('');
  };

  const sendSignal = (callId, type, signalData) => {
    socketRef.current?.emit('webrtc-signal',
      { booking_id: b.id, call_id: callId, type, data: signalData });
  };

  const flushIce = async (pc) => {
    const queued = pendingIceRef.current;
    pendingIceRef.current = [];
    for (const cand of queued) {
      try { await pc.addIceCandidate(cand); } catch { /* föråldrad kandidat */ }
    }
  };

  // Skapar peer + mikrofon för ett WebRTC-samtal. Kastar vid nekad mikrofon.
  const setupPeer = async (callId) => {
    if (pcRef.current && peerCallIdRef.current === callId) return pcRef.current;
    cleanupPeer();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
    localStreamRef.current = stream;
    const iceServers = dataRef.current?.voice?.webrtc?.ice_servers?.length
      ? dataRef.current.voice.webrtc.ice_servers
      : [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
    const pc = new RTCPeerConnection({ iceServers });
    pcRef.current = pc;
    peerCallIdRef.current = callId;
    setConnState('connecting');
    stream.getTracks().forEach(t => pc.addTrack(t, stream));
    pc.ontrack = (ev) => {
      const [remote] = ev.streams;
      if (remoteAudioRef.current && remote) {
        remoteAudioRef.current.srcObject = remote;
        remoteAudioRef.current.play?.().catch(() => {});
      }
    };
    pc.onicecandidate = (ev) => {
      if (ev.candidate) sendSignal(callId, 'ice', ev.candidate.toJSON());
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        setConnState('connected');
        sendSignal(callId, 'connected', null);
      } else if (['failed', 'disconnected'].includes(pc.connectionState)) {
        setConnState('failed');
      }
    };
    socketRef.current?.emit('webrtc-join', { booking_id: b.id, call_id: callId });
    return pc;
  };

  const handleSignal = async (signal) => {
    if (!signal || signal.booking_id !== b.id) return;
    const active = callRef.current;
    if (!active || active.id !== signal.call_id || active.provider !== 'webrtc') return;
    try {
      if (signal.type === 'offer') {
        // Bara den uppringda tar emot offer; svara först när hen tryckt Svara
        // (peer skapas då), annars buffra offern.
        if (active.callee_id !== user.id) return;
        if (!pcRef.current) { pendingOfferRef.current = signal.data; return; }
        const pc = pcRef.current;
        if (pc.signalingState !== 'stable' || pc.remoteDescription) return;
        await pc.setRemoteDescription(signal.data);
        await flushIce(pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendSignal(active.id, 'answer', pc.localDescription.toJSON());
      } else if (signal.type === 'answer') {
        const pc = pcRef.current;
        if (!pc || pc.remoteDescription) return;
        await pc.setRemoteDescription(signal.data);
        await flushIce(pc);
      } else if (signal.type === 'ice') {
        const pc = pcRef.current;
        if (!pc || !pc.remoteDescription) { pendingIceRef.current.push(signal.data); return; }
        try { await pc.addIceCandidate(signal.data); } catch { /* föråldrad */ }
      }
    } catch { setConnState('failed'); }
  };
  const handleSignalRef = useRef(handleSignal);
  handleSignalRef.current = handleSignal;

  useEffect(() => { load(); }, [b.id, b.status, b.dispute_status]); // eslint-disable-line
  useEffect(() => {
    const socket = io({ auth: { token: getToken() } });
    socketRef.current = socket;
    socket.on('booking-chat', (p) => { if (p?.booking_id === b.id) load(); });
    socket.on('booking-call', (p) => { if (p?.booking_id === b.id) load(); });
    socket.on('webrtc-signal', (signal) => handleSignalRef.current(signal));
    socket.on('connect', () => {
      const active = callRef.current;
      if (active?.provider === 'webrtc')
        socket.emit('webrtc-join', { booking_id: b.id, call_id: active.id });
    });
    const t = setInterval(load, 20000);
    return () => { clearInterval(t); socket.disconnect(); socketRef.current = null; cleanupPeer(); };
  }, [b.id]); // eslint-disable-line
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages.length]);
  useEffect(() => {
    if (!call) { cleanupPeer(); return; }
    // Hämta buffrade signaler (offer/ICE) när samtalsskärmen visas.
    if (call.provider === 'webrtc')
      socketRef.current?.emit('webrtc-join', { booking_id: b.id, call_id: call.id });
    const t = setInterval(() => { setNowTick(Date.now()); load(); }, 3000);
    return () => clearInterval(t);
  }, [call?.id, call?.status]); // eslint-disable-line

  const send = async (overrideText = '') => {
    const message = String(overrideText || text).trim();
    if (!message && !image) return;
    setBusy(true);
    try {
      const fd = new FormData();
      if (message) fd.append('message', message);
      if (image) fd.append('image', image);
      await apiUpload(`/api/bookings/${b.id}/chat`, fd);
      setText(''); setImage(null);
      if (fileRef.current) fileRef.current.value = '';
      await load();
    } catch (err) { showToast( err.message); }
    setBusy(false);
  };

  const callAction = async (path, body = {}, msg = '') => {
    setBusy(true);
    try {
      const res = await api(`/api/bookings/${b.id}/chat/${path}`, { method: 'POST', body });
      if (msg) showToast(msg);
      await load();
      return res;
    } catch (err) { showToast( err.message); return null; }
    finally { setBusy(false); }
  };

  // Ring: WebRTC om det stöds, annars testläge. Nekad mikrofon -> testläge.
  const startCall = async () => {
    setBusy(true);
    try {
      if (!canWebRtc) {
        await api(`/api/bookings/${b.id}/chat/call`, { method: 'POST', body: { mode: 'test' } });
        showToast('Testläge: WebRTC/mikrofon saknas, samtalet simuleras');
        await load();
        return;
      }
      const res = await api(`/api/bookings/${b.id}/chat/call`,
        { method: 'POST', body: { mode: 'webrtc' } });
      await load();
      try {
        const pc = await setupPeer(res.call.id);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendSignal(res.call.id, 'offer', pc.localDescription.toJSON());
        showToast('Ringer i appen (inga nummer visas)…');
      } catch {
        cleanupPeer();
        await api(`/api/bookings/${b.id}/chat/call/${res.call.id}/end`,
          { method: 'POST', body: {} }).catch(() => {});
        await api(`/api/bookings/${b.id}/chat/call`, { method: 'POST', body: { mode: 'test' } });
        showToast('Mikrofonen nekades – samtalet körs i testläge i stället');
        await load();
      }
    } catch (err) { showToast( err.message); }
    setBusy(false);
  };

  useEffect(() => {
    if (!autoCall || autoCallDoneRef.current || !data || isAdmin || !chat.open || call) return;
    autoCallDoneRef.current = true;
    startCall();
  }, [autoCall, data, chat.open, call?.id]); // eslint-disable-line

  // Svara: skapa peer, besvara buffrad offer om den kommit, markera svarat.
  const answerCall = async () => {
    if (!call) return;
    if (call.provider !== 'webrtc') {
      await callAction(`call/${call.id}/answer`);
      return;
    }
    setBusy(true);
    try {
      const pc = await setupPeer(call.id);
      if (pendingOfferRef.current && !pc.remoteDescription) {
        await pc.setRemoteDescription(pendingOfferRef.current);
        pendingOfferRef.current = null;
        await flushIce(pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendSignal(call.id, 'answer', pc.localDescription.toJSON());
      }
      await api(`/api/bookings/${b.id}/chat/call/${call.id}/answer`,
        { method: 'POST', body: {} });
      await load();
    } catch (err) {
      cleanupPeer();
      showToast('Kunde inte svara: ' + err.message + ' – kontrollera mikrofonbehörigheten.');
    }
    setBusy(false);
  };

  const endCall = async () => {
    if (!call) return;
    const callId = call.id;
    cleanupPeer();
    await callAction(`call/${callId}/end`, {}, 'Samtalet avslutat');
  };
  const declineCall = async () => {
    if (!call) return;
    const callId = call.id;
    cleanupPeer();
    await callAction(`call/${callId}/decline`, {}, 'Samtalet avvisat');
  };
  const toggleMute = () => {
    const track = localStreamRef.current?.getAudioTracks?.()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    setMuted(!track.enabled);
  };

  if (error && !data) {
    // Admin utan tvist / bokning utan motpart: visa bara förklaringen.
    return (
      <div className={"booking-chat" + (fullScreen ? " chat-fullscreen" : "")}>
        <strong><Icon name="message" size={17} /> Chatt med {otherName}</strong>
        <p className="muted small-text">{error}</p>
      </div>
    );
  }
  const incoming = call && call.status === 'ringing' && call.callee_id === user.id;
  const outgoing = call && call.status === 'ringing' && call.caller_id === user.id;
  const answeredAt = call?.answered_at
    ? new Date(String(call.answered_at).replace(' ', 'T') + 'Z').getTime() : null;
  const callSeconds = answeredAt ? (nowTick - answeredAt) / 1000 : 0;

  return (
    <div className={"booking-chat" + (fullScreen ? " chat-fullscreen" : "")}>
      <div className="chat-head">
        <strong><Icon name="message" size={17} /> Chatt med {otherName}
          {data?.other?.worker_code ? ` (${data.other.worker_code})` : ''}
          {b.chat_unread > 0 && <span className="badge disputed"> {b.chat_unread} olästa</span>}
        </strong>
        {!isAdmin && chat.open && !call && (
          <button className="btn chat-call-btn" disabled={busy} onClick={startCall}>
            <Icon name="phone" size={20} /> Ring i appen
          </button>
        )}
      </div>
      <p className="muted small-text">
        {isAdmin
          ? 'Admin-vy vid tvist: du kan läsa chatten men inte skriva i den.'
          : 'Skriv, skicka bilder och ring här i appen. Telefonnummer, e-post och länkar stoppas – privata nummer visas aldrig.'}
        {voice.test_mode
          ? 'Samtal körs i testläge (simulerad samtalsskärm).'
          : canWebRtc
            ? 'Samtalet går genom appen (WebRTC), inte via telefonnätet.'
            : 'Din webbläsare saknar WebRTC/mikrofon – samtal körs i testläge.'}
      </p>
      {!chat.open && <p className="warn-box">{chat.reason}</p>}
      {chat.open && chat.closes_at && (
        <p className="muted small-text">Chatten stängs {fmtTime(chat.closes_at)} (efter reklamationsfönstret).</p>
      )}

      {/* Fjärrljud för WebRTC-samtal (ingen video). */}
      <audio ref={remoteAudioRef} autoPlay playsInline hidden />

      {call && (
        <div className="call-screen" role="dialog" aria-label="Samtal i Dclean">
          <div className="call-avatar">{initials(otherName)}</div>
          <strong>{otherName}</strong>
          <span className="muted">
            {incoming && 'Ringer dig i Dclean…'}
            {outgoing && 'Ringer… (samtal i appen, inga nummer)'}
            {call.status === 'answered' && `Samtal pågår · ${fmtCallDuration(callSeconds)}`}
            {call.provider === 'webrtc' && call.status === 'answered' && connState === 'connecting' && ' · kopplar upp ljud…'}
            {call.provider === 'webrtc' && connState === 'connected' && ' · ljud anslutet'}
            {call.provider === 'webrtc' && connState === 'failed' && ' ·  ljudet kopplades inte – kontrollera nätverket eller skriv i chatten'}
            {call.test_mode && ' · testläge'}
          </span>
          <div className="call-actions">
            {incoming && (<>
              <button className="btn small" disabled={busy} onClick={answerCall}><Icon name="phone" size={15} /> Svara</button>
              <button className="btn ghost small" disabled={busy} onClick={declineCall}><Icon name="x" size={15} /> Avvisa</button>
            </>)}
            {outgoing && call.test_mode && (
              <button className="btn ghost small" disabled={busy}
                onClick={() => callAction(`call/${call.id}/answer`, { simulate: true },
                  'Testläge: motparten svarade (simulerat)')}>
                 Simulera svar (test)
              </button>
            )}
            {call.status === 'answered' && call.provider === 'webrtc' && (
              <button className="btn ghost small" disabled={busy} onClick={toggleMute}>
                <Icon name={muted ? 'mic' : 'micOff'} size={15} /> {muted ? 'Sätt på mikrofon' : 'Stäng av mikrofon'}
              </button>
            )}
            <button className="btn small call-end" disabled={busy} onClick={endCall}>
              <Icon name="phone" size={15} /> Lägg på
            </button>
          </div>
        </div>
      )}

      <div className="chat-messages" ref={scrollRef}>
        {messages.length === 0
          ? <p className="muted small-text">Inga meddelanden ännu.{chat.open && !isAdmin ? 'Säg hej eller fråga om portkod, parkering eller husdjur.' : ''}</p>
          : messages.map(m => (
            <div key={m.id} className={'chat-bubble' + (m.sender_id === user.id ? ' mine' : '')}>
              <strong>{m.sender_id === user.id ? 'Du' : m.sender_name}</strong>
              <span className="muted small-text"> · {fmtTime(m.created_at)}</span>
              {m.body && <p>{cleanSystemText(m)}</p>}
              {m.has_image && <ChatImage url={m.image_url} />}
            </div>
          ))}
      </div>

      {!isAdmin && chat.open && (
        <div className="quick-messages" aria-label="Snabbmeddelanden">
          {(user?.role === 'worker'
            ? ['Hej! Jag är på väg.', 'Jag är framme nu.', 'Jag blir lite sen.', 'Tack!']
            : ['Hej!', 'Välkommen!', 'Jag är hemma.', 'Tack så mycket!']
          ).map(q => (
            <button key={q} type="button" disabled={busy} onClick={() => send(q)}>{q}</button>
          ))}
        </div>
      )}
      {!isAdmin && chat.open && (
        <div className="chat-compose">
          <input value={text} onChange={e => setText(e.target.value)} maxLength={1000}
            placeholder="Skriv meddelande…" aria-label="Skriv meddelande"
            onKeyDown={e => { if (e.key === 'Enter') send(); }} />
          <label className="btn ghost chat-attach" aria-label="Skicka bild">
            <Icon name="camera" size={18} />{image ? <Icon name="check" size={14} /> : null}
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden
              onChange={e => setImage(e.target.files?.[0] || null)} />
          </label>
          <button className="btn chat-send" disabled={busy || (!text.trim() && !image)} onClick={() => send()}>
            Skicka
          </button>
          {image && <span className="muted small-text"> {image.name}</span>}
        </div>
      )}
      {(data?.calls || []).length > 0 && (
        <p className="muted small-text">
          Senaste samtal: {data.calls.slice(0, 3).map(c =>
            `${fmtTime(c.started_at)} (${{ ended: 'genomfört', declined: 'avvisat', missed: 'missat', ringing: 'ringer', answered: 'pågår' }[c.status] || c.status}${c.duration_seconds ? ', ' + fmtCallDuration(c.duration_seconds) : ''}${c.provider === 'webrtc' ? ', i appen' : ', test'})`
          ).join(' · ')}
        </p>
      )}
    </div>
  );
}
