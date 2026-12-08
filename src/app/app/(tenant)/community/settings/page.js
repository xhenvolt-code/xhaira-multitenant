'use client';

import { useCallback, useEffect, useState } from 'react';
import { Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { fetchWithAuth } from '@/lib/fetch-client';

export default function CommunitySettingsPage() {
  const [categories, setCategories] = useState([]);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const response = await fetchWithAuth('/api/community/beneficiary-categories', { cache: 'no-store' });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not load categories');
      setCategories(result.data || []);
    } catch (loadError) { setError(loadError.message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function saveCategory(event) {
    event.preventDefault(); setSaving(true); setError(''); setMessage('');
    try {
      const response = await fetchWithAuth('/api/community/beneficiary-categories', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, description }),
      });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not save category');
      setName(''); setDescription(''); setMessage('Category saved.'); await load();
    } catch (saveError) { setError(saveError.message); }
    finally { setSaving(false); }
  }

  async function updateCategory(category, patch) {
    setError(''); setMessage('');
    try {
      const response = await fetchWithAuth(`/api/community/beneficiary-categories/${category.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
      });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not update category');
      setMessage('Category updated.'); await load();
    } catch (saveError) { setError(saveError.message); }
  }

  async function deactivateCategory(category) {
    if (!window.confirm(`Deactivate “${category.name}”? Existing beneficiary records will keep their category history.`)) return;
    try {
      const response = await fetchWithAuth(`/api/community/beneficiary-categories/${category.id}`, { method: 'DELETE' });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not deactivate category');
      setMessage('Category deactivated.'); await load();
    } catch (saveError) { setError(saveError.message); }
  }

  return (
    <main className="mx-auto max-w-5xl p-4 sm:p-6 space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-sm font-medium text-primary">Community &amp; Development</p><h1 className="mt-1 text-2xl font-bold text-foreground">Module settings</h1><p className="mt-1 text-sm text-muted-foreground">Configure categories used by this organization’s beneficiary registry.</p></div><button onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground"><RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> Refresh</button></header>
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}{message && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">{message}</div>}
      <form onSubmit={saveCategory} className="grid gap-3 rounded-xl border border-border bg-card p-5 sm:grid-cols-[1fr_1.5fr_auto] sm:items-end"><label className="grid gap-1.5 text-sm font-medium text-foreground">New category<input required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Care leavers" className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal" /></label><label className="grid gap-1.5 text-sm font-medium text-foreground">Description <span className="font-normal text-muted-foreground">(optional)</span><input value={description} onChange={(event) => setDescription(event.target.value)} placeholder="When this classification applies" className="rounded-lg border border-border bg-background px-3 py-2.5 font-normal" /></label><button disabled={saving} className="inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50"><Plus size={16} />{saving ? 'Saving…' : 'Add category'}</button></form>
      <section className="overflow-hidden rounded-xl border border-border bg-card"><div className="border-b border-border px-5 py-4"><h2 className="font-semibold text-foreground">Beneficiary categories</h2></div>{loading ? <p className="p-6 text-sm text-muted-foreground">Loading categories…</p> : <div className="divide-y divide-border">{categories.map((category) => <CategoryRow key={category.id} category={category} onSave={updateCategory} onDeactivate={deactivateCategory} />)}</div>}</section>
    </main>
  );
}

function CategoryRow({ category, onSave, onDeactivate }) {
  const [name, setName] = useState(category.name);
  const [description, setDescription] = useState(category.description || '');
  return <div className="grid gap-3 p-4 md:grid-cols-[1fr_1.5fr_auto] md:items-center"><label className="grid gap-1 text-xs text-muted-foreground">Category name<input value={name} onChange={(event) => setName(event.target.value)} disabled={!category.is_active} className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground disabled:opacity-60" /></label><label className="grid gap-1 text-xs text-muted-foreground">Description<input value={description} onChange={(event) => setDescription(event.target.value)} disabled={!category.is_active} className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground disabled:opacity-60" /></label><div className="flex items-center gap-2"><button type="button" disabled={!category.is_active || !name.trim()} onClick={() => onSave(category, { name, description })} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-medium text-foreground disabled:opacity-40"><Save size={14} /> Save</button>{category.is_active && <button type="button" onClick={() => onDeactivate(category)} title="Deactivate category" className="rounded-lg border border-border p-2 text-red-600 hover:bg-red-50"><Trash2 size={15} /></button>}<span className="text-xs text-muted-foreground">{category.is_active ? 'Active' : 'Inactive'}</span></div></div>;
}
