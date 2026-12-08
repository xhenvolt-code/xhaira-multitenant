'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Save } from 'lucide-react';
import { fetchWithAuth } from '@/lib/fetch-client';
import { usePermissions } from '@/components/providers/PermissionProvider';

const locationFields = ['country', 'district', 'sub_county', 'parish', 'village'];

export default function NewHouseholdPage() {
  const router = useRouter();
  const { hasPermission } = usePermissions();
  const canCreate = hasPermission('households.create');
  const [values, setValues] = useState({});
  const [needs, setNeeds] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const canRecordNeeds = hasPermission('beneficiaries.sensitive_view');

  function update(key, value) { setValues((current) => ({ ...current, [key]: value })); }

  async function submit(event) {
    event.preventDefault(); setLoading(true); setError('');
    try {
      const response = await fetchWithAuth('/api/community/households', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...values, identified_needs: canRecordNeeds ? needs.split('\n').map((item) => item.trim()).filter(Boolean) : [] }),
      });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not register household');
      router.push(`/app/community/households/${result.data.id}`);
    } catch (submitError) { setError(submitError.message); }
    finally { setLoading(false); }
  }

  if (!canCreate) return <main className="mx-auto max-w-4xl p-6"><p className="text-sm text-muted-foreground">You don’t have permission to register households.</p><Link href="/app/community/households" className="mt-3 inline-flex text-sm text-primary">Back to households</Link></main>;

  return <main className="mx-auto max-w-4xl p-4 sm:p-6 space-y-5">
    <Link href="/app/community/households" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft size={16}/> Households</Link>
    <header><p className="text-sm font-medium text-primary">Community &amp; Development</p><h1 className="mt-1 text-2xl font-bold text-foreground">Register household</h1><p className="mt-1 text-sm text-muted-foreground">Households group beneficiary profiles; registering a household does not create or change SACCO membership.</p></header>
    {error&&<div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
    <form onSubmit={submit} className="space-y-5">
      <section className="rounded-xl border border-border bg-card p-5 sm:p-6"><h2 className="font-semibold text-foreground">Household identity and contact</h2><div className="mt-4 grid gap-4 sm:grid-cols-2"><label className="grid gap-1.5 text-sm font-medium text-foreground">Household name <span className="font-normal text-muted-foreground">(optional)</span><input maxLength={180} value={values.household_name||''} onChange={(event)=>update('household_name',event.target.value)} placeholder="e.g. Namugongo family" className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal"/></label><label className="grid gap-1.5 text-sm font-medium text-foreground">Primary contact name<input value={values.primary_contact_name||''} onChange={(event)=>update('primary_contact_name',event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal"/></label><label className="grid gap-1.5 text-sm font-medium text-foreground sm:col-span-2">Primary contact phone<input value={values.primary_contact_phone||''} onChange={(event)=>update('primary_contact_phone',event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal"/></label></div></section>
      <section className="rounded-xl border border-border bg-card p-5 sm:p-6"><h2 className="font-semibold text-foreground">Household location</h2><div className="mt-4 grid gap-4 sm:grid-cols-2">{locationFields.map((field)=><label key={field} className="grid gap-1.5 text-sm font-medium capitalize text-foreground">{field.replaceAll('_',' ')}<input value={values[field]||''} onChange={(event)=>update(field,event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal"/></label>)}<label className="grid gap-1.5 text-sm font-medium text-foreground sm:col-span-2">Location details<textarea rows={2} value={values.location_description||''} onChange={(event)=>update('location_description',event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal"/></label></div></section>
      {canRecordNeeds&&<section className="rounded-xl border border-border bg-card p-5 sm:p-6"><h2 className="font-semibold text-foreground">Restricted needs assessment</h2><p className="mt-1 text-xs text-muted-foreground">Limit access by recording only information needed to plan support. Enter one need per line.</p><textarea rows={4} value={needs} onChange={(event)=>setNeeds(event.target.value)} className="mt-4 w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm"/></section>}
      <div className="flex justify-end gap-2"><Link href="/app/community/households" className="rounded-lg border border-border px-4 py-2.5 text-sm font-medium text-foreground">Cancel</Link><button disabled={loading} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50"><Save size={16}/>{loading?'Saving…':'Register household'}</button></div>
    </form>
  </main>;
}
