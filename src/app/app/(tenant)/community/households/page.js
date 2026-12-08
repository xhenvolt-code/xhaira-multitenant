'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Home, Plus, RefreshCw, Search, Users, ChevronLeft, ChevronRight, MapPin } from 'lucide-react';
import { fetchWithAuth } from '@/lib/fetch-client';
import { usePermissions } from '@/components/providers/PermissionProvider';

export default function HouseholdsPage() {
  const { hasPermission } = usePermissions();
  const [data, setData] = useState([]);
  const [search, setSearch] = useState('');
  const [pagination, setPagination] = useState({ page: 1, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (page = 1) => {
    setLoading(true); setError('');
    try {
      const params = new URLSearchParams({ page: String(page), limit: '25' });
      if (search.trim()) params.set('search', search.trim());
      const response = await fetchWithAuth(`/api/community/households?${params}`, { cache: 'no-store' });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not load households');
      setData(result.data || []); setPagination(result.pagination || { page: 1, total: 0, totalPages: 1 });
    } catch (loadError) { setError(loadError.message); }
    finally { setLoading(false); }
  }, [search]);

  useEffect(() => { const timer = setTimeout(() => load(1), 250); return () => clearTimeout(timer); }, [load]);

  return (
    <main className="mx-auto max-w-7xl p-4 sm:p-6 space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-sm font-medium text-primary">Community &amp; Development</p><h1 className="mt-1 text-2xl font-bold text-foreground">Households</h1><p className="mt-1 text-sm text-muted-foreground">{pagination.total} household profiles in this organization</p></div><div className="flex gap-2"><button onClick={() => load(pagination.page)} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground"><RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> Refresh</button>{hasPermission('households.create')&&<Link href="/app/community/households/new" className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"><Plus size={16} /> Register household</Link>}</div></header>
      <label className="relative block"><Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"/><span className="sr-only">Search households</span><input value={search} onChange={(event)=>setSearch(event.target.value)} placeholder="Search reference, household, contact or location" className="w-full rounded-lg border border-border bg-card py-2.5 pl-9 pr-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/30"/></label>
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      <section className="overflow-hidden rounded-xl border border-border bg-card">{loading?<div className="p-12 text-center text-sm text-muted-foreground">Loading households…</div>:error?<div className="p-12 text-center text-sm text-muted-foreground">Households could not be loaded.</div>:data.length===0?<div className="p-12 text-center"><Home size={32} className="mx-auto text-muted-foreground"/><h2 className="mt-3 font-semibold text-foreground">No households found</h2><p className="mt-1 text-sm text-muted-foreground">Create a household profile, then link one or more beneficiaries.</p>{hasPermission('households.create')&&<Link href="/app/community/households/new" className="mt-4 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"><Plus size={16}/> Register household</Link>}</div>:<><div className="hidden overflow-x-auto md:block"><table className="w-full text-left text-sm"><thead className="bg-muted/60 text-xs uppercase tracking-wide text-muted-foreground"><tr><th className="px-4 py-3">Household</th><th className="px-4 py-3">Head / contact</th><th className="px-4 py-3">Location</th><th className="px-4 py-3">Members</th><th className="px-4 py-3">Status</th><th className="px-4 py-3"/></tr></thead><tbody className="divide-y divide-border">{data.map((household)=><tr key={household.id} className="hover:bg-muted/30"><td className="px-4 py-3"><Link href={`/app/community/households/${household.id}`} className="font-medium text-foreground hover:text-primary">{household.household_name||household.household_number}</Link><div className="mt-0.5 text-xs text-muted-foreground">{household.household_number}</div></td><td className="px-4 py-3 text-muted-foreground">{household.household_head?.name||household.primary_contact_name||'—'}<div className="mt-0.5 text-xs">{household.primary_contact_phone||''}</div></td><td className="px-4 py-3 text-muted-foreground">{[household.village,household.district].filter(Boolean).join(', ')||'—'}</td><td className="px-4 py-3"><span className="inline-flex items-center gap-1.5"><Users size={15}/>{household.member_count}</span></td><td className="px-4 py-3"><span className="rounded-full bg-emerald-50 px-2 py-1 text-xs text-emerald-700">{household.status}</span></td><td className="px-4 py-3"><Link href={`/app/community/households/${household.id}`} className="font-medium text-primary">Open</Link></td></tr>)}</tbody></table></div><div className="divide-y divide-border md:hidden">{data.map((household)=><Link key={household.id} href={`/app/community/households/${household.id}`} className="block p-4"><div className="flex items-start justify-between gap-3"><div><h2 className="font-semibold text-foreground">{household.household_name||household.household_number}</h2><p className="mt-1 text-xs text-muted-foreground">{household.household_number}{household.household_head?.name?` · Head: ${household.household_head.name}`:''}</p></div><span className="rounded-full bg-emerald-50 px-2 py-1 text-xs text-emerald-700">{household.status}</span></div><div className="mt-3 flex items-center gap-4 text-xs text-muted-foreground"><span className="inline-flex items-center gap-1"><Users size={13}/>{household.member_count} members</span>{(household.village||household.district)&&<span className="inline-flex items-center gap-1"><MapPin size={13}/>{[household.village,household.district].filter(Boolean).join(', ')}</span>}</div></Link>)}</div><footer className="flex items-center justify-between border-t border-border px-4 py-3 text-sm text-muted-foreground"><span>Page {pagination.page} of {Math.max(1,pagination.totalPages)}</span><div className="flex gap-2"><button disabled={pagination.page<=1||loading} onClick={()=>load(pagination.page-1)} className="rounded-lg border border-border p-2 disabled:opacity-40" aria-label="Previous page"><ChevronLeft size={16}/></button><button disabled={pagination.page>=pagination.totalPages||loading} onClick={()=>load(pagination.page+1)} className="rounded-lg border border-border p-2 disabled:opacity-40" aria-label="Next page"><ChevronRight size={16}/></button></div></footer></>}</section>
    </main>
  );
}
