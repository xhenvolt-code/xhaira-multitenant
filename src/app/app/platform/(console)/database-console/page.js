'use client';

import { useState } from 'react';
import { AlertTriangle, Database, Play } from 'lucide-react';

const CONFIRMATION_PHRASE = 'RUN DATABASE SQL';

export default function DatabaseConsolePage() {
  const [sql, setSql] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function execute(event) {
    event.preventDefault();
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const response = await fetch('/api/platform/database-console', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ sql, confirmation }),
      });
      const payload = await response.json();
      if (!response.ok || !payload.success) throw new Error(payload.error || 'SQL execution failed');
      setResult(payload);
      setConfirmation('');
    } catch (executionError) {
      setError(executionError.message || 'SQL execution failed');
    } finally {
      setLoading(false);
    }
  }

  return <div className="mx-auto max-w-6xl space-y-6">
    <header><div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-indigo-300"><Database size={15}/> Developer company control</div><h1 className="mt-1 text-2xl font-bold">PostgreSQL console</h1><p className="mt-1 text-sm text-slate-400">Run SQL scripts against the application database.</p></header>

    <section role="alert" className="flex gap-3 rounded-xl border border-amber-700/70 bg-amber-950/30 p-4 text-sm text-amber-100"><AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300"/><div><p className="font-semibold">Elevated database access</p><p className="mt-1 text-amber-100/80">Scripts run with the application database connection’s privileges and can affect every organization. Each script runs as one transaction and rolls back on error. Results are returned for this session and are not stored in the database. Do not paste credentials or secrets into SQL.</p></div></section>

    {error && <p role="alert" className="rounded-lg border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200">{error}</p>}

    <form onSubmit={execute} className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-5">
      <label htmlFor="database-sql" className="block text-sm font-semibold text-slate-100">SQL script</label>
      <textarea id="database-sql" value={sql} onChange={(event) => setSql(event.target.value)} spellCheck="false" autoCapitalize="off" autoCorrect="off" placeholder={'-- Paste SQL here\nSELECT current_database();'} className="min-h-[18rem] w-full resize-y rounded-lg border border-slate-700 bg-slate-950 p-4 font-mono text-sm leading-6 text-slate-100 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20" />
      <label htmlFor="database-confirmation" className="block text-sm text-slate-300">To execute, type <code className="rounded bg-slate-800 px-1.5 py-0.5 text-amber-200">{CONFIRMATION_PHRASE}</code></label>
      <div className="flex flex-wrap items-center justify-between gap-3"><input id="database-confirmation" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" className="min-w-[16rem] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 outline-none focus:border-indigo-500"/><button type="submit" disabled={loading || !sql.trim() || confirmation !== CONFIRMATION_PHRASE} className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50"><Play size={15}/>{loading ? 'Executing…' : 'Execute SQL'}</button></div>
    </form>

    {result && <section className="space-y-3 rounded-xl border border-emerald-800 bg-emerald-950/20 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold text-emerald-200">SQL committed successfully</h2><span className="text-xs text-emerald-100/70">{result.duration_ms} ms · results held in this page session</span></div>{(result.results || []).map((item, index) => <details key={`${item.command}-${index}`} open className="rounded-lg border border-emerald-900/70 bg-slate-950/70 p-3"><summary className="cursor-pointer text-sm font-medium text-slate-100">{item.command} · {item.rowCount} row(s){item.truncated ? ` · first ${item.rows.length} shown` : ''}</summary><pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap break-words text-xs text-slate-300">{JSON.stringify({ columns: item.columns, rows: item.rows }, null, 2)}</pre></details>)}</section>}
  </div>;
}
