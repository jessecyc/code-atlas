/**
 * scan-secrets — checks every file that would be committed for secrets, using CodeAtlas's own
 * redaction engine (server/src/analysis/inventory) so the repository is held to the same rules the
 * app applies to the code it analyzes.
 *
 *   npm run scan:secrets                      scan the repository (exit 1 when something is found)
 *   npm run scan:secrets -- --json            machine-readable report
 *   npm run scan:secrets -- --allow "docs/**" add an allow-list pattern (gitignore syntax, repeatable)
 *   npm run scan:secrets -- --root <dir>      scan another folder
 *   npm run scan:secrets -- --no-git          walk the folder (honouring .gitignore) even inside a git repo
 *   npm run scan:secrets -- --no-default-allow  also report the intentional fake secrets in fixtures/adversarial
 *
 * File list: `git ls-files --cached --others --exclude-standard` inside a git work tree (tracked files plus
 * untracked files that are not ignored = what `git add -A` would commit); otherwise a directory walk that
 * honours .gitignore files at every depth. node_modules/ and .git/ are always skipped, binaries are skipped.
 *
 * Reported (path:line and the secret TYPE only — the value is NEVER printed):
 *   - every value the redaction engine would replace (API keys, tokens, private keys, passwords in
 *     connection strings, `password = "..."`-style assignments, ...);
 *   - secret-bearing files by name (.env files except templates, *.pem / *.key / id_rsa, credentials.json, ...)
 *     and credential config with literal auth entries (.npmrc, .pypirc, ...);
 *   - the CodeAtlas data directory (data/) and database files, which can hold your API key and GitHub token;
 *   - personal tool settings (.claude/settings.local.json).
 *
 * Allow-list (paths that are not reported):
 *   - built in: fixtures/adversarial/** (FAKE secrets that test the redaction engine; kept locally, not published);
 *   - optional file `.scan-secrets-allow` at the scanned root (gitignore syntax, one pattern per line);
 *   - `--allow <pattern>` on the command line;
 *   - a line containing the marker `scan-secrets:allow` (use sparingly, for documented fake examples only).
 *
 * Detection is best-effort (pattern based): a clean result is not a guarantee. GitHub secret scanning and
 * push protection are the second layer.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { redactSecrets } from '../server/src/analysis/inventory.js';
import { pathParts } from '../server/src/analysis/inventory/classify.js';
import { createIgnoreMatcher } from '../server/src/analysis/inventory/ignore.js';
import { containsAuthEntries, containsPrivateKeyBlock, secretFileRule } from '../server/src/analysis/inventory/secret-files.js';
import { decodeText, hasUtf16Bom, looksBinary } from '../server/src/analysis/inventory/text.js';

/** Paths that hold intentional, clearly fake secrets (test data for the redaction engine). */
export const DEFAULT_ALLOW: readonly string[] = ['fixtures/adversarial/**'];
/** Optional allow-list file at the scanned root (gitignore syntax). */
export const ALLOW_FILE = '.scan-secrets-allow';
/** Inline marker that suppresses findings on its line. */
export const PRAGMA = 'scan-secrets:allow';
/** Text files larger than this are not scanned (reported as skipped). */
export const MAX_SCAN_BYTES = 8 * 1024 * 1024;
/** Directories never scanned. */
const ALWAYS_SKIP_DIRS: ReadonlySet<string> = new Set(['.git', 'node_modules']);

export interface Finding {
  /** repository-relative POSIX path */
  path: string;
  /** 1-based line, or null for whole-file findings */
  line: number | null;
  /** secret type (e.g. "github-token", "env-file") — never the value */
  type: string;
  /** short guidance (never contains file content) */
  hint?: string;
}

export interface ScanReport {
  root: string;
  /** where the file list came from */
  source: 'git' | 'walk';
  scanned: number;
  skipped: { binary: number; tooLarge: number; notUtf8: number; allowListed: number };
  /** files that were too large to scan (listed so a human can check them) */
  tooLargeFiles: string[];
  allow: string[];
  findings: Finding[];
}

export interface ScanOptions {
  root: string;
  /** extra allow-list patterns (gitignore syntax) */
  allow?: string[];
  /** include DEFAULT_ALLOW (default true) */
  defaultAllow?: boolean;
  /** use `git ls-files` when the root is inside a git work tree (default true) */
  useGit?: boolean;
}

// ---------------------------------------------------------------------------
// File list
// ---------------------------------------------------------------------------

const toPosix = (p: string) => p.split(path.sep).join('/');
const inSkippedDir = (rel: string) => rel.split('/').some((seg) => ALWAYS_SKIP_DIRS.has(seg));

/** Files `git add -A` would commit (tracked + untracked-not-ignored), or null when not in a git work tree. */
export function gitFileList(root: string): string[] | null {
  try {
    const inside = execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    }).trim();
    if (inside !== 'true') return null;
    const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 256 * 1024 * 1024,
      windowsHide: true,
    });
    const files = out.toString('utf8').split('\0').filter(Boolean);
    return [...new Set(files)].filter((f) => !inSkippedDir(f)).sort();
  } catch {
    return null;
  }
}

/** Directory walk honouring .gitignore files at every depth (used outside a git work tree). */
export function walkFileList(root: string): string[] {
  const matcher = createIgnoreMatcher([]);
  const out: string[] = [];
  const visit = (relDir: string) => {
    const absDir = relDir ? path.join(root, ...relDir.split('/')) : root;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some((e) => e.isFile() && e.name === '.gitignore')) {
      try {
        const rel = relDir ? `${relDir}/.gitignore` : '.gitignore';
        matcher.addIgnoreFile(rel, fs.readFileSync(path.join(absDir, '.gitignore'), 'utf8'));
      } catch {
        // unreadable .gitignore: scan everything below (safer than skipping)
      }
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const rel = relDir ? `${relDir}/${e.name}` : e.name;
      if (e.isSymbolicLink()) continue; // never followed
      if (e.isDirectory()) {
        if (ALWAYS_SKIP_DIRS.has(e.name) || matcher.matchDir(rel)) continue;
        visit(rel);
      } else if (e.isFile() && !matcher.match(rel)) {
        out.push(rel);
      }
    }
  };
  visit('');
  return out.sort();
}

// ---------------------------------------------------------------------------
// Path rules
// ---------------------------------------------------------------------------

const PRIVATE_KEY_EXT: ReadonlySet<string> = new Set(['pem', 'key', 'p12', 'pfx', 'p8', 'ppk', 'jks', 'keystore']);

/** Findings that follow from the path alone (secret-bearing names, local data, personal settings). */
export function pathFindings(rel: string): Finding[] {
  const parts = pathParts(rel);
  const findings: Finding[] = [];
  if (rel === 'data' || rel.startsWith('data/')) {
    findings.push({
      path: rel,
      line: null,
      type: 'local-data-directory',
      hint: 'CodeAtlas local data (database with stored keys/tokens, uploads) must never be committed',
    });
  } else if (/^codeatlas\.db(-|$)/.test(parts.lower)) {
    findings.push({ path: rel, line: null, type: 'codeatlas-database', hint: 'the CodeAtlas database can hold your API key and GitHub token' });
  }
  if (rel === '.claude/settings.local.json') {
    findings.push({ path: rel, line: null, type: 'local-settings-file', hint: 'personal tool settings; keep it out of git' });
  }
  if (secretFileRule(parts) === 'exclude') {
    const n = parts.lower;
    const isEnv = n === '.env' || n === '.envrc' || n.startsWith('.env.') || n.endsWith('.env');
    const isKey = PRIVATE_KEY_EXT.has(parts.ext) || /^id_(rsa|dsa|ecdsa|ed25519)(\.|$)/.test(n);
    findings.push(
      isEnv
        ? { path: rel, line: null, type: 'env-file', hint: 'environment files hold real credentials; commit only .env.example' }
        : isKey
          ? { path: rel, line: null, type: 'private-key-file', hint: 'private keys must never be committed' }
          : { path: rel, line: null, type: 'secret-file', hint: 'credential file by name; keep it out of git' },
    );
  }
  return findings;
}

// ---------------------------------------------------------------------------
// Content rules
// ---------------------------------------------------------------------------

const PLACEHOLDER_RE = /\[REDACTED:([a-z0-9-]+)\]/g;

function placeholderCounts(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const m of text.matchAll(PLACEHOLDER_RE)) counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
  return counts;
}

/** Secret types the redaction added to `after` compared with `before`. */
function addedTypes(before: string, after: string): string[] {
  const b = placeholderCounts(before);
  const types: string[] = [];
  for (const [type, n] of placeholderCounts(after)) if (n > (b.get(type) ?? 0)) types.push(type);
  return types.sort();
}

/**
 * Findings inside a text file: every value CodeAtlas's redaction engine would replace (reported by line and
 * type, never by value), plus private-key blocks and literal credentials in auth config files.
 */
export function scanText(rel: string, text: string): Finding[] {
  const findings: Finding[] = [];
  const original = text.split('\n');
  const redacted = redactSecrets(text, rel).text;
  if (redacted !== text) {
    const after = redacted.split('\n');
    if (after.length === original.length) {
      for (let i = 0; i < original.length; i++) {
        if (original[i] === after[i] || original[i].includes(PRAGMA)) continue;
        for (const type of addedTypes(original[i], after[i])) findings.push({ path: rel, line: i + 1, type });
      }
    } else {
      // the engine preserves line counts; this branch only guards against a future change
      for (const type of addedTypes(text, redacted)) findings.push({ path: rel, line: null, type });
    }
  }
  if (!findings.some((f) => f.type === 'private-key') && containsPrivateKeyBlock(text)) {
    const idx = original.findIndex((l) => /-----BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(l));
    if (idx < 0 || !original[idx].includes(PRAGMA)) findings.push({ path: rel, line: idx >= 0 ? idx + 1 : null, type: 'private-key' });
  }
  if (secretFileRule(pathParts(rel)) === 'check-auth' && containsAuthEntries(text)) {
    findings.push({ path: rel, line: null, type: 'credential-config', hint: 'literal auth entry; reference an environment variable instead' });
  }
  return findings;
}

// ---------------------------------------------------------------------------
// Scan
// ---------------------------------------------------------------------------

function readAllowFile(root: string): string[] {
  try {
    return fs
      .readFileSync(path.join(root, ALLOW_FILE), 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
  } catch {
    return [];
  }
}

export function scanRepository(opts: ScanOptions): ScanReport {
  const root = path.resolve(opts.root);
  const allow = [...(opts.defaultAllow === false ? [] : DEFAULT_ALLOW), ...readAllowFile(root), ...(opts.allow ?? [])];
  const allowMatcher = createIgnoreMatcher(allow);
  const isAllowed = (rel: string) => allow.length > 0 && allowMatcher.match(rel) !== null;

  const gitList = opts.useGit === false ? null : gitFileList(root);
  const files = gitList ?? walkFileList(root);
  const report: ScanReport = {
    root,
    source: gitList ? 'git' : 'walk',
    scanned: 0,
    skipped: { binary: 0, tooLarge: 0, notUtf8: 0, allowListed: 0 },
    tooLargeFiles: [],
    allow,
    findings: [],
  };
  let dataFiles = 0;

  for (const rel of files) {
    if (isAllowed(rel)) {
      report.skipped.allowListed++;
      continue;
    }
    const abs = path.join(root, ...rel.split('/'));
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(abs);
    } catch {
      continue; // listed by git but deleted from the working tree
    }
    if (!stat.isFile()) continue; // symlinks and submodules are not read

    for (const f of pathFindings(rel)) {
      if (f.type === 'local-data-directory') dataFiles++;
      else report.findings.push(f);
    }
    if (rel === 'data' || rel.startsWith('data/')) continue; // reported once below; content not read

    if (stat.size > MAX_SCAN_BYTES) {
      report.skipped.tooLarge++;
      report.tooLargeFiles.push(rel);
      continue;
    }
    let content: Buffer;
    try {
      content = fs.readFileSync(abs);
    } catch {
      continue;
    }
    if (!hasUtf16Bom(content) && looksBinary(content)) {
      report.skipped.binary++;
      continue;
    }
    const text = decodeText(content);
    if (text === null) {
      report.skipped.notUtf8++;
      continue;
    }
    report.scanned++;
    report.findings.push(...scanText(rel, text));
  }

  if (dataFiles > 0) {
    report.findings.unshift({
      path: 'data/',
      line: null,
      type: 'local-data-directory',
      hint: `${dataFiles} file(s) of CodeAtlas local data (database with stored keys/tokens, uploads) would be committed; keep /data/ in .gitignore`,
    });
  }
  report.findings.sort((a, b) => (a.path === b.path ? (a.line ?? 0) - (b.line ?? 0) : a.path < b.path ? -1 : 1));
  return report;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export function formatReport(report: ScanReport): string {
  const lines: string[] = [];
  const s = report.skipped;
  lines.push(
    `scan-secrets: scanned ${report.scanned} text file(s) from ${report.source === 'git' ? '`git ls-files`' : 'a .gitignore-aware folder walk'} ` +
      `(skipped: ${s.binary} binary, ${s.tooLarge} too large, ${s.notUtf8} not UTF-8, ${s.allowListed} allow-listed).`,
  );
  lines.push(`Allow-list: ${report.allow.length ? report.allow.join(', ') : '(none)'}`);
  for (const f of report.tooLargeFiles) lines.push(`NOTE: not scanned (larger than ${MAX_SCAN_BYTES} bytes): ${f}`);
  if (report.findings.length === 0) {
    lines.push('OK: no secrets found. (Best-effort pattern matching; review what you commit.)');
    return lines.join('\n');
  }
  lines.push(`FAIL: ${report.findings.length} potential secret(s) found. Values are never printed.`);
  for (const f of report.findings) {
    const where = f.line === null ? f.path : `${f.path}:${f.line}`;
    lines.push(`  ${where}  ${f.type}${f.hint ? `  (${f.hint})` : ''}`);
  }
  lines.push(
    '',
    'How to fix:',
    '  - Real secret: remove it, ROTATE it (it may already be exposed), and load it from an environment variable or Settings.',
    '  - Local file (.env, data/, keys): make sure .gitignore covers it, then `git rm --cached <path>` if it was added.',
    `  - Intentional FAKE test value: build it at runtime in the test, keep it under an allow-listed fixture path, or add`,
    `    the marker "${PRAGMA}" on that line (fake, documented examples only).`,
  );
  return lines.join('\n');
}

interface Io {
  out: (line: string) => void;
  err: (line: string) => void;
}

const USAGE = `Usage: tsx scripts/scan-secrets.ts [--root <dir>] [--allow <pattern>]... [--no-default-allow] [--no-git] [--json]`;

/** Returns the process exit code: 0 clean, 1 findings, 2 usage error. */
export function main(argv: string[], io: Io = { out: (l) => console.log(l), err: (l) => console.error(l) }): number {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const opts: ScanOptions = { root: path.resolve(scriptDir, '..'), allow: [] };
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') json = true;
    else if (arg === '--no-git') opts.useGit = false;
    else if (arg === '--no-default-allow') opts.defaultAllow = false;
    else if (arg === '--root' || arg === '--allow') {
      const value = argv[++i];
      if (!value) {
        io.err(`${arg} needs a value.\n${USAGE}`);
        return 2;
      }
      if (arg === '--root') opts.root = path.resolve(value);
      else opts.allow!.push(value);
    } else if (arg === '--help' || arg === '-h') {
      io.out(USAGE);
      return 0;
    } else {
      io.err(`Unknown argument: ${arg}\n${USAGE}`);
      return 2;
    }
  }
  if (!fs.existsSync(opts.root) || !fs.statSync(opts.root).isDirectory()) {
    io.err(`Not a folder: ${opts.root}`);
    return 2;
  }
  const report = scanRepository(opts);
  io.out(json ? JSON.stringify({ ...report, root: toPosix(path.relative(process.cwd(), report.root)) || '.' }, null, 2) : formatReport(report));
  return report.findings.length > 0 ? 1 : 0;
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  const self = path.resolve(fileURLToPath(import.meta.url));
  const target = path.resolve(entry);
  return process.platform === 'win32' ? self.toLowerCase() === target.toLowerCase() : self === target;
}

if (isDirectRun()) {
  process.exitCode = main(process.argv.slice(2));
}
