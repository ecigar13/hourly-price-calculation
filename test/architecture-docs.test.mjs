import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(join(root, path), 'utf8');
const walk = (dir) => readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
  const path = `${dir}/${entry.name}`;
  return entry.isDirectory() ? walk(path) : [path];
});

const sourceFiles = ['main.mjs', 'server.mjs', 'db.mjs', 'auth.mjs', 'qr.mjs', 'log.mjs', 'staff.mjs', 'package.json', '.env.example',
  'LICENSE', ...walk('public'), ...walk('test'), ...walk('scripts'), ...walk('.github/workflows')];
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
