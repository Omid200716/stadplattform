// Postgres-worker: körs i en egen tråd (worker_threads) och äger den
// riktiga pg-anslutningen. Huvudtråden (pg-bridge.js) skickar en fråga i
// taget via SharedArrayBuffer och blockerar synkront tills svaret kommer,
// så resten av appen kan behålla sitt synkrona SQLite-API oförändrat.
//
// Protokoll (delat minne):
//   Int32 header: [0]=readyFlag [1]=resFlag [2]=resLen [3]=reqLen
//   Bytes från offset 64: request-JSON (första 1 MB), därefter response-JSON.
const { workerData, parentPort } = require('worker_threads');
const { Client, types } = require('pg');

// COUNT(*) och andra int8 ska bli vanliga JS-tal, inte strängar.
types.setTypeParser(20, (v) => parseInt(v, 10));       // int8
types.setTypeParser(1700, (v) => parseFloat(v));       // numeric

const { sab, headerBytes, reqCapacity, connectionString } = workerData;
const header = new Int32Array(sab, 0, 4);
const bytes = new Uint8Array(sab);
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function sslConfig(url) {
  if (/sslmode=disable/i.test(url)) return false;
  let host = '';
  try { host = new URL(url).hostname; } catch { /* ogiltig URL -> pg får fela */ }
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return false;
  // Supabase/Render m.fl. kräver SSL; deras certifikatkedja valideras inte
  // mot systemets CA-lager i alla miljöer, därav rejectUnauthorized=false.
  return { rejectUnauthorized: false };
}

let client = null;
let connecting = null;
async function getClient() {
  if (client) return client;
  if (!connecting) {
    connecting = (async () => {
      const c = new Client({
        connectionString,
        ssl: sslConfig(connectionString),
        connectionTimeoutMillis: 30000,
        query_timeout: 60000,
        statement_timeout: 60000,
        keepAlive: true,
      });
      c.on('error', () => { if (client === c) client = null; });
      await c.connect();
      client = c;
      return c;
    })().finally(() => { connecting = null; });
  }
  return connecting;
}

function respond(payload) {
  const data = encoder.encode(JSON.stringify(payload));
  const resOffset = headerBytes + reqCapacity;
  if (data.length > bytes.length - resOffset) {
    const err = encoder.encode(JSON.stringify({
      ok: false,
      error: { message: `Databassvaret är för stort (${data.length} byte) för den synkrona Postgres-bryggan.` },
    }));
    bytes.set(err, resOffset);
    Atomics.store(header, 2, err.length);
  } else {
    bytes.set(data, resOffset);
    Atomics.store(header, 2, data.length);
  }
  Atomics.store(header, 1, 1);
  Atomics.notify(header, 1);
}

let queue = Promise.resolve();
parentPort.on('message', () => {
  queue = queue.then(async () => {
    const reqLen = Atomics.load(header, 3);
    const req = JSON.parse(decoder.decode(bytes.subarray(headerBytes, headerBytes + reqLen)));
    try {
      const c = await getClient();
      const result = await c.query(req.sql, req.params && req.params.length ? req.params : undefined);
      // Flera satser (exec) ger en array av resultat i pg.
      const last = Array.isArray(result) ? result[result.length - 1] : result;
      respond({
        ok: true,
        rows: (last && last.rows) || [],
        rowCount: (last && last.rowCount) || 0,
      });
    } catch (e) {
      // Trasig anslutning: kasta klienten så nästa fråga kopplar upp igen.
      if (e && (e.code === 'ECONNRESET' || e.code === 'EPIPE' || /terminat|closed|not queryable/i.test(e.message || ''))) {
        try { if (client) client.end().catch(() => {}); } catch { /* redan stängd */ }
        client = null;
      }
      respond({
        ok: false,
        error: { message: e.message || String(e), code: e.code || '' },
      });
    }
  });
});

// Koppla upp direkt vid start så första riktiga frågan går snabbt, och
// signalera till huvudtråden att workern lever (även om uppkopplingen
// skulle fela – felet rapporteras då vid första frågan i stället).
getClient()
  .catch(() => { /* rapporteras vid första frågan */ })
  .finally(() => {
    Atomics.store(header, 0, 1);
    Atomics.notify(header, 0);
  });

// Håll anslutningen varm genom Supabase-poolern under testperioden.
setInterval(() => { getClient().then(c => c.query('SELECT 1')).catch(() => {}); }, 4 * 60 * 1000).unref();
