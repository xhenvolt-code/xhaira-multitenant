'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { ArrowLeft, CalendarDays, MapPin, Phone, RefreshCw, ShieldCheck, UserRound, Pencil, Save, X, Upload, Users, FileText, HandCoins, Activity, FolderKanban, Plus, Camera } from 'lucide-react';
import { fetchWithAuth } from '@/lib/fetch-client';
import ZoomablePhoto from '@/components/ui/ZoomablePhoto';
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
  const [relatives, setRelatives] = useState([]);
  const [household, setHousehold] = useState(null);
  const [programmeEnrolments, setProgrammeEnrolments] = useState([]);
  const [assistanceRecords, setAssistanceRecords] = useState([]);
  const [activityRecords, setActivityRecords] = useState([]);
  const [caseRecords, setCaseRecords] = useState([]);
  const [documents, setDocuments] = useState([]);
  const [documentTypes, setDocumentTypes] = useState([]);
  const [relativeForm, setRelativeForm] = useState({ relative_name: '', relationship: '', phone: '', is_guardian: false, photo_consent_status: 'not_recorded', photo_consent_given_by: '', photo_consent_relationship: '' });
  const [relativePhotoFile, setRelativePhotoFile] = useState(null);
  const [relativePhotoPreview, setRelativePhotoPreview] = useState('');
  const [profilePhotoFile, setProfilePhotoFile] = useState(null);
  const [profilePhotoPreview, setProfilePhotoPreview] = useState('');
  const [documentFile, setDocumentFile] = useState(null);
  const [documentTypeId, setDocumentTypeId] = useState('');
  const [mediaMessage, setMediaMessage] = useState('');
  const { hasPermission } = usePermissions();

  useEffect(() => {
    if (!relativePhotoFile) { setRelativePhotoPreview(''); return; }
    const previewUrl = URL.createObjectURL(relativePhotoFile);
    setRelativePhotoPreview(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [relativePhotoFile]);

  useEffect(() => {
    if (!profilePhotoFile) { setProfilePhotoPreview(''); return; }
    const previewUrl = URL.createObjectURL(profilePhotoFile);
    setProfilePhotoPreview(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [profilePhotoFile]);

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
      setRelatives(result.relatives || []);
      setHousehold(result.household || null);
      setProgrammeEnrolments(result.programmeEnrolments || []);
      if (hasPermission('community_cases.view')) {
        const casesResponse = await fetchWithAuth(`/api/community/cases?beneficiaryId=${encodeURIComponent(id)}`, { cache: 'no-store' });
        const casesResult = await casesResponse.json();
        if (casesResponse._ok && casesResult.success) setCaseRecords(casesResult.data || []);
      } else {
        setCaseRecords([]);
      }
      if (hasPermission('community_activities.view')) {
        const activityResponse = await fetchWithAuth(`/api/community/activities?beneficiaryId=${encodeURIComponent(id)}`, { cache: 'no-store' });
        const activityResult = await activityResponse.json();
        if (activityResponse._ok && activityResult.success) setActivityRecords(activityResult.data || []);
      } else {
        setActivityRecords([]);
      }
      if (hasPermission('community_assistance.view')) {
        const assistanceResponse = await fetchWithAuth(`/api/community/assistance?beneficiaryId=${encodeURIComponent(id)}`, { cache: 'no-store' });
        const assistanceResult = await assistanceResponse.json();
        if (assistanceResponse._ok && assistanceResult.success) setAssistanceRecords(assistanceResult.data || []);
      } else {
        setAssistanceRecords([]);
      }
      if (hasPermission('community_documents.view')) {
        const docsResponse = await fetchWithAuth(`/api/community/beneficiaries/${id}/documents`, { cache: 'no-store' });
        const docsResult = await docsResponse.json();
        if (docsResponse._ok && docsResult.success) { setDocuments(docsResult.data || []); setDocumentTypes(docsResult.types || []); setDocumentTypeId((current) => current || docsResult.types?.[0]?.id || ''); }
      }
      setEditValues({
        first_name: result.data.first_name || '', middle_name: result.data.middle_name || '', last_name: result.data.last_name || '',
        preferred_name: result.data.preferred_name || '', gender: result.data.gender || '', date_of_birth: result.data.date_of_birth ? String(result.data.date_of_birth).slice(0, 10) : '',
        estimated_age: result.data.estimated_age ?? '', phone: result.data.phone || '', alternative_phone: result.data.alternative_phone || '', email: result.data.email || '',
        guardian_name: result.data.guardian_name || '', guardian_relationship: result.data.guardian_relationship || '', guardian_phone: result.data.guardian_phone || '',
        country: result.data.country || '', district: result.data.district || '', sub_county: result.data.sub_county || '', parish: result.data.parish || '', village: result.data.village || '',
        location_description: result.data.location_description || '', status: result.data.status || 'active', notes: result.data.notes || '',
        category_ids: (result.data.categories || []).map((category) => category.id),
        education_status: result.data.education_status || 'unknown', school_name: result.data.school_name || '', school_class: result.data.school_class || '',
      });
    } catch (loadError) { setError(loadError.message); }
    finally { setLoading(false); }
  }, [id, hasPermission]);

  async function uploadProfilePhoto(event) {
    event.preventDefault(); const file = profilePhotoFile; if (!file) { setMediaMessage('Take or choose a photo first.'); return; }
    setMediaMessage('Uploading private photo…');
    const form = new FormData(); form.set('file', file);
    const response = await fetchWithAuth(`/api/community/beneficiaries/${id}/photo`, { method: 'POST', body: form });
    const result = await response.json(); setMediaMessage(response._ok && result.success ? 'Beneficiary photo updated.' : result.error || 'Photo upload failed.');
    if (response._ok && result.success) { setProfilePhotoFile(null); await load(); }
  }

  async function addRelative(event) {
    event.preventDefault(); setMediaMessage('Saving relative…');
    const response = await fetchWithAuth(`/api/community/beneficiaries/${id}/relatives`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(relativeForm) });
    const result = await response.json(); if (!response._ok || !result.success) { setMediaMessage(result.error || 'Could not save relative.'); return; }
    const relativeId = result.data.id; const photo = relativeForm.photo_consent_status === 'consented' ? relativePhotoFile : null;
    if (photo) { const form = new FormData(); form.set('file', photo); const upload = await fetchWithAuth(`/api/community/beneficiaries/${id}/relatives/${relativeId}/photo`, { method: 'POST', body: form }); const uploaded = await upload.json(); if (!upload._ok || !uploaded.success) setMediaMessage(`Relative saved; photo upload failed: ${uploaded.error || 'Upload failed'}`); else setMediaMessage('Relative and photo saved securely.'); }
    setRelativeForm({ relative_name: '', relationship: '', phone: '', is_guardian: false, photo_consent_status: 'not_recorded', photo_consent_given_by: '', photo_consent_relationship: '' }); setRelativePhotoFile(null); await load();
  }

  async function uploadDocument(event) {
    event.preventDefault(); if (!documentFile || !documentTypeId) return;
    const form = new FormData(); form.set('file', documentFile); form.set('document_type_id', documentTypeId);
    const response = await fetchWithAuth(`/api/community/beneficiaries/${id}/documents`, { method: 'POST', body: form }); const result = await response.json();
    setMediaMessage(response._ok && result.success ? 'Supporting document uploaded.' : result.error || 'Document upload failed.'); setDocumentFile(null); if (response._ok && result.success) await load();
  }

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
    ['Schooling status', pretty(profile.education_status)], ['School', profile.school_name], ['Class / grade', profile.school_class],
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
            <div className="flex h-14 w-14 items-center justify-center overflow-hidden rounded-full bg-muted text-muted-foreground"><ZoomablePhoto src={profile.photo_url} name={[profile.first_name, profile.middle_name, profile.last_name].filter(Boolean).join(' ')} fallback={<UserRound size={26} />} /></div>
            <div><p className="text-sm text-muted-foreground">Beneficiary profile · {profile.beneficiary_number}</p><h1 className="mt-1 text-2xl font-bold text-foreground">{fullName}</h1><div className="mt-2 flex flex-wrap items-center gap-2">{(profile.categories || []).map((category) => <span key={category.id} className="rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">{category.name}</span>)}<span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700">{pretty(profile.status)}</span></div></div>
          </div>
          <div className="flex gap-2">{hasPermission('beneficiaries.update') && <button type="button" onClick={() => setEditing((value) => !value)} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-muted">{editing ? <X size={15} /> : <Pencil size={15} />}{editing ? 'Cancel edit' : 'Edit profile'}</button>}{hasPermission('beneficiaries.archive') && <button type="button" onClick={archiveProfile} disabled={saving} className="rounded-lg border border-red-200 px-3 py-2 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50">Archive</button>}<button type="button" onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-muted"><RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> Refresh</button></div>
        </div>
        <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">{profile.phone && <span className="inline-flex items-center gap-2"><Phone size={15} />{profile.phone}</span>}{(profile.village || profile.district) && <span className="inline-flex items-center gap-2"><MapPin size={15} />{[profile.village, profile.district].filter(Boolean).join(', ')}</span>}<span className="inline-flex items-center gap-2"><CalendarDays size={15} />Registered {new Date(profile.created_at).toLocaleDateString()}</span></div>
      </section>

      {saveMessage && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">{saveMessage}</div>}
      {mediaMessage && <div role="status" className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800">{mediaMessage}</div>}
      {editing && <form onSubmit={saveProfile} className="rounded-xl border border-border bg-card p-5 sm:p-6"><h2 className="font-semibold text-foreground">Edit profile</h2><div className="mt-4 grid gap-4 sm:grid-cols-2">{[['first_name','First name'],['middle_name','Middle name'],['last_name','Last name'],['preferred_name','Preferred name'],['phone','Phone'],['alternative_phone','Alternative phone'],['email','Email'],['date_of_birth','Date of birth'],['estimated_age','Estimated age'],['guardian_name','Guardian / contact'],['guardian_relationship','Guardian relationship'],['guardian_phone','Guardian phone'],['country','Country'],['district','District'],['sub_county','Sub-county'],['parish','Parish'],['village','Village']].map(([key,label])=><label key={key} className="grid gap-1.5 text-sm font-medium text-foreground">{label}<input type={key==='date_of_birth'?'date':key==='estimated_age'?'number':key==='email'?'email':'text'} value={editValues[key] ?? ''} onChange={(event)=>setEditValues((values)=>({...values,[key]:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal" /></label>)}<label className="grid gap-1.5 text-sm font-medium text-foreground">Gender<select value={editValues.gender} onChange={(event)=>setEditValues((values)=>({...values,gender:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal"><option value="">Not recorded</option><option>Female</option><option>Male</option><option>Other</option><option>Prefer not to say</option></select></label><label className="grid gap-1.5 text-sm font-medium text-foreground">Status<select value={editValues.status} onChange={(event)=>setEditValues((values)=>({...values,status:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal">{['draft','pending_verification','active','under_assessment','receiving_support','temporarily_inactive','referred','exited','deceased'].map((status)=> <option key={status} value={status}>{pretty(status)}</option>)}</select></label><fieldset className="sm:col-span-2"><legend className="text-sm font-medium text-foreground">Beneficiary categories</legend><div className="mt-2 grid gap-2 sm:grid-cols-3">{availableCategories.map((category)=><label key={category.id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-normal"><input type="checkbox" checked={(editValues.category_ids || []).includes(category.id)} onChange={(event)=>setEditValues((values)=>({...values,category_ids:event.target.checked?[...(values.category_ids||[]),category.id]:(values.category_ids||[]).filter((item)=>item!==category.id)}))}/>{category.name}</label>)}</div></fieldset><label className="grid gap-1.5 text-sm font-medium text-foreground sm:col-span-2">Location description<textarea rows={2} value={editValues.location_description || ''} onChange={(event)=>setEditValues((values)=>({...values,location_description:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal" /></label>{profile.notes !== undefined && <label className="grid gap-1.5 text-sm font-medium text-foreground sm:col-span-2">Restricted profile notes<textarea rows={3} value={editValues.notes || ''} onChange={(event)=>setEditValues((values)=>({...values,notes:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal" /></label>}</div><div className="mt-5 flex justify-end"><button disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50"><Save size={16}/>{saving?'Saving…':'Save changes'}</button></div></form>}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="rounded-xl border border-border bg-card p-5 sm:p-6"><h2 className="font-semibold text-foreground">Personal and contact details</h2><dl className="mt-4 grid gap-4 sm:grid-cols-2">{details.map(([label, value]) => <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 break-words text-sm font-medium text-foreground">{value || '—'}</dd></div>)}</dl>{editing&&<div className="mt-5 grid gap-3 border-t border-border pt-4 sm:grid-cols-2"><label className="grid gap-1 text-sm text-foreground">Education status<select value={editValues.education_status||'unknown'} onChange={(e)=>setEditValues((v)=>({...v,education_status:e.target.value,school_name:e.target.value==='enrolled'?v.school_name:'',school_class:e.target.value==='enrolled'?v.school_class:''}))} className="rounded-lg border border-border bg-background px-3 py-2"><option value="unknown">Unknown</option><option value="enrolled">Currently enrolled</option><option value="not_enrolled">Not enrolled</option><option value="not_applicable">Not applicable</option></select></label>{editValues.education_status==='enrolled'&&<><label className="grid gap-1 text-sm text-foreground">School<input value={editValues.school_name||''} onChange={(e)=>setEditValues((v)=>({...v,school_name:e.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"/></label><label className="grid gap-1 text-sm text-foreground">Class / grade<input value={editValues.school_class||''} onChange={(e)=>setEditValues((v)=>({...v,school_class:e.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"/></label><button type="button" onClick={saveProfile} className="self-end justify-self-start rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">Save schooling</button></>}</div>}{profile.notes && <div className="mt-5 border-t border-border pt-4"><h3 className="text-xs font-semibold uppercase text-muted-foreground">Registration notes</h3><p className="mt-2 whitespace-pre-wrap text-sm text-foreground">{profile.notes}</p></div>}</section>
        <aside className="space-y-5">
          <section className="rounded-xl border border-border bg-card p-5"><div className="flex items-center gap-2"><ShieldCheck size={18} className="text-emerald-600" /><h2 className="font-semibold text-foreground">Privacy and identity</h2></div><p className="mt-3 text-sm leading-6 text-muted-foreground">This is an organization beneficiary record and does not create or require SACCO membership. Collect only details needed for the support being provided.</p></section>
          <section className="rounded-xl border border-border bg-card p-5"><h2 className="font-semibold text-foreground">Organization relationship</h2><div className="mt-3 space-y-3 text-sm"><div className="flex justify-between gap-3"><span className="text-muted-foreground">Status</span><span className="font-medium text-foreground">{pretty(profile.status)}</span></div><div className="flex justify-between gap-3"><span className="text-muted-foreground">Category count</span><span className="font-medium text-foreground">{profile.categories?.length || 0}</span></div>{household&&<div><span className="text-muted-foreground">Household</span><p className="font-medium text-foreground">{household.household_name||household.household_number}{household.relationship_to_head?` · ${household.relationship_to_head}`:''}</p></div>}<div className="flex justify-between gap-3"><span className="text-muted-foreground">Updated</span><span className="font-medium text-foreground">{new Date(profile.updated_at).toLocaleDateString()}</span></div></div></section>
        </aside>
      </div>

      {hasPermission('beneficiaries.media_manage') && <form onSubmit={uploadProfilePhoto} className="rounded-xl border border-border bg-card p-5"><h2 className="font-semibold text-foreground">Beneficiary photo</h2><p className="mt-1 text-xs text-muted-foreground">Private to authorized organization staff. Upload only with appropriate consent.</p><div className="mt-3 flex flex-wrap items-end gap-3"><div className="mt-3 flex flex-wrap items-center gap-4"><div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-full border border-border bg-muted text-muted-foreground"><ZoomablePhoto src={profilePhotoPreview || profile.photo_url} name={[profile.first_name, profile.middle_name, profile.last_name].filter(Boolean).join(' ')} fallback={<UserRound size={28}/>}/></div><label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border px-4 py-2.5 text-sm font-medium text-foreground hover:bg-muted"><Camera size={16}/>Take photo<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={(event)=>setProfilePhotoFile(event.target.files?.[0]||null)} className="sr-only"/></label><label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border px-4 py-2.5 text-sm font-medium text-foreground hover:bg-muted"><Upload size={15}/>Choose image<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event)=>setProfilePhotoFile(event.target.files?.[0]||null)} className="sr-only"/></label></div>{profilePhotoFile&&<p className="mt-2 text-xs text-muted-foreground">Selected: {profilePhotoFile.name}</p>}<button className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"><Upload size={15}/>Save photo</button></div></form>}

      {(hasPermission('beneficiaries.sensitive_view') || hasPermission('beneficiaries.media_manage')) && <section className="rounded-xl border border-border bg-card p-5 sm:p-6"><div className="flex items-center gap-2"><Users size={18}/><h2 className="font-semibold text-foreground">Relatives and guardians</h2></div><div className="mt-3 grid gap-3 sm:grid-cols-2">{relatives.map((relative)=><article key={relative.id} className="flex items-center gap-3 rounded-lg border border-border p-3"><div className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-full bg-muted text-muted-foreground"><ZoomablePhoto src={relative.photo_url} name={relative.relative_name} fallback={<UserRound size={20}/>}/></div><div><p className="font-medium text-foreground">{relative.relative_name}{relative.is_guardian?' · Guardian':''}</p><p className="text-sm text-muted-foreground">{relative.relationship}{relative.phone?` · ${relative.phone}`:''}</p><p className="text-xs text-muted-foreground">Photo consent: {pretty(relative.photo_consent_status)}</p></div></article>)}</div>{hasPermission('beneficiaries.media_manage')&&<form onSubmit={addRelative} className="mt-4 grid gap-3 border-t border-border pt-4 sm:grid-cols-2"><h3 className="sm:col-span-2 text-sm font-semibold text-foreground">Add a relative or parent</h3>{[['relative_name','Name'],['relationship','Relationship'],['phone','Phone']].map(([key,label])=><label key={key} className="grid gap-1 text-sm text-foreground">{label}<input required={key!=='phone'} value={relativeForm[key]} onChange={(e)=>setRelativeForm((v)=>({...v,[key]:e.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"/></label>)}<label className="flex items-center gap-2 self-end text-sm text-foreground"><input type="checkbox" checked={relativeForm.is_guardian} onChange={(e)=>setRelativeForm((v)=>({...v,is_guardian:e.target.checked}))}/> Guardian</label><label className="grid gap-1 text-sm text-foreground">Photo consent<select value={relativeForm.photo_consent_status} onChange={(e)=>setRelativeForm((v)=>({...v,photo_consent_status:e.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"><option value="not_recorded">Not recorded</option><option value="consented">Consent given</option><option value="declined">Declined</option></select></label>{relativeForm.photo_consent_status==='consented'&&<><label className="grid gap-1 text-sm text-foreground">Consent provided by<input required value={relativeForm.photo_consent_given_by} onChange={(e)=>setRelativeForm((v)=>({...v,photo_consent_given_by:e.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"/></label><label className="grid gap-1 text-sm text-foreground">Their relationship<input required value={relativeForm.photo_consent_relationship} onChange={(e)=>setRelativeForm((v)=>({...v,photo_consent_relationship:e.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2"/></label><div className="sm:col-span-2"><p className="mb-2 text-sm text-foreground">Relative photo (optional)</p><div className="flex flex-wrap items-center gap-3">{relativePhotoPreview&&<ZoomablePhoto src={relativePhotoPreview} name="Relative" className="h-16 w-16 rounded-full border border-border object-cover"/>}<label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-muted"><Camera size={15}/>Take photo<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={(e)=>setRelativePhotoFile(e.target.files?.[0]||null)} className="sr-only"/></label><label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-muted"><Upload size={15}/>Choose image<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e)=>setRelativePhotoFile(e.target.files?.[0]||null)} className="sr-only"/></label>{relativePhotoFile&&<button type="button" onClick={()=>setRelativePhotoFile(null)} className="text-sm text-red-700 hover:underline">Remove</button>}</div></div></>}<button className="justify-self-start rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">Save relative</button></form>}</section>}

      {hasPermission('community_documents.view') && <section className="rounded-xl border border-border bg-card p-5 sm:p-6"><div className="flex items-center gap-2"><FileText size={18}/><h2 className="font-semibold text-foreground">Supporting documents</h2></div><p className="mt-1 text-sm text-muted-foreground">Letters, consent forms, school records and other documents kept privately for this beneficiary.</p><div className="mt-4 divide-y divide-border">{documents.map((document)=><div key={document.id} className="flex flex-wrap items-center justify-between gap-2 py-3"><div><p className="text-sm font-medium text-foreground">{document.title||document.original_filename}</p><p className="text-xs text-muted-foreground">{document.original_filename} · {new Date(document.uploaded_at).toLocaleDateString()}</p></div><a href={document.download_url} className="rounded-lg border border-border px-3 py-2 text-sm text-primary">Download</a></div>)}</div>{hasPermission('community_documents.manage')&&<form onSubmit={uploadDocument} className="mt-4 grid gap-3 border-t border-border pt-4 sm:grid-cols-2"><label className="grid gap-1 text-sm text-foreground">Document type<select required value={documentTypeId} onChange={(e)=>setDocumentTypeId(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2">{documentTypes.map((type)=><option key={type.id} value={type.id}>{type.label}</option>)}</select></label><label className="grid gap-1 text-sm text-foreground">Choose file<input required type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e)=>setDocumentFile(e.target.files?.[0]||null)} className="text-sm"/></label><button className="inline-flex items-center gap-2 justify-self-start rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"><Upload size={15}/>Upload document</button></form>}</section>}

      {hasPermission('community_programmes.view')&&<section className="rounded-xl border border-border bg-card p-5 sm:p-6"><h2 className="font-semibold text-foreground">Programme participation</h2>{programmeEnrolments.length?<div className="mt-3 divide-y divide-border">{programmeEnrolments.map((entry)=><div key={entry.id} className="py-3"><Link href={`/app/community/programmes/${entry.programme_id}`} className="font-medium text-primary hover:underline">{entry.programme_name}</Link><p className="mt-1 text-xs text-muted-foreground">{entry.programme_code} · enrolled {new Date(entry.enrolled_on).toLocaleDateString()} · {pretty(entry.approval_status)} · {pretty(entry.participation_status)}</p>{entry.eligibility_assessment&&<p className="mt-2 text-sm text-foreground">Eligibility: {entry.eligibility_assessment}</p>}</div>)}</div>:<p className="mt-2 text-sm text-muted-foreground">No programme enrolments recorded.</p>}</section>}
      {(hasPermission('community_cases.view')||hasPermission('community_referrals.create'))&&<section className="rounded-xl border border-border bg-card p-5 sm:p-6"><div className="flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-2"><FolderKanban size={18}/><h2 className="font-semibold text-foreground">Support cases &amp; referrals</h2></div><div className="flex flex-wrap gap-3">{hasPermission('community_referrals.create')&&<Link href={`/app/community/referrals?beneficiaryId=${encodeURIComponent(id)}`} className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"><Plus size={15}/>Refer this beneficiary</Link>}{hasPermission('community_cases.view')&&<Link href="/app/community/cases" className="text-sm font-medium text-primary hover:underline">Open case management</Link>}</div></div>{hasPermission('community_cases.view')&&(caseRecords.length?<div className="mt-3 divide-y divide-border">{caseRecords.map((item)=><article key={item.id} className="py-3"><div className="flex flex-wrap items-start justify-between gap-2"><div><Link href={`/app/community/cases/${item.id}`} className="font-medium text-primary hover:underline">{item.title}</Link><p className="mt-1 text-xs text-muted-foreground">{item.case_number} · {pretty(item.case_type)} · {pretty(item.priority)} priority</p><p className="mt-1 text-xs text-muted-foreground">Officer: {item.assigned_to_name||'Unassigned'}{item.next_review_on?` · Review ${new Date(item.next_review_on).toLocaleDateString()}`:''}</p></div><span className="rounded-full bg-muted px-2.5 py-1 text-xs text-foreground">{pretty(item.status)}</span></div></article>)}</div>:<p className="mt-3 text-sm text-muted-foreground">No support cases recorded for this beneficiary.</p>)}</section>}
      {hasPermission('community_activities.view')&&<section className="rounded-xl border border-border bg-card p-5 sm:p-6"><div className="flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-2"><Activity size={18}/><h2 className="font-semibold text-foreground">Activities &amp; visits</h2></div><Link href="/app/community/activities" className="text-sm font-medium text-primary hover:underline">Open activity register</Link></div>{activityRecords.length?<div className="mt-3 divide-y divide-border">{activityRecords.map((item)=><article key={item.id} className="py-3"><div className="flex flex-wrap items-start justify-between gap-2"><div><Link href={`/app/community/activities/${item.id}`} className="font-medium text-primary hover:underline">{item.title}</Link><p className="mt-1 text-xs text-muted-foreground">{item.activity_number} · {pretty(item.activity_type)} · {pretty(item.status)}</p></div><span className="text-xs text-muted-foreground">{new Date(item.scheduled_on).toLocaleDateString()}</span></div>{item.outcome_summary&&<p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">{item.outcome_summary}</p>}</article>)}</div>:<p className="mt-3 text-sm text-muted-foreground">No activities or visits recorded for this beneficiary yet.</p>}</section>}
      {hasPermission('community_assistance.view')&&<section className="rounded-xl border border-border bg-card p-5 sm:p-6"><div className="flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-2"><HandCoins size={18}/><h2 className="font-semibold text-foreground">Assistance history</h2></div><Link href="/app/community/assistance" className="text-sm font-medium text-primary hover:underline">Open assistance register</Link></div>{assistanceRecords.length?<div className="mt-3 divide-y divide-border">{assistanceRecords.map((item)=><article key={item.id} className="py-3"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-medium text-foreground">{item.title}</p><p className="mt-1 text-xs text-muted-foreground">{item.assistance_number} · {pretty(item.status)} · {item.programme_name||item.project_name||'Direct assistance'}</p></div><span className="text-xs text-muted-foreground">{new Date(item.requested_on).toLocaleDateString()}</span></div><dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4"><div><dt className="text-xs text-muted-foreground">Requested</dt><dd className="font-medium text-foreground">{item.currency} {Number(item.requested_amount).toLocaleString()}</dd></div><div><dt className="text-xs text-muted-foreground">Approved</dt><dd className="font-medium text-foreground">{item.approved_amount==null?'Pending':`${item.currency} ${Number(item.approved_amount).toLocaleString()}`}</dd></div><div><dt className="text-xs text-muted-foreground">Delivered</dt><dd className="font-medium text-foreground">{item.currency} {Number(item.delivered_amount).toLocaleString()}</dd></div><div><dt className="text-xs text-muted-foreground">Outstanding</dt><dd className="font-medium text-foreground">{item.outstanding_amount==null?'—':`${item.currency} ${Number(item.outstanding_amount).toLocaleString()}`}</dd></div></dl></article>)}</div>:<p className="mt-3 text-sm text-muted-foreground">No assistance recorded for this beneficiary yet.</p>}</section>}
      <section className="rounded-xl border border-border bg-card p-5 sm:p-6"><h2 className="font-semibold text-foreground">Relationship timeline</h2><p className="mt-1 text-sm text-muted-foreground">Profile access, registration, enrolment, activities and assistance are recorded in this relationship history. Assessments and referrals will appear as those workflows are implemented.</p><ol className="mt-4 space-y-3">{history.map((entry) => <li key={entry.id} className="flex gap-3 text-sm"><span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" /><div><p className="font-medium text-foreground">{pretty(entry.action)}</p><p className="text-xs text-muted-foreground">{new Date(entry.created_at).toLocaleString()}</p></div></li>)}</ol></section>
    </main>
  );
}
