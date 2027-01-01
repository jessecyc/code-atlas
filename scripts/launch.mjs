/**
 * One-step starter for people who do not use a terminal every day.
 *
 *   Windows:      double-click start-codeatlas.bat (it runs this file)
 *   macOS/Linux:  node scripts/launch.mjs
 *
 * It checks Node.js, installs the dependencies when needed, builds the web pages when needed, starts the
 * server, waits until it answers and opens the browser. Plain Node.js only: it has to run BEFORE anything
 * is installed. Technical server logs are hidden; warnings and errors are shown in plain words.
 *
 * Things that go wrong in real life and are handled here:
 * - started twice (also during the first install): only one starter per folder works, see claimFolder();
 * - the folder was moved or renamed (npm links the workspaces by absolute path on Windows), or an install
 *   was interrupted: the install stamp no longer matches, so the next start installs again;
 * - another program uses the port: the next free port is used.
 *
 * Settings (mostly for tests): CODEATLAS_NO_OPEN=1 does not open a browser.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import * as util from 'node:util'; // namespace import: parseEnv is missing in Node versions we still want to greet

export const MIN_NODE = [22, 13];
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_PORT = 4317;
const DEFAULT_HOST = '127.0.0.1';
/** what a finished install must contain; a stamp without them is not trusted */
const TSX = path.join('node_modules', 'tsx', 'dist', 'cli.mjs');
const VITE = path.join('node_modules', 'vite', 'bin', 'vite.js');
const SHARED = path.join('node_modules', '@codeatlas', 'shared', 'package.json');
const INSTALL_STAMP = path.join('node_modules', '.codeatlas-install');
const BUILD_STAMP = path.join('web', 'dist', '.codeatlas-build');

/**
 * @param {string} version e.g. "22.13.0". node:sqlite works without a flag from 22.13 and, in the 23 line,
 * from 23.4.
 */
export function nodeIsSupported(version) {
  const [major = 0, minor = 0] = version.replace(/^v/, '').split('.').map(Number);
  if (major === 23) return minor >= 4;
  return major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1]);
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** A setting as the server will see it: the environment wins over the .env file, which is read with the same parser. */
function readSetting(name, env, envFileText) {
  try {
    return env[name] || util.parseEnv((envFileText ?? '').replace(/^\uFEFF/, ''))[name];
  } catch {
    return env[name]; // an unreadable .env: the server reports it
  }
}

/** Port to try first. The starter then hands its choice to the server, so the two can never disagree. */
export function readPort(env, envFileText) {
  const port = Number(readSetting('CODEATLAS_PORT', env, envFileText) || DEFAULT_PORT);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_PORT;
}

/** Where CodeAtlas answers on this computer. A server that listens everywhere also answers on the usual address. */
export function readHost(env, envFileText) {
  const host = readSetting('CODEATLAS_HOST', env, envFileText)?.trim() || DEFAULT_HOST;
  return host === '0.0.0.0' || host === '::' ? DEFAULT_HOST : host;
}

const addressOf = (host, port) => `http://${host.includes(':') ? `[${host}]` : host}:${port}`;

/**
 * Turn one server output line into something worth showing, or null to hide it.
 * Request logs and other "info" lines are noise here; warnings and errors are not. Neither is the copy that the server
 * makes of the projects before it upgrades its database (`copy`, server/src/index.ts).
 */
export function friendlyLogLine(line) {
  const text = line.trim();
  if (!text || /ExperimentalWarning|--trace-warnings/.test(text)) return null;
  if (!text.startsWith('{')) return text;
  try {
    const entry = JSON.parse(text);
    if (typeof entry.copy === 'string') return `\n  This version keeps its data in a new way. A copy of your projects as they were is here:\n  ${entry.copy}`;
    if (typeof entry.level !== 'number' || entry.level < 40) return null;
    const label = entry.level >= 50 ? 'Problem' : 'Note';
    return `${label}: ${entry.msg ?? 'see the server log'}${entry.err?.message ? ` (${entry.err.message})` : ''}`;
  } catch {
    return text;
  }
}

/** Identifies this copy of CodeAtlas. The server reports the same value in /api/health (see server/src/config.ts). */
export function folderId(root) {
  let real = path.resolve(root);
  try {
    real = fs.realpathSync.native(real);
  } catch {
    /* keep the plain path */
  }
  return createHash('sha256').update(process.platform === 'win32' ? real.toLowerCase() : real).digest('hex').slice(0, 16);
}

// --- what still has to be done --------------------------------------------------------------------------

/** The folder is part of the stamp: after a move or rename npm's links point to the old place. */
export function installStamp(root) {
  const lock = createHash('sha256').update(fs.readFileSync(path.join(root, 'package-lock.json'))).digest('hex');
  return `${lock} ${folderId(root)}`;
}

/** Dependencies are missing, half-installed, belong to another version, or to another folder. */
export function needsInstall(root) {
  if (![TSX, VITE, SHARED].every((f) => fs.existsSync(path.join(root, f)))) return true;
  return readText(path.join(root, INSTALL_STAMP))?.trim() !== installStamp(root);
}

/** Content hash of everything the web pages are built from (file times lie after unpacking a ZIP). */
export function buildStamp(root) {
  const hash = createHash('sha256');
  const visit = (rel) => {
    const full = path.join(root, rel);
    let stat;
    try {
      stat = fs.statSync(full);
    } catch {
      return;
    }
    if (stat.isDirectory()) for (const name of fs.readdirSync(full).sort()) visit(`${rel}/${name}`);
    else hash.update(`${rel}\0`).update(fs.readFileSync(full)).update('\0');
  };
  for (const rel of ['web/src', 'web/public', 'web/index.html', 'web/vite.config.ts', 'shared/src', 'package-lock.json']) visit(rel);
  return hash.digest('hex');
}

/** The built web pages are missing or were built from other sources. */
export function needsBuild(root) {
  if (!fs.existsSync(path.join(root, 'web', 'dist', 'index.html'))) return true;
  return readText(path.join(root, BUILD_STAMP))?.trim() !== buildStamp(root);
}

// --- who is already running -------------------------------------------------------------------------------

/**
 * Who answers on this port?
 * 'free' nobody · 'ours' CodeAtlas from this folder · 'other-copy' CodeAtlas from another folder ·
 * 'busy' connected, but no answer in time (CodeAtlas does that while analysing a very large project) ·
 * 'other' a different program.
 */
export function probe(port, id, timeoutMs = 2000, host = DEFAULT_HOST) {
  return new Promise((resolve) => {
    let connected = false;
    const finish = (answer) => {
      clearTimeout(timer);
      resolve(answer);
      req.destroy();
    };
    const timer = setTimeout(() => finish(connected ? 'busy' : 'free'), timeoutMs);
    const req = http.get({ host, port, path: '/api/health', agent: false }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => {
        body += c;
        if (body.length > 100_000) finish('other');
      });
      res.on('error', () => finish('other'));
      res.on('end', () => {
        try {
          const health = JSON.parse(body);
          if (res.statusCode === 200 && typeof health?.analysisVersion === 'string') return finish(health.folderId === id ? 'ours' : 'other-copy');
        } catch {
          /* not CodeAtlas */
        }
        finish('other');
      });
    });
    req.on('socket', (socket) => socket.on('connect', () => (connected = true)));
    // refused: nobody is there. Anything else after connecting: some program that does not speak HTTP.
    req.on('error', () => finish(connected ? 'other' : 'free'));
  });
}

/** A port can look free and still be refused (Windows reserves ranges), so try to use it. */
function canListen(port, host) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen({ port, host }, () => s.close(() => resolve(true)));
  });
}

/** First usable port from `first` on, or what to tell the user instead. */
export async function choosePort(first, id, host = DEFAULT_HOST) {
  for (let port = first; port < Math.min(first + 20, 65536); port++) {
    const who = await probe(port, id, undefined, host);
    if (who === 'ours' || who === 'other-copy') return { port, who };
    if (who === 'busy' && port === first) return { port, who };
    if (who === 'free' && (await canListen(port, host))) return { port, who };
  }
  return { port: first, who: 'none-free' };
}

/**
 * Make sure only one starter works in this folder. The claim is a named pipe (Windows) or a socket file
 * (macOS/Linux): the operating system releases it when this process ends, however it ends, so a closed
 * window never leaves a stale lock behind. Whoever is refused can ask the owner how far it is.
 * @returns {Promise<{ owner: true, state: { phase: string, port: number }, release: () => void } | { owner: false, state: { phase: string, port: number } | null }>}
 */
export async function claimFolder(id) {
  const address = process.platform === 'win32' ? `\\\\.\\pipe\\codeatlas-${id}` : path.join(os.tmpdir(), `codeatlas-${id}.sock`);
  const state = { phase: 'starting', port: 0 };
  for (let attempt = 0; attempt < 3; attempt++) {
    const server = net.createServer((socket) => {
      socket.on('error', () => undefined);
      socket.end(JSON.stringify(state));
    });
    const won = await new Promise((resolve) => {
      server.once('error', () => resolve(false));
      server.listen(address, () => resolve(true));
    });
    if (won) {
      server.on('error', () => undefined);
      server.unref();
      return { owner: true, state, release: () => server.close() };
    }
    const answer = await new Promise((resolve) => {
      let text = '';
      const socket = net.connect(address);
      const timer = setTimeout(() => (resolve({ alive: true, text }), socket.destroy()), 1500);
      socket.on('data', (c) => (text += c));
      socket.on('end', () => (clearTimeout(timer), resolve({ alive: true, text })));
      socket.on('error', () => (clearTimeout(timer), resolve({ alive: false, text })));
    });
    if (answer.alive) {
      try {
        return { owner: false, state: JSON.parse(answer.text) };
      } catch {
        return { owner: false, state: null };
      }
    }
    // nobody behind it: a socket file left by a crash, or the owner ended a moment ago
    if (process.platform !== 'win32') fs.rmSync(address, { force: true });
    await new Promise((r) => setTimeout(r, 100));
  }
  return { owner: true, state, release: () => undefined }; // the claim is a courtesy: never block on it
}

// --- doing it ---------------------------------------------------------------------------------------------

const say = (text = '') => console.log(text);

/** Run a command quietly, showing dots; keeps the end of its output for the error message. */
function runQuietly(command, args, options) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
    let output = '';
    const keep = (chunk) => {
      output = (output + chunk).slice(-4000);
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const dots = setInterval(() => process.stdout.write('.'), 2000);
    // Ctrl+C reaches the command too, and it needs a moment to stop. Stay until then: the folder stays claimed,
    // so a quick new start cannot run a second install next to the first one.
    const hold = () => undefined;
    process.on('SIGINT', hold);
    const done = (ok) => {
      process.off('SIGINT', hold);
      clearInterval(dots);
      resolve({ ok, output: output.trim() });
    };
    child.on('error', (e) => {
      keep(e.message);
      done(false);
    });
    child.on('close', (code) => done(code === 0));
  });
}

/** npm is a .cmd file on Windows, which needs a shell. Fixed command strings only, no user input. */
const npm = (args) => runQuietly(`npm ${args}`, [], { cwd: ROOT, shell: true });

function openBrowser(url) {
  if (process.env.CODEATLAS_NO_OPEN) return;
  const [cmd, args] =
    process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
  child.on('error', () => undefined); // no browser found: the address is printed anyway
  child.unref();
}

const forget = (stamp) => fs.rmSync(path.join(ROOT, stamp), { force: true });

function sayWhatNext() {
  say('\nClose this window and start CodeAtlas once more. It will set itself up again, which takes a few');
  say('minutes. Your projects are kept.');
  say('If it still does not work, take a picture of this window and ask for help. The README says where,');
  say('under "Help, it didn\'t work".');
}

/** The database is newer, damaged, or may not be written to (server/src/db/database.ts). Setting up again changes nothing there. */
const DATA_PROBLEM = /failed to start: .*(database|readonly|SQLITE|unable to open|EACCES|EPERM|EROFS|ENOSPC|disk (is )?full)/i;

function sayAboutData() {
  say('\nThe problem is the file in which CodeAtlas keeps your projects, not CodeAtlas itself. Nothing was deleted.');
  say('  - If it says that the database is newer: use the newer CodeAtlas that you had before.');
  say('  - If it says that it cannot be written or opened: make room on the disk, or let your account write to the folder.');
  say('  - If it says that it is damaged or not a database: move the folder "data" somewhere else and start again.');
  say('    CodeAtlas then begins empty, and you can add your projects again.');
  say('The README says how to get help, under "Help, it didn\'t work".');
}

async function install() {
  say('\nStep 1 of 3: downloading the parts CodeAtlas needs.');
  say('This happens the first time, and again after an update or a move. It can take a few minutes.');
  say('Dots mean it is working.');
  say('If the dots stop, click this window and press the Esc key.');
  if (!(await npm('--version')).ok) {
    say('\nNode.js is installed, but its helper program "npm" is missing.');
    say('Install Node.js again from https://nodejs.org, then start CodeAtlas again.');
    return false;
  }
  forget(INSTALL_STAMP);
  // --include=dev: the build tools are needed even when NODE_ENV=production is set on this computer
  const result = await npm('ci --include=dev --no-audit --no-fund');
  process.title = 'CodeAtlas'; // npm leaves its own name on the window
  say();
  if (result.ok) {
    fs.writeFileSync(path.join(ROOT, INSTALL_STAMP), installStamp(ROOT));
    if (!needsInstall(ROOT)) return true;
    forget(INSTALL_STAMP);
  }
  say(`\n${result.output}\n`);
  say('The download did not finish.');
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNRESET|EAI_AGAIN|ERR_SOCKET_TIMEOUT|network/i.test(result.output)) {
    say('CodeAtlas could not reach the internet. Check your connection and start CodeAtlas again.');
    say('On a work or school computer the network may be blocking it.');
  } else if (/ENOSPC/.test(result.output)) {
    say('This computer has run out of disk space. Free up about 500 MB and start CodeAtlas again.');
  } else {
    sayWhatNext();
  }
  return false;
}

async function build() {
  say('\nStep 2 of 3: preparing the pages. This takes a few seconds.');
  const stamp = buildStamp(ROOT);
  // Vite is started directly: npm's .cmd wrapper fails in folders whose name contains "&" or "^"
  const result = await runQuietly(process.execPath, [path.join(ROOT, VITE), 'build'], { cwd: path.join(ROOT, 'web') });
  say();
  if (result.ok) {
    fs.writeFileSync(path.join(ROOT, BUILD_STAMP), stamp);
    return true;
  }
  say(`\n${result.output}\n`);
  say('Preparing the pages failed.');
  forget(INSTALL_STAMP); // usually a damaged install: repair it on the next start
  sayWhatNext();
  return false;
}

async function main() {
  say('\n  CodeAtlas\n  ---------');

  if (!nodeIsSupported(process.versions.node)) {
    say(`\nYour Node.js is too old (you have ${process.versions.node}, CodeAtlas needs ${MIN_NODE.join('.')} or newer).`);
    say('Get the current one from https://nodejs.org, install it, and start CodeAtlas again.');
    return 1;
  }
  const badSign = /[#?]/.exec(ROOT)?.[0];
  if (badSign) {
    say(`\nThe place where you put CodeAtlas has a "${badSign}" in its name, and CodeAtlas cannot work there:`);
    say(`  ${ROOT}`);
    say('Rename that folder, or move CodeAtlas somewhere else, and start it again.');
    return 1;
  }

  const id = folderId(ROOT);
  const claim = await claimFolder(id);
  if (!claim.owner) {
    if (claim.state?.phase === 'ready') {
      const url = addressOf(claim.state.host ?? DEFAULT_HOST, claim.state.port);
      say(`\nCodeAtlas is already running. Opening ${url}`);
      openBrowser(url);
      return 0;
    }
    say('\nCodeAtlas is already starting in another window. Let that one finish; you can close this one.');
    say('If the other window seems stuck, click it and press the Esc key.');
    say('If you have just closed it, wait ten seconds and start CodeAtlas again.');
    return 1;
  }

  const envFile = readText(path.join(ROOT, '.env'));
  const host = readHost(process.env, envFile);
  const wanted = readPort(process.env, envFile);
  const { port, who } = await choosePort(wanted, id, host);
  const url = addressOf(host, port);
  if (who === 'ours') {
    say(`\nCodeAtlas is already running. Opening ${url}`);
    openBrowser(url);
    return 0;
  }
  if (who === 'other-copy') {
    say('\nA CodeAtlas from another folder is still open. Close its window first, then start this one again.');
    return 1;
  }
  if (who === 'busy') {
    say('\nSomething is using CodeAtlas\'s address but is not answering.');
    say('If CodeAtlas is open in another window, it is probably busy with a large project: give it a few minutes.');
    say('If not, restart your computer and start CodeAtlas again.');
    return 1;
  }
  if (who === 'none-free') {
    say('\nOther programs are using all the addresses CodeAtlas tried. Restart your computer and start CodeAtlas again.');
    return 1;
  }

  if (needsInstall(ROOT) && !(await install())) return 1;
  if (needsBuild(ROOT) && !(await build())) return 1;

  say('\nStep 3 of 3: starting CodeAtlas...');
  const server = spawn(process.execPath, [path.join(ROOT, TSX), 'src/index.ts'], {
    cwd: path.join(ROOT, 'server'),
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, CODEATLAS_PORT: String(port) },
  });
  let code = null;
  const exited = new Promise((resolve) => {
    server.on('error', () => resolve(1));
    server.on('close', (c) => resolve(c ?? 0));
  }).then((c) => (code = c));
  let stopping = false;
  // SIGHUP: the window was closed, and nothing can be written to it any more. Stay until the server has put everything away.
  process.stdout.on('error', () => undefined);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
      stopping = true;
      // Windows tells every program of the window itself; passing it on would end the server at once, in the middle of its work
      if (process.platform !== 'win32') server.kill(signal);
    });
  }
  let damaged = false;
  let aboutData = false;
  for (const stream of [server.stdout, server.stderr]) {
    readline.createInterface({ input: stream }).on('line', (line) => {
      if (/ERR_MODULE_NOT_FOUND|Cannot find (module|package)/.test(line)) damaged = true;
      if (DATA_PROBLEM.test(line)) aboutData = true;
      const shown = friendlyLogLine(line);
      if (shown) say(shown);
    });
  }

  let ready = false;
  const deadline = Date.now() + 60_000;
  while (!ready && code === null && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 300));
    ready = (await probe(port, id, undefined, host)) === 'ours' && code === null;
  }

  if (ready) {
    claim.state.phase = 'ready';
    claim.state.port = port;
    claim.state.host = host;
    say('\n  CodeAtlas is ready.');
    if (port !== wanted) say('  (Another program is using its usual address, so this time it has a different one.)');
    say(`  It should open in your browser. If not, type this address there:  ${url}`);
    say('\n  Keep this window open while you use CodeAtlas. Close it when you are done.\n');
    openBrowser(url);
  } else if (code === null) {
    claim.state.phase = 'ready';
    claim.state.port = port;
    claim.state.host = host;
    say(`\nCodeAtlas is taking unusually long to start. Try opening ${url} in your browser in a minute.`);
  }

  await exited;
  if (stopping) {
    say('\nCodeAtlas has stopped.');
    return 0;
  }
  say(ready ? '\nCodeAtlas stopped unexpectedly.' : '\nCodeAtlas could not start.');
  if (damaged) forget(INSTALL_STAMP);
  if (aboutData && !ready) sayAboutData();
  else if (damaged || !ready) sayWhatNext();
  else say('Start it again. Your projects are kept.');
  return code || 1;
}

function isMain() {
  if (!process.argv[1]) return false;
  const real = (p) => {
    try {
      return fs.realpathSync.native(path.resolve(p)); // the folder may be reached through a link
    } catch {
      return path.resolve(p);
    }
  };
  const [a, b] = [real(process.argv[1]), real(fileURLToPath(import.meta.url))];
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

if (isMain()) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      say(`\nSomething went wrong: ${e instanceof Error ? e.message : String(e)}`);
      process.exitCode = 1;
    },
  );
}
