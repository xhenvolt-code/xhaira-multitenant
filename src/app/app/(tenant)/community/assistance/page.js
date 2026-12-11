'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Clock3, HandCoins, Plus, RefreshCw, Search, Send, X } from 'lucide-react';
import { fetchWithAuth } from '@/lib/fetch-client';
import { usePermissions } from '@/components/providers/PermissionProvider';

const statuses = ['requested', 'under_review', 'approved', 'partially_disbursed', 'disbursed', 'rejected', 'cancelled'];
const pretty = (value) => String(value || '').replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
const money = (amount, currency = 'UGX') => new Intl.NumberFormat('en-UG', { style: 'currency', currency, maximumFractionDigits: 2 }).format(Number(amount || 0));
const personName = (person) => [person.first_name, person.middle_name, person.last_name].filter(Boolean).join(' ');

export default function CommunityAssistancePage() {
  const { hasPermission } = usePermissions();
  const [records, setRecords] = useState([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ beneficiary_id: '', programme_id: '', project_id: '', title: '', assistance_type: 'cash', description: '', requested_amount: '', currency: 'UGX' });
  const [beneficiarySearch, setBeneficiarySearch] = useState('');
  const [beneficiaries, setBeneficiaries] = useState([]);
  const [programmes, setProgrammes] = useState([]);
  const [projects, setProjects] = useState([]);
  const [reviewing, setReviewing] = useState(null);
  const [decision, setDecision] = useState({ approved_amount: '', decision_notes: '' });
  const [delivering, setDelivering] = useState(null);
  const [delivery, setDelivery] = useState({ amount: '', delivery_method: 'cash', recipient_name: '', external_reference: '', notes: '' });
  const [history, setHistory] = useState({});
  const [historyLoading, setHistoryLoading] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set('status', statusFilter);
      const response = await fetchWithAuth(`/api/community/assistance${params.size ? `?${params}` : ''}`, { cache: 'no-store' });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not load assistance records');
      setRecords(result.data || []);
    } catch (loadError) { setError(loadError.message); }
    finally { setLoading(false); }
  }, [statusFilter]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!showForm) return;
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({ page: '1', limit: '100' });
      if (beneficiarySearch.trim()) params.set('search', beneficiarySearch.trim());
      const peopleResponse = await fetchWithAuth(`/api/community/beneficiaries?${params}`, { cache: 'no-store' });
      const people = await peopleResponse.json();
      if (peopleResponse._ok && people.success) setBeneficiaries(people.data || []);
    }, 200);
    return () => clearTimeout(timer);
  }, [showForm, beneficiarySearch]);

  useEffect(() => {
    if (!showForm) return;
    Promise.all([
      fetchWithAuth('/api/community/programmes', { cache: 'no-store' }),
      fetchWithAuth('/api/community/projects', { cache: 'no-store' }),
    ]).then(([programmeData, projectData]) => {
      if (programmeData._ok && programmeData.success) setProgrammes(programmeData.data || []);
      if (projectData._ok && projectData.success) setProjects(projectData.data || []);
    }).catch(() => {});
  }, [showForm]);

  async function createRequest(event) {
    event.preventDefault();
    setSaving(true); setError(''); setNotice('');
    try {
      const response = await fetchWithAuth('/api/community/assistance', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form),
      });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not create request');
      setForm({ beneficiary_id: '', programme_id: '', project_id: '', title: '', assistance_type: 'cash', description: '', requested_amount: '', currency: 'UGX' });
      setBeneficiarySearch(''); setShowForm(false); setNotice('Assistance request recorded.'); await load();
    } catch (saveError) { setError(saveError.message); }
    finally { setSaving(false); }
  }

  async function submitDecision(event, id, action) {
    event.preventDefault(); setSaving(true); setError(''); setNotice('');
    try {
      const response = await fetchWithAuth(`/api/community/assistance/${id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: action, ...decision }),
      });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not save the decision');
      setReviewing(null); setDecision({ approved_amount: '', decision_notes: '' }); setNotice(`Request ${action}.`); await load();
    } catch (saveError) { setError(saveError.message); }
    finally { setSaving(false); }
  }

  async function submitDelivery(event, id) {
    event.preventDefault(); setSaving(true); setError(''); setNotice('');
    try {
      const response = await fetchWithAuth(`/api/community/assistance/${id}/disbursements`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(delivery),
      });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not record delivery');
      setDelivering(null); setDelivery({ amount: '', delivery_method: 'cash', recipient_name: '', external_reference: '', notes: '' }); setNotice('Assistance delivery recorded.'); await load();
    } catch (saveError) { setError(saveError.message); }
    finally { setSaving(false); }
  }

  async function toggleHistory(id) {
    if (history[id]) { setHistory((current) => { const next = { ...current }; delete next[id]; return next; }); return; }
    setHistoryLoading(id);
    try {
      const response = await fetchWithAuth(`/api/community/assistance/${id}/disbursements`, { cache: 'no-store' });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not load delivery history');
      setHistory((current) => ({ ...current, [id]: result.data || [] }));
    } catch (historyError) { setError(historyError.message); }
    finally { setHistoryLoading(''); }
  }

  return (
    <main className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div><p className="text-sm font-medium text-primary">Community &amp; Development</p><h1 className="mt-1 text-2xl font-bold text-foreground">Assistance &amp; Distribution</h1><p className="mt-1 max-w-2xl text-sm text-muted-foreground">Track what was requested, approved, delivered and remains outstanding for each beneficiary.</p></div>
        <div className="flex gap-2"><button type="button" onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground"><RefreshCw size={15} className={loading ? 'animate-spin' : ''}/>Refresh</button>{hasPermission('community_assistance.create')&&<button type="button" onClick={()=>setShowForm((open)=>!open)} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"><Plus size={16}/>{showForm?'Close form':'Record assistance'}</button>}</div>
      </header>

      <aside className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950">This register records approvals and delivery for accountability. It does not post financial transactions to organization accounts.</aside>
      {error&&<div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {notice&&<div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}

      {showForm&&<form onSubmit={createRequest} className="grid gap-4 rounded-xl border border-border bg-card p-5 sm:grid-cols-2">
        <h2 className="font-semibold text-foreground sm:col-span-2">New assistance request</h2>
        <label className="grid gap-1 text-sm text-foreground sm:col-span-2">Find beneficiary<input value={beneficiarySearch} onChange={(event)=>setBeneficiarySearch(event.target.value)} placeholder="Search name, number or phone" className="rounded-lg border border-border bg-background px-3 py-2"/><select required value={form.beneficiary_id} onChange={(event)=>setForm((current)=>({...current,beneficiary_id:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"><option value="">Select a beneficiary</option>{beneficiaries.map((person)=><option key={person.id} value={person.id}>{person.beneficiary_number} · {personName(person)}</option>)}</select></label>
        <label className="grid gap-1 text-sm text-foreground">Assistance title<input required maxLength={180} value={form.title} onChange={(event)=>setForm((current)=>({...current,title:event.target.value}))} placeholder="School fees, food parcel, medical support" className="rounded-lg border border-border bg-background px-3 py-2"/></label>
        <label className="grid gap-1 text-sm text-foreground">Type<select value={form.assistance_type} onChange={(event)=>setForm((current)=>({...current,assistance_type:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"><option value="cash">Cash</option><option value="goods">Goods / in-kind</option><option value="service">Service</option></select></label>
        <label className="grid gap-1 text-sm text-foreground">Requested value<input required type="number" min="0.01" step="0.01" value={form.requested_amount} onChange={(event)=>setForm((current)=>({...current,requested_amount:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"/></label>
        <label className="grid gap-1 text-sm text-foreground">Currency<input required maxLength={3} value={form.currency} onChange={(event)=>setForm((current)=>({...current,currency:event.target.value.toUpperCase()}))} className="rounded-lg border border-border bg-background px-3 py-2"/></label>
        <label className="grid gap-1 text-sm text-foreground">Programme (optional)<select value={form.programme_id} onChange={(event)=>setForm((current)=>({...current,programme_id:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"><option value="">No programme</option>{programmes.map((item)=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="grid gap-1 text-sm text-foreground">Project (optional)<select value={form.project_id} onChange={(event)=>setForm((current)=>({...current,project_id:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"><option value="">No project</option>{projects.map((item)=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="grid gap-1 text-sm text-foreground sm:col-span-2">Details<textarea rows={3} value={form.description} onChange={(event)=>setForm((current)=>({...current,description:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"/></label>
        <button disabled={saving} className="inline-flex items-center justify-center gap-2 justify-self-start rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"><Plus size={15}/>{saving?'Saving…':'Submit request'}</button>
      </form>}

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4"><label className="relative min-w-56 flex-1"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"/><span className="sr-only">Filter assistance status</span><select value={statusFilter} onChange={(event)=>setStatusFilter(event.target.value)} className="w-full rounded-lg border border-border bg-background py-2 pl-9 pr-3 text-sm text-foreground"><option value="">All request statuses</option>{statuses.map((status)=><option key={status} value={status}>{pretty(status)}</option>)}</select></label><span className="text-sm text-muted-foreground">{records.length} record{records.length===1?'':'s'}</span></div>

      {loading?<div className="rounded-xl border border-border bg-card p-12 text-center text-sm text-muted-foreground">Loading assistance records…</div>:records.length===0?<section className="rounded-xl border border-border bg-card p-12 text-center"><HandCoins size={32} className="mx-auto text-muted-foreground"/><h2 className="mt-3 font-semibold text-foreground">No assistance records found</h2><p className="mt-1 text-sm text-muted-foreground">Record a request to begin tracking approval and delivery.</p></section>:<div className="space-y-3">{records.map((record)=><article key={record.id} className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="font-mono text-xs text-muted-foreground">{record.assistance_number}</span><span className="rounded-full bg-muted px-2 py-1 text-xs font-medium text-foreground">{pretty(record.status)}</span><span className="rounded-full bg-blue-50 px-2 py-1 text-xs text-blue-700">{pretty(record.assistance_type)}</span></div><h2 className="mt-2 text-lg font-semibold text-foreground">{record.title}</h2><Link href={`/app/community/beneficiaries/${record.beneficiary_id}`} className="mt-1 inline-block text-sm text-primary hover:underline">{personName(record)} · {record.beneficiary_number}</Link><p className="mt-1 text-xs text-muted-foreground">{[record.programme_name,record.project_name].filter(Boolean).join(' · ')||'No programme or project linked'} · Requested {new Date(record.requested_on).toLocaleDateString()}</p>{record.description&&<p className="mt-2 max-w-3xl whitespace-pre-wrap text-sm text-muted-foreground">{record.description}</p>}</div>
          <div className="flex flex-wrap gap-2">{hasPermission('community_assistance.approve')&&['requested','under_review'].includes(record.status)&&<button type="button" onClick={()=>{setReviewing(reviewing===record.id?null:record.id);setDecision({approved_amount:String(record.requested_amount),decision_notes:''});}} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground"><Check size={15}/>Review</button>}{hasPermission('community_assistance.disburse')&&['approved','partially_disbursed'].includes(record.status)&&<button type="button" onClick={()=>{setDelivering(delivering===record.id?null:record.id);setDelivery({amount:String(record.outstanding_amount||''),delivery_method:record.assistance_type==='goods'?'goods':record.assistance_type==='service'?'service':'cash',recipient_name:personName(record),external_reference:'',notes:''});}} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"><Send size={15}/>Record delivery</button>}<button type="button" onClick={()=>toggleHistory(record.id)} disabled={historyLoading===record.id} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground">{historyLoading===record.id?'Loading…':history[record.id]?<><ChevronUp size={15}/>Hide history</>:<><Clock3 size={15}/>Delivery history<ChevronDown size={14}/></>}</button></div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-4 sm:grid-cols-4"><div><p className="text-xs text-muted-foreground">Requested</p><p className="mt-1 font-semibold text-foreground">{money(record.requested_amount,record.currency)}</p></div><div><p className="text-xs text-muted-foreground">Approved</p><p className="mt-1 font-semibold text-foreground">{record.approved_amount==null?'Pending':money(record.approved_amount,record.currency)}</p></div><div><p className="text-xs text-muted-foreground">Delivered</p><p className="mt-1 font-semibold text-foreground">{money(record.delivered_amount,record.currency)}</p></div><div><p className="text-xs text-muted-foreground">Outstanding</p><p className="mt-1 font-semibold text-foreground">{record.outstanding_amount==null?'—':money(record.outstanding_amount,record.currency)}</p></div></div>

        {reviewing===record.id&&<form onSubmit={(event)=>submitDecision(event,record.id,'approved')} className="mt-4 grid gap-3 rounded-lg border border-border bg-muted/20 p-4 sm:grid-cols-2"><h3 className="font-medium text-foreground sm:col-span-2">Review {record.assistance_number}</h3><label className="grid gap-1 text-sm text-foreground">Approved amount<input required type="number" min="0" max={record.requested_amount} step="0.01" value={decision.approved_amount} onChange={(event)=>setDecision((current)=>({...current,approved_amount:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"/></label><label className="grid gap-1 text-sm text-foreground">Decision notes<textarea rows={2} value={decision.decision_notes} onChange={(event)=>setDecision((current)=>({...current,decision_notes:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"/></label><div className="flex flex-wrap gap-2 sm:col-span-2"><button disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"><Check size={15}/>Approve</button><button type="button" disabled={saving} onClick={(event)=>submitDecision(event,record.id,'rejected')} className="inline-flex items-center gap-2 rounded-lg border border-red-200 px-3 py-2 text-sm text-red-700"><X size={15}/>Reject</button><button type="button" onClick={()=>setReviewing(null)} className="rounded-lg px-3 py-2 text-sm text-muted-foreground">Cancel</button></div></form>}

        {delivering===record.id&&<form onSubmit={(event)=>submitDelivery(event,record.id)} className="mt-4 grid gap-3 rounded-lg border border-border bg-muted/20 p-4 sm:grid-cols-2"><h3 className="font-medium text-foreground sm:col-span-2">Record delivered assistance</h3><label className="grid gap-1 text-sm text-foreground">Delivered value (remaining {money(record.outstanding_amount,record.currency)})<input required type="number" min="0.01" max={record.outstanding_amount} step="0.01" value={delivery.amount} onChange={(event)=>setDelivery((current)=>({...current,amount:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"/></label><label className="grid gap-1 text-sm text-foreground">Delivery method<select value={delivery.delivery_method} onChange={(event)=>setDelivery((current)=>({...current,delivery_method:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2">{[['cash','Cash'],['mobile_money','Mobile money'],['bank','Bank'],['goods','Goods'],['service','Service'],['voucher','Voucher'],['other','Other']].map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label><label className="grid gap-1 text-sm text-foreground">Recipient<input value={delivery.recipient_name} onChange={(event)=>setDelivery((current)=>({...current,recipient_name:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"/></label><label className="grid gap-1 text-sm text-foreground">Reference (optional)<input value={delivery.external_reference} onChange={(event)=>setDelivery((current)=>({...current,external_reference:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"/></label><label className="grid gap-1 text-sm text-foreground sm:col-span-2">Notes<textarea rows={2} value={delivery.notes} onChange={(event)=>setDelivery((current)=>({...current,notes:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"/></label><div className="flex gap-2 sm:col-span-2"><button disabled={saving} className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground">{saving?'Saving…':'Save delivery'}</button><button type="button" onClick={()=>setDelivering(null)} className="rounded-lg px-3 py-2 text-sm text-muted-foreground">Cancel</button></div></form>}

        {history[record.id]&&<div className="mt-4 border-t border-border pt-3"><h3 className="text-sm font-semibold text-foreground">Delivery history</h3>{history[record.id].length?<div className="mt-2 divide-y divide-border">{history[record.id].map((item)=><div key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"><div><span className="font-medium text-foreground">{money(item.amount,record.currency)} · {pretty(item.delivery_method)}</span><p className="text-xs text-muted-foreground">{item.recipient_name||personName(record)} · {new Date(item.delivered_at).toLocaleString()}{item.external_reference?` · ${item.external_reference}`:''}</p>{item.notes&&<p className="text-xs text-muted-foreground">{item.notes}</p>}</div></div>)}</div>:<p className="mt-2 text-sm text-muted-foreground">No delivery recorded yet.</p>}</div>}
      </article>)}</div>}
    </main>
  );
}
