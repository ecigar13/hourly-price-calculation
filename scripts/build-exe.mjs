// Builds dist\HourlyPriceCalculation.exe: a copy of this Node.js runtime with the app's files inside it.
// Needs Node.js 26.9 or later (Single Executable Applications with a virtual file system).
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 26 || (major === 26 && minor < 9)) {
  console.error(`Building the .exe needs Node.js 26.9 or later; this is ${process.version}.`);
  process.exit(1);
}

const files = [
  'main.mjs', 'server.mjs', 'db.mjs', 'auth.mjs', 'qr.mjs', 'log.mjs', 'package.json',
  ...readdirSync(join(root, 'public')).map((name) => `public/${name}`),
];
const dist = join(root, 'dist');
const output = join(dist, process.platform === 'win32' ? 'HourlyPriceCalculation.exe' : 'HourlyPriceCalculation');
mkdirSync(dist, { recursive: true });
rmSync(output, { force: true });
const config = join(dist, 'sea-config.json');
writeFileSync(config, JSON.stringify({
  main: join(root, 'main.mjs'),
  mainFormat: 'module',
  output,
  useVfs: true,
  disableExperimentalSEAWarning: true,
  execArgv: ['--no-warnings'],
  execArgvExtension: 'none',
  assets: Object.fromEntries(files.filter((file) => file !== 'main.mjs').map((file) => [file, join(root, file)])),
}, null, 2));

const result = spawnSync(process.execPath, ['--build-sea', config], { stdio: 'inherit' });
if (result.status !== 0) process.exit(result.status ?? 1);
console.log(`Built ${relative(root, output)}`);
