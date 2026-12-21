/**
 * What the Docker setup and the program files beside the app do when somebody or something starts them. The other facts
 * are about the app; without these lines a reader could think that nothing else can happen.
 */
import type { BeforeRunFacts, FactRef, StartFact } from '@codeatlas/shared';
import type { ComposeServiceFacts } from '../parsers/infra.js';
import { folderOf, nameOf, uniqueRefs, type FactsContext } from './context.js';
import { cleanPath } from './places.js';
import { codeStarts, programName, scriptChanges, scriptStarts, type Started } from './programs.js';
import { hostOf, isRealSite } from './services.js';
import { composePorts } from './settings.js';

type Tool = NonNullable<BeforeRunFacts['tools']>[number];

/** Checks, helper scripts and other parts that the app does without; tests are left out, they run the app itself. */
export function toolsBeside(ctx: FactsContext, scripts: FactRef[]): Tool[] {
  const inCode = [...ctx.modules.keys()].filter((p) => ctx.isRunnable(p) && !ctx.isApp(p)).map((path) => toolOf(ctx, path));
  const inScripts = scripts.map(({ path }): Tool => {
    const { runs, refs } = runsOf(scriptStarts(ctx, path));
    const { saves, deletes } = scriptChanges(ctx, path);
    return { path, runs, contacts: [], asksAi: false, saves: saves.length > 0, deletes: deletes.length > 0, refs: uniqueRefs([...refs, ...saves, ...deletes]) };
  });
  return [...inCode, ...inScripts].filter((t) => t.runs.length || t.contacts.length || t.asksAi || t.saves || t.deletes).sort((a, b) => a.path.localeCompare(b.path));
}

function runsOf(starts: Started[]): Pick<Tool, 'runs' | 'refs'> {
  const named = starts.flatMap((s) => (s.words ? [{ text: commandText(s.words), ref: s.ref }] : []));
  return { runs: [...new Set(named.map((n) => n.text))], refs: uniqueRefs(named.map((n) => n.ref)) };
}

/** "npm install --no-audit" is "npm install": the program and at most two words before the first option */
function commandText(words: string[]): string {
  const rest = words.slice(1, 3);
  const end = rest.findIndex((w) => /^[-/]|[*<\0]/.test(w));
  return [programName(words)!, ...(end < 0 ? rest : rest.slice(0, end))].join(' ');
}

function toolOf(ctx: FactsContext, path: string): Tool {
  const only = (p: string) => p === path;
  const at = (x: { line: number }) => ctx.ref(path, x.line);
  const { runs, refs } = runsOf(codeStarts(ctx, only));
  const asked = ctx.found('requests', only).flatMap((r) => sitesOf(ctx.values(r.url, r)).map((host) => ({ host, ref: at(r) })));
  const ai = ctx.found('aiCalls', only);
  const changes = ctx.found('files', only).filter((f) => f.op !== 'read' && !ctx.values(f.place, f).some((v) => v.startsWith('<temp>')));
  return {
    path,
    runs,
    contacts: [...new Set(asked.map((a) => a.host))],
    asksAi: ai.length > 0,
    saves: changes.some((f) => f.op === 'write'),
    deletes: changes.some((f) => f.op === 'delete'),
    refs: uniqueRefs([...refs, ...asked.map((a) => a.ref), ...ai.map(at), ...changes.map(at)]),
  };
}

const sitesOf = (urls: string[]): string[] => urls.flatMap((url) => hostOf(url) ?? []).filter((h) => isRealSite(h) && !/[*<]/.test(h));

// ---------------------------------------------------------------------------------------------------------------
// Docker
// ---------------------------------------------------------------------------------------------------------------

/** the images of databases run every script in this folder once, when they create their data */
const RUN_ONCE = /^\/docker-entrypoint-initdb\.d(\/|$)/;

/** Scripts a container runs by itself: handed to a database image, or named as what the container starts. */
export function scriptsInDocker(ctx: FactsContext, scripts: FactRef[], starts: StartFact[]): NonNullable<BeforeRunFacts['scriptsInDocker']> {
  return setupsOf(ctx, starts).flatMap((path) => {
    const compose = ctx.input.ctx.parsedByPath.get(path)?.extra?.compose as { services?: ComposeServiceFacts[] } | undefined;
    return (compose?.services ?? []).flatMap((s) => {
      const entry = (f: FactRef, once: boolean, written: string) => ({ path: f.path, service: s.name, once, at: { path, line: lineWith(ctx, path, s.line, written) } });
      const mounted = s.volumes.flatMap((v) => {
        const [from, to = ''] = v.split(':');
        const own = cleanPath(`${folderOf(path)}/${from}`);
        return from.startsWith('.') && RUN_ONCE.test(to) ? scripts.filter((f) => f.path === own || f.path.startsWith(`${own}/`)).map((f) => entry(f, true, from)) : [];
      });
      const words = new Set([s.entrypoint, s.command].join(' ').split(/[\s"',[\]]+/).map(nameOf));
      return [...mounted, ...scripts.filter((f) => words.has(nameOf(f.path))).map((f) => entry(f, false, nameOf(f.path)))];
    });
  });
}

/** the first line of a service that holds the text */
function lineWith(ctx: FactsContext, path: string, from: number, text: string): number {
  const found = ctx.lines(path).slice(from - 1).findIndex((l) => l.includes(text));
  return found < 0 ? from : from + found;
}

export function dockerPorts(ctx: FactsContext, starts: StartFact[]): NonNullable<BeforeRunFacts['dockerPorts']> {
  return setupsOf(ctx, starts).flatMap((path) => composePorts(ctx.contents.get(path) ?? '').map(({ line, ...port }) => ({ ...port, ref: { path, line } })));
}

/** the Docker setups that are a way to start the project */
const setupsOf = (ctx: FactsContext, starts: StartFact[]): string[] => starts.filter((s) => s.kind === 'docker').map((s) => s.ref.path).filter((p) => ctx.contents.has(p));
