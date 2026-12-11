'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, ClipboardList, Coins, Pencil, Plus, Printer, RefreshCw, Save, Users, X } from 'lucide-react';
import { fetchWithAuth } from '@/lib/fetch-client';
import { usePermissions } from '@/components/providers/PermissionProvider';

const initialForm = {
  name: '', description: '', objectives: '', target_population: '', starts_on: '', ends_on: '',
  manager_user_id: '', budget_amount: '', currency: 'UGX', funding_source: '',
  geographical_coverage: '', status: 'planned', expected_outcomes: '', actual_outcomes: '', notes: '',
};
const statuses = ['draft', 'planned', 'active', 'paused', 'completed', 'cancelled', 'archived'];
const editableStatuses = statuses.filter((status) => status !== 'archived');
const pretty = (value) => String(value || '').replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
const dateValue = (value) => value ? String(value).slice(0, 10) : '';
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

export default function CommunityProgrammesPage() {
  const { hasPermission } = usePermissions();
  const [programmes, setProgrammes] = useState([]);
  const [categories, setCategories] = useState([]);
  const [officers, setOfficers] = useState([]);
  const [form, setForm] = useState(initialForm);
  const [categoryIds, setCategoryIds] = useState([]);
  const [officerIds, setOfficerIds] = useState([]);
  const [editingId, setEditingId] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [programmesResult, categoriesResult, officersResult] = await Promise.all([
        fetchWithAuth('/api/community/programmes', { cache: 'no-store' }),
        fetchWithAuth('/api/community/beneficiary-categories', { cache: 'no-store' }),
        fetchWithAuth('/api/community/officers', { cache: 'no-store' }),
      ]);
      if (!programmesResult._ok || !programmesResult.success) throw new Error(programmesResult.error || 'Could not load programmes');
      setProgrammes(programmesResult.data || []);
      if (categoriesResult._ok && categoriesResult.success) setCategories((categoriesResult.data || []).filter((item) => item.is_active));
      if (officersResult._ok && officersResult.success) setOfficers(officersResult.data || []);
    } catch (loadError) { setError(loadError.message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const visibleProgrammes = useMemo(() => programmes.filter((programme) => {
    const text = `${programme.name} ${programme.programme_code} ${programme.description || ''} ${programme.funding_source || ''}`.toLowerCase();
    return (!statusFilter || programme.status === statusFilter) && (!search.trim() || text.includes(search.trim().toLowerCase()));
  }), [programmes, search, statusFilter]);
  const summary = useMemo(() => ({
    active: programmes.filter((item) => item.status === 'active').length,
    participants: programmes.reduce((sum, item) => sum + Number(item.current_beneficiaries || 0), 0),
    budget: programmes.filter((item) => item.currency === 'UGX' && item.status !== 'cancelled' && item.status !== 'archived').reduce((sum, item) => sum + Number(item.budget_amount || 0), 0),
  }), [programmes]);

  function startCreate() {
    setEditingId(''); setForm(initialForm); setCategoryIds([]); setOfficerIds([]); setShowForm(true); setError(''); setNotice('');
  }

  function startEdit(programme) {
    setEditingId(programme.id);
    setForm({
      name: programme.name || '', description: programme.description || '', objectives: programme.objectives || '',
      target_population: programme.target_population || '', starts_on: dateValue(programme.starts_on), ends_on: dateValue(programme.ends_on),
      manager_user_id: programme.manager_user_id || '', budget_amount: programme.budget_amount ?? '', currency: programme.currency || 'UGX',
      funding_source: programme.funding_source || '', geographical_coverage: programme.geographical_coverage || '',
      status: programme.status || 'planned', expected_outcomes: programme.expected_outcomes || '',
      actual_outcomes: programme.actual_outcomes || '', notes: programme.notes || '',
    });
    setCategoryIds((programme.target_categories || []).map((category) => category.id));
    setOfficerIds(programme.officer_ids || []);
    setShowForm(true); setError(''); setNotice('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function closeForm() { setShowForm(false); setEditingId(''); }

  async function saveProgramme(event) {
    event.preventDefault(); setSaving(true); setError(''); setNotice('');
    const payload = { ...form, category_ids: categoryIds, officer_ids: officerIds };
    try {
      const response = await fetchWithAuth(editingId ? `/api/community/programmes/${editingId}` : '/api/community/programmes', {
        method: editingId ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      if (!response._ok || !response.success) throw new Error(response.error || 'Could not save programme');
      setNotice(editingId ? 'Programme updated.' : 'Programme created.');
      closeForm(); await load();
    } catch (saveError) { setError(saveError.message); }
    finally { setSaving(false); }
  }

  async function printProgrammes() {
    if (!programmes.length) return;
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      setError('Allow pop-ups to print or save the programme register as PDF.');
      return;
    }
    printWindow.opener = null;
    let brandingResult;
    try {
      brandingResult = await fetchWithAuth('/api/organization/branding', { cache: 'no-store' });
    } catch (brandingError) {
      printWindow.close();
      setError(brandingError.message || 'Could not load organization branding for printing.');
      return;
    }
    if (!brandingResult._ok || !brandingResult.success || !brandingResult.data) {
      printWindow.close();
      setError(brandingResult.error || 'Could not load organization branding for printing.');
      return;
    }
    const organization = brandingResult.data;
    const candidateLogo = String(organization.logo_url || '').trim();
    const logoUrl = /^https?:\/\//i.test(candidateLogo) || /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i.test(candidateLogo) ? candidateLogo : '';
    const organizationDetails = [
      organization.organization_code && `Organization code: ${organization.organization_code}`,
      organization.address && `Address: ${organization.address}`,
      organization.contact_phones && `Telephone: ${organization.contact_phones}`,
      organization.contact_email && `Email: ${organization.contact_email}`,
      organization.website && `Website: ${organization.website}`,
    ].filter(Boolean).map((detail) => `<span>${escapeHtml(detail)}</span>`).join('');
    const columns = [
      ['Programme code', (item) => item.programme_code],
      ['Programme', (item) => item.name],
      ['Status', (item) => pretty(item.status)],
      ['Description', (item) => item.description],
      ['Objectives', (item) => item.objectives],
      ['Target population', (item) => item.target_population],
      ['Start date', (item) => item.starts_on ? new Date(item.starts_on).toLocaleDateString() : ''],
      ['End date', (item) => item.ends_on ? new Date(item.ends_on).toLocaleDateString() : ''],
      ['Manager', (item) => item.manager_name],
      ['Budget', (item) => item.budget_amount == null ? '' : `${item.currency} ${Number(item.budget_amount).toLocaleString()}`],
      ['Funding source', (item) => item.funding_source],
      ['Coverage', (item) => item.geographical_coverage],
      ['Target categories', (item) => (item.target_categories || []).map((category) => category.name).join(', ')],
      ['Participants', (item) => item.current_beneficiaries || 0],
      ['Expected outcomes', (item) => item.expected_outcomes],
      ['Actual outcomes', (item) => item.actual_outcomes],
    ];
    const tableRows = programmes.map((programme) => `<tr>${columns.map(([, value]) => `<td>${escapeHtml(value(programme))}</td>`).join('')}</tr>`).join('');
    const generated = new Date().toLocaleString();
    printWindow.document.open();
    printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Programme Register</title><style>
      body{font:10px Arial,sans-serif;color:#111;padding:20px}header{text-align:center;border-bottom:2px solid #334155;padding:0 0 12px;margin-bottom:14px}.brand-logo{max-width:110px;max-height:65px;object-fit:contain;margin-bottom:6px}header h1{font-size:20px;margin:0 0 5px}header div{display:flex;flex-wrap:wrap;justify-content:center;gap:4px 14px;color:#555}h2{font-size:15px;margin:0 0 5px}p{margin:5px 0 14px;color:#555}
      table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:5px;text-align:left;vertical-align:top;white-space:pre-wrap;overflow-wrap:anywhere}th{background:#eee}
      @page{size:landscape;margin:10mm}thead{display:table-header-group}tr{break-inside:avoid}button{margin-bottom:12px;padding:8px 12px}@media print{button{display:none}}
      </style></head><body><button onclick="window.print()">Print / Save as PDF</button><header>${logoUrl ? `<img class="brand-logo" src="${escapeHtml(logoUrl)}" alt="${escapeHtml(organization.organization_name || 'Organization')} logo">` : ''}<h1>${escapeHtml(organization.organization_name || 'Organization')}</h1><div>${organizationDetails}</div></header><h2>Community Programme Register</h2><p>${programmes.length} programmes · Generated ${escapeHtml(generated)}</p><table><thead><tr>${columns.map(([label]) => `<th>${escapeHtml(label)}</th>`).join('')}</tr></thead><tbody>${tableRows}</tbody></table></body></html>`);
    printWindow.document.close();
  }

  const inputClass = 'rounded-lg border border-border bg-background px-3 py-2.5 text-sm font-normal text-foreground';

  return (
    <main className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div><p className="text-sm font-medium text-primary">Community &amp; Development</p><h1 className="mt-1 text-2xl font-bold text-foreground">Programmes</h1><p className="mt-1 max-w-2xl text-sm text-muted-foreground">Plan the organization’s work, budgets, target groups, outcomes and beneficiary participation.</p></div>
        <div className="flex gap-2"><button type="button" onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground"><RefreshCw size={15} className={loading ? 'animate-spin' : ''}/>Refresh</button><button type="button" onClick={printProgrammes} disabled={loading || !programmes.length} title="Print or save all programmes as PDF" className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground disabled:opacity-50"><Printer size={15}/>Print / PDF</button>{hasPermission('community_programmes.create')&&<button type="button" onClick={startCreate} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"><Plus size={16}/>New programme</button>}</div>
      </header>

      {error&&<div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {notice&&<div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}

      <section className="grid gap-3 sm:grid-cols-3">
        {[['Active programmes',summary.active,ClipboardList],['Current participants',summary.participants,Users],['UGX programme budgets',`UGX ${summary.budget.toLocaleString()}`,Coins]].map(([label,value,Icon])=><article key={label} className="rounded-xl border border-border bg-card p-4"><div className="flex items-center gap-3"><span className="rounded-lg bg-primary/10 p-2 text-primary"><Icon size={18}/></span><div><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-lg font-semibold text-foreground">{value}</p></div></div></article>)}
      </section>

      {showForm&&<form onSubmit={saveProgramme} className="space-y-4 rounded-xl border border-border bg-card p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3"><div><h2 className="font-semibold text-foreground">{editingId?'Edit programme':'Create programme'}</h2><p className="mt-1 text-sm text-muted-foreground">Programme records are scoped to this organization.</p></div><button type="button" onClick={closeForm} className="rounded-lg p-2 text-muted-foreground hover:bg-muted" aria-label="Close form"><X size={18}/></button></div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className="grid gap-1.5 text-sm font-medium text-foreground">Programme name *<input required maxLength={180} value={form.name} onChange={(event)=>setForm((value)=>({...value,name:event.target.value}))} className={inputClass}/></label>
          <label className="grid gap-1.5 text-sm font-medium text-foreground">Status<select value={form.status} onChange={(event)=>setForm((value)=>({...value,status:event.target.value}))} className={inputClass}>{editableStatuses.map((status)=><option key={status} value={status}>{pretty(status)}</option>)}</select></label>
          <label className="grid gap-1.5 text-sm font-medium text-foreground">Programme manager<select value={form.manager_user_id} onChange={(event)=>setForm((value)=>({...value,manager_user_id:event.target.value}))} className={inputClass}><option value="">Unassigned</option>{officers.map((officer)=><option key={officer.id} value={officer.id}>{officer.name}{officer.email?` · ${officer.email}`:''}</option>)}</select></label>
          <label className="grid gap-1.5 text-sm font-medium text-foreground">Start date<input type="date" value={form.starts_on} onChange={(event)=>setForm((value)=>({...value,starts_on:event.target.value}))} className={inputClass}/></label>
          <label className="grid gap-1.5 text-sm font-medium text-foreground">End date<input type="date" value={form.ends_on} onChange={(event)=>setForm((value)=>({...value,ends_on:event.target.value}))} className={inputClass}/></label>
          <label className="grid gap-1.5 text-sm font-medium text-foreground">Budget<input type="number" min="0" step="0.01" value={form.budget_amount} onChange={(event)=>setForm((value)=>({...value,budget_amount:event.target.value}))} className={inputClass}/></label>
          <label className="grid gap-1.5 text-sm font-medium text-foreground">Currency<input required maxLength={3} value={form.currency} onChange={(event)=>setForm((value)=>({...value,currency:event.target.value.toUpperCase()}))} className={inputClass}/></label>
          <label className="grid gap-1.5 text-sm font-medium text-foreground">Funding source<input maxLength={180} value={form.funding_source} onChange={(event)=>setForm((value)=>({...value,funding_source:event.target.value}))} className={inputClass}/></label>
          <label className="grid gap-1.5 text-sm font-medium text-foreground">Geographical coverage<input value={form.geographical_coverage} onChange={(event)=>setForm((value)=>({...value,geographical_coverage:event.target.value}))} className={inputClass}/></label>
          {[
            ['description','Description'],['objectives','Objectives'],['target_population','Target population'],
            ['expected_outcomes','Expected outcomes'],['actual_outcomes','Actual outcomes'],['notes','Internal notes'],
          ].map(([key,label])=><label key={key} className="grid gap-1.5 text-sm font-medium text-foreground">{label}<textarea rows={2} value={form[key]} onChange={(event)=>setForm((value)=>({...value,[key]:event.target.value}))} className={inputClass}/></label>)}
        </div>

        {categories.length>0&&<fieldset><legend className="text-sm font-medium text-foreground">Target beneficiary categories</legend><div className="mt-2 flex flex-wrap gap-2">{categories.map((category)=><label key={category.id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground"><input type="checkbox" checked={categoryIds.includes(category.id)} onChange={(event)=>setCategoryIds((current)=>event.target.checked?[...current,category.id]:current.filter((id)=>id!==category.id))}/>{category.name}</label>)}</div></fieldset>}
        {officers.length>0&&<fieldset><legend className="text-sm font-medium text-foreground">Assigned programme officers</legend><div className="mt-2 flex flex-wrap gap-2">{officers.map((officer)=><label key={officer.id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground"><input type="checkbox" checked={officerIds.includes(officer.id)} onChange={(event)=>setOfficerIds((current)=>event.target.checked?[...current,officer.id]:current.filter((id)=>id!==officer.id))}/>{officer.name}</label>)}</div></fieldset>}
        <div className="flex justify-end gap-2"><button type="button" onClick={closeForm} className="rounded-lg border border-border px-4 py-2 text-sm text-foreground">Cancel</button><button disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"><Save size={15}/>{saving?'Saving…':editingId?'Save programme':'Create programme'}</button></div>
      </form>}

      <section className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_220px]"><label className="grid gap-1 text-sm text-foreground">Search programmes<input value={search} onChange={(event)=>setSearch(event.target.value)} placeholder="Name, code, description or funding source" className={inputClass}/></label><label className="grid gap-1 text-sm text-foreground">Filter status<select value={statusFilter} onChange={(event)=>setStatusFilter(event.target.value)} className={inputClass}><option value="">All statuses</option>{statuses.map((status)=><option key={status} value={status}>{pretty(status)}</option>)}</select></label></div>
      </section>

      {loading?<div className="rounded-xl border border-border bg-card p-12 text-center text-sm text-muted-foreground">Loading programmes…</div>:visibleProgrammes.length===0?<section className="rounded-xl border border-border bg-card p-12 text-center"><ClipboardList size={32} className="mx-auto text-muted-foreground"/><h2 className="mt-3 font-semibold text-foreground">{programmes.length?'No matching programmes':'No programmes yet'}</h2><p className="mt-1 text-sm text-muted-foreground">Create a programme to plan outcomes, budgets and beneficiary participation.</p>{hasPermission('community_programmes.create')&&!programmes.length&&<button type="button" onClick={startCreate} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"><Plus size={15}/>Create programme</button>}</section>:<div className="grid gap-3 lg:grid-cols-2">{visibleProgrammes.map((programme)=><article key={programme.id} className="rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><p className="font-mono text-xs text-muted-foreground">{programme.programme_code}</p><h2 className="mt-1 text-lg font-semibold text-foreground"><Link href={`/app/community/programmes/${programme.id}`} className="hover:text-primary">{programme.name}</Link></h2></div><span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-foreground">{pretty(programme.status)}</span></div>
        {programme.description&&<p className="mt-2 line-clamp-3 text-sm text-muted-foreground">{programme.description}</p>}
        <div className="mt-4 grid grid-cols-2 gap-3 text-sm"><div><p className="text-xs text-muted-foreground">Budget</p><p className="mt-1 font-medium text-foreground">{programme.budget_amount==null?'Not recorded':`${programme.currency} ${Number(programme.budget_amount).toLocaleString()}`}</p></div><div><p className="text-xs text-muted-foreground">Participants</p><p className="mt-1 font-medium text-foreground">{programme.current_beneficiaries||0}</p></div><div><p className="text-xs text-muted-foreground">Schedule</p><p className="mt-1 inline-flex items-center gap-1 font-medium text-foreground"><CalendarDays size={14}/>{[programme.starts_on,programme.ends_on].filter(Boolean).map((date)=>new Date(date).toLocaleDateString()).join(' – ')||'Not set'}</p></div><div><p className="text-xs text-muted-foreground">Funding source</p><p className="mt-1 font-medium text-foreground">{programme.funding_source||'Not recorded'}</p></div></div>
        {(programme.target_categories||[]).length>0&&<div className="mt-3 flex flex-wrap gap-1.5">{programme.target_categories.map((category)=><span key={category.id} className="rounded-full bg-primary/10 px-2 py-1 text-xs text-primary">{category.name}</span>)}</div>}
        <div className="mt-4 flex items-center justify-between border-t border-border pt-3"><Link href={`/app/community/programmes/${programme.id}`} className="text-sm font-medium text-primary hover:underline">Open programme</Link>{hasPermission('community_programmes.update')&&<button type="button" onClick={()=>startEdit(programme)} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground"><Pencil size={14}/>Edit</button>}</div>
      </article>)}</div>}
    </main>
  );
}
