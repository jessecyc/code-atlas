/**
 * Deployment / CI configuration: Dockerfile, docker compose, GitHub Actions.
 * Each produces a ManifestInfo (images / actions as dependencies, commands as
 * scripts) and a ParsedFile whose `extra` holds the structured facts the
 * architecture builder turns into deployment facts.
 *
 * Environment variable VALUES are never copied: only keys are recorded.
 */
import type { ManifestInfo, ParsedFile, ParsedJob } from '@codeatlas/shared';
import { LineCounter, parseDocument, isAlias, isMap, isSeq, isScalar, isPair, type Document, type Node as YamlNode, type Pair, type YAMLMap } from 'yaml';
import { PARSER, basename, collapse, dirname, emptyParsed, joinPath } from './common.js';
import { probeJsFile, resolvePythonModule, type ResolverContext } from './resolve.js';

export type InfraKind = 'dockerfile' | 'compose' | 'github-actions';

export function infraKind(path: string): InfraKind | null {
  const b = basename(path);
  if (/^(Dockerfile|Containerfile)(\..+)?$/i.test(b) || /\.dockerfile$/i.test(b)) return 'dockerfile';
  if (/^(docker-)?compose([.-][\w-]+)?\.ya?ml$/i.test(b)) return 'compose';
  if (/(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/i.test(path)) return 'github-actions';
  return null;
}

export interface InfraResult {
  manifest: ManifestInfo;
  parsed: ParsedFile;
}

function emptyManifest(path: string, ecosystem: ManifestInfo['ecosystem']): ManifestInfo {
  return { path, ecosystem, name: null, description: null, dependencies: [], scripts: [], entryFiles: [], workspaces: [] };
}

function splitImage(ref: string): { name: string; tag: string | null } {
  const at = ref.indexOf('@');
  if (at > 0) return { name: ref.slice(0, at), tag: ref.slice(at + 1) };
  const lastSlash = ref.lastIndexOf('/');
  const colon = ref.lastIndexOf(':');
  if (colon > lastSlash) return { name: ref.slice(0, colon), tag: ref.slice(colon + 1) };
  return { name: ref, tag: null };
}

/** Files referenced by a container command (node server.js, python -m app.main, uvicorn app.main:app). */
function commandEntries(cmd: string, ctx: ResolverContext, dir: string, workdirs: string[]): string[] {
  const out = new Set<string>();
  const tokens = cmd.replace(/[[\]",]/g, ' ').split(/\s+/).filter(Boolean);
  const bases = [dir, '', ...workdirs.map((w) => w.replace(/^\/(app|usr\/src\/app|srv|code|workspace|opt\/app)\/?/, '').replace(/^\//, ''))];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (/\.(m|c)?[jt]sx?$|\.py$/.test(t)) {
      for (const b of bases) {
        const p = joinPath(b, t);
        const hit = p && (ctx.paths.has(p) ? p : probeJsFile(ctx, p));
        if (hit) {
          out.add(hit);
          break;
        }
      }
    } else if (/^[\w.]+:[\w]+$/.test(t) && /uvicorn|gunicorn|hypercorn|daphne/.test(tokens.slice(0, i).join(' '))) {
      const r = resolvePythonModule(ctx, joinPath(dir, 'x.py') ?? 'x.py', t.split(':')[0], 0);
      if (r.resolvedPath) out.add(r.resolvedPath);
    } else if (t === '-m' && tokens[i + 1]) {
      const r = resolvePythonModule(ctx, joinPath(dir, 'x.py') ?? 'x.py', tokens[i + 1], 0);
      if (r.resolvedPath) out.add(r.resolvedPath);
    }
  }
  return [...out];
}

// ---------------------------------------------------------------------------
// Dockerfile
// ---------------------------------------------------------------------------

export function parseDockerfile(path: string, text: string, ctx: ResolverContext): InfraResult {
  const m = emptyManifest(path, 'docker');
  const pf = emptyParsed(path, 'dockerfile', PARSER.dockerfile);
  const raw = text.split(/\r?\n/);
  // join continuation lines, remembering the first line number
  const instrs: { line: number; text: string }[] = [];
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i].trim();
    if (!t || t.startsWith('#')) continue;
    let full = t;
    const start = i + 1;
    while (full.endsWith('\\') && i + 1 < raw.length) {
      full = `${full.slice(0, -1).trimEnd()} ${raw[++i].trim()}`;
    }
    instrs.push({ line: start, text: full });
  }
  const stages: { image: string; tag: string | null; alias: string | null; line: number }[] = [];
  const expose: { port: string; line: number }[] = [];
  const envKeys: { name: string; line: number }[] = [];
  const args: { name: string; line: number }[] = [];
  const runs: { command: string; line: number }[] = [];
  const copies: { text: string; line: number }[] = [];
  const workdirs: string[] = [];
  let cmd: { text: string; line: number } | null = null;
  let entrypoint: { text: string; line: number } | null = null;
  let healthcheck: { text: string; line: number } | null = null;
  let user: string | null = null;
  const aliases = new Set<string>();
  for (const ins of instrs) {
    const mm = /^(\w+)\s+([\s\S]*)$/.exec(ins.text);
    if (!mm) continue;
    const op = mm[1].toUpperCase();
    const rest = mm[2].trim();
    switch (op) {
      case 'FROM': {
        const parts = rest.replace(/--platform=\S+\s*/, '').split(/\s+/);
        const ref = parts[0];
        const alias = /^as$/i.test(parts[1] ?? '') ? parts[2] ?? null : null;
        const { name, tag } = splitImage(ref);
        stages.push({ image: name, tag, alias, line: ins.line });
        if (!aliases.has(ref) && ref.toLowerCase() !== 'scratch') {
          m.dependencies.push({ name, versionSpec: tag, scope: 'runtime', manifestPath: path, line: ins.line, ecosystem: 'other' });
        }
        if (alias) aliases.add(alias);
        break;
      }
      case 'EXPOSE':
        for (const p of rest.split(/\s+/)) expose.push({ port: p, line: ins.line });
        break;
      case 'ENV': {
        // ENV KEY=value KEY2=value  |  ENV KEY value   -> keys only
        if (/^[\w.-]+\s*=/.test(rest)) for (const k of rest.matchAll(/([\w.-]+)\s*=/g)) envKeys.push({ name: k[1], line: ins.line });
        else {
          const k = /^([\w.-]+)/.exec(rest);
          if (k) envKeys.push({ name: k[1], line: ins.line });
        }
        break;
      }
      case 'ARG': {
        const k = /^([\w.-]+)/.exec(rest);
        if (k) args.push({ name: k[1], line: ins.line });
        break;
      }
      case 'RUN':
        runs.push({ command: collapse(rest, 200), line: ins.line });
        break;
      case 'COPY':
      case 'ADD':
        copies.push({ text: collapse(`${op} ${rest}`, 160), line: ins.line });
        break;
      case 'WORKDIR':
        workdirs.push(rest);
        break;
      case 'CMD':
        cmd = { text: collapse(rest, 200), line: ins.line };
        break;
      case 'ENTRYPOINT':
        entrypoint = { text: collapse(rest, 200), line: ins.line };
        break;
      case 'HEALTHCHECK':
        healthcheck = { text: collapse(rest, 160), line: ins.line };
        break;
      case 'USER':
        user = rest;
        break;
    }
  }
  // non-final stages are build-time images
  if (stages.length > 1) {
    const finalLine = stages[stages.length - 1].line;
    for (const d of m.dependencies) if (d.line !== null && d.line < finalLine) d.scope = 'build';
  }
  const dir = dirname(path);
  const entries = new Set<string>();
  for (const c of [entrypoint, cmd]) {
    if (!c) continue;
    m.scripts.push({ name: c === cmd ? 'CMD' : 'ENTRYPOINT', command: c.text, line: c.line });
    for (const e of commandEntries(c.text, ctx, dir, workdirs)) entries.add(e);
  }
  m.entryFiles = [...entries];
  m.name = stages.length ? stages[stages.length - 1].alias : null;
  for (const e of envKeys) pf.envVars.push({ name: e.name, line: e.line });
  pf.extra = { docker: { stages, expose, envKeys, args, runs, copies, workdir: workdirs[workdirs.length - 1] ?? null, cmd, entrypoint, healthcheck, user, entryFiles: m.entryFiles } };
  const lead = /^\s*((?:#[^\n]*\n)+)/.exec(text);
  if (lead && !/syntax=|escape=/.test(lead[1])) pf.moduleDoc = collapse(lead[1].replace(/^#\s?/gm, '').trim(), 300) || null;
  return { manifest: m, parsed: pf };
}

// ---------------------------------------------------------------------------
// YAML helpers
// ---------------------------------------------------------------------------

function lineOfNode(lc: LineCounter, n: unknown): number | null {
  const r = (n as { range?: [number, number, number] } | null)?.range;
  return r ? lc.linePos(r[0]).line : null;
}

function pairs(n: unknown): Pair[] {
  return isMap(n) ? (n as YAMLMap).items.filter(isPair) as Pair[] : [];
}

function keyOf(p: Pair): string {
  return isScalar(p.key) ? String(p.key.value) : String(p.key);
}

function getPair(n: unknown, key: string): Pair | undefined {
  return pairs(n).find((p) => keyOf(p) === key);
}

function scalarText(n: unknown): string | null {
  if (isScalar(n)) return n.value === null || n.value === undefined ? null : String(n.value);
  return null;
}

function seqItems(n: unknown): YamlNode[] {
  return isSeq(n) ? (n.items as YamlNode[]) : [];
}

function commandText(n: unknown): string | null {
  const s = scalarText(n);
  if (s !== null) return s;
  if (isSeq(n)) return seqItems(n).map((x) => scalarText(x) ?? '').join(' ');
  return null;
}

/**
 * Keys of an environment block given as a map or as a list of KEY=value strings. Values are dropped. Blocks that are
 * shared between services (`environment: *app-env`, `<<: *app-env`) are read where they are written.
 */
function envKeysOf(n: unknown, lc: LineCounter, doc: Document): { name: string; line: number }[] {
  const out: { name: string; line: number }[] = [];
  if (isAlias(n)) return envKeysOf(n.resolve(doc), lc, doc);
  if (isMap(n)) {
    for (const p of pairs(n)) {
      if (keyOf(p) !== '<<') out.push({ name: keyOf(p), line: lineOfNode(lc, p.key) ?? 0 });
      else for (const shared of isSeq(p.value) ? seqItems(p.value) : [p.value]) out.push(...envKeysOf(shared, lc, doc));
    }
  } else if (isSeq(n)) {
    for (const it of seqItems(n)) {
      const s = scalarText(it);
      if (s) out.push({ name: s.split('=')[0].trim(), line: lineOfNode(lc, it) ?? 0 });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// docker compose
// ---------------------------------------------------------------------------

/** one service of a Compose file (ParsedFile.extra.compose.services) */
export interface ComposeServiceFacts {
  name: string;
  line: number;
  image: string | null;
  build: { context: string | null; dockerfile: string | null; resolvedDockerfile?: string | null } | null;
  ports: string[];
  dependsOn: string[];
  environmentKeys: string[];
  envFiles: string[];
  volumes: string[];
  command: string | null;
  entrypoint: string | null;
  restart: string | null;
  profiles: string[];
  healthcheck: boolean;
}

export function parseCompose(path: string, text: string, ctx: Pick<ResolverContext, 'paths'>): InfraResult {
  const m = emptyManifest(path, 'compose');
  const pf = emptyParsed(path, 'yaml', PARSER.compose);
  const lc = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lc, uniqueKeys: false });
  if (doc.errors.length) pf.parseError = `compose YAML problems: ${collapse(doc.errors[0].message, 160)}`;
  const root = doc.contents;
  m.name = scalarText(getPair(root, 'name')?.value);
  const services: ComposeServiceFacts[] = [];
  for (const sp of pairs(getPair(root, 'services')?.value)) {
    const name = keyOf(sp);
    const s = sp.value;
    const line = lineOfNode(lc, sp.key) ?? 1;
    const image = scalarText(getPair(s, 'image')?.value);
    const buildNode = getPair(s, 'build')?.value;
    let build: ComposeServiceFacts['build'] = null;
    if (buildNode !== undefined) {
      const ctxText = scalarText(buildNode);
      build = ctxText !== null ? { context: ctxText, dockerfile: null } : { context: scalarText(getPair(buildNode, 'context')?.value), dockerfile: scalarText(getPair(buildNode, 'dockerfile')?.value) };
      if (build.context) {
        const ctxDir = joinPath(dirname(path), build.context) ?? build.context;
        const df = joinPath(ctxDir, build.dockerfile ?? 'Dockerfile');
        build.resolvedDockerfile = df && ctx.paths.has(df) ? df : null;
      }
    }
    const ports = seqItems(getPair(s, 'ports')?.value).map((p) => scalarText(p) ?? (isMap(p) ? `${scalarText(getPair(p, 'published')?.value) ?? ''}:${scalarText(getPair(p, 'target')?.value) ?? ''}` : '')).filter(Boolean);
    const depNode = getPair(s, 'depends_on')?.value;
    const dependsOn = isSeq(depNode) ? seqItems(depNode).map((x) => scalarText(x) ?? '').filter(Boolean) : pairs(depNode).map(keyOf);
    const environmentKeys = envKeysOf(getPair(s, 'environment')?.value, lc, doc);
    const envFiles = (() => {
      const n = getPair(s, 'env_file')?.value;
      const one = scalarText(n);
      return one ? [one] : seqItems(n).map((x) => scalarText(x) ?? scalarText(getPair(x, 'path')?.value) ?? '').filter(Boolean);
    })();
    const volumes = seqItems(getPair(s, 'volumes')?.value).map((v) => scalarText(v) ?? `${scalarText(getPair(v, 'source')?.value) ?? ''}:${scalarText(getPair(v, 'target')?.value) ?? ''}`).filter(Boolean);
    const command = commandText(getPair(s, 'command')?.value);
    const entrypoint = commandText(getPair(s, 'entrypoint')?.value);
    const svc: ComposeServiceFacts = {
      name,
      line,
      image,
      build,
      ports,
      dependsOn,
      environmentKeys: environmentKeys.map((e) => e.name),
      envFiles,
      volumes,
      command: command ? collapse(command, 200) : null,
      entrypoint: entrypoint ? collapse(entrypoint, 200) : null,
      restart: scalarText(getPair(s, 'restart')?.value),
      profiles: seqItems(getPair(s, 'profiles')?.value).map((x) => scalarText(x) ?? '').filter(Boolean),
      healthcheck: getPair(s, 'healthcheck') !== undefined,
    };
    services.push(svc);
    for (const e of environmentKeys) pf.envVars.push(e);
    if (image) {
      const { name: img, tag } = splitImage(image);
      m.dependencies.push({ name: img, versionSpec: tag, scope: 'runtime', manifestPath: path, line: lineOfNode(lc, getPair(s, 'image')?.value) ?? line, ecosystem: 'other' });
    }
    if (command) m.scripts.push({ name: `${name}: command`, command: collapse(command, 300), line: lineOfNode(lc, getPair(s, 'command')?.key) ?? line });
  }
  const volumes = pairs(getPair(root, 'volumes')?.value).map(keyOf);
  const networks = pairs(getPair(root, 'networks')?.value).map(keyOf);
  pf.extra = { compose: { services, volumes, networks } };
  return { manifest: m, parsed: pf };
}

// ---------------------------------------------------------------------------
// GitHub Actions
// ---------------------------------------------------------------------------

export function parseGithubWorkflow(path: string, text: string): InfraResult {
  const m = emptyManifest(path, 'ci');
  const pf = emptyParsed(path, 'yaml', PARSER.ci);
  const lc = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lc, uniqueKeys: false });
  if (doc.errors.length) pf.parseError = `workflow YAML problems: ${collapse(doc.errors[0].message, 160)}`;
  const root = doc.contents;
  const wfName = scalarText(getPair(root, 'name')?.value) ?? basename(path).replace(/\.ya?ml$/i, '');
  m.name = wfName;
  // `on` may be parsed as boolean true by YAML 1.1 readers; the yaml package (1.2) keeps "on"
  const onPair = getPair(root, 'on') ?? getPair(root, 'true');
  const onNode = onPair?.value;
  const events: string[] = [];
  const schedules: { cron: string; line: number }[] = [];
  const s = scalarText(onNode);
  if (s) events.push(s);
  for (const it of seqItems(onNode)) {
    const e = scalarText(it);
    if (e) events.push(e);
  }
  for (const p of pairs(onNode)) {
    const ev = keyOf(p);
    events.push(ev);
    if (ev === 'schedule') {
      for (const it of seqItems(p.value)) {
        const cronPair = getPair(it, 'cron');
        const cron = scalarText(cronPair?.value);
        if (cron) schedules.push({ cron, line: lineOfNode(lc, cronPair?.value) ?? lineOfNode(lc, it) ?? 1 });
      }
    }
  }
  for (const sc of schedules) {
    const job: ParsedJob = { name: wfName, schedule: sc.cron, framework: 'github-actions', handlerSymbolId: null, line: sc.line };
    pf.jobs.push(job);
  }
  const envKeys = envKeysOf(getPair(root, 'env')?.value, lc, doc);
  const secrets = new Set<string>();
  for (const sm of text.matchAll(/\$\{\{\s*secrets\.([\w-]+)\s*\}\}/g)) secrets.add(sm[1]);
  const jobs: Record<string, unknown>[] = [];
  for (const jp of pairs(getPair(root, 'jobs')?.value)) {
    const id = keyOf(jp);
    const j = jp.value;
    const needsNode = getPair(j, 'needs')?.value;
    const needs = scalarText(needsNode) ? [scalarText(needsNode) as string] : seqItems(needsNode).map((x) => scalarText(x) ?? '').filter(Boolean);
    const steps: Record<string, unknown>[] = [];
    envKeys.push(...envKeysOf(getPair(j, 'env')?.value, lc, doc));
    for (const st of seqItems(getPair(j, 'steps')?.value)) {
      const name = scalarText(getPair(st, 'name')?.value);
      const uses = scalarText(getPair(st, 'uses')?.value);
      const run = scalarText(getPair(st, 'run')?.value);
      const line = lineOfNode(lc, st) ?? 1;
      envKeys.push(...envKeysOf(getPair(st, 'env')?.value, lc, doc));
      steps.push({ name, uses, run: run ? collapse(run, 300) : null, line });
      if (uses) {
        if (uses.startsWith('docker://')) {
          const { name: img, tag } = splitImage(uses.slice(9));
          m.dependencies.push({ name: img, versionSpec: tag, scope: 'build', manifestPath: path, line, ecosystem: 'other' });
        } else if (!uses.startsWith('./')) {
          const [action, ref] = uses.split('@');
          m.dependencies.push({ name: action, versionSpec: ref ?? null, scope: 'build', manifestPath: path, line, ecosystem: 'other' });
        }
      }
      if (run) m.scripts.push({ name: `${id}: ${name ?? 'run'}`, command: collapse(run, 500), line: lineOfNode(lc, getPair(st, 'run')?.value) ?? line });
    }
    const runsOn = commandText(getPair(j, 'runs-on')?.value);
    const services = pairs(getPair(j, 'services')?.value).map((p) => ({ name: keyOf(p), image: scalarText(getPair(p.value, 'image')?.value) }));
    jobs.push({ id, name: scalarText(getPair(j, 'name')?.value), runsOn, needs, steps, services, line: lineOfNode(lc, jp.key) ?? 1 });
  }
  for (const e of envKeys) pf.envVars.push(e);
  pf.extra = { ci: { name: wfName, on: [...new Set(events)], schedules, jobs, envKeys: [...new Set(envKeys.map((e) => e.name))], secretsReferenced: [...secrets] } };
  return { manifest: m, parsed: pf };
}

export function parseInfra(kind: InfraKind, path: string, text: string, ctx: ResolverContext): InfraResult {
  if (kind === 'dockerfile') return parseDockerfile(path, text, ctx);
  if (kind === 'compose') return parseCompose(path, text, ctx);
  return parseGithubWorkflow(path, text);
}
