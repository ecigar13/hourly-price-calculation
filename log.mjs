import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

const fileName = /^app-(\d{4}-\d\d-\d\d)\.log$/;

// Writes one JSON line per event to logs\app-YYYY-MM-DD.log and keeps `keepDays` days of files.
// Callers must never pass PINs, authenticator codes, recovery codes, tokens or request bodies.
export function createLogger(dir, { keepDays = 14, now = () => Date.now() } = {}) {
  const memory = [];
  if (dir) {
    mkdirSync(dir, { recursive: true });
    const oldest = new Date(now() - keepDays * 86_400_000).toISOString().slice(0, 10);
    for (const name of readdirSync(dir)) {
      const date = fileName.exec(name)?.[1];
      if (date && date < oldest) rmSync(join(dir, name), { force: true });
    }
  }

  function write(level, event, details = {}) {
    const at = new Date(now()).toISOString();
    const line = JSON.stringify({ at, level, event, ...details });
    memory.push(line);
    if (memory.length > 500) memory.shift();
    if (!dir) return;
    try {
      appendFileSync(join(dir, `app-${at.slice(0, 10)}.log`), `${line}\n`);
    } catch {
      // Logging must never break the app.
    }
  }

  return {
    dir,
    info: (event, details) => write('info', event, details),
    warn: (event, details) => write('warn', event, details),
    error(event, error, details = {}) {
      const id = `E-${new Date(now()).toISOString().slice(0, 10).replaceAll('-', '')}-${randomBytes(3).toString('hex').toUpperCase()}`;
      write('error', event, {
        id, name: error?.name, message: String(error?.message ?? error).slice(0, 500),
        stack: typeof error?.stack === 'string' ? error.stack.split('\n').slice(0, 10).join('\n') : undefined,
        ...details,
      });
      return id;
    },
    recent(limit = 300) {
      if (!dir) return memory.slice(-limit);
      const lines = [];
      try {
        for (const name of readdirSync(dir).filter((n) => fileName.test(n)).sort().reverse()) {
          lines.unshift(...readFileSync(join(dir, name), 'utf8').split('\n').filter(Boolean));
          if (lines.length >= limit) break;
        }
      } catch {
        return memory.slice(-limit);
      }
      return lines.slice(-limit);
    },
  };
}
