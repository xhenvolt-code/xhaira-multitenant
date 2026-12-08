'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { ArrowLeft, CalendarDays, MapPin, Phone, RefreshCw, ShieldCheck, UserRound, Pencil, Save, X } from 'lucide-react';
import { fetchWithAuth } from '@/lib/fetch-client';
import { usePermissions } from '@/components/providers/PermissionProvider';
import { confirmDangerous } from '@/lib/confirm';
import { useRouter } from 'next/navigation';

const pretty = (value) => value ? String(value).replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()) : '—';

export default function BeneficiaryProfilePage() {
  const { id } = useParams();
  const router = useRouter();
  const [profile, setProfile] = useState(null);
  const [history, setHistory] = useState([]);
  const [availableCategories, setAvailableCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editValues, setEditValues] = useState({});
  const [saveMessage, setSaveMessage] = useState('');
  const [error, setError] = useState('');
  const { hasPermission } = usePermissions();

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError('');
    try {
      const response = await fetchWithAuth(`/api/community/beneficiaries/${id}`, { cache: 'no-store' });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not load beneficiary');
      setProfile(result.data);
      setHistory(result.history || []);
      setAvailableCategories(result.availableCategories || []);
      setEditValues({
        first_name: result.data.first_name || '', middle_name: result.data.middle_name || '', last_name: result.data.last_name || '',
        preferred_name: result.data.preferred_name || '', gender: result.data.gender || '', date_of_birth: result.data.date_of_birth ? String(result.data.date_of_birth).slice(0, 10) : '',
        estimated_age: result.data.estimated_age ?? '', phone: result.data.phone || '', alternative_phone: result.data.alternative_phone || '', email: result.data.email || '',
        guardian_name: result.data.guardian_name || '', guardian_relationship: result.data.guardian_relationship || '', guardian_phone: result.data.guardian_phone || '',
        country: result.data.country || '', district: result.data.district || '', sub_county: result.data.sub_county || '', parish: result.data.parish || '', village: result.data.village || '',
        location_description: result.data.location_description || '', status: result.data.status || 'active', notes: result.data.notes || '',
        category_ids: (result.data.categories || []).map((category) => category.id),
      });
    } catch (loadError) { setError(loadError.message); }
    finally { setLoading(false); }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  async function saveProfile(event) {
    event.preventDefault(); setSaving(true); setError(''); setSaveMessage('');
    const payload = { ...editValues };
    if (profile.notes === undefined) delete payload.notes;
    try {
      const response = await fetchWithAuth(`/api/community/beneficiaries/${id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not update beneficiary');
      await load(); setEditing(false); setSaveMessage('Beneficiary profile updated.');
    } catch (saveError) { setError(saveError.message); }
    finally { setSaving(false); }
  }

  async function archiveProfile() {
    const confirmed = await confirmDangerous('This will archive the profile while preserving the beneficiary history.', 'Archive beneficiary?');
    if (!confirmed) return;
    setSaving(true); setError('');
    try {
      const response = await fetchWithAuth(`/api/community/beneficiaries/${id}`, { method: 'DELETE' });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not archive beneficiary');
      router.push('/app/community/beneficiaries');
    } catch (archiveError) { setError(archiveError.message); }
    finally { setSaving(false); }
  }

  if (loading) return <main className="mx-auto max-w-6xl p-6 text-sm text-muted-foreground">Loading beneficiary profile…</main>;
  if (error || !profile) return <main className="mx-auto max-w-6xl p-6"><Link href="/app/community/beneficiaries" className="inline-flex items-center gap-2 text-sm text-muted-foreground"><ArrowLeft size={16} /> Beneficiaries</Link><div role="alert" className="mt-5 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error || 'Beneficiary not found'}</div></main>;

  const fullName = [profile.first_name, profile.middle_name, profile.last_name].filter(Boolean).join(' ');
  const details = [
    ['Preferred name', profile.preferred_name], ['Gender', profile.gender],
    ['Date of birth', profile.date_of_birth ? new Date(profile.date_of_birth).toLocaleDateString() : profile.estimated_age == null ? null : `About ${profile.estimated_age} years old`],
    ['Email', profile.email], ['Alternative phone', profile.alternative_phone],
    ['Guardian / contact', profile.guardian_name], ['Relationship', profile.guardian_relationship], ['Guardian phone', profile.guardian_phone],
    ['Country', profile.country], ['District', profile.district], ['Sub-county', profile.sub_county],
    ['Parish', profile.parish], ['Village', profile.village], ['Location details', profile.location_description],
    ['Registration date', profile.registration_date ? new Date(profile.registration_date).toLocaleDateString() : null],
  ];

  return (
    <main className="mx-auto max-w-6xl p-4 sm:p-6 space-y-5">
      <Link href="/app/community/beneficiaries" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft size={16} /> Beneficiaries</Link>
      <section className="rounded-xl border border-border bg-card p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 items-center justify-center overflow-hidden rounded-full bg-muted text-muted-foreground">{profile.photo_url ? <img src={profile.photo_url} alt="" className="h-full w-full object-cover" /> : <UserRound size={26} />}</div>
            <div><p className="text-sm text-muted-foreground">Beneficiary profile · {profile.beneficiary_number}</p><h1 className="mt-1 text-2xl font-bold text-foreground">{fullName}</h1><div className="mt-2 flex flex-wrap items-center gap-2">{(profile.categories || []).map((category) => <span key={category.id} className="rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">{category.name}</span>)}<span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700">{pretty(profile.status)}</span></div></div>
          </div>
          <div className="flex gap-2">{hasPermission('beneficiaries.update') && <button type="button" onClick={() => setEditing((value) => !value)} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-muted">{editing ? <X size={15} /> : <Pencil size={15} />}{editing ? 'Cancel edit' : 'Edit profile'}</button>}{hasPermission('beneficiaries.archive') && <button type="button" onClick={archiveProfile} disabled={saving} className="rounded-lg border border-red-200 px-3 py-2 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50">Archive</button>}<button type="button" onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-muted"><RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> Refresh</button></div>
        </div>
        <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">{profile.phone && <span className="inline-flex items-center gap-2"><Phone size={15} />{profile.phone}</span>}{(profile.village || profile.district) && <span className="inline-flex items-center gap-2"><MapPin size={15} />{[profile.village, profile.district].filter(Boolean).join(', ')}</span>}<span className="inline-flex items-center gap-2"><CalendarDays size={15} />Registered {new Date(profile.created_at).toLocaleDateString()}</span></div>
      </section>

      {saveMessage && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">{saveMessage}</div>}
      {editing && <form onSubmit={saveProfile} className="rounded-xl border border-border bg-card p-5 sm:p-6"><h2 className="font-semibold text-foreground">Edit profile</h2><div className="mt-4 grid gap-4 sm:grid-cols-2">{[['first_name','First name'],['middle_name','Middle name'],['last_name','Last name'],['preferred_name','Preferred name'],['phone','Phone'],['alternative_phone','Alternative phone'],['email','Email'],['date_of_birth','Date of birth'],['estimated_age','Estimated age'],['guardian_name','Guardian / contact'],['guardian_relationship','Guardian relationship'],['guardian_phone','Guardian phone'],['country','Country'],['district','District'],['sub_county','Sub-county'],['parish','Parish'],['village','Village']].map(([key,label])=><label key={key} className="grid gap-1.5 text-sm font-medium text-foreground">{label}<input type={key==='date_of_birth'?'date':key==='estimated_age'?'number':key==='email'?'email':'text'} value={editValues[key] ?? ''} onChange={(event)=>setEditValues((values)=>({...values,[key]:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal" /></label>)}<label className="grid gap-1.5 text-sm font-medium text-foreground">Gender<select value={editValues.gender} onChange={(event)=>setEditValues((values)=>({...values,gender:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal"><option value="">Not recorded</option><option>Female</option><option>Male</option><option>Other</option><option>Prefer not to say</option></select></label><label className="grid gap-1.5 text-sm font-medium text-foreground">Status<select value={editValues.status} onChange={(event)=>setEditValues((values)=>({...values,status:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal">{['draft','pending_verification','active','under_assessment','receiving_support','temporarily_inactive','referred','exited','deceased'].map((status)=> <option key={status} value={status}>{pretty(status)}</option>)}</select></label><fieldset className="sm:col-span-2"><legend className="text-sm font-medium text-foreground">Beneficiary categories</legend><div className="mt-2 grid gap-2 sm:grid-cols-3">{availableCategories.map((category)=><label key={category.id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-normal"><input type="checkbox" checked={(editValues.category_ids || []).includes(category.id)} onChange={(event)=>setEditValues((values)=>({...values,category_ids:event.target.checked?[...(values.category_ids||[]),category.id]:(values.category_ids||[]).filter((item)=>item!==category.id)}))}/>{category.name}</label>)}</div></fieldset><label className="grid gap-1.5 text-sm font-medium text-foreground sm:col-span-2">Location description<textarea rows={2} value={editValues.location_description || ''} onChange={(event)=>setEditValues((values)=>({...values,location_description:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal" /></label>{profile.notes !== undefined && <label className="grid gap-1.5 text-sm font-medium text-foreground sm:col-span-2">Restricted profile notes<textarea rows={3} value={editValues.notes || ''} onChange={(event)=>setEditValues((values)=>({...values,notes:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal" /></label>}</div><div className="mt-5 flex justify-end"><button disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50"><Save size={16}/>{saving?'Saving…':'Save changes'}</button></div></form>}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="rounded-xl border border-border bg-card p-5 sm:p-6"><h2 className="font-semibold text-foreground">Personal and contact details</h2><dl className="mt-4 grid gap-4 sm:grid-cols-2">{details.map(([label, value]) => <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 break-words text-sm font-medium text-foreground">{value || '—'}</dd></div>)}</dl>{profile.notes && <div className="mt-5 border-t border-border pt-4"><h3 className="text-xs font-semibold uppercase text-muted-foreground">Registration notes</h3><p className="mt-2 whitespace-pre-wrap text-sm text-foreground">{profile.notes}</p></div>}</section>
        <aside className="space-y-5">
          <section className="rounded-xl border border-border bg-card p-5"><div className="flex items-center gap-2"><ShieldCheck size={18} className="text-emerald-600" /><h2 className="font-semibold text-foreground">Privacy and identity</h2></div><p className="mt-3 text-sm leading-6 text-muted-foreground">This is an organization beneficiary record and does not create or require SACCO membership. Collect only details needed for the support being provided.</p></section>
          <section className="rounded-xl border border-border bg-card p-5"><h2 className="font-semibold text-foreground">Organization relationship</h2><div className="mt-3 space-y-3 text-sm"><div className="flex justify-between gap-3"><span className="text-muted-foreground">Status</span><span className="font-medium text-foreground">{pretty(profile.status)}</span></div><div className="flex justify-between gap-3"><span className="text-muted-foreground">Category count</span><span className="font-medium text-foreground">{profile.categories?.length || 0}</span></div><div className="flex justify-between gap-3"><span className="text-muted-foreground">Updated</span><span className="font-medium text-foreground">{new Date(profile.updated_at).toLocaleDateString()}</span></div></div></section>
        </aside>
      </div>

      <section className="rounded-xl border border-border bg-card p-5 sm:p-6"><h2 className="font-semibold text-foreground">Relationship timeline</h2><p className="mt-1 text-sm text-muted-foreground">The profile access and registration history is recorded here. Programme enrolment, assessments, visits, assistance and referrals will appear as those workflows are implemented.</p><ol className="mt-4 space-y-3">{history.map((entry) => <li key={entry.id} className="flex gap-3 text-sm"><span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" /><div><p className="font-medium text-foreground">{pretty(entry.action)}</p><p className="text-xs text-muted-foreground">{new Date(entry.created_at).toLocaleString()}</p></div></li>)}</ol></section>
    </main>
  );
}
