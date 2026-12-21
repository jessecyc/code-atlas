/** Programs of the project that the code starts, with the argument they are started with when it is written down. */
import { argumentNames, type Given } from '../flows/given.js';
import type { ParsedFactProvider } from '../flows/facts-parsed.js';
import { itemsOf, splitArguments, type TraceNode } from '../flows/trace.js';

export interface StartedProgram {
  script: string;
  given: Given;
}

const FILLED_IN = '…';

export function startedPrograms(p: ParsedFactProvider, root: TraceNode, textOf: (path: string) => string): StartedProgram[] {
  const items = [...itemsOf(root)];
  // a function that is called again may be handed something else the second time
  const calledAgain = new Set(items.flatMap(({ item }) => (item.kind === 'call' && !item.body && item.seen ? [item.seen] : [])));
  return items.flatMap(({ node, item }): StartedProgram[] => {
    if (item.kind !== 'fact' || item.ev.type !== 'process' || !item.ev.script || !p.scope(`mod:${item.ev.script}`)) return [];
    const { script, command, line } = item.ev;
    const names = argumentNames(textOf(script));
    const argument = names.length ? argumentOf(p, node, script, command, line, calledAgain) : null;
    return [{ script, given: argument === null ? {} : { argument: { path: script, values: new Map(names.map((n) => [n, argument])) } } }];
  });
}

/** `node update.mjs apply` is written down; in `["node", "update.mjs", command]` the caller hands over `command` */
function argumentOf(p: ParsedFactProvider, node: TraceNode, script: string, command: string | null, line: number, calledAgain: ReadonlySet<TraceNode>): string | null {
  const [, first] = command?.split(script) ?? [];
  const written = first?.trim().split(/\s+/)[0];
  if (!written) return null;
  if (written !== FILLED_IN) return written;
  const file = script.split('/').pop()!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const name = new RegExp(`${file}["'\`)\\]\\s]*,\\s*([A-Za-z_$][\\w$]*)\\s*[,\\])]`).exec(p.lineText(node.scope.path, line) ?? '')?.[1];
  for (let at: TraceNode | null = name ? node : null; at; at = at.parent) {
    const index = p.params(at.scope.id).indexOf(name!);
    if (index < 0) continue;
    return calledAgain.has(at) ? null : (/^(["'`])([\w-]+)\1$/.exec(splitArguments(at.call?.args ?? '')[index]?.trim() ?? '')?.[2] ?? null);
  }
  return null;
}
