'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Home, MapPin, Phone, RefreshCw, Search, Users, UserRound, Pencil, Save, Trash2, Crown } from 'lucide-react';
import { fetchWithAuth } from '@/lib/fetch-client';
import { usePermissions } from '@/components/providers/PermissionProvider';
import { confirmDangerous } from '@/lib/confirm';

export default function HouseholdProfilePage() {
  const { id } = useParams();
  const router = useRouter();
  const { hasPermission } = usePermissions();
  const [household, setHousehold] = useState(null);
  const [members, setMembers] = useState([]);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [editValues, setEditValues] = useState({});
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [matches, setMatches] = useState([]);
  const [selected, setSelected] = useState(null);
  const [relationship, setRelationship] = useState('');
  const [isHead, setIsHead] = useState(false);
  const [memberBusy, setMemberBusy] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true); setError('');
    try {
      const response = await fetchWithAuth(`/api/community/households/${id}`, { cache: 'no-store' });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not load household');
      setHousehold(result.data); setMembers(result.members || []); setHistory(result.history || []);
      setEditValues({
        household_name: result.data.household_name || '', primary_contact_name: result.data.primary_contact_name || '', primary_contact_phone: result.data.primary_contact_phone || '',
        country: result.data.country || '', district: result.data.district || '', sub_county: result.data.sub_county || '', parish: result.data.parish || '', village: result.data.village || '',
        location_description: result.data.location_description || '', status: result.data.status || 'active',
        identified_needs: result.data.identified_needs || [],
      });
    } catch (loadError) { setError(loadError.message); }
    finally { setLoading(false); }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (search.trim().length < 2 || selected) { setMatches([]); return; }
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ search: search.trim(), limit: '10' });
        const response = await fetchWithAuth(`/api/community/beneficiaries?${params}`, { cache: 'no-store' });
        const result = await response.json();
        if (response._ok && result.success) setMatches((result.data || []).filter((person) => !members.some((member) => member.left_at == null && member.beneficiary_id === person.id)));
      } catch { setMatches([]); }
    }, 250);
    return () => clearTimeout(timer);
  }, [search, members, selected]);

  async function addMember(event) {
    event.preventDefault();
    if (!selected) return;
    setMemberBusy(true); setError('');
    try {
      const response = await fetchWithAuth(`/api/community/households/${id}/members`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ beneficiary_id: selected.id, relationship_to_head: relationship, is_head: isHead }),
      });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not add household member');
      setSearch(''); setSelected(null); setRelationship(''); setIsHead(false); await load();
    } catch (addError) { setError(addError.message); }
    finally { setMemberBusy(false); }
  }

  async function updateMember(member, patch) {
    setMemberBusy(true); setError('');
    try {
      const response = await fetchWithAuth(`/api/community/households/${id}/members/${member.membership_id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
      });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not update household member');
      await load();
    } catch (updateError) { setError(updateError.message); }
    finally { setMemberBusy(false); }
  }

  async function removeMember(member) {
    if (!await confirmDangerous('This closes the household relationship but preserves its history and beneficiary profile.', 'Remove household member?')) return;
    setMemberBusy(true); setError('');
    try {
      const response = await fetchWithAuth(`/api/community/households/${id}/members/${member.membership_id}`, { method: 'DELETE' });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not remove household member');
      await load();
    } catch (removeError) { setError(removeError.message); }
    finally { setMemberBusy(false); }
  }

  async function saveHousehold(event) {
    event.preventDefault(); setSaving(true); setError('');
    try {
      const response = await fetchWithAuth(`/api/community/households/${id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(editValues),
      });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not update household');
      setEditing(false); await load();
    } catch (saveError) { setError(saveError.message); }
    finally { setSaving(false); }
  }

  async function archiveHousehold() {
    if (!await confirmDangerous('This archives the household profile and preserves all household and beneficiary history.', 'Archive household?')) return;
    setSaving(true); setError('');
    try {
      const response = await fetchWithAuth(`/api/community/households/${id}`, { method: 'DELETE' });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not archive household');
      router.push('/app/community/households');
    } catch (archiveError) { setError(archiveError.message); }
    finally { setSaving(false); }
  }

  if (loading) return <main className="mx-auto max-w-6xl p-6 text-sm text-muted-foreground">Loading household…</main>;
  if (!household || error && !household) return <main className="mx-auto max-w-6xl p-6"><Link href="/app/community/households" className="inline-flex items-center gap-2 text-sm text-muted-foreground"><ArrowLeft size={16}/> Households</Link><div role="alert" className="mt-5 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error||'Household not found'}</div></main>;

  return <main className="mx-auto max-w-6xl p-4 sm:p-6 space-y-5">
    <Link href="/app/community/households" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft size={16}/> Households</Link>
    <section className="rounded-xl border border-border bg-card p-5 sm:p-7"><div className="flex flex-wrap items-start justify-between gap-4"><div className="flex items-center gap-4"><span className="rounded-xl bg-primary/10 p-3 text-primary"><Home size={24}/></span><div><p className="text-sm text-muted-foreground">Household profile · {household.household_number}</p><h1 className="mt-1 text-2xl font-bold text-foreground">{household.household_name||household.household_number}</h1><span className="mt-2 inline-block rounded-full bg-emerald-50 px-2.5 py-1 text-xs text-emerald-700">{household.status}</span></div></div><div className="flex gap-2">{hasPermission('households.update')&&<button onClick={()=>setEditing((current)=>!current)} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground">{editing?<span>Cancel</span>:<><Pencil size={15}/> Edit</>}</button>}{hasPermission('households.archive')&&<button onClick={archiveHousehold} disabled={saving} className="rounded-lg border border-red-200 px-3 py-2 text-sm text-red-700">Archive</button>}<button onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground"><RefreshCw size={15}/> Refresh</button></div></div><div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">{household.primary_contact_name&&<span className="inline-flex items-center gap-2"><UserRound size={15}/>{household.primary_contact_name}</span>}{household.primary_contact_phone&&<span className="inline-flex items-center gap-2"><Phone size={15}/>{household.primary_contact_phone}</span>}{(household.village||household.district)&&<span className="inline-flex items-center gap-2"><MapPin size={15}/>{[household.village,household.district].filter(Boolean).join(', ')}</span>}<span className="inline-flex items-center gap-2"><Users size={15}/>{members.filter((member)=>!member.left_at).length} active members</span></div></section>
    {error&&<div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

    {editing&&<form onSubmit={saveHousehold} className="rounded-xl border border-border bg-card p-5"><h2 className="font-semibold text-foreground">Edit household profile</h2><div className="mt-4 grid gap-4 sm:grid-cols-2">{[['household_name','Household name'],['primary_contact_name','Primary contact'],['primary_contact_phone','Contact phone'],['country','Country'],['district','District'],['sub_county','Sub-county'],['parish','Parish'],['village','Village']].map(([key,label])=><label key={key} className="grid gap-1.5 text-sm font-medium text-foreground">{label}<input value={editValues[key]||''} onChange={(event)=>setEditValues((values)=>({...values,[key]:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal"/></label>)}<label className="grid gap-1.5 text-sm font-medium text-foreground sm:col-span-2">Location description<textarea rows={2} value={editValues.location_description||''} onChange={(event)=>setEditValues((values)=>({...values,location_description:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal"/></label><label className="grid gap-1.5 text-sm font-medium text-foreground">Status<select value={editValues.status} onChange={(event)=>setEditValues((values)=>({...values,status:event.target.value}))} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal"><option value="active">Active</option><option value="inactive">Inactive</option></select></label>{household.identified_needs&&hasPermission('beneficiaries.sensitive_view')&&<label className="grid gap-1.5 text-sm font-medium text-foreground sm:col-span-2">Restricted household needs<textarea rows={3} value={(editValues.identified_needs||[]).join('\n')} onChange={(event)=>setEditValues((values)=>({...values,identified_needs:event.target.value.split('\n').map((item)=>item.trim()).filter(Boolean)}))} className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal"/></label>}</div><div className="mt-4 flex justify-end"><button disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"><Save size={15}/>{saving?'Saving…':'Save changes'}</button></div></form>}

    <section className="rounded-xl border border-border bg-card p-5 sm:p-6"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold text-foreground">Household members</h2><p className="mt-1 text-sm text-muted-foreground">Each person remains an individual beneficiary with a separate profile.</p></div></div>
      {hasPermission('households.members_manage')&&hasPermission('beneficiaries.view')&&<form onSubmit={addMember} className="mt-4 rounded-lg border border-border bg-muted/20 p-4"><label className="relative block"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"/><input value={search} onChange={(event)=>{setSearch(event.target.value);setSelected(null)}} placeholder="Find a beneficiary by name, number or phone" className="w-full rounded-lg border border-border bg-background py-2.5 pl-9 pr-3 text-sm"/></label>{matches.length>0&&<div className="mt-2 max-h-52 overflow-auto rounded-lg border border-border bg-card">{matches.map((person)=><button type="button" key={person.id} onClick={()=>{setSelected(person);setSearch([person.first_name,person.middle_name,person.last_name].filter(Boolean).join(' '));setMatches([])}} className="block w-full border-b border-border px-3 py-2 text-left text-sm last:border-0 hover:bg-muted"><span className="font-medium text-foreground">{[person.first_name,person.middle_name,person.last_name].filter(Boolean).join(' ')}</span><span className="ml-2 text-xs text-muted-foreground">{person.beneficiary_number} {person.phone||''}</span></button>)}</div>}{selected&&<div className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto_auto]"><label className="grid gap-1 text-xs text-muted-foreground">Relationship to household head<input value={relationship} onChange={(event)=>setRelationship(event.target.value)} placeholder="e.g. Daughter" className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"/></label><label className="flex items-center gap-2 self-end rounded-lg border border-border px-3 py-2 text-sm text-foreground"><input type="checkbox" checked={isHead} onChange={(event)=>setIsHead(event.target.checked)}/> Household head</label><button disabled={memberBusy} className="self-end rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">{memberBusy?'Adding…':'Add member'}</button></div>}</form>}
      <div className="mt-4 divide-y divide-border">{members.length===0?<p className="py-8 text-center text-sm text-muted-foreground">No beneficiary profiles have been linked to this household.</p>:members.map((member)=><div key={member.membership_id} className={`flex flex-wrap items-center justify-between gap-3 py-4 ${member.left_at?'opacity-60':''}`}><div className="flex items-center gap-3"><div className="rounded-full bg-muted p-2 text-muted-foreground"><UserRound size={18}/></div><div><Link href={`/app/community/beneficiaries/${member.beneficiary_id}`} className="font-medium text-foreground hover:text-primary">{[member.first_name,member.middle_name,member.last_name].filter(Boolean).join(' ')}</Link><p className="mt-0.5 text-xs text-muted-foreground">{member.beneficiary_number} · {member.relationship_to_head||'Relationship not recorded'}{member.left_at?' · Former member':''}</p></div>{member.is_head&&!member.left_at&&<span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-1 text-xs text-amber-700"><Crown size={13}/> Head</span>}</div>{hasPermission('households.members_manage')&&!member.left_at&&<div className="flex gap-2">{!member.is_head&&<button disabled={memberBusy} onClick={()=>updateMember(member,{is_head:true})} className="rounded-lg border border-border px-3 py-2 text-xs text-foreground">Set as head</button>}<button disabled={memberBusy} onClick={()=>removeMember(member)} title="Remove from household" className="rounded-lg border border-red-200 p-2 text-red-700"><Trash2 size={15}/></button></div>}</div>)}</div>
    </section>

    {household.identified_needs&&<section className="rounded-xl border border-amber-200 bg-amber-50 p-5"><h2 className="font-semibold text-amber-950">Restricted household needs</h2><ul className="mt-3 list-inside list-disc space-y-1 text-sm text-amber-900">{household.identified_needs.map((need,index)=><li key={`${need}-${index}`}>{need}</li>)}</ul></section>}
    <section className="rounded-xl border border-border bg-card p-5"><h2 className="font-semibold text-foreground">Household timeline</h2><p className="mt-1 text-sm text-muted-foreground">Household registration and membership changes are recorded as the relationship history.</p><ol className="mt-4 space-y-3">{history.map((entry)=><li key={entry.id} className="flex gap-3 text-sm"><span className="mt-1.5 h-2 w-2 rounded-full bg-primary"/><div><p className="font-medium text-foreground">{entry.action.replaceAll('_',' ')}</p><p className="text-xs text-muted-foreground">{new Date(entry.created_at).toLocaleString()}</p></div></li>)}</ol></section>
  </main>;
}
