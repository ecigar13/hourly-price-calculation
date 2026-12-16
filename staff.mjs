import { createInterface } from 'node:readline/promises';
import { defaultDatabasePath, openDatabase } from './db.mjs';

// Optional: the app's first-run screen is the normal way to create the manager. This creates one from a terminal;
// the manager then adds an authenticator and recovery code at first sign-in.
const usage = 'Optional setup: npm.cmd run staff -- init "<manager name>"';

let pipedLines;

async function askHidden(question) {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) {
    pipedLines ??= createInterface({ input: stdin, terminal: false });
    pipedLines.iterator ??= pipedLines[Symbol.asyncIterator]();
    stdout.write(question);
    const { value } = await pipedLines.iterator.next();
    stdout.write('\n');
    return (value ?? '').trim();
  }
  stdout.write(question);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');
  return new Promise((resolve, reject) => {
    let value = '';
    const onData = (text) => {
      for (const char of text) {
        if (char === '\r' || char === '\n') {
          stdin.off('data', onData);
          stdin.setRawMode(false);
          stdin.pause();
          stdout.write('\n');
          resolve(value);
          return;
        }
        if (char === '\u0003') {
          stdin.off('data', onData);
          stdin.setRawMode(false);
          stdin.pause();
          reject(new Error('Cancelled.'));
          return;
        }
        if (char === '\u0008' || char === '\u007f') {
          if (value) {
            value = value.slice(0, -1);
            stdout.write('\b \b');
          }
        } else if (/\d/.test(char)) {
          value += char;
          stdout.write('*');
        }
      }
    };
    stdin.on('data', onData);
  });
}

async function askPin() {
  const pin = await askHidden('Manager PIN (6 digits): ');
  if (!/^\d{6}$/.test(pin)) throw new Error('Enter 6 digits.');
  if (await askHidden('Repeat the PIN: ') !== pin) throw new Error('The PINs did not match.');
  return pin;
}

const [command, ...rest] = process.argv.slice(2);
const name = rest.join(' ');
const store = openDatabase(process.env.DATABASE_PATH || defaultDatabasePath);
try {
  if (command === 'init' && name) {
    if (store.hasAdmin()) throw new Error('A manager already exists.');
    const admin = store.bootstrapAdmin(name, { pin: await askPin(), source: 'cli' });
    console.log(`Manager created: ${admin.name}. Sign in to the app to add the authenticator and recovery code.`);
  } else {
    console.log(usage);
    process.exitCode = command ? 1 : 0;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  pipedLines?.close();
  store.close();
}
