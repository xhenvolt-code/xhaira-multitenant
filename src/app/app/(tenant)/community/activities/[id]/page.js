'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { ArrowLeft, CalendarDays, RefreshCw, UserPlus } from 'lucide-react';
import { fetchWithAuth } from '@/lib/fetch-client';
import { usePermissions } from '@/components/providers/PermissionProvider';

const attendanceOptions=['invited','attended','absent','excused'];
const label=(value)=>String(value||'').replaceAll('_',' ').replace(/\b\w/g,(letter)=>letter.toUpperCase());
const personName=(person)=>[person.first_name,person.middle_name,person.last_name].filter(Boolean).join(' ');
const dateValue=(value)=>value?String(value).slice(0,10):'';

export default function CommunityActivityDetailsPage(){
  const {id}=useParams();
  const {hasPermission}=usePermissions();
  const [activity,setActivity]=useState(null);
  const [participants,setParticipants]=useState([]);
  const [beneficiaries,setBeneficiaries]=useState([]);
  const [beneficiarySearch,setBeneficiarySearch]=useState('');
  const [selectedBeneficiary,setSelectedBeneficiary]=useState('');
  const [attendance,setAttendance]=useState('invited');
  const [participantNotes,setParticipantNotes]=useState('');
  const [form,setForm]=useState({status:'planned',scheduled_on:'',outcome_summary:'',follow_up_required:false,follow_up_on:''});
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');

  const load=useCallback(async()=>{
    setLoading(true);setError('');
    try{
      const [activityResult,participantResult]=await Promise.all([
        fetchWithAuth(`/api/community/activities/${id}`,{cache:'no-store'}),
        fetchWithAuth(`/api/community/activities/${id}/participants`,{cache:'no-store'}),
      ]);
      if(!activityResult._ok||!activityResult.success)throw new Error(activityResult.error||'Could not load activity');
      if(!participantResult._ok||!participantResult.success)throw new Error(participantResult.error||'Could not load participants');
      setActivity(activityResult.data);setParticipants(participantResult.data||[]);
      setForm({status:activityResult.data.status,scheduled_on:dateValue(activityResult.data.scheduled_on),outcome_summary:activityResult.data.outcome_summary||'',follow_up_required:activityResult.data.follow_up_required,follow_up_on:dateValue(activityResult.data.follow_up_on)});
    }catch(e){setError(e.message);}finally{setLoading(false);}
  },[id]);
  useEffect(()=>{load();},[load]);

  useEffect(()=>{
    if(!hasPermission('community_activities.participants_manage'))return;
    const timer=setTimeout(async()=>{
      const params=new URLSearchParams({page:'1',limit:'100'});if(beneficiarySearch.trim())params.set('search',beneficiarySearch.trim());
      const result=await fetchWithAuth(`/api/community/beneficiaries?${params}`,{cache:'no-store'});
      if(result._ok&&result.success)setBeneficiaries(result.data||[]);
    },200);
    return()=>clearTimeout(timer);
  },[beneficiarySearch,hasPermission]);

  async function addParticipant(event){
    event.preventDefault();setSaving(true);setError('');setNotice('');
    try{
      const result=await fetchWithAuth(`/api/community/activities/${id}/participants`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({beneficiary_id:selectedBeneficiary,attendance_status:attendance,participant_notes:participantNotes})});
      if(!result._ok||!result.success)throw new Error(result.error||'Could not add beneficiary');
      setSelectedBeneficiary('');setBeneficiarySearch('');setParticipantNotes('');setAttendance('invited');setNotice('Beneficiary added to the activity.');await load();
    }catch(e){setError(e.message);}finally{setSaving(false);}
  }

  async function updateParticipant(participantId,attendanceStatus){
    setError('');setNotice('');
    const result=await fetchWithAuth(`/api/community/activities/${id}/participants/${participantId}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({attendance_status:attendanceStatus})});
    if(!result._ok||!result.success)setError(result.error||'Could not update attendance');
    else{setNotice('Attendance updated.');await load();}
  }

  async function saveActivity(event){
    event.preventDefault();setSaving(true);setError('');setNotice('');
    try{
      const result=await fetchWithAuth(`/api/community/activities/${id}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(form)});
      if(!result._ok||!result.success)throw new Error(result.error||'Could not update activity');
      setNotice('Activity details updated.');await load();
    }catch(e){setError(e.message);}finally{setSaving(false);}
  }

  if(loading)return <main className="mx-auto max-w-6xl p-6 text-sm text-muted-foreground">Loading activity…</main>;
  if(error&&!activity)return <main className="mx-auto max-w-6xl p-6"><Link href="/app/community/activities" className="inline-flex items-center gap-2 text-sm text-muted-foreground"><ArrowLeft size={15}/>Activities</Link><div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div></main>;

  return <main className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
    <Link href="/app/community/activities" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft size={15}/>Activities &amp; Interventions</Link>
    {error&&<div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}{notice&&<div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}
    <section className="rounded-xl border border-border bg-card p-5 sm:p-7"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-mono text-xs text-muted-foreground">{activity.activity_number}</p><h1 className="mt-1 text-2xl font-bold text-foreground">{activity.title}</h1><p className="mt-2 text-sm text-muted-foreground">{label(activity.activity_type)} · {label(activity.status)}</p></div><button type="button" onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground"><RefreshCw size={15} className={loading?'animate-spin':''}/>Refresh</button></div><dl className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{[['Date',new Date(activity.scheduled_on).toLocaleDateString()],['Time',[activity.starts_at,activity.ends_at].filter(Boolean).map((value)=>String(value).slice(0,5)).join(' – ')||'Not set'],['Location',activity.location],['Programme',activity.programme_name],['Project',activity.project_name],['Attendance',`${activity.attended_count||0} attended of ${activity.participant_count||0}`]].map(([key,value])=><div key={key}><dt className="text-xs text-muted-foreground">{key}</dt><dd className="mt-1 text-sm font-medium text-foreground">{value||'—'}</dd></div>)}</dl>{activity.description&&<div className="mt-5"><h2 className="text-sm font-semibold text-foreground">Description</h2><p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{activity.description}</p></div>}{activity.follow_up_required&&<p className="mt-4 inline-flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800"><CalendarDays size={15}/>Follow-up due {new Date(activity.follow_up_on).toLocaleDateString()}</p>}</section>

    {hasPermission('community_activities.update')&&<form onSubmit={saveActivity} className="grid gap-3 rounded-xl border border-border bg-card p-5 sm:grid-cols-2"><h2 className="font-semibold text-foreground sm:col-span-2">Record outcome and follow-up</h2><label className="grid gap-1 text-sm text-foreground">Status<select value={form.status} onChange={(e)=>setForm((v)=>({...v,status:e.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"><option value="planned">Planned</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select></label><label className="grid gap-1 text-sm text-foreground">Activity date<input type="date" value={form.scheduled_on} onChange={(e)=>setForm((v)=>({...v,scheduled_on:e.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"/></label><label className="grid gap-1 text-sm text-foreground sm:col-span-2">Outcome summary<textarea rows={3} value={form.outcome_summary} onChange={(e)=>setForm((v)=>({...v,outcome_summary:e.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"/></label><label className="flex items-center gap-2 text-sm text-foreground"><input type="checkbox" checked={form.follow_up_required} onChange={(e)=>setForm((v)=>({...v,follow_up_required:e.target.checked,follow_up_on:e.target.checked?v.follow_up_on:''}))}/>Follow-up required</label>{form.follow_up_required&&<label className="grid gap-1 text-sm text-foreground">Follow-up date<input required type="date" value={form.follow_up_on} onChange={(e)=>setForm((v)=>({...v,follow_up_on:e.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"/></label>}<button disabled={saving} className="justify-self-start rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">{saving?'Saving…':'Save activity'}</button></form>}

    {hasPermission('community_activities.participants_manage')&&<form onSubmit={addParticipant} className="grid gap-3 rounded-xl border border-border bg-card p-5 sm:grid-cols-2"><div className="sm:col-span-2"><h2 className="font-semibold text-foreground">Add beneficiary attendance</h2><p className="mt-1 text-sm text-muted-foreground">Search the organization registry, then record the person’s attendance.</p></div><label className="grid gap-1 text-sm text-foreground sm:col-span-2">Find beneficiary<input value={beneficiarySearch} onChange={(e)=>setBeneficiarySearch(e.target.value)} placeholder="Name, beneficiary number or phone" className="rounded-lg border border-border bg-background px-3 py-2"/><select required value={selectedBeneficiary} onChange={(e)=>setSelectedBeneficiary(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2"><option value="">Select beneficiary</option>{beneficiaries.filter((person)=>!participants.some((participant)=>participant.beneficiary_id===person.id)).map((person)=><option key={person.id} value={person.id}>{personName(person)} · {person.beneficiary_number}</option>)}</select></label><label className="grid gap-1 text-sm text-foreground">Attendance<select value={attendance} onChange={(e)=>setAttendance(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2">{attendanceOptions.map((item)=><option key={item} value={item}>{label(item)}</option>)}</select></label><label className="grid gap-1 text-sm text-foreground">Participant note<input value={participantNotes} onChange={(e)=>setParticipantNotes(e.target.value)} maxLength={1200} className="rounded-lg border border-border bg-background px-3 py-2"/></label><button disabled={saving||!selectedBeneficiary} className="inline-flex items-center gap-2 justify-self-start rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"><UserPlus size={15}/>{saving?'Saving…':'Add participant'}</button></form>}

    <section className="rounded-xl border border-border bg-card p-5"><div className="flex items-center justify-between gap-3"><h2 className="font-semibold text-foreground">Beneficiaries</h2><span className="text-sm text-muted-foreground">{participants.length} participants</span></div>{participants.length?<div className="mt-3 divide-y divide-border">{participants.map((person)=><article key={person.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><Link href={`/app/community/beneficiaries/${person.beneficiary_id}`} className="font-medium text-primary hover:underline">{personName(person)}</Link><p className="mt-1 text-xs text-muted-foreground">{person.beneficiary_number}{person.phone?` · ${person.phone}`:''}{person.participant_notes?` · ${person.participant_notes}`:''}</p></div>{hasPermission('community_activities.participants_manage')?<select aria-label={`Attendance for ${personName(person)}`} value={person.attendance_status} onChange={(e)=>updateParticipant(person.id,e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2 text-sm">{attendanceOptions.map((item)=><option key={item} value={item}>{label(item)}</option>)}</select>:<span className="rounded-full bg-muted px-2.5 py-1 text-xs text-foreground">{label(person.attendance_status)}</span>}</article>)}</div>:<p className="py-8 text-center text-sm text-muted-foreground">No beneficiaries have been added to this activity.</p>}</section>
  </main>;
}
