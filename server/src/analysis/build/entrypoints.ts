/**
 * Entry-point discovery (BRD FR-03, FR-09): HTTP routes, UI events, CLI commands, main
 * modules, npm/pyproject scripts, jobs/DAGs, message consumers, notebooks, tests
 * (non-significant) and - only when nothing else exists - library exports.
 *
 * Ids: ep:<kind>:<path>#<name>. Each entry point is hosted by a node (handler symbol
 * node when resolvable, else the file node, else the manifest's component).
 */
import type { EntryPoint, EntryPointKind, ManifestInfo, ParsedUiHandler, SourceRef } from '@codeatlas/shared';
import { commandsOf, programFile, programLine } from '../doors/command-lines.js';
import type { BuildContext } from './context.js';
import { ensureSymbolNode } from './filenodes.js';
import { basename, dirname, extname, joinPath, normalizePath, pushUnique, stem } from './util.js';

/** things that happen on their own while a page is open; nobody decides to do them */
const NOT_A_DECISION =
  /^(mouse(enter|leave|over|out|move|down|up)|pointer\w*|touch\w*|wheel|focus(in|out)?|blur|scroll(end)?|resize|hashchange|popstate|pageshow|pagehide|(before)?unload|visibilitychange|load|domcontentloaded|error|message|storage|online|offline|animation\w*|transition\w*|drag(start|end|over|enter|leave)?|contextmenu|select(ionchange)?|toggle|abort|ended|play|pause)$/;
const TEXT_FIELD = /^(input|textarea)$/;

/**
 * Something a person does on purpose: a click, a submitted form, a changed field. Keys count only in a text field:
 * a key listener on the whole page is a shortcut without a control.
 */
export function isUserAction(h: Pick<ParsedUiHandler, 'event' | 'control' | 'element'>): boolean {
  const event = h.event.replace(/^on/i, '').toLowerCase();
  if (/^key/.test(event)) return TEXT_FIELD.test(h.control ?? h.element?.replace(/[<>]/g, '') ?? '');
  if (/^(close|cancel)$/.test(event)) return h.control !== undefined && h.control !== null && h.control !== 'dialog';
  return !NOT_A_DECISION.test(event) || (event === 'select' && h.control === 'button') || (event === 'toggle' && h.control === 'button');
}

/** what a page does by itself when it opens; a picture that has loaded is something else */
export const isPageOpening = (h: Pick<ParsedUiHandler, 'event' | 'control' | 'element'>): boolean =>
  /^(on)?(load|domcontentloaded|pageshow)$/i.test(h.event) && !h.control && !/^</.test(h.element ?? '');

const SIGNIFICANT_SCRIPTS = new Set(['start', 'dev', 'serve', 'server', 'web', 'worker', 'api']);
const MAX_LIBRARY_EXPORTS = 30;

function isTestPath(ctx: BuildContext, path: string): boolean {
  const f = ctx.files.get(path);
  if (f?.inv.fileClass === 'test') return true;
  const comp = f?.inv.mappedNodeId ? ctx.nodes.get(f.inv.mappedNodeId) : undefined;
  return comp?.kind === 'test-suite';
}

class EntryPointSet {
  readonly list: EntryPoint[] = [];
  private ids = new Set<string>();

  add(kind: EntryPointKind, path: string, idName: string, ep: Omit<EntryPoint, 'id' | 'kind' | 'flowId' | 'unmappedReason'>): EntryPoint {
    let id = `ep:${kind}:${path}#${idName}`;
    for (let n = 2; this.ids.has(id); n++) id = `ep:${kind}:${path}#${idName}~${n}`;
    this.ids.add(id);
    const full: EntryPoint = { id, kind, flowId: null, unmappedReason: null, ...ep };
    this.list.push(full);
    return full;
  }
}

/** host node for a handler symbol: its A4 node (promoted when needed) or the file node */
function hostFor(ctx: BuildContext, path: string, handlerSymbolId: string | null | undefined): string {
  if (handlerSymbolId && ctx.symbolById.has(handlerSymbolId)) {
    const id = ensureSymbolNode(ctx, handlerSymbolId);
    if (id) return id;
  }
  return `file:${path}`;
}

/** Resolve the first path-like token of a script command to a snapshot file. */
function scriptTarget(ctx: BuildContext, manifest: ManifestInfo, command: string): string | null {
  const base = dirname(manifest.path);
  for (const tok of command.split(/[\s;&|]+/)) {
    const t = tok.replace(/^['"]|['"]$/g, '');
    if (!/\.(m?[jt]sx?|cjs|py)$/i.test(t)) continue;
    const p = normalizePath(joinPath(base, t));
    if (ctx.nodes.has(`file:${p}`)) return p;
  }
  return null;
}

/** "pkg.cli:main" (console_scripts) -> symbol / file node */
function pythonScriptTarget(ctx: BuildContext, s: ManifestInfo['scripts'][number]): string | null {
  const fileId = s.targetPath ? `file:${s.targetPath}` : '';
  if (!ctx.nodes.has(fileId)) return null;
  return (s.targetSymbolId && ctx.symbolById.has(s.targetSymbolId) ? ensureSymbolNode(ctx, s.targetSymbolId) : null) ?? fileId;
}

export function buildEntryPoints(ctx: BuildContext): EntryPoint[] {
  const eps = new EntryPointSet();

  for (const p of ctx.parsedFiles()) {
    const fileId = `file:${p.path}`;
    if (!ctx.nodes.has(fileId)) continue;
    const test = isTestPath(ctx, p.path);
    const ref = (line: number, extra?: Partial<SourceRef>): SourceRef => ctx.ref(p.path, line, undefined, extra);

    if (test) {
      eps.add('test', p.path, stem(p.path), { name: `Tests in ${basename(p.path)}`, ref: ctx.fileRef(p.path), nodeId: fileId, significant: false });
      continue;
    }
    for (const [factIndex, r] of p.routes.entries()) {
      const method = r.method.toUpperCase();
      if (method === 'USE') continue;
      const name = `${method} ${r.path}`;
      const ep = eps.add('http-route', p.path, name, {
        name,
        method,
        route: r.path,
        ref: ref(r.line, r.handlerSymbolId ? { symbol: ctx.symbolById.get(r.handlerSymbolId)?.qualifiedName } : undefined),
        nodeId: hostFor(ctx, p.path, r.handlerSymbolId),
        significant: true,
        factIndex,
      });
      if (ep.ref.symbol === undefined) delete ep.ref.symbol;
    }
    for (const [factIndex, h] of p.uiHandlers.entries()) {
      const target = h.element ?? h.handlerText;
      // the property of a component: the places that use the component have entries of their own
      if (h.fromProp && !h.handlerSymbolId && !h.bodyRange) continue;
      // Callback props passed to custom components (`<Stepper onNext={...}>`) are internal wiring, and handlers the
      // parser marks as trivial only change something on screen; both stay listed but get no flow of their own.
      const significant = h.intrinsic !== false && h.significant !== false && (isUserAction(h) || isPageOpening(h));
      eps.add('ui-event', p.path, `${h.event}:${h.label ?? target}`, {
        name: h.label ? `"${h.label}"` : isPageOpening(h) ? 'When the page opens' : `${h.event} on ${target}`.trim(),
        ref: ref(h.line),
        nodeId: hostFor(ctx, p.path, h.handlerSymbolId),
        significant,
        factIndex,
      });
    }
    for (const { fact, index, line } of commandsOf(ctx, p)) {
      eps.add('cli', p.path, line, { name: line, ref: ref(fact.line), nodeId: hostFor(ctx, p.path, fact.handlerSymbolId), significant: true, factIndex: index });
    }
    for (const [factIndex, j] of p.jobs.entries()) {
      eps.add('job', p.path, j.name, {
        name: j.schedule ? `${j.name} (${j.schedule})` : j.name,
        ref: ref(j.line),
        nodeId: hostFor(ctx, p.path, j.handlerSymbolId),
        // a timer refreshes something while a page or a program is open; a job is started by a schedule
        significant: j.framework !== 'timer',
        factIndex,
      });
    }
    for (const m of p.messaging) {
      if (m.kind !== 'consume') continue;
      const ch = m.channel ?? m.via;
      eps.add('event-consumer', p.path, ch, { name: `Consume ${ch}`, ref: ref(m.line), nodeId: m.fromSymbolId ? hostFor(ctx, p.path, m.fromSymbolId) : fileId, significant: true });
    }
    const inv = ctx.files.get(p.path)?.inv;
    if (p.isMainModule && p.cliCommands.length === 0 && inv?.fileClass !== 'notebook') {
      const name = /\.html?$/i.test(p.path) ? `Open ${p.path} in a browser` : (programLine(ctx, p) ?? p.path);
      eps.add('main', p.path, 'main', { name, ref: ctx.fileRef(p.path), nodeId: fileId, significant: true });
    }
  }

  // notebooks
  for (const f of ctx.eligibleFiles()) {
    if (f.inv.fileClass !== 'notebook' || !ctx.nodes.has(`file:${f.inv.path}`)) continue;
    eps.add('notebook', f.inv.path, 'notebook', { name: `Notebook ${basename(f.inv.path)}`, ref: ctx.fileRef(f.inv.path), nodeId: `file:${f.inv.path}`, significant: true });
  }
  // test files that were not parsed still count as (non-significant) test entry points
  for (const f of ctx.eligibleFiles()) {
    if (f.inv.fileClass !== 'test' || f.parsed || !ctx.nodes.has(`file:${f.inv.path}`)) continue;
    eps.add('test', f.inv.path, stem(f.inv.path), { name: `Tests in ${basename(f.inv.path)}`, ref: ctx.fileRef(f.inv.path), nodeId: `file:${f.inv.path}`, significant: false });
  }

  // manifest scripts
  for (const m of ctx.src.manifests) {
    const manifestNode = ctx.nodes.has(`file:${m.path}`) ? `file:${m.path}` : ctx.files.get(m.path)?.inv.mappedNodeId;
    if (!manifestNode) continue;
    for (const s of m.scripts) {
      const ref = ctx.ref(m.path, s.line ?? undefined, undefined, { configKey: `scripts.${s.name}` });
      if (m.ecosystem === 'pypi') {
        const host = pythonScriptTarget(ctx, s);
        // the commands of that file are listed under this name already
        const listed = host !== null && s.targetPath && eps.list.some((e) => e.ref.path === s.targetPath && e.significant && ['cli', 'main'].includes(e.kind));
        eps.add('cli', m.path, s.name, { name: s.name, ref, nodeId: host ?? manifestNode, significant: !listed });
        continue;
      }
      if (m.ecosystem === 'npm') {
        const target = scriptTarget(ctx, m, s.command);
        const name = s.name === 'start' || s.name === 'test' ? `npm ${s.name}` : `npm run ${s.name}`;
        // a script is significant only when it is the sole way in: it starts an in-repo file that has no
        // entry point of its own (scripts that run external tools or duplicate a main module are not)
        const duplicate = target !== null && eps.list.some((e) => e.ref.path === target && e.significant);
        const significant = SIGNIFICANT_SCRIPTS.has(s.name) && target !== null && !duplicate;
        eps.add('script', m.path, s.name, { name, ref, nodeId: target ? `file:${target}` : manifestNode, significant });
        continue;
      }
      eps.add('script', m.path, s.name, { name: `${basename(m.path)}: ${s.name}`, ref, nodeId: manifestNode, significant: false });
    }
    // npm bin / main entry files of runnable units
    if (m.ecosystem === 'npm') {
      for (const ef of m.entryFiles) {
        const p = normalizePath(ef);
        const fileId = `file:${p}`;
        if (!ctx.nodes.has(fileId)) continue;
        const unit = ctx.unitOfFile.get(p);
        const unitKind = unit ? ctx.nodes.get(unit)?.kind : undefined;
        if (unitKind === 'library' || eps.list.some((e) => e.nodeId === fileId || e.ref.path === p)) continue;
        eps.add('main', p, 'main', { name: programFile(p), ref: ctx.fileRef(p), nodeId: fileId, significant: true });
      }
    }
  }

  // library exports, only when the project has no other significant entry point
  if (!eps.list.some((e) => e.significant)) addLibraryExports(ctx, eps);

  // host linkage: node.entryPoints on host + its component and unit
  for (const ep of eps.list) {
    const host = ctx.nodes.get(ep.nodeId);
    if (!host) continue;
    pushUnique(host.entryPoints, ep.id);
    for (const a of ctx.ancestors(host.id)) {
      if (a.level === 'A3' || a.level === 'A2' || a.level === 'A1') pushUnique(a.entryPoints, ep.id);
    }
  }
  return eps.list;
}

function addLibraryExports(ctx: BuildContext, eps: EntryPointSet): void {
  const libUnits = ctx.units.filter((u) => u.kind === 'library');
  for (const u of libUnits) {
    const files = [...ctx.unitOfFile.entries()].filter(([p, id]) => id === u.id && ctx.nodes.has(`file:${p}`) && !isTestPath(ctx, p)).map(([p]) => p);
    const declared = (u.manifest?.entryFiles ?? []).map(normalizePath).filter((p) => files.includes(p));
    const index = files.filter((p) => /^(index|main|__init__)$/.test(stem(p)) && ['.js', '.ts', '.mjs', '.py', '.tsx'].includes(extname(p)));
    const publicFiles = declared.length ? declared : index.length ? index : files;
    let added = 0;
    for (const p of publicFiles) {
      for (const s of ctx.symbolsByFile.get(p) ?? []) {
        if (!s.exported || !['function', 'class', 'component'].includes(s.kind)) continue;
        if (added >= MAX_LIBRARY_EXPORTS) break;
        const host = ensureSymbolNode(ctx, s.id) ?? `file:${p}`;
        eps.add('library-export', p, s.qualifiedName, { name: s.qualifiedName, ref: ctx.symbolRef(s), nodeId: host, significant: true });
        added++;
      }
    }
    if (added >= MAX_LIBRARY_EXPORTS) ctx.uncertain(`${u.name} offers more than ${MAX_LIBRARY_EXPORTS} functions and classes to other programs. Only the first ${MAX_LIBRARY_EXPORTS} are listed.`);
  }
}
