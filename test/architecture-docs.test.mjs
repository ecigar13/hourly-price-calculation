import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { changeLog, findProblems, latestEntries, overview as overviewPath } from '../scripts/check-docs.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(join(root, path), 'utf8');
const walk = (dir) => readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
  const path = `${dir}/${entry.name}`;
  return entry.isDirectory() ? walk(path) : [path];
});

const sourceFiles = ['main.mjs', 'server.mjs', 'db.mjs', 'auth.mjs', 'qr.mjs', 'log.mjs', 'staff.mjs', 'package.json', '.env.example',
  'LICENSE', ...walk('public'), ...walk('test'), ...walk('scripts'), ...walk('.github/workflows'), ...walk('.github/hooks'), ...walk('.githooks')];
const docs = ['AGENTS.md', 'README.md', ...walk('.github'), ...walk('docs')].filter((path) => path.endsWith('.md'));

test('every source file is described in the architecture overview', () => {
  const overview = read('docs/architecture/overview.md');
  const missing = sourceFiles.filter((path) => !overview.includes(`\`${path}\``));
  assert.deepEqual(missing, [], 'Add these files to the source file map in docs/architecture/overview.md');
});

test('file paths referenced by AI instructions and docs exist', () => {
  const filePath = /^[\w.-]+(?:\/[\w.-]+)*\.(?:md|mjs|sql|css|html|json|example)$/;
  const broken = [];
  for (const doc of docs) {
    const bases = [dirname(doc), '.', 'public', 'docs/architecture', '.github/instructions'];
    for (const [, path] of read(doc).matchAll(/`([^`\s]+)`/g)) {
      if (filePath.test(path) && !bases.some((base) => existsSync(join(root, base, path)))) {
        broken.push(`${doc}: ${path}`);
      }
    }
  }
  assert.deepEqual(broken, []);
});

test('the change log has dated entries and scoped instructions declare applyTo', () => {
  assert.match(read('docs/architecture/change-log.md'), /^## \d{4}-\d{2}-\d{2} — .+/m);
  for (const path of walk('.github/instructions').filter((p) => p !== '.github/instructions/copilot.instructions.md')) {
    assert.match(read(path), /^---\r?\napplyTo:\r?\n(?: {2}- ".+"\r?\n)+---/, `${path} needs applyTo front matter`);
  }
});

test('the docs check requires a change-log entry and a file-map update for added, removed or renamed files', () => {
  const entry = '@@ -3,0 +4,2 @@\n+## 2026-12-18 — Something\n+\n';
  const edit = { status: 'M', path: 'server.mjs' };
  assert.equal(findProblems([edit], '').length, 1);
  assert.equal(findProblems([edit, { status: 'M', path: changeLog }], '@@ -5 +5 @@\n-old\n+new\n').length, 1);
  assert.deepEqual(findProblems([edit, { status: 'M', path: changeLog }], entry), []);
  assert.deepEqual(findProblems([{ status: 'M', path: changeLog }], '@@ -5 +5 @@\n-typo\n+fixed\n'), []);
  const added = [{ status: 'A', path: 'scripts/new.mjs' }, { status: 'M', path: changeLog }];
  assert.match(findProblems(added, entry)[0], /scripts\/new\.mjs/);
  assert.deepEqual(findProblems([...added, { status: 'M', path: overviewPath }], entry), []);
  assert.deepEqual(findProblems([{ status: 'A', path: 'docs/project/new.md' }, { status: 'M', path: changeLog }], entry), []);
});

test('the session hook lists the newest change-log entries first', () => {
  const entries = latestEntries(read(changeLog), 2);
  assert.equal(entries.length, 2);
  assert.match(entries[0], /^\d{4}-\d{2}-\d{2} — /);
});
test('every source file is covered by a scoped instruction, so editing it tells the AI which docs to update', () => {
  const toRegex = (glob) => new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\0').replace(/\*/g, '[^/]*').replace(/\0/g, '.*')}$`);
  const globs = walk('.github/instructions').flatMap((path) => [...read(path).matchAll(/^ {2}- "(.+)"\r?$/gm)].map(([, glob]) => toRegex(glob)));
  const uncovered = sourceFiles.filter((path) => path !== 'LICENSE' && !globs.some((glob) => glob.test(path)));
  assert.deepEqual(uncovered, [], 'Add these files to the applyTo list of a .github/instructions/*.instructions.md file');
});