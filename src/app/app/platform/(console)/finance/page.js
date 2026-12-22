'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw, Wallet } from 'lucide-react';
import PlatformMoneyPanel from '@/components/platform/PlatformMoneyPanel.js';

function ugx(value, code = 'UGX') {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  return new Intl.NumberFormat('en-UG', { style: 'currency', currency: code || 'UGX', maximumFractionDigits: 0 }).format(Number(value));
}
function when(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('en-UG', { timeZone: 'Africa/Kampala', dateStyle: 'medium', timeStyle: 'short' });
}
const isCharge = (item) => /charge|fee|commission/i.test(`${item.description || ''} ${item.type || ''} ${item.operation || ''}`);

function Card({ label, value, note, tone = 'default' }) {
  const tones = { default: 'border-slate-800', good: 'border-emerald-700/60', bad: 'border-red-700/70 bg-red-950/30', warn: 'border-amber-700/60 bg-amber-950/20' };
  return <div className={`rounded-xl border bg-slate-900 p-4 ${tones[tone]}`}>
    <div className="text-xs uppercase tracking-wide text-slate-400">{label}</div>
    <div className="mt-1 text-2xl font-bold">{value}</div>
    {note && <div className="mt-1 text-xs text-slate-400">{note}</div>}
  </div>;
}

export default function PlatformFinancePage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [operation, setOperation] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const load = useCallback(async (nextPage = page) => {
    setLoading(true); setError('');
    try {
      const params = new URLSearchParams({ page: String(nextPage) });
      if (operation) params.set('operation', operation);
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      const response = await fetch(`/api/platform/marzpay-wallet?${params}`, { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || 'MarzPay wallet unavailable');
      setData(result); setPage(nextPage);
    } catch (err) { setError(err.message || 'MarzPay wallet unavailable'); }
    finally { setLoading(false); }
  }, [page, operation, from, to]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(1); }, []);

  const totals = data?.totals || {};
  const wallet = data?.wallet;
  const difference = totals.difference;
  const pagination = data?.pagination;

  return <div className="mx-auto max-w-7xl space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold"><Wallet className="h-6 w-6 text-indigo-300" /> MarzPay wallet &amp; finance</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-400">
          The real MarzPay wallet, read live from MarzPay, next to what every organization&apos;s books in Xhaira say.
          One wallet holds the money of all organizations, so their books should add up to it. Visible to platform administrators only.
        </p>
      </div>
      <button onClick={() => load(page)} disabled={loading} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold hover:bg-indigo-500 disabled:opacity-50">
        <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
      </button>
    </header>

    {error && <div className="rounded-lg border border-red-800 bg-red-950/40 p-3 text-sm text-red-200">{error}</div>}
    {data?.walletError && <div className="rounded-lg border border-amber-700 bg-amber-950/30 p-3 text-sm text-amber-200">
      MarzPay balance could not be read: {data.walletError}. MarzPay only answers balance requests from whitelisted server IPs; add this server&apos;s IP under API whitelist in the MarzPay dashboard.
    </div>}

    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Card label="Real MarzPay balance (available)" value={ugx(wallet?.available?.amount, wallet?.available?.currency)}
        note={wallet ? `${wallet.businessName || 'MarzPay account'} · ${wallet.mode || ''} · updated ${when(wallet.lastUpdated || data?.checkedAt)}` : 'Not available'} tone="good" />
      <Card label="Xhaira books (all organizations)" value={ugx(totals.booksTotal)} note={`Pending payouts holding ${ugx(totals.reservedTotal)}`} />
      <Card label="Difference (real − books)" value={difference == null ? '—' : ugx(difference)}
        tone={difference == null ? 'default' : difference === 0 ? 'good' : 'bad'}
        note={difference == null ? 'Needs the real balance' : difference === 0 ? 'Books match the wallet'
          : difference < 0 ? 'Xhaira shows money the wallet does not have' : 'Wallet holds money Xhaira has not recorded'} />
      <Card label="Needs attention" value={`${totals.payoutsWithoutCharge ?? 0} · ${totals.needsReview ?? 0}`}
        tone={(totals.payoutsWithoutCharge || totals.needsReview) ? 'warn' : 'good'}
        note="Payouts without a recorded MarzPay charge · payments marked for review" />
    </section>

    {wallet && (wallet.isFrozen || (wallet.accountStatus && wallet.accountStatus !== 'active')) && (
      <div className="flex items-start gap-2 rounded-lg border border-red-800 bg-red-950/40 p-3 text-sm text-red-200">
        <AlertTriangle className="mt-0.5 h-4 w-4" /> MarzPay account is {wallet.isFrozen ? 'frozen' : wallet.accountStatus}{wallet.freezeReason ? `: ${wallet.freezeReason}` : ''}. Payouts will fail until MarzPay clears it.
      </div>
    )}

    <PlatformMoneyPanel onChanged={() => load(page)} />

    <section className="rounded-xl border border-slate-800 bg-slate-900">
      <div className="border-b border-slate-800 p-4">
        <h2 className="font-semibold">Organizations on the MarzPay wallet</h2>
        <p className="mt-1 text-xs text-slate-400">Books balance is the organization&apos;s MarzPay account in Xhaira. Charges recorded are MarzPay payout charges Xhaira has posted.</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-slate-400">
            <tr>{['Organization', 'MarzPay account in Xhaira', 'Books balance', 'Collections', 'Collection fees', 'Payouts', 'Payout charges recorded', 'Payouts without charge', 'Pending payouts', 'For review', 'Last activity']
              .map((h) => <th key={h} className="whitespace-nowrap px-4 py-2 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody>
            {(data?.organizations || []).map((row) => <tr key={row.organization_id} className="border-t border-slate-800">
              <td className="px-4 py-2 font-medium">{row.organization_name}</td>
              <td className="px-4 py-2 text-slate-300">{row.account_name || <span className="text-amber-300">Not configured</span>}</td>
              <td className="px-4 py-2 font-semibold">{ugx(row.books_balance)}</td>
              <td className="px-4 py-2">{row.collections_settled} · {ugx(row.collections_amount)}</td>
              <td className="px-4 py-2">{ugx(row.collection_fees)}</td>
              <td className="px-4 py-2">{row.payouts_settled} · {ugx(row.payouts_amount)}</td>
              <td className="px-4 py-2">{row.charges_recorded} · {ugx(row.charges_amount)}</td>
              <td className={`px-4 py-2 ${row.payouts_without_charge ? 'font-semibold text-amber-300' : ''}`}>{row.payouts_without_charge}</td>
              <td className="px-4 py-2">{row.payouts_open} · {ugx(row.payouts_reserved)}</td>
              <td className={`px-4 py-2 ${row.needs_review ? 'text-amber-300' : ''}`}>{row.needs_review}</td>
              <td className="whitespace-nowrap px-4 py-2 text-slate-400">{when(row.last_activity)}</td>
            </tr>)}
            {!loading && !(data?.organizations || []).length && <tr><td colSpan={11} className="px-4 py-6 text-center text-slate-400">No organization uses MarzPay yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>

    <section className="rounded-xl border border-slate-800 bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 p-4">
        <div>
          <h2 className="font-semibold">Real wallet movements (from MarzPay)</h2>
          <p className="mt-1 text-xs text-slate-400">Every credit and debit MarzPay made on the wallet. Charges are highlighted.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <select value={operation} onChange={(e) => setOperation(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2">
            <option value="">Credits and debits</option><option value="credit">Credits only</option><option value="debit">Debits only</option>
          </select>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2" />
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2" />
          <button onClick={() => load(1)} className="rounded-lg border border-slate-700 px-3 py-2 hover:bg-slate-800">Apply</button>
        </div>
      </div>
      {data?.historyError && <div className="m-4 rounded-lg border border-amber-700 bg-amber-950/30 p-3 text-sm text-amber-200">Wallet movements could not be read: {data.historyError}</div>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-slate-400">
            <tr>{['Time', 'Description', 'Product', 'Type', 'Amount', 'Balance before', 'Balance after'].map((h) => <th key={h} className="whitespace-nowrap px-4 py-2 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody>
            {(data?.history || []).map((item, index) => {
              const debit = /debit/i.test(item.type || '');
              return <tr key={item.uuid || index} className={`border-t border-slate-800 ${isCharge(item) ? 'bg-amber-950/20' : ''}`}>
                <td className="whitespace-nowrap px-4 py-2 text-slate-400">{when(item.timestamp)}</td>
                <td className="px-4 py-2">{item.description || '—'}{isCharge(item) && <span className="ml-2 rounded bg-amber-800/60 px-1.5 py-0.5 text-xs text-amber-100">charge</span>}</td>
                <td className="px-4 py-2 capitalize text-slate-300">{String(item.operation || '—').replaceAll('_', ' ')}</td>
                <td className="px-4 py-2 capitalize">{item.type || '—'}</td>
                <td className={`whitespace-nowrap px-4 py-2 font-semibold ${debit ? 'text-red-300' : 'text-emerald-300'}`}>{debit ? '−' : '+'}{ugx(item.amount?.amount, item.amount?.currency)}</td>
                <td className="whitespace-nowrap px-4 py-2 text-slate-400">{ugx(item.balanceBefore?.amount, item.balanceBefore?.currency)}</td>
                <td className="whitespace-nowrap px-4 py-2 text-slate-300">{ugx(item.balanceAfter?.amount, item.balanceAfter?.currency)}</td>
              </tr>;
            })}
            {!loading && !(data?.history || []).length && !data?.historyError && <tr><td colSpan={7} className="px-4 py-6 text-center text-slate-400">No wallet movements for this filter.</td></tr>}
          </tbody>
        </table>
      </div>
      {pagination && pagination.last_page > 1 && <div className="flex items-center justify-between border-t border-slate-800 p-3 text-sm text-slate-400">
        <span>Page {pagination.current_page} of {pagination.last_page} · {pagination.total} movements</span>
        <div className="flex gap-2">
          <button disabled={loading || page <= 1} onClick={() => load(page - 1)} className="rounded-lg border border-slate-700 px-3 py-1.5 disabled:opacity-40">Previous</button>
          <button disabled={loading || page >= pagination.last_page} onClick={() => load(page + 1)} className="rounded-lg border border-slate-700 px-3 py-1.5 disabled:opacity-40">Next</button>
        </div>
      </div>}
    </section>
  </div>;
}
