// Synkron Postgres-brygga med samma API som Node:s node:sqlite:
//
//   const db = createPostgresDb(process.env.DATABASE_URL);
//   db.prepare('SELECT * FROM users WHERE id=?').get(id);
//   db.prepare('INSERT INTO users(name) VALUES(?)').run(name); // {lastInsertRowid, changes}
//   db.exec('CREATE TABLE IF NOT EXISTS …');
//
// Varför synkront? Hela appen (97 routes, chatt, live-uppdrag, seed) är
// skriven mot det synkrona SQLite-API:t. Bryggan låter samma kod köra mot
// Postgres (Supabase) i testdeployen utan en riskabel omskrivning till
// async överallt. Priset: varje fråga blockerar event-loopen i några
// millisekunder medan workern svarar – helt okej för en testdeploy med
// en instans, men vid riktig lansering med många samtidiga användare bör
// backend skrivas om till async pg (eller köras på en egen server).
//
// Frågor skickas en i taget till pg-worker.js via SharedArrayBuffer;
// huvudtråden väntar med Atomics.wait. SQL översätts i sql-translate.js.
const path = require('path');
const { Worker } = require('worker_threads');
const { translate } = require('./sql-translate');

const HEADER_BYTES = 64;
const REQ_CAPACITY = 1024 * 1024;          // 1 MB request
const RES_CAPACITY = 64 * 1024 * 1024;     // 64 MB response
const QUERY_TIMEOUT_MS = 90000;

function createPostgresDb(connectionString) {
  const sab = new SharedArrayBuffer(HEADER_BYTES + REQ_CAPACITY + RES_CAPACITY);
  const header = new Int32Array(sab, 0, 4); // [ready, resFlag, resLen, reqLen]
  const bytes = new Uint8Array(sab);
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  const worker = new Worker(path.join(__dirname, 'pg-worker.js'), {
    workerData: { sab, headerBytes: HEADER_BYTES, reqCapacity: REQ_CAPACITY, connectionString },
  });
  worker.unref();
  let workerError = null;
  worker.on('error', (e) => { workerError = e; });

  // Vänta tills workern försökt koppla upp (eller max ~35 s; första frågan
  // väntar sedan själv om uppkopplingen fortfarande pågår).
  const readyDeadline = Date.now() + 35000;
  while (Atomics.load(header, 0) === 0 && Date.now() < readyDeadline) {
    Atomics.wait(header, 0, 0, 5000);
  }

  function query(sql, params) {
    if (workerError) throw new Error('Postgres-workern kraschade: ' + workerError.message);
    // SQLite-semantik: undefined lagras som NULL, boolean som 1/0.
    const cleanParams = (params || []).map(p =>
      p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p);
    const data = encoder.encode(JSON.stringify({ sql, params: cleanParams }));
    if (data.length > REQ_CAPACITY) {
      throw new Error(`Databasfrågan är för stor (${data.length} byte) för den synkrona Postgres-bryggan.`);
    }
    bytes.set(data, HEADER_BYTES);
    Atomics.store(header, 3, data.length);
    Atomics.store(header, 1, 0);
    worker.postMessage('query');
    const deadline = Date.now() + QUERY_TIMEOUT_MS;
    while (Atomics.load(header, 1) === 0) {
      const left = deadline - Date.now();
      if (left <= 0) {
        throw new Error('Postgres-frågan tog för lång tid (timeout). Kontrollera DATABASE_URL och att Supabase-projektet är igång (gratisprojekt pausas efter en veckas inaktivitet).');
      }
      Atomics.wait(header, 1, 0, Math.min(left, 5000));
      if (workerError) throw new Error('Postgres-workern kraschade: ' + workerError.message);
    }
    const resLen = Atomics.load(header, 2);
    const resOffset = HEADER_BYTES + REQ_CAPACITY;
    const payload = JSON.parse(decoder.decode(bytes.subarray(resOffset, resOffset + resLen)));
    if (!payload.ok) {
      const err = new Error(payload.error.message);
      err.code = payload.error.code;
      // Befintlig kod letar efter 'UNIQUE' i felmeddelandet (SQLite-stil).
      if (payload.error.code === '23505' && !/UNIQUE/i.test(err.message)) {
        err.message = 'UNIQUE constraint failed: ' + err.message;
      }
      throw err;
    }
    return payload;
  }

  return {
    prepare(sql) {
      return {
        get(...params) {
          const translated = translate(sql);
          if (translated === null) return undefined;
          const { rows } = query(translated, params);
          return rows[0];
        },
        all(...params) {
          const translated = translate(sql);
          if (translated === null) return [];
          return query(translated, params).rows;
        },
        run(...params) {
          const translated = translate(sql, { forRun: true });
          if (translated === null) return { changes: 0, lastInsertRowid: 0 };
          const { rows, rowCount } = query(translated, params);
          return {
            changes: rowCount,
            lastInsertRowid: rows[0] && rows[0].id != null ? Number(rows[0].id) : 0,
          };
        },
      };
    },
    exec(sql) {
      const translated = translate(sql);
      if (translated === null || !translated.trim()) return;
      query(translated, []);
    },
  };
}

module.exports = { createPostgresDb };
