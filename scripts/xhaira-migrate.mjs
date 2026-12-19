#!/usr/bin/env node
/**
 * Xhaira migration helper. Run by the Xhaira team, never by the app.
 *
 *   node scripts/xhaira-migrate.mjs --check              read-only: list files not yet applied
 *   node scripts/xhaira-migrate.mjs <file.sql>           apply one file, then record it
 *   node scripts/xhaira-migrate.mjs --baseline <number>  record files numbered <= number as already applied
 *
 * Connection: MIGRATION_DATABASE_URL, else DATABASE_URL, from the environment
 * or .env.local. Use the DIRECT (non "-pooler") Neon host for DDL.
 * Prints only the database host, never credentials.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { config as loadEnv } from 'dotenv';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = path.join(root, 'migrations');
loadEnv({ path: path.join(root, '.env.local') });

const TABLE = 'public.xhaira_schema_migrations';

/** Forward migration files only (".down.sql" files are rollbacks, not tracked). */
export function listMigrationFiles(dir = migrationsDir) {
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
    .sort((a, b) => migrationNumber(a) - migrationNumber(b) || a.localeCompare(b));
}

export function migrationNumber(filename) {
  const match = /^(\d+)/.exec(filename);
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
}

export function pendingMigrations(files, applied) {
  const done = new Set(applied);
  return files.filter((f) => !done.has(f));
}

async function connect() {
  const connectionString = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
  if (!connectionString) throw new Error('Set MIGRATION_DATABASE_URL or DATABASE_URL.');
  const host = new URL(connectionString).hostname;
  console.log(`[xhaira-migrate] database host: ${host}`);
  if (host.includes('-pooler')) {
    console.warn('[xhaira-migrate] warning: this is the pooled host. Prefer the direct host for migrations.');
  }
  const client = new pg.Client({ connectionString });
  await client.connect();
  // App URLs may set role=xhaira_runtime in startup options; DDL needs the login role.
  await client.query('RESET ROLE');
  return client;
}

async function appliedFiles(client) {
  const exists = await client.query(`SELECT to_regclass($1) AS t`, [TABLE]);
  if (!exists.rows[0].t) return null;
  const { rows } = await client.query(`SELECT filename FROM ${TABLE}`);
  return rows.map((r) => r.filename);
}

async function main() {
  const [arg, value] = process.argv.slice(2);
  if (!arg) {
    console.log('Usage: --check | <file.sql> | --baseline <number>');
    process.exit(1);
  }
  const client = await connect();
  try {
    const files = listMigrationFiles();

    if (arg === '--check') {
      const applied = await appliedFiles(client);
      if (!applied) {
        console.log('Tracking table missing. Apply 1003_xhaira_schema_migrations.sql first.');
        process.exitCode = 2;
        return;
      }
      const pending = pendingMigrations(files, applied);
      if (pending.length === 0) console.log('All migrations are recorded as applied.');
      else {
        console.log(`${pending.length} migration(s) not recorded as applied:`);
        for (const f of pending) console.log(`  - ${f}`);
        process.exitCode = 3;
      }
      return;
    }

    if (arg === '--baseline') {
      const upTo = Number(value);
      if (!Number.isFinite(upTo)) throw new Error('--baseline needs a migration number, e.g. 1001');
      const baseline = files.filter((f) => migrationNumber(f) <= upTo);
      await client.query('BEGIN');
      for (const f of baseline) {
        await client.query(
          `INSERT INTO ${TABLE} (filename, source) VALUES ($1, 'baseline') ON CONFLICT (filename) DO NOTHING`,
          [f]
        );
      }
      await client.query('COMMIT');
      console.log(`Recorded ${baseline.length} file(s) up to ${upTo} as baseline.`);
      return;
    }

    const filename = path.basename(arg);
    if (!files.includes(filename)) throw new Error(`Not a forward migration in migrations/: ${filename}`);
    const applied = await appliedFiles(client);
    if (applied?.includes(filename)) {
      console.log(`${filename} is already recorded as applied. Nothing to do.`);
      return;
    }
    if (!applied && !filename.startsWith('1003_')) {
      throw new Error('Tracking table missing. Apply 1003_xhaira_schema_migrations.sql first.');
    }
    const sql = fs.readFileSync(path.join(migrationsDir, filename), 'utf8');
    console.log(`Applying ${filename} ...`);
    await client.query(sql);
    await client.query(
      `INSERT INTO ${TABLE} (filename, source) VALUES ($1, 'script') ON CONFLICT (filename) DO NOTHING`,
      [filename]
    );
    console.log(`Applied and recorded ${filename}.`);
  } finally {
    await client.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[xhaira-migrate] failed: ${error.message}`);
    process.exit(1);
  });
}
