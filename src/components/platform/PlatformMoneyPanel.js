'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine } from 'lucide-react';
import { marzpayPayoutFeeFor, DEFAULT_MARZPAY_PAYOUT_FEE_RULE } from '@/lib/payments/marzpay-payout-fee.js';

const money = (value, currency = 'UGX') => `${currency} ${Number(value || 0).toLocaleString('en-US')}`;
const METHODS = [['marzpay', 'MarzPay mobile money'], ['cash', 'Cash'], ['bank_transfer', 'Bank transfer'], ['cheque', 'Cheque'], ['other', 'Other']];
const FINAL = new Set(['settled', 'failed', 'expired', 'recorded']);
const STATUS = {
  recorded: ['Recorded', 'text-emerald-300'], settled: ['Completed', 'text-emerald-300'], failed: ['Failed', 'text-red-300'],
  expired: ['Not approved in time', 'text-red-300'], review: ['Waiting for MarzPay (needs review)', 'text-amber-300'],
};
const empty = { action: 'withdrawal', accountId: '', method: 'marzpay', amount: '', person: '', phone: '', reason: '', reference: '' };

/** Deposit into or withdraw from any organization's account. Platform super admins only. */
export default function PlatformMoneyPanel({ onChanged }) {
  const [accounts, setAccounts] = useState([]);
  const [recent, setRecent] = useState([]);
  const [canWrite, setCanWrite] = useState(false);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(empty);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [payment, setPayment] = useState(null);
  const key = useRef(null);
  const changed = useRef(onChanged);
  useEffect(() => { changed.current = onChanged; });

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/platform/finance/transactions', { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || 'Could not load accounts');
      setAccounts(result.accounts); setRecent(result.recent); setCanWrite(result.canWrite);
    } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const account = accounts.find((item) => item.id === form.accountId);
  const groups = useMemo(() => {
    const map = new Map();
    for (const item of accounts) map.set(item.organization_name, [...(map.get(item.organization_name) || []), item]);
    return [...map];
  }, [accounts]);
  const marzpay = form.method === 'marzpay';
  const withdrawal = form.action === 'withdrawal';
  const amount = Number(form.amount) || 0;
  const charge = withdrawal && marzpay && amount > 0 ? marzpayPayoutFeeFor(amount, DEFAULT_MARZPAY_PAYOUT_FEE_RULE) : 0;
  const short = Boolean(account && withdrawal && amount + charge > account.available);

  const update = (patch) => {
    setConfirmed(false); setError('');
    setForm((current) => {
      const next = { ...current, ...patch };
      if (patch.accountId) next.method = accounts.find((item) => item.id === patch.accountId)?.is_marzpay ? 'marzpay' : 'cash';
      return next;
    });
  };

  async function submit(event) {
    event.preventDefault();
    if (busy || !account || !confirmed) return;
    const body = {
      action: form.action, organization_id: account.organization_id, account_id: account.id, method: form.method,
      amount: form.amount.trim(), person: form.person, phone: marzpay ? form.phone : null,
      reason: form.reason, reference: form.reference, confirmed: true,
    };
    // The same details always reuse the same key, so a retry can never move the money twice.
    const fingerprint = JSON.stringify(body);
    if (key.current?.fingerprint !== fingerprint) key.current = { fingerprint, value: crypto.randomUUID() };
    setBusy(true); setError(''); setPayment(null);
    try {
      const response = await fetch('/api/platform/finance/transactions', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key.current.value }, body: fingerprint,
      });
      const result = await response.json();
      if (!result.success) {
        // MarzPay refused it for certain: a corrected or repeated attempt is a new payment.
        if (result.status === 'failed') key.current = null;
        throw new Error(result.error || 'Could not complete the transaction');
      }
      setPayment({
        id: result.data.id || null, organizationId: account.organization_id, status: result.data.status,
        failure: result.data.failure_reason, receipt: result.data.receipt_number,
        label: `${withdrawal ? 'Withdrawal' : 'Deposit'} of ${money(form.amount, account.currency)} · ${account.organization_name}`,
      });
      key.current = null;
      setForm((current) => ({ ...empty, action: current.action, accountId: current.accountId, method: current.method }));
      setConfirmed(false);
      await load(); changed.current?.();
    } catch (err) { setError(err.message || 'Could not complete the transaction'); }
    finally { setBusy(false); }
  }

  // Follow a MarzPay payment until it completes or fails.
  useEffect(() => {
    if (!payment?.id || FINAL.has(payment.status)) return undefined;
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/platform/finance/transactions?organization_id=${payment.organizationId}&payment_id=${payment.id}`, { cache: 'no-store' });
        const result = await response.json();
        const next = result.success ? { ...payment, status: result.data.status, failure: result.data.failure_reason } : { ...payment };
        setPayment(next);
        if (FINAL.has(next.status)) { await load(); changed.current?.(); }
      } catch { setPayment((current) => (current ? { ...current } : current)); }
    }, 6000);
    return () => clearTimeout(timer);
  }, [payment, load]);

  const input = 'mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 disabled:opacity-50';
  const label = 'text-xs text-slate-400';
  const [statusText, statusTone] = STATUS[payment?.status] || ['Waiting for MarzPay…', 'text-amber-300'];

  return <section className="rounded-xl border border-slate-800 bg-slate-900">
    <div className="border-b border-slate-800 p-4">
      <h2 className="font-semibold">Deposit or withdraw</h2>
      <p className="mt-1 text-xs text-slate-400">
        Move money on any organization&apos;s account. Every entry appears in that organization&apos;s own books as recorded by the platform, and in the platform audit trail.
      </p>
    </div>
    {canWrite && <form onSubmit={submit} className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
      <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
        {[['deposit', 'Deposit', ArrowDownToLine], ['withdrawal', 'Withdraw', ArrowUpFromLine]].map(([value, text, Icon]) => (
          <button key={value} type="button" disabled={busy} onClick={() => update({ action: value })} aria-pressed={form.action === value}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold ${form.action === value ? 'bg-indigo-600' : 'border border-slate-700 text-slate-300 hover:bg-slate-800'}`}>
            <Icon className="h-4 w-4" /> {text}
          </button>
        ))}
      </div>
      <label className={label}>Account *
        <select required disabled={busy} className={input} value={form.accountId} onChange={(e) => update({ accountId: e.target.value })}>
          <option value="">{loading ? 'Loading…' : 'Choose an account'}</option>
          {groups.map(([name, items]) => <optgroup key={name} label={name}>
            {items.map((item) => <option key={item.id} value={item.id}>{item.name}{item.is_marzpay ? ' (MarzPay)' : ''} · {money(item.balance, item.currency)}</option>)}
          </optgroup>)}
        </select>
        {account && <span className="mt-1 block">Available: {money(account.available, account.currency)}</span>}
      </label>
      <label className={label}>How the money moves *
        <select disabled={busy} className={input} value={form.method} onChange={(e) => update({ method: e.target.value })}>
          {METHODS.filter(([value]) => value !== 'marzpay' || !account || account.is_marzpay).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </select>
      </label>
      <label className={label}>Amount ({account?.currency || 'UGX'}) *
        <input required disabled={busy} type="number" min="1" step={marzpay ? '1' : '0.01'} className={input} value={form.amount} onChange={(e) => update({ amount: e.target.value })} />
        {charge > 0 && <span className="mt-1 block">Plus MarzPay&apos;s charge, usually {money(charge)}</span>}
      </label>
      {marzpay && <label className={label}>{withdrawal ? 'Send to mobile money number *' : 'Collect from mobile money number *'}
        <input required disabled={busy} inputMode="tel" placeholder="07XXXXXXXX" className={input} value={form.phone} onChange={(e) => update({ phone: e.target.value })} />
      </label>}
      <label className={label}>{withdrawal ? 'Paid to' : 'Paid by'}{marzpay && withdrawal ? ' *' : ''}
        <input required={marzpay && withdrawal} disabled={busy} maxLength={255} className={input} value={form.person} onChange={(e) => update({ person: e.target.value })} />
      </label>
      {!marzpay && <label className={label}>Reference (optional)
        <input disabled={busy} maxLength={255} className={input} value={form.reference} onChange={(e) => update({ reference: e.target.value })} />
      </label>}
      <label className={`${label} sm:col-span-2 lg:col-span-3`}>Reason * (the organization sees this)
        <input required disabled={busy} maxLength={1000} className={input} value={form.reason} onChange={(e) => update({ reason: e.target.value })} />
      </label>
      {account?.is_marzpay && !marzpay && <p className="rounded-lg border border-amber-700 bg-amber-950/30 p-3 text-xs text-amber-200 sm:col-span-2 lg:col-span-3">
        This only changes the books; no money moves in the MarzPay wallet. Use it when the wallet itself was already topped up or debited outside Xhaira, otherwise the books will stop matching the wallet.
      </p>}
      {short && <p className="text-sm text-red-300 sm:col-span-2 lg:col-span-3">Not enough money: {money(amount + charge, account.currency)} needed, {money(account.available, account.currency)} available.</p>}
      <label className="flex items-start gap-2 text-sm sm:col-span-2 lg:col-span-3">
        <input type="checkbox" className="mt-1" checked={confirmed} disabled={busy || !account || !(amount > 0) || short} onChange={(e) => setConfirmed(e.target.checked)} />
        <span>I confirm this {withdrawal ? 'withdrawal' : 'deposit'}{account && amount > 0 ? ` of ${money(amount, account.currency)} ${withdrawal ? 'from' : 'into'} ${account.organization_name} (${account.name})` : ''}.
          {marzpay && withdrawal ? ' Real money is sent and cannot be recalled.' : marzpay ? ' The payer gets a prompt on their phone to approve.' : ''}</span>
      </label>
      <div className="sm:col-span-2 lg:col-span-3">
        <button disabled={busy || !confirmed || short || !account} className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-semibold hover:bg-indigo-500 disabled:opacity-50">
          {busy ? 'Working…' : withdrawal ? 'Withdraw' : 'Deposit'}
        </button>
      </div>
    </form>}
    {!loading && !canWrite && !error && <p className="p-4 text-sm text-slate-400">Only platform super administrators can move money.</p>}
    {error && <p role="alert" className="mx-4 mb-4 rounded-lg border border-red-800 bg-red-950/40 p-3 text-sm text-red-200">{error}</p>}
    {payment && <p role="status" className="mx-4 mb-4 rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm">
      {payment.label}: <strong className={statusTone}>{statusText}</strong>{payment.receipt ? ` · receipt ${payment.receipt}` : ''}{payment.failure ? ` · ${payment.failure}` : ''}
    </p>}
    {recent.length > 0 && <div className="overflow-x-auto border-t border-slate-800">
      <table className="w-full text-sm">
        <thead className="text-left text-xs uppercase text-slate-400"><tr>{['Time', 'Organization', 'Account', 'Type', 'Method', 'Amount', 'Reason', 'By'].map((h) => <th key={h} className="whitespace-nowrap px-4 py-2 font-medium">{h}</th>)}</tr></thead>
        <tbody>{recent.map((row) => <tr key={row.id} className="border-t border-slate-800">
          <td className="whitespace-nowrap px-4 py-2 text-slate-400">{new Date(row.created_at).toLocaleString('en-UG', { timeZone: 'Africa/Kampala', dateStyle: 'medium', timeStyle: 'short' })}</td>
          <td className="px-4 py-2">{row.organization_name}</td><td className="px-4 py-2 text-slate-300">{row.account_name}</td>
          <td className="px-4 py-2 capitalize">{row.transaction_type}</td><td className="px-4 py-2 capitalize text-slate-300">{String(row.method || '—').replaceAll('_', ' ')}</td>
          <td className={`whitespace-nowrap px-4 py-2 font-semibold ${row.transaction_type === 'withdrawal' ? 'text-red-300' : 'text-emerald-300'}`}>{row.transaction_type === 'withdrawal' ? '−' : '+'}{money(row.amount, row.currency)}</td>
          <td className="px-4 py-2">{row.description}</td><td className="px-4 py-2 text-slate-400">{row.recorded_by}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </section>;
}
