'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, FileSpreadsheet, Plus, Search, Send, Trash2, Users } from 'lucide-react';
import { fetchWithAuth } from '@/lib/fetch-client';
import { usePermissions } from '@/components/providers/PermissionProvider';
import { readSpreadsheetFile } from '@/lib/spreadsheet-import.js';
import { MAX_BULK_RECIPIENTS, normalizeUgandaMobile, recipientsFromSheet } from '@/lib/payments/bulk-payouts.js';

const ugx = (value) => `UGX ${Number(value || 0).toLocaleString('en-US')}`;
const today = () => new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
const SOURCES = [
  ['members', 'Members'],
  ['staff', 'Staff'],
  ['beneficiaries', 'Beneficiaries'],
];
const FINAL = new Set(['settled', 'failed', 'expired']);
const input = 'rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground disabled:opacity-50';

function statusLabel(item) {
  if (!item) return { text: 'Not sent', tone: 'text-muted-foreground' };
  if (item.error) return { text: item.error, tone: 'text-red-600' };
  if (item.status === 'settled') return { text: 'Paid', tone: 'text-emerald-600' };
  if (item.status === 'failed' || item.status === 'expired') return { text: item.failure_reason || `MarzPay ${item.status}`, tone: 'text-red-600' };
  if (item.status === 'sending') return { text: 'Sending…', tone: 'text-blue-600' };
  return { text: item.status === 'review' ? 'Waiting for MarzPay (review)' : 'Waiting for MarzPay', tone: 'text-amber-600' };
}

export default function BulkPayoutPage() {
  const { hasPermission } = usePermissions();
  const canManage = hasPermission('finance.manage');

  // People picker
  const [source, setSource] = useState('members');
  const [people, setPeople] = useState([]);
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState(new Set());
  const [loadingPeople, setLoadingPeople] = useState(false);

  // Recipients and amounts
  const [recipients, setRecipients] = useState([]);
  const [amountMode, setAmountMode] = useState('same');
  const [sameAmount, setSameAmount] = useState('');
  const [reason, setReason] = useState('');
  const [classification, setClassification] = useState('Bulk payment');
  const [importNote, setImportNote] = useState('');
  const fileRef = useRef(null);

  // Check, confirm, send
  const [preview, setPreview] = useState(null);
  const [checking, setChecking] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [batchId, setBatchId] = useState(null);
  const [results, setResults] = useState({});
  const [sending, setSending] = useState(false);
  const stopRef = useRef(false);
  const [error, setError] = useState('');

  const locked = Boolean(batchId);

  const loadPeople = useCallback(async () => {
    setLoadingPeople(true);
    try {
      const response = await fetchWithAuth(`/api/finance/organization-transactions/bulk-payouts?source=${source}&q=${encodeURIComponent(search)}`);
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || 'Could not load people');
      setPeople(result.data || []);
    } catch (err) { setError(err.message); }
    finally { setLoadingPeople(false); }
  }, [source, search]);
  useEffect(() => { setPicked(new Set()); loadPeople(); }, [source]); // eslint-disable-line react-hooks/exhaustive-deps

  const invalidate = () => { setPreview(null); setConfirmed(false); };
  const addRecipients = (list) => {
    invalidate();
    setRecipients((current) => {
      const keys = new Set(current.map((r) => (r.sourceId ? `${r.source}:${r.sourceId}` : null)).filter(Boolean));
      const phones = new Set(current.map((r) => normalizeUgandaMobile(r.phone)).filter(Boolean));
      const next = [...current];
      for (const person of list) {
        const key = person.sourceId ? `${person.source}:${person.sourceId}` : null;
        const phone = normalizeUgandaMobile(person.phone);
        if ((key && keys.has(key)) || (phone && phones.has(phone))) continue;
        if (next.length >= MAX_BULK_RECIPIENTS) break;
        if (key) keys.add(key);
        if (phone) phones.add(phone);
        next.push({ uid: crypto.randomUUID(), name: person.name || '', phone: person.phone || '', amount: person.amount ?? '', source: person.source, sourceId: person.sourceId || null, note: person.note || null });
      }
      return next;
    });
  };
  const addPicked = () => {
    addRecipients(people.filter((p) => picked.has(p.id)).map((p) => ({
      name: p.name, phone: p.phone || '', source, sourceId: p.id,
      note: p.paid_through ? `paid through guardian ${p.paid_through}` : null,
    })));
    setPicked(new Set());
  };
  const togglePick = (id) => setPicked((set) => { const next = new Set(set); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const updateRecipient = (uid, patch) => { invalidate(); setRecipients((list) => list.map((r) => (r.uid === uid ? { ...r, ...patch } : r))); };
  const removeRecipient = (uid) => { invalidate(); setRecipients((list) => list.filter((r) => r.uid !== uid)); };

  const importFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError(''); setImportNote('');
    try {
      const table = await readSpreadsheetFile(file);
      const parsed = recipientsFromSheet(table);
      if (parsed.error) throw new Error(parsed.error);
      addRecipients(parsed.recipients);
      if (parsed.hasAmountColumn) setAmountMode('custom');
      setImportNote(`Imported ${parsed.recipients.length} row${parsed.recipients.length === 1 ? '' : 's'} from ${file.name}${parsed.hasAmountColumn ? ' with their own amounts' : ''}.`);
    } catch (err) { setError(err.message || 'Could not read the file'); }
  };

  const payload = useMemo(() => recipients.map((r) => ({
    name: r.name, phone: r.phone, amount: amountMode === 'same' ? '' : r.amount, source: r.source, sourceId: r.sourceId,
  })), [recipients, amountMode]);

  const check = async () => {
    setError(''); setChecking(true); setConfirmed(false);
    try {
      if (!reason.trim()) throw new Error('Enter the reason for this payment');
      const response = await fetchWithAuth('/api/finance/organization-transactions/bulk-payouts', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipients: payload, default_amount: amountMode === 'same' ? sameAmount : null }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || 'Could not check the payment');
      setPreview(result);
    } catch (err) { setError(err.message); setPreview(null); }
    finally { setChecking(false); }
  };

  const sendAll = async () => {
    if (!preview?.enough || !confirmed) return;
    setError(''); setSending(true); stopRef.current = false;
    const id = batchId || crypto.randomUUID();
    setBatchId(id);
    for (const row of preview.rows) {
      if (stopRef.current) break;
      if (!row.valid) continue;
      const existing = results[row.index];
      if (existing && !existing.error) continue;
      setResults((r) => ({ ...r, [row.index]: { status: 'sending' } }));
      try {
        const response = await fetchWithAuth('/api/finance/organization-transactions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `${id}-${row.index}` },
          body: JSON.stringify({
            action: 'withdrawal', payment_method: 'mobile_money', account_id: preview.account.id,
            amount: String(row.amount), phone: row.phone, withdrawn_to: row.name,
            reason: reason.trim(), classification: classification.trim() || null,
            transaction_date: today(), bulk_batch_id: id, bulk_index: row.index,
          }),
        });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.error || `Failed (HTTP ${response.status})`);
        setResults((r) => ({ ...r, [row.index]: { id: result.data?.id, status: result.data?.status || 'processing' } }));
      } catch (err) {
        setResults((r) => ({ ...r, [row.index]: { error: err.message || 'Failed to send' } }));
      }
    }
    setSending(false);
  };

  // Follow MarzPay until every sent payout is paid or failed.
  useEffect(() => {
    const pending = Object.entries(results).filter(([, item]) => item.id && !FINAL.has(item.status));
    if (!pending.length || sending) return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      for (const [index, item] of pending.slice(0, 10)) {
        if (cancelled) return;
        try {
          const response = await fetchWithAuth(`/api/finance/organization-transactions/${item.id}`);
          const result = await response.json();
          if (response.ok && result.success && !cancelled) {
            setResults((r) => ({ ...r, [index]: { ...r[index], status: result.data.status, failure_reason: result.data.failure_reason } }));
          }
        } catch { /* try again next round */ }
      }
    }, 6000);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [results, sending]);

  const sentRows = Object.values(results);
  const paidCount = sentRows.filter((item) => item.status === 'settled').length;
  const failedCount = sentRows.filter((item) => item.error || item.status === 'failed' || item.status === 'expired').length;
  const visiblePeople = people.filter((p) => !search || `${p.name} ${p.phone || ''}`.toLowerCase().includes(search.toLowerCase()));

  if (!canManage) {
    return <div className="mx-auto max-w-3xl p-6 text-sm text-muted-foreground">You need finance management permission to pay multiple people.</div>;
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6">
      <header className="space-y-2">
        <Link href="/app/finance/organization-transactions" className="inline-flex items-center gap-1 text-sm text-blue-600 hover:underline"><ArrowLeft className="h-4 w-4" /> Organization deposits &amp; withdrawals</Link>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-foreground"><Users className="h-6 w-6" /> Pay multiple people</h1>
        <p className="text-sm text-muted-foreground">
          Pay members, staff, beneficiaries or anyone in an Excel sheet by mobile money from the organization&apos;s MarzPay account.
          Each person is paid separately and gets their own receipt. MarzPay&apos;s payout charge is added for each person, and nothing is sent unless the account covers everything.
        </p>
      </header>

      {error && <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{error}</div>}

      {!locked && <section className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-xl border border-border bg-card p-4">
          <h2 className="font-semibold text-foreground">1. Choose people</h2>
          <div className="flex flex-wrap gap-2">
            {SOURCES.map(([key, label]) => (
              <button key={key} type="button" onClick={() => setSource(key)}
                className={`rounded-lg px-3 py-1.5 text-sm ${source === key ? 'bg-blue-600 text-white' : 'border border-border text-foreground hover:bg-muted'}`}>{label}</button>
            ))}
          </div>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') loadPeople(); }}
                placeholder="Search name or phone" className={`${input} w-full pl-8`} />
            </div>
            <button type="button" onClick={() => setPicked(new Set(visiblePeople.filter((p) => p.phone).map((p) => p.id)))} className="rounded-lg border border-border px-3 text-sm hover:bg-muted">Select all</button>
          </div>
          <div className="max-h-72 overflow-y-auto rounded-lg border border-border">
            {loadingPeople ? <p className="p-3 text-sm text-muted-foreground">Loading…</p> : visiblePeople.map((p) => (
              <label key={p.id} className={`flex items-center gap-3 border-b border-border px-3 py-2 text-sm last:border-0 ${p.phone ? 'cursor-pointer hover:bg-muted/50' : 'opacity-60'}`}>
                <input type="checkbox" disabled={!p.phone} checked={picked.has(p.id)} onChange={() => togglePick(p.id)} />
                <span className="flex-1 text-foreground">{p.name}{p.paid_through && <span className="text-xs text-muted-foreground"> · guardian {p.paid_through}</span>}</span>
                <span className="text-muted-foreground">{p.phone || 'no phone'}</span>
              </label>
            ))}
            {!loadingPeople && !visiblePeople.length && <p className="p-3 text-sm text-muted-foreground">Nobody found.</p>}
          </div>
          <button type="button" disabled={!picked.size} onClick={addPicked} className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
            <Plus className="h-4 w-4" /> Add {picked.size || ''} selected
          </button>
        </div>

        <div className="space-y-3 rounded-xl border border-border bg-card p-4">
          <h2 className="font-semibold text-foreground">…or import a list</h2>
          <p className="text-sm text-muted-foreground">
            Excel (.xlsx) or CSV with a heading row. Needs <strong>Name</strong> and <strong>Phone</strong> columns; an <strong>Amount</strong> column is optional and sets each person&apos;s own amount.
          </p>
          <input ref={fileRef} type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={importFile} />
          <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-sm hover:bg-muted">
            <FileSpreadsheet className="h-4 w-4" /> Import Excel or CSV
          </button>
          {importNote && <p className="text-sm text-emerald-600">{importNote}</p>}
          <button type="button" onClick={() => addRecipients([{ name: '', phone: '', source: 'manual' }])} className="inline-flex items-center gap-1 text-sm text-blue-600 hover:underline">
            <Plus className="h-4 w-4" /> Add a person by hand
          </button>
        </div>
      </section>}

      <section className="space-y-4 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 className="font-semibold text-foreground">2. Amounts ({recipients.length} {recipients.length === 1 ? 'person' : 'people'})</h2>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="radio" checked={amountMode === 'same'} disabled={locked} onChange={() => { setAmountMode('same'); invalidate(); }} /> Same amount for everyone</label>
            <label className="flex items-center gap-2"><input type="radio" checked={amountMode === 'custom'} disabled={locked} onChange={() => { setAmountMode('custom'); invalidate(); }} /> Different amount per person</label>
            {amountMode === 'same' && <label className="flex items-center gap-2">UGX <input type="number" min="500" step="1" value={sameAmount} disabled={locked}
              onChange={(e) => { setSameAmount(e.target.value); invalidate(); }} className={`${input} w-36`} placeholder="Amount" /></label>}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase text-muted-foreground">
              <tr><th className="px-2 py-2">#</th><th className="px-2 py-2">Name</th><th className="px-2 py-2">Mobile money number</th><th className="px-2 py-2">Amount (UGX)</th>
                <th className="px-2 py-2">MarzPay charge</th><th className="px-2 py-2">{locked ? 'Status' : 'Check'}</th><th /></tr>
            </thead>
            <tbody>
              {recipients.map((r, index) => {
                const checked = preview?.rows?.[index];
                const status = statusLabel(results[index]);
                return <tr key={r.uid} className="border-t border-border">
                  <td className="px-2 py-1.5 text-muted-foreground">{index + 1}</td>
                  <td className="px-2 py-1.5"><input value={r.name} disabled={locked} onChange={(e) => updateRecipient(r.uid, { name: e.target.value })} className={`${input} w-full min-w-40`} />
                    {r.note && <div className="mt-0.5 text-xs text-muted-foreground">{r.note}</div>}</td>
                  <td className="px-2 py-1.5"><input value={r.phone} disabled={locked} onChange={(e) => updateRecipient(r.uid, { phone: e.target.value })} className={`${input} w-40`} placeholder="07XXXXXXXX" /></td>
                  <td className="px-2 py-1.5">{amountMode === 'same'
                    ? <span className="text-muted-foreground">{sameAmount ? Number(sameAmount).toLocaleString('en-US') : '—'}</span>
                    : <input type="number" min="500" step="1" value={r.amount} disabled={locked} onChange={(e) => updateRecipient(r.uid, { amount: e.target.value })} className={`${input} w-32`} />}</td>
                  <td className="px-2 py-1.5 text-muted-foreground">{checked?.valid ? ugx(checked.charge) : '—'}</td>
                  <td className="px-2 py-1.5">{locked
                    ? <span className={status.tone}>{status.text}</span>
                    : checked ? (checked.valid ? <span className="text-emerald-600">OK</span> : <span className="text-red-600">{checked.errors.join('; ')}</span>) : null}</td>
                  <td className="px-2 py-1.5">{!locked && <button type="button" onClick={() => removeRecipient(r.uid)} className="p-1 text-muted-foreground hover:text-red-600" aria-label="Remove"><Trash2 className="h-4 w-4" /></button>}</td>
                </tr>;
              })}
              {!recipients.length && <tr><td colSpan={7} className="px-2 py-6 text-center text-muted-foreground">Choose people above or import a list.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm text-foreground">Reason (shown on every receipt)
            <input value={reason} disabled={locked} onChange={(e) => { setReason(e.target.value); invalidate(); }} className={`${input} mt-1 w-full`} placeholder="e.g. December allowances" /></label>
          <label className="text-sm text-foreground">Classification
            <input value={classification} disabled={locked} onChange={(e) => setClassification(e.target.value)} className={`${input} mt-1 w-full`} /></label>
        </div>
        {!locked && <button type="button" disabled={!recipients.length || checking} onClick={check} className="rounded-lg border border-blue-600 px-4 py-2 text-sm font-semibold text-blue-600 hover:bg-blue-50 disabled:opacity-50 dark:hover:bg-blue-950/40">
          {checking ? 'Checking…' : 'Check amounts and balance'}
        </button>}
      </section>

      {preview && <section className="space-y-4 rounded-xl border border-border bg-card p-4">
        <h2 className="font-semibold text-foreground">3. Confirm and send</h2>
        <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-5">
          <div><div className="text-muted-foreground">People to pay</div><div className="text-lg font-semibold">{preview.validCount}{preview.invalidCount ? <span className="text-sm text-red-600"> ({preview.invalidCount} with problems, skipped)</span> : null}</div></div>
          <div><div className="text-muted-foreground">Amount sent</div><div className="text-lg font-semibold">{ugx(preview.amountTotal)}</div></div>
          <div><div className="text-muted-foreground">MarzPay charges</div><div className="text-lg font-semibold">{ugx(preview.chargeTotal)}</div></div>
          <div><div className="text-muted-foreground">Total taken from {preview.account?.name}</div><div className="text-lg font-semibold">{ugx(preview.grandTotal)}</div></div>
          <div><div className="text-muted-foreground">Available</div><div className={`text-lg font-semibold ${preview.enough ? 'text-emerald-600' : 'text-red-600'}`}>{ugx(preview.available)}</div></div>
        </div>
        {!preview.enough && <p className="text-sm text-red-600">
          {preview.validCount ? `The account is short by ${ugx(preview.grandTotal - preview.available)}. Nothing will be sent until the account covers every payout and its charge.` : 'There is nobody valid to pay yet.'}
        </p>}
        {preview.enough && !locked && <label className="flex items-start gap-2 text-sm text-foreground">
          <input type="checkbox" className="mt-0.5" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          I confirm sending {preview.validCount} mobile money payout{preview.validCount === 1 ? '' : 's'} totalling {ugx(preview.amountTotal)} plus {ugx(preview.chargeTotal)} in MarzPay charges ({ugx(preview.grandTotal)} in all). This cannot be undone once MarzPay pays.
        </label>}
        <div className="flex flex-wrap items-center gap-3">
          {preview.enough && <button type="button" disabled={!confirmed || sending || (locked && !failedCount && sentRows.length >= preview.validCount)} onClick={sendAll}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
            <Send className="h-4 w-4" /> {sending ? 'Sending…' : locked ? 'Send the ones not sent yet' : `Send ${preview.validCount} payouts`}
          </button>}
          {sending && <button type="button" onClick={() => { stopRef.current = true; }} className="rounded-lg border border-border px-4 py-2 text-sm hover:bg-muted">Stop after the current one</button>}
          {locked && <span className="text-sm text-muted-foreground">Paid {paidCount} of {preview.validCount}{failedCount ? ` · ${failedCount} failed` : ''}. Receipts are under Organization deposits &amp; withdrawals.</span>}
        </div>
      </section>}
    </div>
  );
}
