import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { organizationGuide } from '../src/content/guide/organization.js';
import { knownIssues, troubleshooting } from '../src/content/guide/issues.js';
import { platformGuide, platformIssues } from '../src/content/guide/platform.js';
import { documents } from '../scripts/build-guide.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const articles = organizationGuide.flatMap((group) => group.articles);

// Menu pages explained inside an article about a wider task.
const COVERED_BY = {
  '/app/accounts': 'account-types', '/app/sacco-rules': 'loan-rules', '/app/finance': 'ledger', '/app/reports': 'ledger',
  '/app/finance/transfers': 'expenses', '/app/finance/budgets': 'expenses', '/app/community': 'beneficiaries',
  '/app/community/settings': 'beneficiaries', '/app/community/projects': 'programmes', '/app/community/officers': 'cases',
  '/app/community/referrals': 'cases', '/app/admin/roles': 'roles', '/app/admin/access-simulator': 'roles',
  '/app/activity': 'audit', '/app/settings/typography': 'personal',
};

test('every menu page is explained in the guide', () => {
  const routes = new Set([...articles, ...knownIssues].map((entry) => entry.route));
  const menu = [...read('src/lib/navigation-config.js').matchAll(/href:\s*'(\/app\/[^'?]+)/g)].map((match) => match[1]);
  const missing = [...new Set(menu)].filter((href) => href !== '/app/docs' && !routes.has(href) && !articles.some((a) => a.id === COVERED_BY[href]));
  assert.deepEqual(missing, []);
});

test('guide entries are complete and link to real pages', () => {
  for (const [root, list] of [['src/app/app/(tenant)', [...articles, ...knownIssues]], ['src/app/app/platform/(console)', [...platformGuide.flatMap((g) => g.articles), ...platformIssues]]]) {
    assert.equal(new Set(list.map((entry) => entry.id)).size, list.length, 'ids are unique');
    for (const entry of list.filter((item) => item.route)) {
      const path = entry.route.replace(/^\/app(\/platform)?/, '');
      const page = [`${root}${path}/page.js`, `${root}${path.replace(/\/[^/]+$/, '')}/[section]/page.js`];
      assert.ok(page.some((file) => existsSync(new URL(`../${file}`, import.meta.url))), entry.route);
    }
  }
  for (const article of articles) assert.ok(article.summary && ['works', 'partial', 'broken'].includes(article.status), article.id);
});

test('organizations are never shown platform features', () => {
  assert.doesNotMatch(JSON.stringify([organizationGuide, knownIssues, troubleshooting]), /app\/platform|super admin|wallet balance/i);
  assert.doesNotMatch(read('src/app/app/(tenant)/docs/page.js'), /guide\/platform/);
});

test('the Markdown copies are up to date (npm run docs:build)', () => {
  for (const [file, text] of Object.entries(documents)) assert.equal(read(file), text, file);
});
