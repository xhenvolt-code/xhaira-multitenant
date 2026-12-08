'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowRight, Clock3 } from 'lucide-react';

const sections = {
  households: ['Households', 'Household profiles, member relationships and combined support history.'],
  programmes: ['Programmes', 'Configurable organizational programmes and beneficiary enrolment.'],
  projects: ['Projects', 'Projects under programmes, with targets, locations and outcomes.'],
  activities: ['Activities & Interventions', 'Visits, outreach, training and services linked to people and households.'],
  assistance: ['Assistance & Distribution', 'Track requested, approved and actually delivered assistance separately.'],
  cases: ['Case Management', 'Track ongoing support needs, plans, reviews and follow-ups.'],
  officers: ['Community Officers', 'Assign staff to people, programmes, projects and follow-ups.'],
  assessments: ['Assessments', 'Build organization-specific assessment templates and retain repeat assessments.'],
  referrals: ['Referrals', 'Track a referral, its receiving service and follow-up outcome.'],
  reports: ['Reports', 'Organization-scoped community activity and impact reports.'],
};

export default function CommunitySectionPage() {
  const { section } = useParams();
  const [title, description] = sections[section] || ['Community & Development', 'This community workspace is being configured.'];
  return (
    <main className="mx-auto max-w-5xl p-4 sm:p-6 space-y-6">
      <header><p className="text-sm font-medium text-primary">Community &amp; Development</p><h1 className="mt-1 text-2xl font-bold text-foreground">{title}</h1><p className="mt-2 max-w-2xl text-sm text-muted-foreground">{description}</p></header>
      <section className="rounded-xl border border-border bg-card p-6 sm:p-8"><div className="flex items-start gap-4"><span className="rounded-lg bg-amber-50 p-2.5 text-amber-700"><Clock3 size={20} /></span><div><h2 className="font-semibold text-foreground">This workflow is planned for a later implementation phase</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">The beneficiary registry is the first working foundation. This route is present in navigation so the module has a consistent home, but it does not yet save or report records for this workflow.</p><Link href="/app/community/beneficiaries" className="mt-4 inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline">Open beneficiary registry <ArrowRight size={15} /></Link></div></div></section>
      {section === 'assistance' && <aside className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">When assistance is implemented, requested and approved amounts will remain separate from completed distribution. Financial assistance will not post to an organization account unless a user explicitly authorizes a financial transaction.</aside>}
    </main>
  );
}
