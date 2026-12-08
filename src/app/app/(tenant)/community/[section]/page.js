'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowRight, Clock3, Plus, RefreshCw, Save } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { fetchWithAuth } from '@/lib/fetch-client';
import { usePermissions } from '@/components/providers/PermissionProvider';

const sections = {
  households: ['Households', 'Household profiles, member relationships and combined support history.'],
  programmes: ['Programmes', 'Configurable organizational programmes and beneficiary enrolment.'],
  projects: ['Projects', 'Projects under programmes, with targets, locations and outcomes.'],
  activities: ['Activities & Interventions', 'Visits, outreach, training and services linked to people and households.'],
  assistance: ['Assistance & Distribution', 'Track requested, approved and actually delivered assistance separately.'],
  cases: ['Case Management', 'Track ongoing support needs, plans, reviews and follow-ups.'],
  officers: ['Community Officers', 'Assign staff to people, programmes, projects and follow-ups.'],
  assessments: ['Assessments', 'Build organization-specific assessment templates and retain repeat assessments.'],
  referrals: ['Referrals', 'Track a referral, its receiving service and follow-up outcome.'],
  reports: ['Reports', 'Organization-scoped community activity and impact reports.'],
};

export default function CommunitySectionPage() {
  const { section } = useParams();
  const [title, description] = sections[section] || ['Community & Development', 'This community workspace is being configured.'];
  if (section === 'programmes' || section === 'projects') return <ProgrammeProjectWorkspace type={section} />;
  return (
    <main className="mx-auto max-w-5xl p-4 sm:p-6 space-y-6">
      <header><p className="text-sm font-medium text-primary">Community &amp; Development</p><h1 className="mt-1 text-2xl font-bold text-foreground">{title}</h1><p className="mt-2 max-w-2xl text-sm text-muted-foreground">{description}</p></header>
      <section className="rounded-xl border border-border bg-card p-6 sm:p-8"><div className="flex items-start gap-4"><span className="rounded-lg bg-amber-50 p-2.5 text-amber-700"><Clock3 size={20} /></span><div><h2 className="font-semibold text-foreground">This workflow is planned for a later implementation phase</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">The beneficiary registry is the first working foundation. This route is present in navigation so the module has a consistent home, but it does not yet save or report records for this workflow.</p><Link href="/app/community/beneficiaries" className="mt-4 inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline">Open beneficiary registry <ArrowRight size={15} /></Link></div></div></section>
      {section === 'assistance' && <aside className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">When assistance is implemented, requested and approved amounts will remain separate from completed distribution. Financial assistance will not post to an organization account unless a user explicitly authorizes a financial transaction.</aside>}
    </main>
  );
}

function ProgrammeProjectWorkspace({ type }) {
  const programmeMode = type === 'programmes';
  const { hasPermission } = usePermissions();
  const [data, setData] = useState([]);
  const [programmes, setProgrammes] = useState([]);
  const [categories, setCategories] = useState([]);
  const [officers, setOfficers] = useState([]);
  const [selectedCategories, setSelectedCategories] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ name: '', description: '', objectives: '', target_population: '', starts_on: '', ends_on: '', budget_amount: '', currency: 'UGX', funding_source: '', geographical_coverage: '', expected_outcomes: '', actual_outcomes: '', status: 'planned', programme_id: '', manager_user_id: '', responsible_officer_id: '', officer_ids: [], location: '', target_beneficiaries: '', deliverables: '' });
  const endpoint = programmeMode ? '/api/community/programmes' : '/api/community/projects';
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const response = await fetchWithAuth(endpoint, { cache: 'no-store' });
      if (!response._ok || !response.success) throw new Error(response.error || 'Could not load records');
      setData(response.data || []);
      const officersResponse = await fetchWithAuth('/api/community/officers', { cache: 'no-store' });
      if (officersResponse._ok && officersResponse.success) setOfficers(officersResponse.data || []);
      if (programmeMode) {
        const categoriesResponse = await fetchWithAuth('/api/community/beneficiary-categories', { cache: 'no-store' });
        if (categoriesResponse._ok && categoriesResponse.success) setCategories(categoriesResponse.data || []);
      } else {
        const programmeResponse = await fetchWithAuth('/api/community/programmes', { cache: 'no-store' });
        if (programmeResponse._ok && programmeResponse.success) setProgrammes(programmeResponse.data || []);
      }
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }, [endpoint, programmeMode]);
  useEffect(() => { load(); }, [load]);
  function setField(key, value) { setForm((current) => ({ ...current, [key]: value })); }
  async function submit(event) {
    event.preventDefault(); setSaving(true); setError('');
    try {
      const response = await fetchWithAuth(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, category_ids: selectedCategories, officer_ids: form.officer_ids || [] }) });
      if (!response._ok || !response.success) throw new Error(response.error || 'Could not save record');
      setShowForm(false); setSelectedCategories([]); setForm({ name: '', description: '', objectives: '', target_population: '', starts_on: '', ends_on: '', budget_amount: '', currency: 'UGX', funding_source: '', geographical_coverage: '', expected_outcomes: '', actual_outcomes: '', status: 'planned', programme_id: '', manager_user_id: '', responsible_officer_id: '', officer_ids: [], location: '', target_beneficiaries: '', deliverables: '' }); await load();
    } catch (e) { setError(e.message); } finally { setSaving(false); }
  }
  const inputClass = 'rounded-lg border border-border bg-background px-3 py-2.5 text-sm font-normal text-foreground';
  const statusOptions = ['draft','planned','active','paused','completed','cancelled'];
  return <main className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6"><header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-sm font-medium text-primary">Community &amp; Development</p><h1 className="mt-1 text-2xl font-bold text-foreground">{programmeMode?'Programmes':'Projects'}</h1><p className="mt-1 max-w-2xl text-sm text-muted-foreground">{programmeMode?'Plan organizational work, outcomes, budgets and beneficiary participation.':'Track funded or independent projects and their targets, outcomes and delivery.'}</p></div><div className="flex gap-2"><button onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground"><RefreshCw size={15} className={loading?'animate-spin':''}/>Refresh</button>{hasPermission(programmeMode?'community_programmes.create':'community_projects.create')&&<button onClick={()=>setShowForm((v)=>!v)} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"><Plus size={16}/>{showForm?'Close form':`New ${programmeMode?'programme':'project'}`}</button>}</div></header>
    {error&&<div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
    {showForm&&<form onSubmit={submit} className="rounded-xl border border-border bg-card p-5 sm:p-6"><h2 className="font-semibold text-foreground">New {programmeMode?'programme':'project'}</h2><div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3"><label className="grid gap-1.5 text-sm font-medium text-foreground">Name *<input required value={form.name} onChange={(e)=>setField('name',e.target.value)} className={inputClass}/></label>{!programmeMode&&<label className="grid gap-1.5 text-sm font-medium text-foreground">Parent programme<select value={form.programme_id} onChange={(e)=>setField('programme_id',e.target.value)} className={inputClass}><option value="">Independent project</option>{programmes.map((p)=><option key={p.id} value={p.id}>{p.name} · {p.programme_code}</option>)}</select></label>}<label className="grid gap-1.5 text-sm font-medium text-foreground">Status<select value={form.status} onChange={(e)=>setField('status',e.target.value)} className={inputClass}>{statusOptions.map((s)=><option key={s} value={s}>{s.replaceAll('_',' ')}</option>)}</select></label><label className="grid gap-1.5 text-sm font-medium text-foreground">Start date<input type="date" value={form.starts_on} onChange={(e)=>setField('starts_on',e.target.value)} className={inputClass}/></label><label className="grid gap-1.5 text-sm font-medium text-foreground">End date<input type="date" value={form.ends_on} onChange={(e)=>setField('ends_on',e.target.value)} className={inputClass}/></label><label className="grid gap-1.5 text-sm font-medium text-foreground">Budget<input type="number" min="0" step="0.01" value={form.budget_amount} onChange={(e)=>setField('budget_amount',e.target.value)} className={inputClass}/></label><label className="grid gap-1.5 text-sm font-medium text-foreground">Currency<input maxLength={3} value={form.currency} onChange={(e)=>setField('currency',e.target.value.toUpperCase())} className={inputClass}/></label><label className="grid gap-1.5 text-sm font-medium text-foreground">Funding source<input value={form.funding_source} onChange={(e)=>setField('funding_source',e.target.value)} className={inputClass}/></label>{programmeMode?<label className="grid gap-1.5 text-sm font-medium text-foreground">Geographical coverage<input value={form.geographical_coverage} onChange={(e)=>setField('geographical_coverage',e.target.value)} className={inputClass}/></label>:<><label className="grid gap-1.5 text-sm font-medium text-foreground">Location<input value={form.location} onChange={(e)=>setField('location',e.target.value)} className={inputClass}/></label><label className="grid gap-1.5 text-sm font-medium text-foreground">Target beneficiaries<input type="number" min="0" value={form.target_beneficiaries} onChange={(e)=>setField('target_beneficiaries',e.target.value)} className={inputClass}/></label></>}{(programmeMode?[['target_population','Target population']]:[['deliverables','Deliverables']]).map(([key,label])=><label key={key} className="grid gap-1.5 text-sm font-medium text-foreground">{label}<textarea rows={2} value={form[key]} onChange={(e)=>setField(key,e.target.value)} className={inputClass}/></label>)}{[['description','Description'],['objectives','Objectives'],['expected_outcomes','Expected outcomes']].map(([key,label])=><label key={key} className="grid gap-1.5 text-sm font-medium text-foreground">{label}<textarea rows={2} value={form[key]} onChange={(e)=>setField(key,e.target.value)} className={inputClass}/></label>)}<label className="grid gap-1.5 text-sm font-medium text-foreground">{programmeMode?'Programme manager':'Responsible officer'}<select value={programmeMode?form.manager_user_id:form.responsible_officer_id} onChange={(e)=>setField(programmeMode?'manager_user_id':'responsible_officer_id',e.target.value)} className={inputClass}><option value="">Unassigned</option>{officers.map((officer)=><option key={officer.id} value={officer.id}>{officer.name}{officer.email?` · ${officer.email}`:''}</option>)}</select></label></div>{officers.length>0&&<fieldset className="mt-4"><legend className="text-sm font-medium text-foreground">{programmeMode?'Assigned programme officers':'Project team'}</legend><div className="mt-2 flex flex-wrap gap-2">{officers.map((officer)=><label key={officer.id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground"><input type="checkbox" checked={form.officer_ids.includes(officer.id)} onChange={(event)=>setField('officer_ids',event.target.checked?[...form.officer_ids,officer.id]:form.officer_ids.filter((id)=>id!==officer.id))}/>{officer.name}</label>)}</div></fieldset>}{programmeMode&&categories.length>0&&<fieldset className="mt-4"><legend className="text-sm font-medium text-foreground">Target beneficiary categories</legend><div className="mt-2 flex flex-wrap gap-2">{categories.filter((category)=>category.is_active).map((category)=><label key={category.id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground"><input type="checkbox" checked={selectedCategories.includes(category.id)} onChange={(event)=>setSelectedCategories((current)=>event.target.checked?[...current,category.id]:current.filter((id)=>id!==category.id))}/>{category.name}</label>)}</div></fieldset>}<div className="mt-4 flex justify-end"><button disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground disabled:opacity-50"><Save size={15}/>{saving?'Saving…':'Save'}</button></div></form>}
    <section className="overflow-hidden rounded-xl border border-border bg-card"><div className="border-b border-border px-5 py-4"><h2 className="font-semibold text-foreground">{programmeMode?'Organization programmes':'Organization projects'}</h2><p className="mt-1 text-sm text-muted-foreground">{data.length} record{data.length===1?'':'s'}</p></div>{loading?<p className="p-8 text-center text-sm text-muted-foreground">Loading…</p>:data.length===0?<div className="p-10 text-center"><p className="font-medium text-foreground">No {programmeMode?'programmes':'projects'} yet</p><p className="mt-1 text-sm text-muted-foreground">Create a record to begin tracking this work.</p></div>:<div className="divide-y divide-border">{data.map((row)=><article key={row.id} className="flex flex-wrap items-start justify-between gap-3 p-5"><div><h3 className="font-semibold text-foreground">{programmeMode?<Link href={`/app/community/programmes/${row.id}`} className="hover:text-primary">{row.name}</Link>:<Link href={`/app/community/projects/${row.id}`} className="hover:text-primary">{row.name}</Link>}</h3><p className="mt-1 text-xs text-muted-foreground">{programmeMode?row.programme_code:row.project_reference}{row.programme_name?` · ${row.programme_name}`:''} · {row.status.replaceAll('_',' ')}{row.starts_on?` · ${new Date(row.starts_on).toLocaleDateString()}`:''}{row.ends_on?` – ${new Date(row.ends_on).toLocaleDateString()}`:''}</p>{row.description&&<p className="mt-2 max-w-3xl text-sm text-muted-foreground">{row.description}</p>}</div><div className="text-right text-sm"><p className="font-medium text-foreground">{row.budget_amount==null?'No budget recorded':`${row.currency} ${Number(row.budget_amount).toLocaleString()}`}</p><p className="mt-1 text-xs text-muted-foreground">{programmeMode?`${row.current_beneficiaries||0} participating`:row.target_beneficiaries==null?'Target not set':`${row.target_beneficiaries} target beneficiaries`}</p></div></article>)}</div>}</section>
  </main>;
}
