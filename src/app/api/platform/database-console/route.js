import { NextResponse } from 'next/server';
import { getDatabaseConsolePool } from '@/lib/db.js';
import { requirePlatformAdmin } from '@/lib/platform/guard.js';

export const runtime = 'nodejs';
export const maxDuration = 60;

const noStore = { 'Cache-Control': 'private, no-store' };
const MAX_SCRIPT_LENGTH = 50_000;
const MAX_RETURNED_ROWS = 250;
const CONFIRMATION_PHRASE = 'RUN DATABASE SQL';
const FORBIDDEN_FIRST_WORDS = new Set([
  'BEGIN', 'START', 'COMMIT', 'END', 'ROLLBACK', 'ABORT', 'SAVEPOINT', 'RELEASE',
  'PREPARE', 'SET', 'RESET', 'DISCARD',
]);

function hasForbiddenTransactionCommand(sql) {
  let state = 'normal';
  let blockDepth = 0;
  let dollarDelimiter = '';
  let statementStart = true;
  let firstWord = '';

  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index];
    const next = sql[index + 1];

    if (state === 'line-comment') {
      if (char === '\n') state = 'normal';
      continue;
    }
    if (state === 'block-comment') {
      if (char === '/' && next === '*') { blockDepth += 1; index += 1; }
      else if (char === '*' && next === '/') { blockDepth -= 1; index += 1; if (blockDepth === 0) state = 'normal'; }
      continue;
    }
    if (state === 'single-quote') {
      if (char === "'" && next === "'") index += 1;
      else if (char === "'") state = 'normal';
      else if (char === '\\') index += 1;
      continue;
    }
    if (state === 'double-quote') {
      if (char === '"' && next === '"') index += 1;
      else if (char === '"') state = 'normal';
      continue;
    }
    if (state === 'dollar-quote') {
      if (sql.startsWith(dollarDelimiter, index)) {
        index += dollarDelimiter.length - 1;
        state = 'normal';
      }
      continue;
    }

    if (char === '-' && next === '-') { state = 'line-comment'; index += 1; continue; }
    if (char === '/' && next === '*') { state = 'block-comment'; blockDepth = 1; index += 1; continue; }
    if (char === "'") { state = 'single-quote'; if (statementStart) statementStart = false; continue; }
    if (char === '"') { state = 'double-quote'; if (statementStart) statementStart = false; continue; }
    if (char === '$') {
      const delimiter = sql.slice(index).match(/^\$[A-Za-z_0-9]*\$/)?.[0];
      if (delimiter) { dollarDelimiter = delimiter; state = 'dollar-quote'; if (statementStart) statementStart = false; index += delimiter.length - 1; continue; }
    }
    if (char === ';') {
      if (FORBIDDEN_FIRST_WORDS.has(firstWord)) return firstWord;
      firstWord = '';
      statementStart = true;
      continue;
    }
    if (statementStart && /\s/.test(char)) continue;
    if (statementStart && /[A-Za-z_]/.test(char)) {
      let end = index + 1;
      while (end < sql.length && /[A-Za-z_0-9$]/.test(sql[end])) end += 1;
      firstWord = sql.slice(index, end).toUpperCase();
      statementStart = false;
      index = end - 1;
      continue;
    }
    if (statementStart) statementStart = false;
  }

  return FORBIDDEN_FIRST_WORDS.has(firstWord) ? firstWord : null;
}

function resultSummary(result) {
  const rows = Array.isArray(result.rows) ? result.rows : [];
  return {
    command: result.command || 'UNKNOWN',
    rowCount: result.rowCount ?? rows.length,
    columns: result.fields?.map((field) => field.name) || [],
    rows: rows.slice(0, MAX_RETURNED_ROWS),
    truncated: rows.length > MAX_RETURNED_ROWS,
  };
}

async function requirePlatformSuperadmin(request, { write = false } = {}) {
  const access = await requirePlatformAdmin(request, { write });
  if (access.response) return access.response;
  if (access.user.role !== 'super_admin') {
    return NextResponse.json({ success: false, error: 'Developer company platform superadmin access is required.' }, { status: 403, headers: noStore });
  }
  return access.user;
}

export async function POST(request) {
  let script = '';
  let permission;
  const startedAt = Date.now();
  try {
    permission = await requirePlatformSuperadmin(request, { write: true });
    if (permission instanceof NextResponse) return permission;

    const body = await request.json();
    script = typeof body.sql === 'string' ? body.sql.trim() : '';
    if (!script) return NextResponse.json({ success: false, error: 'Paste a PostgreSQL script first.' }, { status: 400, headers: noStore });
    if (script.length > MAX_SCRIPT_LENGTH) return NextResponse.json({ success: false, error: `SQL script exceeds the ${MAX_SCRIPT_LENGTH.toLocaleString()} character limit.` }, { status: 413, headers: noStore });
    if (body.confirmation !== CONFIRMATION_PHRASE) return NextResponse.json({ success: false, error: `Type ${CONFIRMATION_PHRASE} to confirm execution.` }, { status: 400, headers: noStore });
    const forbiddenCommand = hasForbiddenTransactionCommand(script);
    if (forbiddenCommand) return NextResponse.json({ success: false, error: `${forbiddenCommand} is managed by the console transaction and cannot appear in the pasted script.` }, { status: 400, headers: noStore });

    const client = await getDatabaseConsolePool().connect();
    let summaries = [];
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL statement_timeout = '45s'");
      await client.query("SET LOCAL lock_timeout = '5s'");
      await client.query("SET LOCAL idle_in_transaction_session_timeout = '10s'");
      const results = await client.query(script);
      const resultList = Array.isArray(results) ? results : [results];
      summaries = resultList.map(resultSummary);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      return NextResponse.json({ success: false, error: error.message || 'SQL execution failed' }, { status: 400, headers: noStore });
    } finally {
      client.release();
    }

    const durationMs = Date.now() - startedAt;
    return NextResponse.json({ success: true, results: summaries, duration_ms: durationMs }, { headers: noStore });
  } catch (error) {
    return NextResponse.json({ success: false, error: error.message || 'Could not execute SQL script' }, { status: 500, headers: noStore });
  }
}
