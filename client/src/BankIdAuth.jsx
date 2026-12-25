import { useState } from 'react';
import { api, setToken } from './api.js';
import Icon from './Icon.jsx';

/* Mobilt BankID som huvudväg (testläge): separat kund/arbetare.
   BankID ger namn + ålder, inte adress – adressen bekräftas på karta.
   E-postinloggning finns kvar som reserv i Auth-formuläret. */
export default function BankIdAuth({ role, purpose, onAuthed, showToast }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [dob, setDob] = useState('');
  const [testId, setTestId] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [postal, setPostal] = useState('');
  const [city, setCity] = useState('');
  const [terms, setTerms] = useState(false);
  const [addressStep, setAddressStep] = useState(null);
  const isWorker = role === 'worker';

  const confirm = async () => {
    setBusy(true);
    try {
      const start = await api('/api/auth/bankid/start', { method: 'POST', body: { role, purpose } });
      const d = await api('/api/auth/bankid/complete', { method: 'POST', body: {
        reference: start.reference, simulated: true,
        identity: { name, date_of_birth: dob, test_identity_id: testId },
        accept_terms: terms, email, phone, address, postal_code: postal, city,
        address_confirmed: Boolean(address && postal && city),
      } });
      setToken(d.token);
      if (d.created && d.address_confirmation_required) {
        setAddressStep(d.user);
        showToast('BankID klart – bekräfta din adress på kartan.');
      } else {
        showToast(d.created ? 'Konto skapat med Mobilt BankID' : 'Inloggad med Mobilt BankID');
        onAuthed(d.user);
      }
    } catch (err) { showToast(err.message); }
    setBusy(false);
  };

  const saveAddress = async () => {
    setBusy(true);
    try {
      const d = await api('/api/me/address/confirm', { method: 'POST',
        body: { address, postal_code: postal, city } });
      showToast('Adressen är bekräftad och sparad på kartan.');
      onAuthed(d.user);
    } catch (err) { showToast(err.message); }
    setBusy(false);
  };

  if (addressStep) return (
    <div className="bankid-box" role="region" aria-label="Bekräfta adress">
      <h3>Bekräfta din adress på kartan</h3>
      <p className="muted">Mobilt BankID ger namn och ålder, men inte adress. Bekräfta adressen här så sparas platsen samtidigt för planering och närmaste bokningar.</p>
      <label>Adress</label>
      <input value={address} onChange={e => setAddress(e.target.value)} autoComplete="street-address" />
      <div className="form-grid">
        <div><label>Postnummer</label>
          <input value={postal} onChange={e => setPostal(e.target.value)} autoComplete="postal-code" /></div>
        <div><label>Stad</label>
          <input value={city} onChange={e => setCity(e.target.value)} autoComplete="address-level2" /></div>
      </div>
      <button type="button" className="btn block" disabled={busy} onClick={saveAddress}>
        {busy ? 'Sparar…' : 'Bekräfta adress på kartan'}
      </button>
      <button type="button" className="btn ghost block" disabled={busy}
        onClick={() => onAuthed(addressStep)}>Gör det senare i profilen</button>
    </div>
  );

  return (
    <div className="bankid-box">
      <button type="button" className="btn block bankid-btn" aria-expanded={open}
        onClick={() => setOpen(!open)}>
        <Icon name="shield" size={18} /> Fortsätt med Mobilt BankID
        {purpose === 'register' ? (isWorker ? ' som arbetare' : ' som kund') : ''}
      </button>
      <p className="muted small-text" style={{ textAlign: 'center', marginTop: 8 }}>
        Enklast och säkrast. Du måste vara minst 18 år. Ett konto per person.
      </p>
      {open && (
        <div className="bankid-test" role="region" aria-label="Mobilt BankID testläge">
          <strong>TESTLÄGE – Mobilt BankID</strong>
          <p className="muted">Simulerad signering. Ange aldrig personnummer eller BankID-kod här.
            I testläget skriver du testnamn och testfödelsedatum; riktig BankID ger detta automatiskt.</p>
          <label>Namn från BankID (test)</label>
          <input value={name} onChange={e => setName(e.target.value)} autoComplete="name" />
          <label>Födelsedatum från BankID (test)</label>
          <input type="date" value={dob} onChange={e => setDob(e.target.value)} />
          <label>Testidentitet <span className="opt">(simulerar unik person, valfritt)</span></label>
          <input value={testId} onChange={e => setTestId(e.target.value)}
            placeholder="T.ex. testperson-1" autoComplete="off" />
          {purpose === 'register' && (<>
            <label>E-post <span className="opt">(valfritt, för kvitton)</span></label>
            <input type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" />
            <label>Mobilnummer <span className="opt">(valfritt nu)</span></label>
            <input value={phone} onChange={e => setPhone(e.target.value)} autoComplete="tel" />
            <label>Adress <span className="opt">(bekräftas på karta)</span></label>
            <input value={address} onChange={e => setAddress(e.target.value)} autoComplete="street-address" />
            <div className="form-grid">
              <div><label>Postnummer</label>
                <input value={postal} onChange={e => setPostal(e.target.value)} autoComplete="postal-code" /></div>
              <div><label>Stad</label>
                <input value={city} onChange={e => setCity(e.target.value)} autoComplete="address-level2" /></div>
            </div>
            <label className="check-row">
              <input type="checkbox" checked={terms} onChange={e => setTerms(e.target.checked)} />
              <span>Jag godkänner användarvillkoren, 18-årsgränsen och Trygghetsgarantin.</span>
            </label>
          </>)}
          <button type="button" className="btn block" disabled={busy} onClick={confirm}>
            {busy ? 'Väntar på BankID…' : 'Bekräfta test-signering'}
          </button>
        </div>
      )}
    </div>
  );
}
