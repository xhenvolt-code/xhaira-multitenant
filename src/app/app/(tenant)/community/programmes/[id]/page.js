'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { ArrowLeft, CalendarDays, Printer, RefreshCw, UserPlus } from 'lucide-react';
import { fetchWithAuth } from '@/lib/fetch-client';
import { usePermissions } from '@/components/providers/PermissionProvider';

const label = (value) => String(value || '').replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
const name = (person) => [person.first_name, person.middle_name, person.last_name].filter(Boolean).join(' ');
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

export default function ProgrammeDetailsPage() {
  const { id } = useParams();
  const { hasPermission } = usePermissions();
  const [programme, setProgramme] = useState(null);
  const [enrolments, setEnrolments] = useState([]);
  const [beneficiaries, setBeneficiaries] = useState([]);
  const [beneficiarySearch, setBeneficiarySearch] = useState('');
  const [selected, setSelected] = useState('');
  const [approval, setApproval] = useState('pending');
  const [eligibility, setEligibility] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [programmeResult, enrolmentResult] = await Promise.all([
        fetchWithAuth(`/api/community/programmes/${id}`, { cache: 'no-store' }),
        fetchWithAuth(`/api/community/programmes/${id}/enrolments`, { cache: 'no-store' }),
      ]);
      if (!programmeResult._ok || !programmeResult.success) throw new Error(programmeResult.error || 'Could not load programme');
      if (!enrolmentResult._ok || !enrolmentResult.success) throw new Error(enrolmentResult.error || 'Could not load programme beneficiaries');
      setProgramme(programmeResult.data);
      setEnrolments(enrolmentResult.data || []);
    } catch (loadError) { setError(loadError.message); }
    finally { setLoading(false); }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!hasPermission('community_programmes.enrol')) return;
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({ page: '1', limit: '100' });
      if (beneficiarySearch.trim()) params.set('search', beneficiarySearch.trim());
      const result = await fetchWithAuth(`/api/community/beneficiaries?${params}`, { cache: 'no-store' });
      if (result._ok && result.success) setBeneficiaries(result.data || []);
    }, 200);
    return () => clearTimeout(timer);
  }, [beneficiarySearch, hasPermission]);

  async function enrol(event) {
    event.preventDefault(); setBusy(true); setError(''); setMessage('');
    try {
      const result = await fetchWithAuth(`/api/community/programmes/${id}/enrolments`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ beneficiary_id: selected, approval_status: approval, eligibility_assessment: eligibility }),
      });
      if (!result._ok || !result.success) throw new Error(result.error || 'Could not enrol beneficiary');
      setMessage('Beneficiary enrolled.'); setSelected(''); setEligibility(''); setBeneficiarySearch(''); await load();
    } catch (saveError) { setError(saveError.message); }
    finally { setBusy(false); }
  }

  async function updateEnrolment(enrolmentId, field, value) {
    setError(''); setMessage('');
    const result = await fetchWithAuth(`/api/community/programmes/${id}/enrolments/${enrolmentId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [field]: value }),
    });
    if (!result._ok || !result.success) setError(result.error || 'Could not update participation');
    else { setMessage('Programme participation updated.'); await load(); }
  }

  async function printProgramme() {
    if (!programme) return;
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      setError('Allow pop-ups to print or save this programme as PDF.');
      return;
    }
    printWindow.opener = null;
    let brandingResult;
    try {
      brandingResult = await fetchWithAuth('/api/organization/branding', { cache: 'no-store' });
    } catch (brandingError) {
      printWindow.close();
      setError(brandingError.message || 'Could not load organization branding for printing.');
      return;
    }
    if (!brandingResult._ok || !brandingResult.success || !brandingResult.data) {
      printWindow.close();
      setError(brandingResult.error || 'Could not load organization branding for printing.');
      return;
    }
    const organization = brandingResult.data;
    const candidateLogo = String(organization.logo_url || '').trim();
    const logoUrl = /^https?:\/\//i.test(candidateLogo) || /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i.test(candidateLogo) ? candidateLogo : '';
    const organizationDetails = [
      organization.organization_code && `Organization code: ${organization.organization_code}`,
      organization.address && `Address: ${organization.address}`,
      organization.contact_phones && `Telephone: ${organization.contact_phones}`,
      organization.contact_email && `Email: ${organization.contact_email}`,
      organization.website && `Website: ${organization.website}`,
    ].filter(Boolean).map((detail) => `<span>${escapeHtml(detail)}</span>`).join('');
    const fields = [
      ['Programme code', programme.programme_code], ['Status', label(programme.status)],
      ['Description', programme.description], ['Objectives', programme.objectives],
      ['Target population', programme.target_population],
      ['Start date', programme.starts_on ? new Date(programme.starts_on).toLocaleDateString() : ''],
      ['End date', programme.ends_on ? new Date(programme.ends_on).toLocaleDateString() : ''],
      ['Programme manager', programme.manager_name],
      ['Budget', programme.budget_amount == null ? '' : `${programme.currency} ${Number(programme.budget_amount).toLocaleString()}`],
      ['Funding source', programme.funding_source], ['Geographical coverage', programme.geographical_coverage],
      ['Target categories', (programme.target_categories || []).map((category) => category.name).join(', ')],
      ['Expected outcomes', programme.expected_outcomes], ['Actual outcomes', programme.actual_outcomes], ['Notes', programme.notes],
    ].filter(([, value]) => value !== null && value !== undefined && value !== '');
    const fieldRows = fields.map(([key, value]) => `<tr><th>${escapeHtml(key)}</th><td>${escapeHtml(value)}</td></tr>`).join('');
    const enrolmentRows = enrolments.map((entry) => `<tr><td>${escapeHtml(name(entry))}</td><td>${escapeHtml(entry.beneficiary_number)}</td><td>${escapeHtml(entry.enrolled_on ? new Date(entry.enrolled_on).toLocaleDateString() : '')}</td><td>${escapeHtml(label(entry.approval_status))}</td><td>${escapeHtml(label(entry.participation_status))}</td><td>${escapeHtml(entry.eligibility_assessment)}</td><td>${escapeHtml(entry.exit_reason)}</td></tr>`).join('');
    const generated = new Date().toLocaleString();
    printWindow.document.open();
    printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(programme.name)} · Programme</title><style>
      body{font:12px Arial,sans-serif;color:#111;padding:24px}header{text-align:center;border-bottom:2px solid #334155;padding:0 0 14px;margin-bottom:14px}.brand-logo{max-width:130px;max-height:75px;object-fit:contain;margin-bottom:8px}header h1{font-size:20px;margin:0 0 5px}header div{display:flex;flex-wrap:wrap;justify-content:center;gap:4px 14px;color:#555;font-size:11px}h1{font-size:22px;margin:0 0 5px}h2{font-size:16px;margin:22px 0 8px}p{margin:0 0 16px;color:#555}
      table{border-collapse:collapse;width:100%;margin:8px 0 18px}th,td{border:1px solid #999;padding:7px;text-align:left;vertical-align:top;white-space:pre-wrap;overflow-wrap:anywhere}th{background:#eee}table.details th{width:190px}
      @page{size:landscape;margin:14mm}thead{display:table-header-group}tr{break-inside:avoid}button{margin-bottom:12px;padding:8px 12px}@media print{button{display:none}}
      </style></head><body><button onclick="window.print()">Print / Save as PDF</button><header>${logoUrl ? `<img class="brand-logo" src="${escapeHtml(logoUrl)}" alt="${escapeHtml(organization.organization_name || 'Organization')} logo">` : ''}<h1>${escapeHtml(organization.organization_name || 'Organization')}</h1><div>${organizationDetails}</div></header><h1>${escapeHtml(programme.name)}</h1><p>Programme ${escapeHtml(programme.programme_code)} · Generated ${escapeHtml(generated)}</p><table class="details"><tbody>${fieldRows}</tbody></table><h2>Programme beneficiaries (${enrolments.length})</h2><table><thead><tr><th>Beneficiary</th><th>Number</th><th>Enrolled</th><th>Approval</th><th>Participation</th><th>Eligibility assessment</th><th>Exit reason</th></tr></thead><tbody>${enrolmentRows || '<tr><td colspan="7">No beneficiary enrolments recorded.</td></tr>'}</tbody></table></body></html>`);
    printWindow.document.close();
  }

  if (loading) return <main className="mx-auto max-w-6xl p-6 text-sm text-muted-foreground">Loading programme…</main>;
  if (error && !programme) return <main className="mx-auto max-w-6xl p-6"><Link href="/app/community/programmes" className="inline-flex items-center gap-2 text-sm text-muted-foreground"><ArrowLeft size={15}/>Programmes</Link><div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div></main>;

  const dates = [programme.starts_on, programme.ends_on].filter(Boolean).map((date) => new Date(date).toLocaleDateString()).join(' – ') || 'Not set';
  const metadata = [
    ['Target population', programme.target_population],
    ['Funding source', programme.funding_source],
    ['Geographical coverage', programme.geographical_coverage],
    ['Programme manager', programme.manager_name],
    ['Actual outcomes', programme.actual_outcomes],
    ['Notes', programme.notes],
  ];

  return (
    <main className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
      <Link href="/app/community/programmes" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft size={15}/>Programmes</Link>
      {error&&<div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {message&&<div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">{message}</div>}

      <section className="rounded-xl border border-border bg-card p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-sm text-muted-foreground">Programme · {programme.programme_code}</p><h1 className="mt-1 text-2xl font-bold text-foreground">{programme.name}</h1><p className="mt-2 max-w-3xl whitespace-pre-wrap text-sm text-muted-foreground">{programme.description||'No description recorded.'}</p></div><div className="flex gap-2"><button type="button" onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground"><RefreshCw size={15} className={loading?'animate-spin':''}/>Refresh</button><button type="button" onClick={printProgramme} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground" title="Print or save this programme as PDF"><Printer size={15}/>Print / PDF</button>{hasPermission('community_programmes.update')&&<Link href="/app/community/programmes" className="rounded-lg border border-border px-3 py-2 text-sm text-foreground">Edit from programme list</Link>}</div></div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[['Status',label(programme.status)],['Dates',dates],['Budget',programme.budget_amount==null?'Not recorded':`${programme.currency} ${Number(programme.budget_amount).toLocaleString()}`],['Current participants',programme.current_beneficiaries||0]].map(([key,value])=><div key={key} className="rounded-lg bg-muted/50 p-3"><p className="text-xs text-muted-foreground">{key}</p><p className="mt-1 text-sm font-semibold text-foreground">{value}</p></div>)}</div>
        <div className="mt-5 grid gap-4 sm:grid-cols-2">{[['Objectives',programme.objectives],['Expected outcomes',programme.expected_outcomes],...metadata].filter(([,value])=>value).map(([key,value])=><div key={key}><h2 className="text-sm font-semibold text-foreground">{key}</h2><p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{value}</p></div>)}</div>
        {(programme.target_categories||[]).length>0&&<div className="mt-5"><h2 className="text-sm font-semibold text-foreground">Target categories</h2><div className="mt-2 flex flex-wrap gap-2">{programme.target_categories.map((category)=><span key={category.id} className="rounded-full bg-primary/10 px-2.5 py-1 text-xs text-primary">{category.name}</span>)}</div></div>}
      </section>

      {hasPermission('community_programmes.enrol')&&<form onSubmit={enrol} className="rounded-xl border border-border bg-card p-5">
        <h2 className="font-semibold text-foreground">Enrol a beneficiary</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm text-foreground sm:col-span-2">Find beneficiary<input value={beneficiarySearch} onChange={(event)=>setBeneficiarySearch(event.target.value)} placeholder="Search name, beneficiary number or phone" className="rounded-lg border border-border bg-background px-3 py-2"/><select required value={selected} onChange={(event)=>setSelected(event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2.5"><option value="">Select a beneficiary</option>{beneficiaries.map((person)=><option key={person.id} value={person.id}>{name(person)} · {person.beneficiary_number}</option>)}</select></label>
          <label className="grid gap-1 text-sm text-foreground">Approval status<select value={approval} onChange={(event)=>setApproval(event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2.5"><option value="pending">Pending</option><option value="approved">Approved</option><option value="not_required">Not required</option><option value="rejected">Rejected</option></select></label>
          <label className="grid gap-1 text-sm text-foreground">Eligibility assessment<textarea rows={2} value={eligibility} onChange={(event)=>setEligibility(event.target.value)} className="rounded-lg border border-border bg-background px-3 py-2.5"/></label>
        </div>
        <button disabled={busy||!selected} className="mt-3 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground disabled:opacity-50"><UserPlus size={15}/>{busy?'Saving…':'Enrol beneficiary'}</button>
      </form>}

      <section className="rounded-xl border border-border bg-card p-5"><div className="flex items-center justify-between gap-3"><h2 className="font-semibold text-foreground">Programme beneficiaries</h2><span className="text-sm text-muted-foreground">{enrolments.length} record{enrolments.length===1?'':'s'}</span></div><div className="mt-3 divide-y divide-border">{enrolments.length?enrolments.map((enrolment)=><article key={enrolment.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><Link href={`/app/community/beneficiaries/${enrolment.beneficiary_id}`} className="font-medium text-primary hover:underline">{name(enrolment)}</Link><p className="mt-1 text-xs text-muted-foreground">{enrolment.beneficiary_number} · enrolled {new Date(enrolment.enrolled_on).toLocaleDateString()}</p>{enrolment.eligibility_assessment&&<p className="mt-2 text-sm text-muted-foreground">{enrolment.eligibility_assessment}</p>}{enrolment.exit_reason&&<p className="mt-1 text-sm text-muted-foreground">Exit reason: {enrolment.exit_reason}</p>}</div>{hasPermission('community_programmes.enrol')?<div className="flex flex-wrap gap-2"><select aria-label={`Approval status for ${name(enrolment)}`} value={enrolment.approval_status} onChange={(event)=>updateEnrolment(enrolment.id,'approval_status',event.target.value)} className="rounded-lg border border-border bg-background px-2 py-1.5 text-xs"><option value="pending">Pending approval</option><option value="approved">Approved</option><option value="not_required">Not required</option><option value="rejected">Rejected</option></select><select aria-label={`Participation status for ${name(enrolment)}`} value={enrolment.participation_status} onChange={(event)=>updateEnrolment(enrolment.id,'participation_status',event.target.value)} className="rounded-lg border border-border bg-background px-2 py-1.5 text-xs"><option value="active">Active</option><option value="paused">Paused</option><option value="completed">Completed</option><option value="exited">Exited</option><option value="withdrawn">Withdrawn</option></select></div>:<span className="rounded-full bg-muted px-2.5 py-1 text-xs text-foreground">{label(enrolment.approval_status)} · {label(enrolment.participation_status)}</span>}</article>):<p className="py-8 text-center text-sm text-muted-foreground">No beneficiary enrolments recorded.</p>}</div></section>
    </main>
  );
}
