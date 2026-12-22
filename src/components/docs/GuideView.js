'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Printer, Search } from 'lucide-react';

const STATUS = {
  works: { label: 'Works', className: 'bg-emerald-600 text-white' },
  partial: { label: 'Works in part', className: 'bg-amber-400 text-black' },
  broken: { label: 'Not working yet', className: 'bg-red-600 text-white' },
};

const matches = (value, words) => {
  const text = JSON.stringify(value).toLowerCase();
  return words.every((word) => text.includes(word));
};

function OpenLink({ route }) {
  return route ? <Link href={route} className="text-sm font-medium underline underline-offset-4 print:hidden">Open this page</Link> : null;
}

/** Searchable, printable guide. All text comes from src/content/guide. */
export default function GuideView({ title, intro, checkedOn, guide, issues = [], troubleshooting = [] }) {
  const [search, setSearch] = useState('');
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const key = words.join(' ');

  const shown = useMemo(() => {
    const terms = key ? key.split(' ') : [];
    return {
      groups: guide
        .map((group) => ({ ...group, articles: group.articles.filter((article) => matches({ ...article, group: group.title }, terms)) }))
        .filter((group) => group.articles.length),
      issues: issues.filter((issue) => matches(issue, terms)),
      troubleshooting: troubleshooting.filter((item) => matches(item, terms)),
    };
  }, [key, guide, issues, troubleshooting]);

  const nothing = !shown.groups.length && !shown.issues.length && !shown.troubleshooting.length;

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <header className="mb-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="text-2xl font-bold">{title}</h1>
          <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-2 rounded-lg border border-current/20 px-3 py-2 text-sm print:hidden">
            <Printer className="h-4 w-4" aria-hidden="true" /> Print / PDF
          </button>
        </div>
        <p className="mt-2 max-w-2xl text-sm opacity-80">{intro}</p>
        <p className="mt-1 text-xs opacity-70">Checked against the code and live database on {checkedOn}.</p>
        <label className="relative mt-4 block print:hidden">
          <span className="sr-only">Search the guide</span>
          <Search className="absolute left-3 top-3 h-4 w-4 opacity-60" aria-hidden="true" />
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search, for example: withdraw, guarantor, photo"
            className="w-full rounded-lg border border-current/20 bg-transparent py-2.5 pl-9 pr-3 text-sm" />
        </label>
      </header>

      {nothing && <p className="py-10 text-center text-sm opacity-80">Nothing matches “{search}”. Try a shorter word.</p>}

      {!key && (
        <nav aria-label="Contents" className="mb-8 grid gap-5 rounded-xl border border-current/15 p-4 sm:grid-cols-2 lg:grid-cols-3">
          {guide.map((group) => (
            <div key={group.title}>
              <p className="mb-1 text-sm font-semibold">{group.title}</p>
              <ul className="space-y-1 text-sm">
                {group.articles.map((article) => <li key={article.id}><a href={`#${article.id}`} className="opacity-80 hover:underline">{article.title}</a></li>)}
              </ul>
            </div>
          ))}
          <div>
            <p className="mb-1 text-sm font-semibold">Problems</p>
            <ul className="space-y-1 text-sm">
              {troubleshooting.length > 0 && <li><a href="#troubleshooting" className="opacity-80 hover:underline">Troubleshooting</a></li>}
              <li><a href="#known-issues" className="opacity-80 hover:underline">Known issues ({issues.length})</a></li>
            </ul>
          </div>
        </nav>
      )}

      {shown.groups.map((group) => (
        <section key={group.title} className="mb-10">
          <h2 className="mb-3 text-lg font-bold">{group.title}</h2>
          <div className="space-y-4">
            {group.articles.map((article) => (
              <article key={article.id} id={article.id} className="scroll-mt-24 break-inside-avoid rounded-xl border border-current/15 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-semibold">{article.title}</h3>
                  {article.status !== 'works' && <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS[article.status].className}`}>{STATUS[article.status].label}</span>}
                </div>
                <p className="mt-1 text-sm opacity-90">{article.summary}</p>
                {article.permission && <p className="mt-1 text-xs opacity-70">Permission needed: {article.permission}</p>}
                {article.steps && <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm">{article.steps.map((step) => <li key={step}>{step}</li>)}</ol>}
                {article.table && (
                  <table className="mt-3 text-sm">
                    <thead><tr>{article.table.head.map((cell) => <th key={cell} scope="col" className="border-b border-current/20 py-1 pr-8 text-left">{cell}</th>)}</tr></thead>
                    <tbody>{article.table.rows.map((row) => <tr key={row[0]}>{row.map((cell) => <td key={cell} className="py-1 pr-8">{cell}</td>)}</tr>)}</tbody>
                  </table>
                )}
                {article.notes && (
                  <div className="mt-3 rounded-lg bg-current/5 p-3 text-sm">
                    <p className="font-medium">Good to know</p>
                    <ul className="mt-1 list-disc space-y-1 pl-5">{article.notes.map((note) => <li key={note}>{note}</li>)}</ul>
                  </div>
                )}
                <div className="mt-3"><OpenLink route={article.route} /></div>
              </article>
            ))}
          </div>
        </section>
      ))}

      {shown.troubleshooting.length > 0 && (
        <section id="troubleshooting" className="mb-10 scroll-mt-24">
          <h2 className="mb-3 text-lg font-bold">Troubleshooting</h2>
          <dl className="space-y-3">
            {shown.troubleshooting.map((item) => (
              <div key={item.problem} className="break-inside-avoid rounded-xl border border-current/15 p-4 text-sm">
                <dt className="font-semibold">{item.problem}</dt><dd className="mt-1 opacity-90">{item.answer}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {shown.issues.length > 0 && (
        <section id="known-issues" className="mb-10 scroll-mt-24">
          <h2 className="text-lg font-bold">Known issues</h2>
          <p className="mb-3 text-sm opacity-80">These parts do not work fully yet. Each has something you can do instead.</p>
          <div className="space-y-3">
            {shown.issues.map((issue) => (
              <article key={issue.id} className="break-inside-avoid rounded-xl border border-current/15 p-4 text-sm">
                <h3 className="font-semibold">{issue.title}</h3>
                <p className="mt-1"><strong>Problem:</strong> {issue.problem}</p>
                <p className="mt-1"><strong>What to do:</strong> {issue.workaround}</p>
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
