// Entry point for `npm start` and the Windows .exe: finds the database, starts the local server,
// and opens the browser. Double-clicking the .exe again only opens the running app.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { defaultDatabasePath, openDatabase } from './db.mjs';
import { createLogger } from './log.mjs';
import { appId, buildServer } from './server.mjs';

let packaged = false;
try {
  packaged = (await import('node:sea')).isSea();
} catch {
  packaged = false;
}
const version = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;

function databasePath() {
  if (process.env.DATABASE_PATH) return resolve(process.env.DATABASE_PATH);
  if (!packaged) return defaultDatabasePath;
  // The packaged app keeps data outside the .exe so replacing or deleting the .exe keeps every record.
  const path = join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'HourlyPriceCalculation', 'hourly.db');
  const besideExe = join(dirname(process.execPath), 'data', 'hourly.db');
  if (!existsSync(path) && existsSync(besideExe)) {
    mkdirSync(dirname(path), { recursive: true });
    const legacy = new DatabaseSync(besideExe, { readOnly: true });
    try {
      legacy.prepare('vacuum into ?').run(path);
    } finally {
      legacy.close();
    }
  }
  return path;
}

function openBrowser(url) {
  if (process.platform !== 'win32' || process.argv.includes('--no-open') || (!packaged && !process.argv.includes('--open'))) return;
  spawn('cmd.exe', ['/d', '/c', `start "" "${url}"`], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref();
}

async function runningApp(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/about`, { signal: AbortSignal.timeout(1500) });
    return (await response.json()).app === appId;
  } catch {
    return false;
  }
}

async function waitForEnter() {
  if (!packaged || !process.stdin.isTTY) return;
  console.log('\nNhấn Enter để đóng. / Press Enter to close.');
  process.stdin.resume();
  await new Promise((done) => process.stdin.once('data', done));
}

const path = databasePath();
const logger = createLogger(join(dirname(path), 'logs'));
process.on('uncaughtException', (error) => {
  const id = logger.error('crash', error);
  console.error(`Ứng dụng gặp lỗi (${id}). / The app stopped because of an error (${id}).`);
  console.error(`Nhật ký / Logs: ${logger.dir}`);
  process.exit(1);
});

let store;
try {
  store = openDatabase(path);
} catch (error) {
  const id = logger.error('database_open_failed', error, { code: error.code });
  console.error(error.code === 'DB_NEWER'
    ? 'Dữ liệu này được tạo bởi phiên bản mới hơn. Hãy dùng phiên bản mới nhất. / This data was created by a newer version. Use the latest version.'
    : `Không mở được dữ liệu (${id}). Dữ liệu chưa bị thay đổi. / The data could not be opened (${id}). It has not been changed.`);
  console.error(`Dữ liệu / Data: ${path}\nNhật ký / Logs: ${logger.dir}`);
  await waitForEnter();
  process.exit(1);
}

const firstPort = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(firstPort) || firstPort < 1 || firstPort > 65535) throw new Error('PORT must be a number between 1 and 65535.');
const server = buildServer({ store, logger, version, dataPath: path });
for (let port = firstPort; port < firstPort + 10; port++) {
  if (await runningApp(port)) {
    openBrowser(`http://127.0.0.1:${port}`);
    console.log(`Hourly Price Calculation is already running: http://127.0.0.1:${port}`);
    store.close();
    process.exit(0);
  }
  const listening = await new Promise((done) => {
    server.once('error', (error) => done(error.code === 'EADDRINUSE' ? false : Promise.reject(error)));
    server.listen(port, '127.0.0.1', () => done(true));
  });
  if (listening) {
    const url = `http://127.0.0.1:${port}`;
    logger.info('started', { version, port });
    console.log(`Hourly Price Calculation ${version}: ${url}`);
    console.log(`Dữ liệu / Data: ${path}`);
    if (packaged) console.log('Giữ cửa sổ này mở khi dùng ứng dụng. Đóng cửa sổ để tắt. / Keep this window open while using the app. Close it to stop.');
    openBrowser(url);
    break;
  }
  if (port === firstPort + 9) throw new Error('No free port between 3000 and 3009.');
}
