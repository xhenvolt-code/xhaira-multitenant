/** Writes docs/USER_GUIDE.md and docs/PLATFORM_GUIDE.md from src/content/guide. */
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { GUIDE_CHECKED_ON, organizationGuide } from '../src/content/guide/organization.js';
import { knownIssues, troubleshooting } from '../src/content/guide/issues.js';
import { platformGuide, platformIssues } from '../src/content/guide/platform.js';

const STATUS = { works: 'Works', partial: 'Works in part', broken: 'Not working yet' };

function render({ title, guide, issues, help = [] }) {
  const out = [`# ${title}`, '', `Checked against the code and live database on ${GUIDE_CHECKED_ON}. Generated from \`src/content/guide\` by \`npm run docs:build\`; do not edit by hand.`, ''];
  for (const group of guide) {
    out.push(`## ${group.title}`, '');
    for (const a of group.articles) {
      out.push(`### ${a.title}`, '', a.summary, '', `- Status: ${STATUS[a.status]}`);
      if (a.route) out.push(`- Page: \`${a.route}\``);
      if (a.permission) out.push(`- Permission needed: ${a.permission}`);
      out.push('');
      if (a.steps) out.push(...a.steps.map((step, i) => `${i + 1}. ${step}`), '');
      if (a.table) {
        const cells = [a.table.head, a.table.head.map(() => '---'), ...a.table.rows];
        out.push(...cells.map((row) => `| ${row.join(' | ')} |`), '');
      }
      if (a.notes) out.push('Good to know:', '', ...a.notes.map((note) => `- ${note}`), '');
    }
  }
  if (help.length) out.push('## Troubleshooting', '', ...help.flatMap((h) => [`**${h.problem}**`, '', h.answer, '']));
  out.push('## Known issues', '', ...issues.flatMap((i) => [`### ${i.title}`, '', `Problem: ${i.problem}`, '', `What to do: ${i.workaround}`, '']));
  return `${out.join('\n').trimEnd()}\n`;
}

export const documents = {
  'docs/USER_GUIDE.md': render({ title: 'Xhaira User Guide', guide: organizationGuide, issues: knownIssues, help: troubleshooting }),
  'docs/PLATFORM_GUIDE.md': render({ title: 'Xhaira Platform Guide', guide: platformGuide, issues: platformIssues }),
};

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  for (const [file, text] of Object.entries(documents)) writeFileSync(new URL(`../${file}`, import.meta.url), text);
  console.log(`Wrote ${Object.keys(documents).join(', ')}`);
}
