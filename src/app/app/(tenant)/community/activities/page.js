'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Activity, CalendarDays, Clock3, Plus, RefreshCw } from 'lucide-react';
import { fetchWithAuth } from '@/lib/fetch-client';
import { usePermissions } from '@/components/providers/PermissionProvider';

const types = ['home_visit','outreach','training','service','follow_up','meeting','other'];
const statuses = ['planned','completed','cancelled'];
const pretty = (value) => String(value || '').replaceAll('_',' ').replace(/\b\w/g,(letter)=>letter.toUpperCase());
const initialForm = { title:'',activity_type:'home_visit',description:'',scheduled_on:new Date().toISOString().slice(0,10),starts_at:'',ends_at:'',location:'',programme_id:'',project_id:'',follow_up_required:false,follow_up_on:'' };

export default function CommunityActivitiesPage() {
  const { hasPermission } = usePermissions();
  const [activities,setActivities] = useState([]);
  const [programmes,setProgrammes] = useState([]);
  const [projects,setProjects] = useState([]);
  const [filterStatus,setFilterStatus] = useState('');
  const [filterType,setFilterType] = useState('');
  const [form,setForm] = useState(initialForm);
  const [showForm,setShowForm] = useState(false);
  const [loading,setLoading] = useState(true);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');

  const load = useCallback(async()=>{
    setLoading(true);setError('');
    try{
      const params=new URLSearchParams();if(filterStatus)params.set('status',filterStatus);if(filterType)params.set('type',filterType);
      const result=await fetchWithAuth(`/api/community/activities${params.size?`?${params}`:''}`,{cache:'no-store'});
      if(!result._ok||!result.success)throw new Error(result.error||'Could not load activities');
      setActivities(result.data||[]);
    }catch(e){setError(e.message);}finally{setLoading(false);}
  },[filterStatus,filterType]);
  useEffect(()=>{load();},[load]);
  useEffect(()=>{
    Promise.all([
      fetchWithAuth('/api/community/programmes',{cache:'no-store'}),
      fetchWithAuth('/api/community/projects',{cache:'no-store'}),
    ]).then(([p,x])=>{if(p._ok&&p.success)setProgrammes(p.data||[]);if(x._ok&&x.success)setProjects(x.data||[]);}).catch(()=>{});
  },[]);

  async function submit(event){
    event.preventDefault();setSaving(true);setError('');setNotice('');
    try{
      const result=await fetchWithAuth('/api/community/activities',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(form)});
      if(!result._ok||!result.success)throw new Error(result.error||'Could not create activity');
      setForm(initialForm);setShowForm(false);setNotice('Activity scheduled.');await load();
    }catch(e){setError(e.message);}finally{setSaving(false);}
  }

  const inputClass='rounded-lg border border-border bg-background px-3 py-2.5 text-sm text-foreground';
  return <main className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
    <header className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-sm font-medium text-primary">Community &amp; Development</p><h1 className="mt-1 text-2xl font-bold text-foreground">Activities &amp; Interventions</h1><p className="mt-1 max-w-2xl text-sm text-muted-foreground">Plan visits, outreach, training, services and follow-ups, then record attendance and outcomes.</p></div><div className="flex gap-2"><button onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground"><RefreshCw size={15} className={loading?'animate-spin':''}/>Refresh</button>{hasPermission('community_activities.create')&&<button onClick={()=>setShowForm((current)=>!current)} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"><Plus size={16}/>{showForm?'Close form':'Schedule activity'}</button>}</div></header>
    {error&&<div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}{notice&&<div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}
    {showForm&&<form onSubmit={submit} className="grid gap-4 rounded-xl border border-border bg-card p-5 sm:grid-cols-2 lg:grid-cols-3"><div className="sm:col-span-2 lg:col-span-3"><h2 className="font-semibold text-foreground">Schedule an activity</h2><p className="mt-1 text-sm text-muted-foreground">Beneficiary attendance can be added after saving the activity.</p></div>
      <label className="grid gap-1 text-sm text-foreground">Title *<input required maxLength={180} value={form.title} onChange={(e)=>setForm((v)=>({...v,title:e.target.value}))} className={inputClass}/></label>
      <label className="grid gap-1 text-sm text-foreground">Type<select value={form.activity_type} onChange={(e)=>setForm((v)=>({...v,activity_type:e.target.value}))} className={inputClass}>{types.map((item)=><option key={item} value={item}>{pretty(item)}</option>)}</select></label>
      <label className="grid gap-1 text-sm text-foreground">Date *<input required type="date" value={form.scheduled_on} onChange={(e)=>setForm((v)=>({...v,scheduled_on:e.target.value}))} className={inputClass}/></label>
      <label className="grid gap-1 text-sm text-foreground">Start time<input type="time" value={form.starts_at} onChange={(e)=>setForm((v)=>({...v,starts_at:e.target.value}))} className={inputClass}/></label>
      <label className="grid gap-1 text-sm text-foreground">End time<input type="time" value={form.ends_at} onChange={(e)=>setForm((v)=>({...v,ends_at:e.target.value}))} className={inputClass}/></label>
      <label className="grid gap-1 text-sm text-foreground">Location<input value={form.location} onChange={(e)=>setForm((v)=>({...v,location:e.target.value}))} className={inputClass}/></label>
      <label className="grid gap-1 text-sm text-foreground">Programme (optional)<select value={form.programme_id} onChange={(e)=>setForm((v)=>({...v,programme_id:e.target.value}))} className={inputClass}><option value="">No programme</option>{programmes.map((p)=><option key={p.id} value={p.id}>{p.name} · {p.programme_code}</option>)}</select></label>
      <label className="grid gap-1 text-sm text-foreground">Project (optional)<select value={form.project_id} onChange={(e)=>setForm((v)=>({...v,project_id:e.target.value}))} className={inputClass}><option value="">No project</option>{projects.map((p)=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label className="grid gap-1 text-sm text-foreground sm:col-span-2 lg:col-span-3">Description<textarea rows={3} value={form.description} onChange={(e)=>setForm((v)=>({...v,description:e.target.value}))} className={inputClass}/></label>
      <label className="flex items-center gap-2 text-sm text-foreground"><input type="checkbox" checked={form.follow_up_required} onChange={(e)=>setForm((v)=>({...v,follow_up_required:e.target.checked,follow_up_on:e.target.checked?v.follow_up_on:''}))}/>Follow-up required</label>
      {form.follow_up_required&&<label className="grid gap-1 text-sm text-foreground">Follow-up date<input required type="date" value={form.follow_up_on} onChange={(e)=>setForm((v)=>({...v,follow_up_on:e.target.value}))} className={inputClass}/></label>}
      <button disabled={saving} className="inline-flex items-center justify-center gap-2 justify-self-start rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"><Plus size={15}/>{saving?'Saving…':'Create activity'}</button>
    </form>}

    <section className="flex flex-wrap gap-3 rounded-xl border border-border bg-card p-4"><label className="grid min-w-48 gap-1 text-xs text-muted-foreground">Status<select value={filterStatus} onChange={(e)=>setFilterStatus(e.target.value)} className={inputClass}><option value="">All statuses</option>{statuses.map((item)=><option key={item} value={item}>{pretty(item)}</option>)}</select></label><label className="grid min-w-48 gap-1 text-xs text-muted-foreground">Activity type<select value={filterType} onChange={(e)=>setFilterType(e.target.value)} className={inputClass}><option value="">All types</option>{types.map((item)=><option key={item} value={item}>{pretty(item)}</option>)}</select></label><span className="self-end pb-2 text-sm text-muted-foreground">{activities.length} activity records</span></section>

    {loading?<div className="rounded-xl border border-border bg-card p-12 text-center text-sm text-muted-foreground">Loading activities…</div>:activities.length===0?<section className="rounded-xl border border-border bg-card p-12 text-center"><Activity size={32} className="mx-auto text-muted-foreground"/><h2 className="mt-3 font-semibold text-foreground">No activities found</h2><p className="mt-1 text-sm text-muted-foreground">Schedule a visit, outreach or intervention to start recording work.</p></section>:<div className="grid gap-3 lg:grid-cols-2">{activities.map((item)=><article key={item.id} className="rounded-xl border border-border bg-card p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-mono text-xs text-muted-foreground">{item.activity_number}</p><h2 className="mt-1 text-lg font-semibold text-foreground"><Link href={`/app/community/activities/${item.id}`} className="hover:text-primary">{item.title}</Link></h2></div><span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-foreground">{pretty(item.status)}</span></div><p className="mt-1 text-xs text-muted-foreground">{pretty(item.activity_type)}{item.programme_name?` · ${item.programme_name}`:''}{item.project_name?` · ${item.project_name}`:''}</p>{item.description&&<p className="mt-3 line-clamp-2 text-sm text-muted-foreground">{item.description}</p>}<div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 text-sm"><span className="inline-flex items-center gap-2 text-foreground"><CalendarDays size={15}/>{new Date(item.scheduled_on).toLocaleDateString()}{item.starts_at?` · ${String(item.starts_at).slice(0,5)}`:''}{item.ends_at?`–${String(item.ends_at).slice(0,5)}`:''}</span><span className="text-muted-foreground">{item.attended_count}/{item.participant_count} attended</span></div>{item.location&&<p className="mt-2 inline-flex items-center gap-2 text-xs text-muted-foreground"><Clock3 size={13}/>{item.location}</p>}<div className="mt-3 flex justify-end"><Link href={`/app/community/activities/${item.id}`} className="text-sm font-medium text-primary hover:underline">Open activity</Link></div></article>)}</div>}
  </main>;
}
