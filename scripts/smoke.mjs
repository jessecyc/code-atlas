/**
 * npm run smoke: starts CodeAtlas with an empty data folder, reads the practice projects, asks for their pages and stops it.
 *
 * CI runs it with the oldest Node.js that is promised and with the current one: types and a build do not show whether a
 * project can be read there. It needs no network and leaves nothing behind.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TIME_LIMIT_MS = 60_000;

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen({ port: 0, host: '127.0.0.1' }, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

async function until(what, ask) {
  const end = Date.now() + TIME_LIMIT_MS;
  while (Date.now() < end) {
    const answer = await ask();
    if (answer) return answer;
    await pause(200);
  }
  throw new Error(`${what} took longer than ${TIME_LIMIT_MS / 1000} seconds`);
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codeatlas-smoke-'));
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'src/index.ts'], {
  cwd: path.join(ROOT, 'server'),
  env: { ...process.env, CODEATLAS_PORT: String(port), CODEATLAS_HOST: '127.0.0.1', CODEATLAS_DATA_DIR: dataDir, LOG_LEVEL: 'warn' },
  stdio: 'inherit',
});
const exited = new Promise((resolve) => server.once('exit', (code) => resolve(code)));

async function json(url, init) {
  const res = await fetch(base + url, init);
  const body = await res.json();
  if (!res.ok) throw new Error(`${url} answered ${res.status}: ${body?.error?.message}`);
  return body;
}

let problem = null;
try {
  await until('Starting', async () => {
    if (server.exitCode !== null) throw new Error('CodeAtlas did not start');
    return json('/api/health').catch(() => null);
  });
  const { demos } = await json('/api/demos');
  if (!demos.length) throw new Error('there are no practice projects');
  for (const demo of demos) {
    const send = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'demo', demoId: demo.id }) };
    const { project, job } = await json('/api/projects/import', send);
    const done = await until(`Reading ${demo.id}`, async () => {
      const now = await json(`/api/projects/${project.id}/jobs/${job.id}`);
      return now.finishedAt ? now : null;
    });
    if (done.status !== 'ready') throw new Error(`${demo.id} ended as "${done.status}": ${done.message}`);
    const { features, files } = await json(`/api/projects/${project.id}/revisions/active/blueprint`);
    if (!features.length || !files.length) throw new Error(`${demo.id} was read, but its pages are empty`);
    console.log(`${demo.id}: ${files.length} files, ${features.length} features`);
  }
} catch (err) {
  problem = err;
}
server.kill();
const code = await Promise.race([exited, pause(10_000).then(() => 'still running')]);
if (code === 'still running') server.kill('SIGKILL');
// Windows ends the process at once and reports no code of its own
if (!problem && process.platform !== 'win32' && code !== 0) problem = new Error(`CodeAtlas did not stop properly (${code})`);
fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
if (problem) {
  console.error(`\nNode ${process.version}: ${problem.message}`);
  process.exit(1);
}
console.log(`Node ${process.version}: CodeAtlas starts, reads projects, shows them and stops.`);
