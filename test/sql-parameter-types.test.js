import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const files = fs.readdirSync('src', { recursive: true })
  .map((name) => `src/${name.replaceAll('\\', '/')}`).filter((name) => name.endsWith('.js'));

// Postgres cannot infer a type for parameters passed to jsonb_build_object:
// "could not determine data type of parameter $n". They need an explicit cast.
test('parameters inside jsonb_build_object have an explicit type', () => {
  const problems = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const match of text.matchAll(/jsonb?_build_(?:object|array)\s*\(/g)) {
      let depth = 1;
      let end = match.index + match[0].length;
      while (depth && end < text.length) { if (text[end] === '(') depth += 1; else if (text[end] === ')') depth -= 1; end += 1; }
      const call = text.slice(match.index, end);
      if (/\$\d+(?![\d:])/.test(call)) problems.push(`${file}: ${call}`);
    }
  }
  assert.deepEqual(problems, []);
});

// A status saved to a column and also compared with text needs the same cast
// at every use: "inconsistent types deduced for parameter $n".
test('community queries type a parameter consistently when comparing it', () => {
  const problems = [];
  for (const file of files.filter((name) => name.includes('/api/community/') && !name.includes('/enrolments/'))) {
    for (const [sql] of fs.readFileSync(file, 'utf8').matchAll(/`[^`]*`/g)) {
      for (const [, param] of sql.matchAll(/WHEN (\$\d+)(?:::text)?\s*=\s*'/g)) {
        if (new RegExp(`\\${param}(?![\\d:])`).test(sql)) problems.push(`${file}: ${param}`);
      }
    }
  }
  assert.deepEqual(problems, []);
});
