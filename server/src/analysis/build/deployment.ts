/**
 * Deployment / runtime configuration facts (BRD FR-07 deployment lens).
 *
 * Reads Dockerfiles, Compose files, GitHub Actions / GitLab CI workflows and Procfiles
 * from the redacted snapshot text (parse-only; nothing is executed). Only KEYS of
 * environment variables are recorded, never values. Every fact is labelled
 * "configuration only - not observed deployment".
 *
 * Also creates `deploys` / `configures` edges from the system-level
 * "Configuration & deployment" component to the units and stores they describe.
 */
import { isMap, isScalar, isSeq, LineCounter, parseDocument } from 'yaml';
import type { DeploymentFacts, ParsedJob, SourceRef } from '@codeatlas/shared';
import { resourceForImage } from '../resources.js';
import type { BuildContext } from './context.js';
import { basename, dirname, isUnder, normalizePath, segments } from './util.js';

export const CONFIG_NOTE = 'Configuration only - not observed deployment.';

export interface DockerfileFacts {
  path: string;
  baseImage: string | null;
  baseLine: number | null;
  ports: string[];
  env: string[];
  copySources: string[];
}

export interface ComposeService {
  path: string;
  name: string;
  line: number | null;
  image: string | null;
  buildContext: string | null;
  ports: string[];
  env: string[];
  dependsOn: string[];
}

export interface CiJob {
  path: string;
  workflow: string;
  id: string;
  name: string;
  line: number | null;
  image: string | null;
  env: string[];
  needs: string[];
}

export interface CiSchedule {
  path: string;
  workflow: string;
  cron: string;
  line: number | null;
}

export interface ProcfileEntry {
  path: string;
  name: string;
  command: string;
  line: number;
}

export interface DeploymentScan {
  dockerfiles: DockerfileFacts[];
  compose: ComposeService[];
  ciJobs: CiJob[];
  ciSchedules: CiSchedule[];
  procfile: ProcfileEntry[];
  /** other deployment-ish files (k8s, terraform, platform configs) */
  otherFiles: string[];
  composeFiles: string[];
  ciFiles: string[];
}

function isDockerfile(path: string): boolean {
  const b = basename(path).toLowerCase();
  return b === 'dockerfile' || b.startsWith('dockerfile.') || b.endsWith('.dockerfile');
}

function isComposeFile(path: string): boolean {
  return /^(docker-)?compose(\.[\w-]+)?\.ya?ml$/i.test(basename(path));
}

function isGithubWorkflow(path: string): boolean {
  const s = segments(path);
  return s[0] === '.github' && s[1] === 'workflows' && /\.ya?ml$/i.test(path);
}

/** Dockerfile: FROM / EXPOSE / ENV keys / COPY sources (continuations joined). */
export function parseDockerfile(path: string, text: string): DockerfileFacts {
  const facts: DockerfileFacts = { path, baseImage: null, baseLine: null, ports: [], env: [], copySources: [] };
  const raw = text.split(/\r?\n/);
  for (let i = 0; i < raw.length; i++) {
    const startLine = i + 1;
    let line = raw[i];
    while (/\\\s*$/.test(line) && i + 1 < raw.length) line = line.replace(/\\\s*$/, ' ') + raw[++i];
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const m = /^(\w+)\s+(.*)$/.exec(t);
    if (!m) continue;
    const instr = m[1].toUpperCase();
    const rest = m[2].trim();
    if (instr === 'FROM') {
      const img = rest.split(/\s+/).find((x) => !x.startsWith('--'));
      if (img) {
        facts.baseImage = img;
        facts.baseLine = startLine;
      }
    } else if (instr === 'EXPOSE') {
      for (const p of rest.split(/\s+/)) if (p && !facts.ports.includes(p)) facts.ports.push(p);
    } else if (instr === 'ENV' || instr === 'ARG') {
      if (instr === 'ARG') continue; // build arguments are not runtime environment
      if (/^[\w.-]+\s*=/.test(rest)) {
        for (const kv of rest.match(/[\w.-]+\s*=/g) ?? []) facts.env.push(kv.replace(/\s*=$/, ''));
      } else {
        const k = rest.split(/\s+/)[0];
        if (k) facts.env.push(k);
      }
    } else if (instr === 'COPY' || instr === 'ADD') {
      const parts = rest.split(/\s+/).filter((x) => !x.startsWith('--'));
      for (const src of parts.slice(0, -1)) facts.copySources.push(normalizePath(src));
    }
  }
  facts.env = [...new Set(facts.env)];
  return facts;
}

function scalarString(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (isScalar(v)) return v.value === null || v.value === undefined ? null : String(v.value);
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
  return null;
}

function listOrKeys(node: unknown, keyOnly: boolean): string[] {
  const out: string[] = [];
  if (isSeq(node)) {
    for (const it of node.items) {
      const s = scalarString(it);
      if (s === null) continue;
      out.push(keyOnly ? s.split('=')[0].trim() : s);
    }
  } else if (isMap(node)) {
    for (const pair of node.items) {
      const k = scalarString(pair.key);
      if (k !== null) out.push(k);
    }
  } else {
    const s = scalarString(node);
    if (s !== null) out.push(keyOnly ? s.split('=')[0].trim() : s);
  }
  return out;
}

function lineOf(lc: LineCounter, node: unknown): number | null {
  const range = (node as { range?: [number, number, number] } | null)?.range;
  return range ? lc.linePos(range[0]).line : null;
}

export function parseCompose(path: string, text: string): ComposeService[] {
  const lc = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lc, uniqueKeys: false });
  const root = doc.contents;
  if (!isMap(root)) return [];
  const services = root.get('services', true);
  if (!isMap(services)) return [];
  const out: ComposeService[] = [];
  for (const pair of services.items) {
    const name = scalarString(pair.key);
    if (!name) continue;
    const svc = pair.value;
    const entry: ComposeService = { path, name, line: lineOf(lc, pair.key), image: null, buildContext: null, ports: [], env: [], dependsOn: [] };
    if (isMap(svc)) {
      entry.image = scalarString(svc.get('image', true));
      const build = svc.get('build', true);
      if (isMap(build)) entry.buildContext = scalarString(build.get('context', true));
      else entry.buildContext = scalarString(build);
      if (entry.buildContext) entry.buildContext = normalizePath(entry.buildContext);
      entry.ports = listOrKeys(svc.get('ports', true), false);
      entry.env = listOrKeys(svc.get('environment', true), true);
      entry.dependsOn = listOrKeys(svc.get('depends_on', true), false);
    }
    out.push(entry);
  }
  return out;
}

export function parseGithubWorkflow(path: string, text: string): { jobs: CiJob[]; schedules: CiSchedule[] } {
  const lc = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lc, uniqueKeys: false });
  const root = doc.contents;
  const jobs: CiJob[] = [];
  const schedules: CiSchedule[] = [];
  if (!isMap(root)) return { jobs, schedules };
  const workflow = scalarString(root.get('name', true)) ?? basename(path);
  const on = root.get('on', true);
  if (isMap(on)) {
    const sched = on.get('schedule', true);
    if (isSeq(sched)) {
      for (const it of sched.items) {
        if (!isMap(it)) continue;
        const cron = scalarString(it.get('cron', true));
        if (cron) schedules.push({ path, workflow, cron, line: lineOf(lc, it) });
      }
    }
  }
  const jobsNode = root.get('jobs', true);
  if (isMap(jobsNode)) {
    for (const pair of jobsNode.items) {
      const id = scalarString(pair.key);
      if (!id) continue;
      const j = pair.value;
      const job: CiJob = { path, workflow, id, name: id, line: lineOf(lc, pair.key), image: null, env: [], needs: [] };
      if (isMap(j)) {
        job.name = scalarString(j.get('name', true)) ?? id;
        const container = j.get('container', true);
        job.image = isMap(container) ? scalarString(container.get('image', true)) : scalarString(container);
        job.env = listOrKeys(j.get('env', true), true);
        job.needs = listOrKeys(j.get('needs', true), false);
      }
      jobs.push(job);
    }
  }
  return { jobs, schedules };
}

const GITLAB_RESERVED = new Set(['stages', 'variables', 'image', 'services', 'before_script', 'after_script', 'cache', 'include', 'default', 'workflow']);

export function parseGitlabCi(path: string, text: string): CiJob[] {
  const lc = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lc, uniqueKeys: false });
  const root = doc.contents;
  if (!isMap(root)) return [];
  const out: CiJob[] = [];
  for (const pair of root.items) {
    const id = scalarString(pair.key);
    if (!id || id.startsWith('.') || GITLAB_RESERVED.has(id) || !isMap(pair.value)) continue;
    const j = pair.value;
    out.push({
      path,
      workflow: 'GitLab CI',
      id,
      name: id,
      line: lineOf(lc, pair.key),
      image: isMap(j.get('image', true)) ? null : scalarString(j.get('image', true)),
      env: listOrKeys(j.get('variables', true), true),
      needs: listOrKeys(j.get('needs', true), false),
    });
  }
  return out;
}

export function parseProcfile(path: string, text: string): ProcfileEntry[] {
  const out: ProcfileEntry[] = [];
  text.split(/\r?\n/).forEach((l, i) => {
    const m = /^([\w-]+)\s*:\s*(.+)$/.exec(l.trim());
    if (m) out.push({ path, name: m[1], command: m[2], line: i + 1 });
  });
  return out;
}

/** Scan every eligible deployment configuration file. Parse failures become info issues. */
export function scanDeployment(ctx: BuildContext): DeploymentScan {
  const scan: DeploymentScan = { dockerfiles: [], compose: [], ciJobs: [], ciSchedules: [], procfile: [], otherFiles: [], composeFiles: [], ciFiles: [] };
  for (const f of ctx.eligibleFiles()) {
    const path = f.inv.path;
    const text = f.content;
    const base = basename(path).toLowerCase();
    try {
      if (isDockerfile(path)) {
        if (text !== null) scan.dockerfiles.push(parseDockerfile(path, text));
      } else if (isComposeFile(path)) {
        scan.composeFiles.push(path);
        if (text !== null) scan.compose.push(...parseCompose(path, text));
      } else if (isGithubWorkflow(path)) {
        scan.ciFiles.push(path);
        if (text !== null) {
          const r = parseGithubWorkflow(path, text);
          scan.ciJobs.push(...r.jobs);
          scan.ciSchedules.push(...r.schedules);
        }
      } else if (base === '.gitlab-ci.yml') {
        scan.ciFiles.push(path);
        if (text !== null) scan.ciJobs.push(...parseGitlabCi(path, text));
      } else if (base === 'procfile') {
        if (text !== null) scan.procfile.push(...parseProcfile(path, text));
      } else if (f.inv.fileClass === 'ci') {
        scan.ciFiles.push(path);
      } else if (f.inv.fileClass === 'infra') {
        scan.otherFiles.push(path);
      }
    } catch (err) {
      ctx.issue('info', 'deployment-config-unreadable', `Could not read deployment configuration ${path}: ${(err as Error).message}`, { path });
    }
  }
  return scan;
}

/** Deployment facts for the bundle (configuration only). */
export function buildDeploymentFacts(ctx: BuildContext, scan: DeploymentScan): DeploymentFacts {
  const units: DeploymentFacts['units'] = [];
  for (const d of scan.dockerfiles) {
    const dir = dirname(d.path);
    const u: DeploymentFacts['units'][number] = {
      id: `deploy:${d.path}`,
      name: dir ? `Container image (${dir}/)` : 'Container image',
      kind: 'container',
      ports: d.ports,
      env: d.env,
      dependsOn: [],
      ref: ctx.ref(d.path, d.baseLine ?? undefined),
      note: CONFIG_NOTE,
    };
    if (d.baseImage) u.image = d.baseImage;
    units.push(u);
  }
  for (const s of scan.compose) {
    const u: DeploymentFacts['units'][number] = {
      id: `deploy:${s.path}#${s.name}`,
      name: s.name,
      kind: 'compose-service',
      ports: s.ports,
      env: s.env,
      dependsOn: s.dependsOn,
      ref: ctx.ref(s.path, s.line ?? undefined, undefined, { configKey: `services.${s.name}` }),
      note: CONFIG_NOTE,
    };
    if (s.image) u.image = s.image;
    units.push(u);
  }
  for (const j of scan.ciJobs) {
    const u: DeploymentFacts['units'][number] = {
      id: `deploy:${j.path}#${j.id}`,
      name: `${j.workflow}: ${j.name}`,
      kind: 'ci-job',
      ports: [],
      env: j.env,
      dependsOn: j.needs,
      ref: ctx.ref(j.path, j.line ?? undefined, undefined, { configKey: `jobs.${j.id}` }),
      note: 'CI configuration only - not an observed run.',
    };
    if (j.image) u.image = j.image;
    units.push(u);
  }
  scan.ciSchedules.forEach((s, i) => {
    units.push({
      id: `deploy:${s.path}#schedule-${i + 1}`,
      name: `${s.workflow} (cron ${s.cron})`,
      kind: 'scheduled-job',
      ports: [],
      env: [],
      dependsOn: [],
      ref: ctx.ref(s.path, s.line ?? undefined, undefined, { configKey: 'on.schedule' }),
      note: 'Schedule configuration only - not an observed run.',
    });
  });
  for (const p of scan.procfile) {
    units.push({
      id: `deploy:${p.path}#${p.name}`,
      name: p.name,
      kind: 'process',
      ports: [],
      env: [],
      dependsOn: [],
      ref: ctx.ref(p.path, p.line),
      note: CONFIG_NOTE,
    });
  }
  // scheduled jobs declared in code
  for (const parsed of ctx.parsedFiles()) {
    if (!ctx.files.get(parsed.path)?.inv.mappedNodeId) continue;
    for (const j of parsed.jobs as ParsedJob[]) {
      if (!j.schedule) continue;
      units.push({
        id: `deploy:${parsed.path}#${j.name}`,
        name: `${j.name} (${j.schedule})`,
        kind: 'scheduled-job',
        ports: [],
        env: [],
        dependsOn: [],
        ref: ctx.ref(parsed.path, j.line),
        note: `Schedule declared in code (${j.framework}); not observed.`,
      });
    }
  }
  // stable, unique ids
  const seen = new Set<string>();
  return {
    units: units.filter((u) => {
      if (seen.has(u.id)) return false;
      seen.add(u.id);
      return true;
    }),
  };
}

export function hasDeploymentConfig(scan: DeploymentScan): boolean {
  return scan.dockerfiles.length > 0 || scan.composeFiles.length > 0 || scan.ciFiles.length > 0 || scan.procfile.length > 0 || scan.otherFiles.length > 0;
}

/** Store nodes declared by Compose services with well-known data images (e.g. postgres, redis). */
export function composeStores(scan: DeploymentScan): { service: ComposeService; resource: ReturnType<typeof resourceForImage> }[] {
  const out: { service: ComposeService; resource: ReturnType<typeof resourceForImage> }[] = [];
  for (const s of scan.compose) {
    if (!s.image) continue;
    const r = resourceForImage(s.image);
    if (r) out.push({ service: s, resource: r });
  }
  return out;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * `deploys` edges (Dockerfile / Compose / Procfile -> units and stores) and `configures`
 * edges (root manifests / CI -> units) from the system-level configuration component.
 */
export function buildDeploymentEdges(ctx: BuildContext, scan: DeploymentScan): void {
  const cfgId = 'comp:#deployment';
  if (!ctx.nodes.has(cfgId)) return;
  const units = ctx.units;
  const unitByRoot = new Map(units.map((u) => [u.root, u]));
  const unitForDir = (dir: string) => {
    let best: (typeof units)[number] | null = null;
    for (const u of units) if (isUnder(dir, u.root) && (!best || u.root.length > best.root.length)) best = u;
    return best;
  };
  const deploy = (unitId: string, refs: SourceRef[], label: string, confirmed: boolean, rationale?: string) =>
    ctx.addEdge({
      kind: 'deploys',
      source: cfgId,
      target: unitId,
      label,
      protocol: 'container build',
      refs,
      status: confirmed ? 'source-confirmed' : 'inferred',
      method: confirmed ? 'deterministic' : 'heuristic',
      rationale: rationale ?? CONFIG_NOTE,
    });

  // Dockerfiles: the unit whose directory holds the Dockerfile, or units copied by a root Dockerfile
  const dockerUnits = new Map<string, string[]>(); // Dockerfile directory -> unit ids it packages
  for (const d of scan.dockerfiles) {
    const dir = dirname(d.path);
    const ref = ctx.ref(d.path, d.baseLine ?? undefined);
    const packaged: string[] = [];
    if (dir) {
      const u = unitForDir(dir);
      if (u) {
        deploy(u.id, [ref], 'container image', true, `Dockerfile located in ${dir}/. ${CONFIG_NOTE}`);
        packaged.push(u.id);
      }
    } else {
      const copied = units.filter((u) => u.root && d.copySources.some((src) => isUnder(src, u.root) || (src !== '' && isUnder(u.root, src))));
      if (copied.length > 0) {
        for (const u of copied) {
          deploy(u.id, [ref], 'container image', true, `Root Dockerfile copies ${u.root}/. ${CONFIG_NOTE}`);
          packaged.push(u.id);
        }
      } else if (units.length === 1) {
        deploy(units[0].id, [ref], 'container image', true, `Root Dockerfile of a single-unit repository. ${CONFIG_NOTE}`);
        packaged.push(units[0].id);
      }
    }
    dockerUnits.set(dir, [...(dockerUnits.get(dir) ?? []), ...packaged]);
  }
  // Compose services: build contexts -> units; data images -> stores
  for (const s of scan.compose) {
    const ref = ctx.ref(s.path, s.line ?? undefined, undefined, { configKey: `services.${s.name}` });
    if (s.buildContext !== null) {
      const ctxDir = normalizePath(`${dirname(s.path)}/${s.buildContext}`);
      const direct = unitByRoot.get(ctxDir);
      const targets = direct ? [direct.id] : (dockerUnits.get(ctxDir) ?? []).length ? dockerUnits.get(ctxDir)! : [unitForDir(ctxDir)?.id].filter((x): x is string => Boolean(x));
      for (const t of targets) {
        deploy(t, [ref], `compose service '${s.name}'`, true, `Compose service '${s.name}' builds ${ctxDir ? `${ctxDir}/` : 'the repository root'}. ${CONFIG_NOTE}`);
      }
    }
    if (s.image) {
      const r = resourceForImage(s.image);
      if (r && ctx.nodes.has(r.id)) {
        ctx.addEdge({ kind: 'deploys', source: cfgId, target: r.id, label: `compose service '${s.name}'`, protocol: 'container', refs: [ref], rationale: CONFIG_NOTE });
      }
    }
  }
  // Procfile processes: match commands that mention a unit directory
  for (const p of scan.procfile) {
    for (const u of units) {
      if (u.root && new RegExp(`(^|[\\s"'=/])${escapeRe(u.root)}(/|\\b)`).test(p.command)) {
        deploy(u.id, [ctx.ref(p.path, p.line)], `process '${p.name}'`, true);
      } else if (units.length === 1) deploy(u.id, [ctx.ref(p.path, p.line)], `process '${p.name}'`, true);
    }
  }

  // configures: root manifests (workspaces, scripts) and CI files that reference a unit
  const cfgNode = ctx.nodes.get(cfgId)!;
  const configFiles = cfgNode.files.filter((p) => !isDockerfile(p) && !isComposeFile(p) && basename(p).toLowerCase() !== 'procfile');
  for (const u of units) {
    const refs: SourceRef[] = [];
    let confirmed = false;
    for (const p of configFiles) {
      const text = ctx.files.get(p)?.content;
      if (!text) continue;
      if (units.length === 1 && dirname(p) === '') {
        refs.push(ctx.fileRef(p));
        confirmed = true;
        continue;
      }
      if (!u.root) continue;
      const re = new RegExp(`(^|[\\s"'=:(,\\[])(\\.\\/)?${escapeRe(u.root)}(\\/|["'\\s,\\]]|$)`, 'm');
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length && refs.length < 6; i++) {
        if (re.test(lines[i])) refs.push(ctx.ref(p, i + 1));
      }
    }
    for (const m of ctx.src.manifests.filter((x) => dirname(x.path) === '')) {
      if (u.root && m.workspaces.some((w) => new RegExp(`^${escapeRe(w.replace(/\/\*+$/, ''))}`).test(u.root))) {
        refs.push(ctx.ref(m.path, undefined, undefined, { configKey: 'workspaces' }));
        confirmed = true;
      }
    }
    if (refs.length === 0) continue;
    ctx.addEdge({
      kind: 'configures',
      source: cfgId,
      target: u.id,
      label: 'configures',
      protocol: 'configuration',
      refs,
      status: confirmed ? 'source-confirmed' : 'inferred',
      method: confirmed ? 'deterministic' : 'heuristic',
      rationale: confirmed ? 'Root manifest/configuration of the repository.' : `Configuration files reference ${u.root}/.`,
    });
  }
}
