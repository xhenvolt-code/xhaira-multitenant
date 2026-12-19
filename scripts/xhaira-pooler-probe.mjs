#!/usr/bin/env node
/**
 * Xhaira pooler probe — READ-ONLY. Run by the Xhaira team.
 *
 *   node scripts/xhaira-pooler-probe.mjs
 *
 * Question it answers: through the DATABASE_URL Xhaira uses in production, does
 * a session-level setting made in one statement still apply to the next
 * statement on the same client? src/lib/db.js (before the fix) relied on that
 * for `SET ROLE xhaira_runtime` and `app.organization_id`.
 *
 * It sets a private probe setting (app.xhaira_probe, not used by the app) on
 * several concurrent clients, then reads it back in separate statements. It
 * writes no rows and changes no schema. Prints only the host and counts.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { config as loadEnv } from 'dotenv';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadEnv({ path: path.join(root, '.env.local') });

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('Set DATABASE_URL (the same value Xhaira uses on Vercel).');
  process.exit(1);
}

const CLIENTS = Number(process.env.PROBE_CLIENTS || 8);
const READS = Number(process.env.PROBE_READS || 25);

async function probeClient(index) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  const expected = `probe-${process.pid}-${index}`;
  let lost = 0;
  let foreign = 0;
  const backends = new Set();
  try {
    await client.query("SELECT set_config('app.xhaira_probe', $1, false)", [expected]);
    for (let i = 0; i < READS; i++) {
      const { rows } = await client.query(
        "SELECT current_setting('app.xhaira_probe', true) AS v, pg_backend_pid() AS pid"
      );
      backends.add(rows[0].pid);
      if (!rows[0].v) lost++;
      else if (rows[0].v !== expected) foreign++;
    }
    // Leave nothing behind on the backend.
    await client.query("SELECT set_config('app.xhaira_probe', '', false)");
  } finally {
    await client.end();
  }
  return { lost, foreign, backends: backends.size };
}

const host = new URL(connectionString).hostname;
console.log(`Host: ${host}${host.includes('-pooler') ? '  (Neon pooled endpoint)' : ''}`);
console.log(`Clients: ${CLIENTS}, reads per client: ${READS}`);

const results = await Promise.all(Array.from({ length: CLIENTS }, (_, i) => probeClient(i)));
const total = CLIENTS * READS;
const lost = results.reduce((s, r) => s + r.lost, 0);
const foreign = results.reduce((s, r) => s + r.foreign, 0);
const multiBackend = results.filter((r) => r.backends > 1).length;

console.log(`Reads where the setting was missing:              ${lost}/${total}`);
console.log(`Reads that saw ANOTHER client's setting:          ${foreign}/${total}`);
console.log(`Clients whose statements hit >1 server backend:  ${multiBackend}/${CLIENTS}`);
if (lost || foreign || multiBackend) {
  console.log('RESULT: session-level settings are NOT reliable on this connection (confirms RC-1).');
} else {
  console.log('RESULT: settings held in this run. Re-run with PROBE_CLIENTS=30 to add load before concluding.');
}
