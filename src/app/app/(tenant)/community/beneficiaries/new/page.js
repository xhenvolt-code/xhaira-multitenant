'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowLeft, Save, AlertTriangle, Camera, UserRound, Upload } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { fetchWithAuth } from '@/lib/fetch-client';
import ZoomablePhoto from '@/components/ui/ZoomablePhoto';
import { usePermissions } from '@/components/providers/PermissionProvider';

const fields = [
  ['first_name', 'First name', true], ['middle_name', 'Middle name'], ['last_name', 'Last name'],
  ['preferred_name', 'Preferred name'], ['phone', 'Phone'], ['alternative_phone', 'Alternative phone'],
  ['email', 'Email'], ['date_of_birth', 'Date of birth'], ['estimated_age', 'Estimated age'],
  ['guardian_name', 'Guardian or contact person'], ['guardian_relationship', 'Relationship to beneficiary'], ['guardian_phone', 'Guardian phone'],
  ['country', 'Country'], ['district', 'District'], ['sub_county', 'Sub-county'], ['parish', 'Parish'], ['village', 'Village'],
];

export default function NewBeneficiaryPage() {
  const router = useRouter();
  const { hasPermission } = usePermissions();
  const [categories, setCategories] = useState([]);
  const [selectedCategories, setSelectedCategories] = useState([]);
  const [values, setValues] = useState({ first_name: '', status: 'active', gender: '', notes: '' });
  const [duplicates, setDuplicates] = useState([]);
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [beneficiaryPhoto, setBeneficiaryPhoto] = useState(null);
  const [beneficiaryPhotoPreview, setBeneficiaryPhotoPreview] = useState('');

  useEffect(() => {
    if (!beneficiaryPhoto) { setBeneficiaryPhotoPreview(''); return; }
    const previewUrl = URL.createObjectURL(beneficiaryPhoto);
    setBeneficiaryPhotoPreview(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [beneficiaryPhoto]);

  useEffect(() => {
    fetchWithAuth('/api/community/beneficiaries?limit=1', { cache: 'no-store' })
      .then((response) => response.json())
      .then((result) => { if (result.success) setCategories(result.categories || []); })
      .catch(() => {});
  }, []);

  function setField(key, value) { setValues((current) => ({ ...current, [key]: value })); }
  function toggleCategory(id) {
    setSelectedCategories((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  async function submit(event) {
    event.preventDefault();
    setLoading(true);
    setError('');
    try {
      const response = await fetchWithAuth('/api/community/beneficiaries', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...values, category_ids: selectedCategories, confirm_possible_duplicate: confirmDuplicate }),
      });
      const result = await response.json();
      if (response.status === 409 && result.possibleDuplicates) {
        setDuplicates(result.possibleDuplicates);
        setConfirmDuplicate(false);
        setError(result.error);
        return;
      }
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not register beneficiary');
      if (beneficiaryPhoto && hasPermission('beneficiaries.media_manage')) {
        const media = new FormData(); media.set('file', beneficiaryPhoto);
        const photoResponse = await fetchWithAuth(`/api/community/beneficiaries/${result.data.id}/photo`, { method: 'POST', body: media });
        const photoResult = await photoResponse.json();
        if (!photoResponse._ok || !photoResult.success) setError(`Beneficiary registered, but the photo could not be uploaded: ${photoResult.error || 'Upload failed'}`);
      }
      router.push(`/app/community/beneficiaries/${result.data.id}`);
    } catch (submitError) {
      setError(submitError.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto max-w-4xl p-4 sm:p-6 space-y-5">
      <Link href="/app/community/beneficiaries" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft size={16} /> Beneficiaries</Link>
      <header><p className="text-sm font-medium text-primary">Community &amp; Development</p><h1 className="mt-1 text-2xl font-bold text-foreground">Register beneficiary</h1><p className="mt-1 text-sm text-muted-foreground">This person is recorded as a beneficiary and is not automatically created as a SACCO member.</p></header>
      {error && <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"><div className="flex items-start gap-2"><AlertTriangle size={18} className="mt-0.5 shrink-0" /><span>{error}</span></div>{duplicates.length > 0 && <div className="mt-3 space-y-2">{duplicates.map((item) => <Link key={item.id} href={`/app/community/beneficiaries/${item.id}`} className="block rounded border border-amber-200 bg-white p-2 text-amber-950 hover:bg-amber-100">{[item.first_name, item.middle_name, item.last_name].filter(Boolean).join(' ')} · {item.beneficiary_number}{item.village ? ` · ${item.village}` : ''}</Link>)}<label className="mt-2 flex items-start gap-2"><input type="checkbox" checked={confirmDuplicate} onChange={(event) => setConfirmDuplicate(event.target.checked)} className="mt-1" /><span>I reviewed these possible matches and still need to register a separate person.</span></label></div>}</div>}
      <form onSubmit={submit} className="space-y-5">
        <section className="rounded-xl border border-border bg-card p-5 sm:p-6"><h2 className="font-semibold text-foreground">Personal information</h2><p className="mt-1 text-xs text-muted-foreground">Only the first name is required; leave unknown details blank.</p><div className="mt-4 grid gap-4 sm:grid-cols-2">{fields.slice(0, 9).map(([key, label, required]) => <label key={key} className="grid gap-1.5 text-sm font-medium text-foreground">{label}{required && <span className="text-red-600"> *</span>}<input required={required} type={key === 'date_of_birth' ? 'date' : key === 'estimated_age' ? 'number' : key === 'email' ? 'email' : 'text'} min={key === 'estimated_age' ? 0 : undefined} max={key === 'estimated_age' ? 130 : undefined} value={values[key] || ''} onChange={(event) => setField(key, event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal outline-none focus:ring-2 focus:ring-primary/30" /></label>)}<label className="grid gap-1.5 text-sm font-medium text-foreground">Gender<select value={values.gender} onChange={(event) => setField('gender', event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal"><option value="">Not recorded</option><option>Female</option><option>Male</option><option>Other</option><option>Prefer not to say</option></select></label><label className="grid gap-1.5 text-sm font-medium text-foreground">Registration status<select value={values.status} onChange={(event) => setField('status', event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal">{['draft', 'pending_verification', 'active', 'under_assessment', 'receiving_support', 'temporarily_inactive', 'referred'].map((status) => <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>)}</select></label></div></section>

        {hasPermission('beneficiaries.media_manage') && <section className="rounded-xl border border-border bg-card p-5 sm:p-6"><h2 className="font-semibold text-foreground">Beneficiary photograph</h2><p className="mt-1 text-xs text-muted-foreground">Take a photo with your device camera or choose an image to upload. The photo is previewed here and saved privately to the organization’s Cloudinary account when you register.</p><div className="mt-4 flex flex-wrap items-center gap-4"><div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-muted text-muted-foreground"><ZoomablePhoto src={beneficiaryPhotoPreview} name="New beneficiary" fallback={<UserRound size={34}/>}/></div><label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border px-4 py-2.5 text-sm font-medium text-foreground hover:bg-muted"><Camera size={16}/>Take photo<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={(event)=>setBeneficiaryPhoto(event.target.files?.[0]||null)} className="sr-only" /></label><label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border px-4 py-2.5 text-sm font-medium text-foreground hover:bg-muted"><Upload size={16}/>Upload photo<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event)=>setBeneficiaryPhoto(event.target.files?.[0]||null)} className="sr-only" /></label>{beneficiaryPhoto&&<button type="button" onClick={()=>setBeneficiaryPhoto(null)} className="text-sm text-red-700 hover:underline">Remove photo</button>}</div>{beneficiaryPhoto&&<p className="mt-2 text-xs text-muted-foreground">Selected: {beneficiaryPhoto.name}</p>}</section>}

        <section className="rounded-xl border border-border bg-card p-5 sm:p-6"><h2 className="font-semibold text-foreground">Education and schooling</h2><p className="mt-1 text-xs text-muted-foreground">Record the person’s current schooling situation, including when they are not enrolled.</p><div className="mt-4 grid gap-4 sm:grid-cols-2"><label className="grid gap-1.5 text-sm font-medium text-foreground">Education status<select value={values.education_status||'unknown'} onChange={(event)=>setField('education_status',event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal"><option value="unknown">Unknown</option><option value="enrolled">Currently enrolled</option><option value="not_enrolled">Not enrolled</option><option value="not_applicable">Not applicable</option></select></label>{values.education_status==='enrolled'&&<><label className="grid gap-1.5 text-sm font-medium text-foreground">School name<input required value={values.school_name||''} onChange={(event)=>setField('school_name',event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal" /></label><label className="grid gap-1.5 text-sm font-medium text-foreground">Class / grade<input value={values.school_class||''} onChange={(event)=>setField('school_class',event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal" /></label></>}</div></section>

        <section className="rounded-xl border border-border bg-card p-5 sm:p-6"><h2 className="font-semibold text-foreground">Contact and location</h2><div className="mt-4 grid gap-4 sm:grid-cols-2">{fields.slice(9).map(([key, label]) => <label key={key} className="grid gap-1.5 text-sm font-medium text-foreground">{label}<input value={values[key] || ''} onChange={(event) => setField(key, event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal outline-none focus:ring-2 focus:ring-primary/30" /></label>)}<label className="grid gap-1.5 text-sm font-medium text-foreground sm:col-span-2">Location description<textarea rows={2} value={values.location_description || ''} onChange={(event) => setField('location_description', event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal outline-none focus:ring-2 focus:ring-primary/30" /></label></div></section>

        <section className="rounded-xl border border-border bg-card p-5 sm:p-6"><h2 className="font-semibold text-foreground">Categories{hasPermission('beneficiaries.sensitive_view') ? ' and restricted notes' : ''}</h2><p className="mt-1 text-xs text-muted-foreground">Categories are managed by this organization and may be changed as needs evolve.</p>{categories.length ? <div className="mt-4 grid gap-2 sm:grid-cols-2">{categories.map((category) => <label key={category.id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground"><input type="checkbox" checked={selectedCategories.includes(category.id)} onChange={() => toggleCategory(category.id)} />{category.name}</label>)}</div> : <p className="mt-3 text-sm text-muted-foreground">Loading categories…</p>}{hasPermission('beneficiaries.sensitive_view') && <label className="mt-4 grid gap-1.5 text-sm font-medium text-foreground">Restricted profile notes<textarea rows={3} value={values.notes || ''} onChange={(event) => setField('notes', event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal outline-none focus:ring-2 focus:ring-primary/30" /></label>}</section>

        <div className="flex flex-wrap justify-end gap-2"><Link href="/app/community/beneficiaries" className="rounded-lg border border-border px-4 py-2.5 text-sm font-medium text-foreground">Cancel</Link><button type="submit" disabled={loading || (duplicates.length > 0 && !confirmDuplicate)} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50"><Save size={16} />{loading ? 'Saving…' : confirmDuplicate ? 'Confirm and register' : 'Register beneficiary'}</button></div>
      </form>
      <p className="text-xs text-muted-foreground">Registration is not blanket consent to publish a beneficiary's photograph or personal story.</p>
    </main>
  );
}
