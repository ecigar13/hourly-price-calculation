// Keeps the architecture docs in step with the code (docs/architecture/architecture-sync.architecture.md).
//
// node scripts/check-docs.mjs --staged            git pre-commit hook (.githooks/pre-commit)
// node scripts/check-docs.mjs --range BASE HEAD   GitHub Actions (.github/workflows/release.yml)
// node scripts/check-docs.mjs --hook-prompt       Copilot CLI hook: once per session, tells the AI the latest change-log entries
// node scripts/check-docs.mjs --hook-tool         Copilot CLI hook: after an edit, reminds the AI of missing doc updates
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const changeLog = 'docs/architecture/change-log.md';
export const overview = 'docs/architecture/overview.md';
const entryHeading = /^## \d{4}-\d{2}-\d{2} — .+$/gm;

const isDoc = (path) => path.startsWith('docs/') || path.endsWith('.md');

// changes: [{ status: 'A' | 'M' | 'D' | 'R', path }]; changeLogDiff: unified diff (-U0) of the change log.
export function findProblems(changes, changeLogDiff) {
  const paths = new Set(changes.map((change) => change.path));
  if (!paths.size || (paths.size === 1 && paths.has(changeLog))) return [];
  const problems = [];
  const addedEntry = changeLogDiff.split('\n').some((line) => line.startsWith('+## ') && new RegExp(entryHeading.source).test(line.slice(1)));
  if (!addedEntry) {
    problems.push(`Add an entry at the top of ${changeLog} ("## YYYY-MM-DD — title" with What / Why / Architecture impact / Docs updated).`);
  }
  const structural = [...new Set(changes.filter((change) => change.status !== 'M' && !isDoc(change.path)).map((change) => change.path))];
  if (structural.length && !paths.has(overview)) {
    problems.push(`Files were added, removed or renamed (${structural.join(', ')}): update the source file map in ${overview}.`);
  }
  return problems;
}

export function latestEntries(changeLogText, count = 5) {
  return (changeLogText.match(entryHeading) ?? []).slice(0, count).map((heading) => heading.slice(3));
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

function parseNameStatus(text) {
  return text.split('\n').filter(Boolean).flatMap((line) => {
    const [status, ...paths] = line.split('\t');
    return paths.map((path) => ({ status: status[0], path }));
  });
}

function collect(mode, base, head) {
  if (mode === '--staged') {
    return { changes: parseNameStatus(git('diff', '--cached', '--name-status', '-M')), log: git('diff', '--cached', '-U0', '--', changeLog) };
  }
  if (mode === '--range') {
    return { changes: parseNameStatus(git('diff', '--name-status', '-M', base, head)), log: git('diff', '-U0', base, head, '--', changeLog) };
  }
  // Uncommitted work, including new files, for the Copilot hook.
  const untracked = git('ls-files', '--others', '--exclude-standard').split('\n').filter(Boolean).map((path) => ({ status: 'A', path }));
  return { changes: [...parseNameStatus(git('diff', 'HEAD', '--name-status', '-M')), ...untracked], log: git('diff', 'HEAD', '-U0', '--', changeLog) };
}

const report = (problems) => `- ${problems.join('\n- ')}`;

// Copilot CLI hooks: read the event JSON on stdin, print { additionalContext } for the model, never fail the session.
function copilotHook(mode) {
  let event = {};
  try { event = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch { /* no event */ }
  if (mode === '--hook-tool' && !['edit', 'create', 'apply_patch', 'powershell', 'bash'].includes(event.toolName)) return;
  let context = '';
  if (mode === '--hook-prompt') {
    const entries = latestEntries(readFileSync(changeLog, 'utf8'));
    context = `Latest architecture changes in this repository (newest first, details in ${changeLog}):\n- ${entries.join('\n- ')}\nFor orientation use .github/copilot-instructions.md and ${overview} before reading code.`;
  } else {
    const { changes, log } = collect('--hook');
    const problems = findProblems(changes, log);
    if (problems.length) context = `Architecture docs are not yet updated for the uncommitted changes. Before finishing, follow docs/architecture/architecture-sync.architecture.md:\n${report(problems)}`;
  }
  // Say each thing once per session so the reminder does not repeat after every tool call.
  const marker = join(tmpdir(), `hourly-price-docs-${String(event.sessionId ?? 'none').replace(/\W/g, '')}${mode}`);
  if (!context || (existsSync(marker) && readFileSync(marker, 'utf8') === context)) return;
  writeFileSync(marker, context);
  process.stdout.write(JSON.stringify({ additionalContext: context }));
}

function main() {
  const [mode, base, head] = process.argv.slice(2);
  if (mode === '--hook-prompt' || mode === '--hook-tool') {
    try { copilotHook(mode); } catch { /* never block an AI session */ }
    return;
  }
  if (mode === '--range') {
    try {
      if (!base || /^0+$/.test(base)) throw new Error('no base commit');
      git('cat-file', '-e', `${base}^{commit}`);
    } catch {
      console.log(`Architecture docs check skipped: base commit "${base ?? ''}" is not available.`);
      return;
    }
  } else if (mode !== '--staged') {
    console.error('Usage: node scripts/check-docs.mjs --staged | --range BASE HEAD | --hook-prompt | --hook-tool');
    process.exitCode = 2;
    return;
  }
  const { changes, log } = collect(mode, base, head);
  const problems = findProblems(changes, log);
  if (problems.length) {
    console.error(`Architecture docs check failed (see docs/architecture/architecture-sync.architecture.md):\n${report(problems)}`);
    process.exitCode = 1;
  } else {
    console.log('Architecture docs check passed.');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
