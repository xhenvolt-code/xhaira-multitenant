'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Plus, Search, RefreshCw, Users, MapPin, ChevronLeft, ChevronRight, Download, FileSpreadsheet, Printer } from 'lucide-react';
import { fetchWithAuth } from '@/lib/fetch-client';
import ZoomablePhoto from '@/components/ui/ZoomablePhoto';

const statusLabel = (status) => String(status || '').replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
const exportColumns = [
  ['Beneficiary number', (person) => person.beneficiary_number],
  ['First name', (person) => person.first_name],
  ['Middle name', (person) => person.middle_name],
  ['Last name', (person) => person.last_name],
  ['Preferred name', (person) => person.preferred_name],
  ['Gender', (person) => person.gender],
  ['Date of birth', (person) => person.date_of_birth],
  ['Estimated age', (person) => person.estimated_age],
  ['Phone', (person) => person.phone],
  ['Categories', (person) => (person.categories || []).map((category) => category.name).join(', ')],
  ['District', (person) => person.district],
  ['Sub-county', (person) => person.sub_county],
  ['Parish', (person) => person.parish],
  ['Village', (person) => person.village],
  ['Status', (person) => statusLabel(person.status)],
  ['Registration date', (person) => person.registration_date],
  ['Education status', (person) => statusLabel(person.education_status)],
  ['School', (person) => person.school_name],
  ['Class', (person) => person.school_class],
];

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function csvCell(value) {
  const text = String(value ?? '');
  const spreadsheetSafe = /^[\s]*[=+@\-]/.test(text) ? `'${text}` : text;
  return `"${spreadsheetSafe.replace(/"/g, '""')}"`;
}

export default function BeneficiariesPage() {
  const [data, setData] = useState([]);
  const [categories, setCategories] = useState([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [pagination, setPagination] = useState({ page: 1, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState('');

  const load = useCallback(async (page = 1) => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(page), limit: '25' });
      if (search.trim()) params.set('search', search.trim());
      if (status) params.set('status', status);
      if (categoryId) params.set('categoryId', categoryId);
      const response = await fetchWithAuth(`/api/community/beneficiaries?${params}`, { cache: 'no-store' });
      const result = await response.json();
      if (!response._ok || !result.success) throw new Error(result.error || 'Could not load beneficiaries');
      setData(result.data || []);
      setCategories(result.categories || []);
      setPagination(result.pagination || { page: 1, total: 0, totalPages: 1 });
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }, [search, status, categoryId]);

  const exportBeneficiaries = async (format) => {
    let printWindow = null;
    if (format === 'pdf') {
      printWindow = window.open('', '_blank');
      if (!printWindow) {
        setError('Allow pop-ups for this site to create a PDF.');
        return;
      }
      printWindow.document.write('<p style="font:16px sans-serif;padding:24px">Preparing beneficiary export…</p>');
    }

    setExporting(format);
    setError('');
    try {
      const params = new URLSearchParams({ page: '1', limit: '100' });
      if (search.trim()) params.set('search', search.trim());
      if (status) params.set('status', status);
      if (categoryId) params.set('categoryId', categoryId);
      const firstResponse = await fetchWithAuth(`/api/community/beneficiaries?${params}`, { cache: 'no-store' });
      const firstPage = await firstResponse.json();
      if (!firstResponse._ok || !firstPage.success) throw new Error(firstPage.error || 'Could not load beneficiaries for export');

      const pages = Array.from({ length: Math.max(0, (firstPage.pagination?.totalPages || 1) - 1) }, (_, index) => index + 2);
      const remaining = [];
      for (let index = 0; index < pages.length; index += 5) {
        const batch = pages.slice(index, index + 5);
        const batchData = await Promise.all(batch.map(async (page) => {
          const pageParams = new URLSearchParams(params);
          pageParams.set('page', String(page));
          const response = await fetchWithAuth(`/api/community/beneficiaries?${pageParams}`, { cache: 'no-store' });
          const result = await response.json();
          if (!response._ok || !result.success) throw new Error(result.error || `Could not load export page ${page}`);
          return result.data || [];
        }));
        remaining.push(...batchData);
      }
      const people = [...(firstPage.data || []), ...remaining.flat()];
      const headers = exportColumns.map(([label]) => label);
      const rows = people.map((person) => exportColumns.map(([, value]) => value(person)));
      const date = new Date().toISOString().slice(0, 10);

      if (format === 'csv' || format === 'excel') {
        const isExcel = format === 'excel';
        const content = isExcel
          ? `<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Beneficiaries"><Table>${[headers, ...rows].map((row) => `<Row>${row.map((value) => `<Cell><Data ss:Type="String">${escapeHtml(value)}</Data></Cell>`).join('')}</Row>`).join('')}</Table></Worksheet></Workbook>`
          : [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
        const blob = new Blob([isExcel ? content : `\uFEFF${content}`], {
          type: isExcel ? 'application/vnd.ms-excel;charset=utf-8' : 'text/csv;charset=utf-8',
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `beneficiaries-${date}.${isExcel ? 'xls' : 'csv'}`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        const tableRows = rows.map((row) => `<tr>${row.map((value) => `<td>${escapeHtml(value)}</td>`).join('')}</tr>`).join('');
        printWindow.document.open();
        printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Beneficiaries ${date}</title><style>
          body{font:10px Arial,sans-serif;color:#111;padding:24px}h1{font-size:20px;margin:0 0 6px}p{margin:0 0 16px;color:#555}
          table{border-collapse:collapse;width:100%}th,td{border:1px solid #aaa;padding:5px;text-align:left;vertical-align:top}th{background:#eee}
          @page{size:landscape;margin:12mm}thead{display:table-header-group}tr{break-inside:avoid}
        </style></head><body><h1>Beneficiary Register</h1><p>${people.length} profiles · Generated ${date}</p><table><thead><tr>${headers.map((header) => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead><tbody>${tableRows}</tbody></table><script>window.onload=()=>setTimeout(()=>window.print(),300);</script></body></html>`);
        printWindow.document.close();
      }
    } catch (exportError) {
      if (printWindow && !printWindow.closed) printWindow.close();
      setError(exportError.message || 'Could not export beneficiaries');
    } finally {
      setExporting('');
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => load(1), 250);
    return () => clearTimeout(timer);
  }, [load]);

  return (
    <main className="mx-auto max-w-7xl p-4 sm:p-6 space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div><p className="text-sm font-medium text-primary">Community &amp; Development</p><h1 className="mt-1 text-2xl font-bold text-foreground">Beneficiaries</h1><p className="mt-1 text-sm text-muted-foreground">{pagination.total} profiles in this organization</p></div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => load(pagination.page)} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-muted disabled:opacity-60"><RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> Refresh</button>
          <button type="button" onClick={() => exportBeneficiaries('pdf')} disabled={Boolean(exporting)} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-muted disabled:opacity-60" title="Print or save the register as PDF"><Printer size={16} />{exporting === 'pdf' ? 'Preparing PDF…' : 'PDF'}</button>
          <button type="button" onClick={() => exportBeneficiaries('excel')} disabled={Boolean(exporting)} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-muted disabled:opacity-60" title="Download an Excel-compatible spreadsheet"><FileSpreadsheet size={16} />{exporting === 'excel' ? 'Exporting…' : 'Excel'}</button>
          <button type="button" onClick={() => exportBeneficiaries('csv')} disabled={Boolean(exporting)} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-muted disabled:opacity-60"><Download size={16} />{exporting === 'csv' ? 'Exporting…' : 'CSV'}</button>
          <Link href="/app/community/beneficiaries/new" className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"><Plus size={16} /> Register beneficiary</Link>
        </div>
      </header>

      <section className="flex flex-wrap gap-3 rounded-xl border border-border bg-card p-4">
        <label className="relative min-w-56 flex-1"><Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" /><span className="sr-only">Search beneficiaries</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, beneficiary number, phone or location" className="w-full rounded-lg border border-border bg-background py-2.5 pl-9 pr-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/30" /></label>
        <label><span className="sr-only">Filter by status</span><select value={status} onChange={(event) => setStatus(event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2.5 text-sm text-foreground"><option value="">All statuses</option>{['draft', 'pending_verification', 'active', 'under_assessment', 'receiving_support', 'temporarily_inactive', 'referred', 'exited', 'deceased'].map((item) => <option key={item} value={item}>{statusLabel(item)}</option>)}</select></label>
        <label><span className="sr-only">Filter by category</span><select value={categoryId} onChange={(event) => setCategoryId(event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2.5 text-sm text-foreground"><option value="">All categories</option>{categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      </section>

      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      <section className="overflow-hidden rounded-xl border border-border bg-card">
        {loading ? <div className="p-12 text-center text-sm text-muted-foreground">Loading beneficiary profiles…</div> : error ? <div className="p-12 text-center text-sm text-muted-foreground">Beneficiaries could not be loaded.</div> : data.length === 0 ? (
          <div className="p-12 text-center"><Users size={32} className="mx-auto text-muted-foreground" /><h2 className="mt-3 font-semibold text-foreground">No beneficiaries found</h2><p className="mt-1 text-sm text-muted-foreground">Register a person your organization supports to start their profile.</p><Link href="/app/community/beneficiaries/new" className="mt-4 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"><Plus size={16} /> Register beneficiary</Link></div>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block"><table className="w-full text-left text-sm"><thead className="bg-muted/60 text-xs uppercase tracking-wide text-muted-foreground"><tr><th className="px-4 py-3">Beneficiary</th><th className="px-4 py-3">Category</th><th className="px-4 py-3">Location</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Registered</th><th className="px-4 py-3"><span className="sr-only">Open profile</span></th></tr></thead><tbody className="divide-y divide-border">{data.map((person) => <tr key={person.id} className="hover:bg-muted/30"><td className="px-4 py-3"><div className="flex items-center gap-3"><Link href={`/app/community/beneficiaries/${person.id}`} aria-label={`Open ${person.first_name} profile`} className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-muted-foreground"><ZoomablePhoto src={person.photo_url} name={[person.first_name, person.middle_name, person.last_name].filter(Boolean).join(' ')} fallback={<Users size={17}/>}/></Link><div><Link href={`/app/community/beneficiaries/${person.id}`} className="font-medium text-foreground hover:text-primary">{[person.first_name, person.middle_name, person.last_name].filter(Boolean).join(' ')}</Link><div className="mt-0.5 text-xs text-muted-foreground">{person.beneficiary_number}{person.phone ? ` · ${person.phone}` : ''}</div></div></div></td><td className="px-4 py-3"><div className="flex flex-wrap gap-1">{(person.categories || []).map((category) => <span key={category.id} className="rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground">{category.name}</span>)}</div></td><td className="px-4 py-3 text-muted-foreground">{[person.village, person.district].filter(Boolean).join(', ') || '—'}</td><td className="px-4 py-3"><span className="rounded-full bg-blue-50 px-2 py-1 text-xs font-medium text-blue-700">{statusLabel(person.status)}</span></td><td className="px-4 py-3 text-muted-foreground">{person.registration_date ? new Date(person.registration_date).toLocaleDateString() : '—'}</td><td className="px-4 py-3"><Link href={`/app/community/beneficiaries/${person.id}`} className="font-medium text-primary">Open</Link></td></tr>)}</tbody></table></div>
            <div className="divide-y divide-border md:hidden">{data.map((person) => <Link key={person.id} href={`/app/community/beneficiaries/${person.id}`} className="block p-4 hover:bg-muted/30"><div className="flex items-start justify-between gap-3"><div className="flex items-center gap-3"><div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-muted-foreground"><ZoomablePhoto src={person.photo_url} name={[person.first_name, person.middle_name, person.last_name].filter(Boolean).join(' ')} fallback={<Users size={18}/>}/></div><div><h2 className="font-semibold text-foreground">{[person.first_name, person.middle_name, person.last_name].filter(Boolean).join(' ')}</h2><p className="mt-1 text-xs text-muted-foreground">{person.beneficiary_number}{person.phone ? ` · ${person.phone}` : ''}</p></div></div><span className="rounded-full bg-blue-50 px-2 py-1 text-xs font-medium text-blue-700">{statusLabel(person.status)}</span></div><div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">{(person.categories || []).map((category) => <span key={category.id} className="rounded-full bg-muted px-2 py-1">{category.name}</span>)}{(person.village || person.district) && <span className="inline-flex items-center gap-1"><MapPin size={13} />{[person.village, person.district].filter(Boolean).join(', ')}</span>}</div></Link>)}</div>
            <footer className="flex items-center justify-between border-t border-border px-4 py-3 text-sm text-muted-foreground"><span>Page {pagination.page} of {Math.max(1, pagination.totalPages)}</span><div className="flex gap-2"><button type="button" disabled={pagination.page <= 1 || loading} onClick={() => load(pagination.page - 1)} className="rounded-lg border border-border p-2 disabled:opacity-40" aria-label="Previous page"><ChevronLeft size={16} /></button><button type="button" disabled={pagination.page >= pagination.totalPages || loading} onClick={() => load(pagination.page + 1)} className="rounded-lg border border-border p-2 disabled:opacity-40" aria-label="Next page"><ChevronRight size={16} /></button></div></footer>
          </>
        )}
      </section>
    </main>
  );
}
