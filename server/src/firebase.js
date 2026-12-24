// Valfritt Firebase-stöd (Firestore via REST).
// Appen fungerar helt utan Firebase med lokal SQLite-databas.
// Sätt FIREBASE_PROJECT_ID och FIREBASE_API_KEY i server/.env för att
// spegla användarprofiler (utan lösenord/bankuppgifter) till Firestore.
// Se README för hur du skapar ett Firebase-projekt och säkerhetsregler.
const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || '';
const API_KEY = process.env.FIREBASE_API_KEY || '';

function firebaseEnabled() {
  return Boolean(PROJECT_ID && API_KEY);
}

function toFirestoreFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === undefined) continue;
    if (typeof v === 'number') fields[k] = Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    else if (typeof v === 'boolean') fields[k] = { booleanValue: v };
    else fields[k] = { stringValue: String(v) };
  }
  return fields;
}

// Speglar en användarprofil till Firestore collection "users".
// Misslyckas tyst (loggas) – lokal databas är alltid källan till sanning.
async function mirrorUser(user) {
  if (!firebaseEnabled() || !user) return false;
  const safe = {
    name: user.name, email: user.email, role: user.role, status: user.status,
    phone: user.phone || '', phone_verified: Boolean(user.phone_verified),
    city: user.city || '', postal_code: user.postal_code || '',
    area: user.area || '', bio: user.bio || '', hourly_rate: user.hourly_rate || 0,
    rating_avg: user.rating_avg || 0, rating_count: user.rating_count || 0,
    updated_at: new Date().toISOString(),
  };
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/users/${user.id}?key=${API_KEY}`;
  try {
    const res = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: toFirestoreFields(safe) }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) console.warn('Firebase-spegling misslyckades:', res.status);
    return res.ok;
  } catch (e) {
    console.warn('Firebase-spegling misslyckades:', e.message);
    return false;
  }
}

module.exports = { firebaseEnabled, mirrorUser };
