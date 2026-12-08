'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight, HeartHandshake, MapPin, Users, UserPlus, RefreshCw, Home } from 'lucide-react';
import { fetchWithAuth } from '@/lib/fetch-client';

export default function CommunityOverviewPage() {
  const [summary, setSummary] = useState({ total: 0, active: 0, categories: 0, households: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      const [beneficiariesResponse, householdsResponse] = await Promise.all([
        fetchWithAuth('/api/community/beneficiaries?limit=1', { cache: 'no-store' }),
        fetchWithAuth('/api/community/households?limit=1', { cache: 'no-store' }),
      ]);
      const [result, householdResult] = await Promise.all([beneficiariesResponse.json(), householdsResponse.json()]);
      if (!beneficiariesResponse._ok || !result.success) throw new Error(result.error || 'Could not load community overview');
      if (!householdsResponse._ok || !householdResult.success) throw new Error(householdResult.error || 'Could not load household overview');
      setSummary({ total: Number(result.pagination?.total || 0), active: Number(result.statusCounts?.active || 0), categories: result.categories?.length || 0, households: Number(householdResult.pagination?.total || 0) });
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  return (
    <main className="mx-auto max-w-7xl p-4 sm:p-6 space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-primary">Community &amp; Development</p>
          <h1 className="mt-1 text-2xl font-bold text-foreground">People and programmes we support</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">Keep a distinct record of each beneficiary and their relationship with your organization. Beneficiary records are separate from SACCO membership.</p>
        </div>
        <button type="button" onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-60">
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </header>

      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Community summary">
        {[
          { label: 'Registered beneficiaries', value: summary.total, icon: Users, color: 'text-blue-600 bg-blue-50' },
          { label: 'Active beneficiaries', value: summary.active, icon: HeartHandshake, color: 'text-emerald-600 bg-emerald-50' },
          { label: 'Households', value: summary.households, icon: Home, color: 'text-amber-600 bg-amber-50' },
          { label: 'Available categories', value: summary.categories, icon: MapPin, color: 'text-violet-600 bg-violet-50' },
        ].map((card) => (
          <div key={card.label} className="rounded-xl border border-border bg-card p-5 shadow-sm">
            <div className="flex items-center gap-3"><span className={`rounded-lg p-2 ${card.color}`}><card.icon size={19} /></span><span className="text-sm text-muted-foreground">{card.label}</span></div>
            <div className="mt-4 text-3xl font-semibold text-foreground">{loading ? '—' : card.value}</div>
          </div>
        ))}
      </section>

      <section className="rounded-xl border border-border bg-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div><h2 className="text-lg font-semibold text-foreground">Beneficiary registry</h2><p className="mt-1 text-sm text-muted-foreground">Search and open a person's organization profile, or register someone new.</p></div>
          <div className="flex flex-wrap gap-2">
            <Link href="/app/community/beneficiaries" className="inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-muted">View registry <ArrowRight size={16} /></Link>
            <Link href="/app/community/beneficiaries/new" className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"><UserPlus size={16} /> Register beneficiary</Link>
          </div>
        </div>
      </section>
      <p className="text-xs leading-5 text-muted-foreground">Only collect information your programme needs. Profile access is organization-scoped and recorded in the community audit trail.</p>
    </main>
  );
}
