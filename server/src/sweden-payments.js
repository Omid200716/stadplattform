// Swish och Mobilt BankID – förberett för riktig koppling, körs i TESTLÄGE.
//
// Riktig koppling kräver:
// - Swish Handel: avtal med bank, Swish-nummer för företag, certifikat
//   (SWISH_CERT_PATH/SWISH_KEY_PATH) mot Swish API (SWISH_API_URL).
// - Mobilt BankID: avtal via leverantör, t.ex. Criipto eller Signicat
//   (BANKID_PROVIDER, BANKID_API_URL, BANKID_CLIENT_ID/SECRET).
//
// I testläge simuleras flödena lokalt. Inga riktiga personnummer eller
// BankID-koder samlas in eller lagras.
const crypto = require('crypto');

// Testläge är standard tills en riktig leverantör är konfigurerad
// (provider + API-URL). BANKID_TEST_MODE=0/false/no/off stänger av simulering.
const bankIdTestMode = () => !['0', 'false', 'no', 'off'].includes(String(process.env.BANKID_TEST_MODE || '').trim().toLowerCase())
  && !(process.env.BANKID_PROVIDER && process.env.BANKID_API_URL);
const swishTestMode = () => process.env.SWISH_TEST_MODE !== '0' && !process.env.SWISH_MERCHANT_NUMBER;

function normalizeSwishNumber(value) {
  let n = String(value || '').replace(/[\s-]/g, '');
  if (n.startsWith('+46')) n = '0' + n.slice(3);
  if (n.startsWith('46') && n.length === 11) n = '0' + n.slice(2);
  return n;
}
function isValidSwishNumber(value) {
  return /^07\d{8}$/.test(normalizeSwishNumber(value));
}
function maskSwish(value) {
  const n = normalizeSwishNumber(value);
  return n ? 'Swish ••••' + n.slice(-4) : '';
}

// Simulerad BankID-session (testläge). I skarp drift ersätts detta av
// leverantörens API: starta order -> användaren signerar i BankID-appen
// -> collect/poll -> verifierad identitet.
function startBankIdSession(userId) {
  return {
    reference: 'bankid-test-' + crypto.randomUUID(),
    autostart_token: 'test-' + crypto.randomBytes(8).toString('hex'),
    qr_hint: 'TESTLÄGE: ingen riktig QR-kod – tryck "Simulera BankID-signering".',
    provider: 'bankid_test',
    test_mode: true,
  };
}

// Simulerad Swish-betalning från kund (testläge). I skarp drift skapas en
// betalningsbegäran mot Swish API och status hämtas via callback/polling.
function createSwishPayment(bookingId, amount, payerNumber) {
  return {
    reference: 'DC-' + bookingId + '-' + crypto.randomBytes(3).toString('hex').toUpperCase(),
    status: 'held', // hålls av Dclean tills arbetet är slutfört
    method: 'swish_test',
    payer_masked: maskSwish(payerNumber),
    message: `TESTLÄGE: Swish-betalning på ${amount} kr simulerades från ${maskSwish(payerNumber)}. Inga riktiga pengar drogs.`,
    test_mode: true,
  };
}

module.exports = {
  bankIdTestMode, swishTestMode,
  normalizeSwishNumber, isValidSwishNumber, maskSwish,
  startBankIdSession, createSwishPayment,
};
