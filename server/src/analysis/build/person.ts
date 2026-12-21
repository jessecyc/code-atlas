/**
 * The person on the map: what they open, start, run or type. One box only: who uses the app (customers, staff,
 * developers) is not written in the code, what there is to open and to start is.
 */
import { commandsOf, programLine } from '../doors/command-lines.js';
import type { BuildContext, Proof, UnitInfo } from './context.js';
import { isTooling } from './tooling.js';
import { productCode } from './units.js';
import { listText } from './util.js';

export const PERSON_ID = 'actor:user';

interface PersonAction {
  unit: UnitInfo;
  verb: 'opens' | 'starts' | 'runs' | 'types commands for';
  /** "with npm start, start.bat", "ledger ask, ledger serve and 13 more" */
  detail: string;
  proof: Proof[];
}

/** What a person does with each part of the app, in the order of the parts. */
export function personActions(ctx: BuildContext): PersonAction[] {
  const product = ctx.units.filter((u) => u.scope === 'product');
  const actions = product.flatMap((u): PersonAction[] => {
    const commands = u.kind === 'cli' || u.kind === 'notebook' ? [] : commandsIn(ctx, u);
    const typed = listText(commands.map((c) => c.typed), 2);
    if (u.tags.includes('web-ui') && ['client', 'service'].includes(u.kind)) return [{ unit: u, verb: 'opens', detail: typed && `or types ${typed}`, proof: [...u.proof.slice(0, 1), ...commands].slice(0, 3) }];
    if (u.kind === 'cli') return [{ unit: u, verb: isStartProgram(ctx, u) ? 'starts' : 'runs', detail: startDetail(u), proof: startProof(ctx, u) }];
    if (u.kind === 'notebook') return [{ unit: u, verb: 'runs', detail: '', proof: u.proof.slice(0, 1) }];
    return typed ? [{ unit: u, verb: 'types commands for', detail: typed, proof: commands.slice(0, 3) }] : [];
  });
  if (actions.some((a) => a.verb === 'opens' || a.verb === 'starts')) return actions;
  // no page and no start program: the person starts the server or the job itself
  const servers = product.filter((u) => ['service', 'worker'].includes(u.kind) && startProof(ctx, u).length > 0);
  return [...actions, ...servers.map((unit): PersonAction => ({ unit, verb: 'starts', detail: startDetail(unit), proof: startProof(ctx, unit) }))];
}

/** the commands a person can type for a part that is more than a command-line program: `ledger ask` beside the server */
export function commandsIn(ctx: BuildContext, u: UnitInfo): (Proof & { typed: string })[] {
  return productCode(ctx, u).flatMap(({ parsed }) => {
    if (!parsed?.cliCommands.length || isTooling(ctx, parsed.path)) return [];
    const program = programLine(ctx, parsed);
    return commandsOf(ctx, parsed).flatMap((c) => (c.line === program ? [] : [{ typed: c.line, path: parsed.path, line: c.fact.line }]));
  });
}

/** named by a start command, and there is another part that runs: this one gets the app going */
export function isStartProgram(ctx: BuildContext, u: UnitInfo): boolean {
  return u.kind === 'cli' && u.startedBy.length > 0 && ctx.units.some((o) => o !== u && o.scope === 'product' && ['client', 'service'].includes(o.kind));
}

function startDetail(u: UnitInfo): string {
  const ways = [...new Set(u.startedBy.map((s) => s.label))];
  return ways.length ? `with ${listText(ways, 4)}` : '';
}

/** the commands that start the part, else its files that can be started directly */
function startProof(ctx: BuildContext, u: UnitInfo): Proof[] {
  const programs = (): Proof[] =>
    productCode(ctx, u)
      .filter((f) => f.parsed?.isMainModule && !/\.html?$/i.test(f.inv.path))
      .map((f) => ({ path: f.inv.path, line: f.parsed!.cliCommands[0]?.line ?? 1 }));
  const proof = u.startedBy.length ? u.startedBy : u.kind === 'cli' ? u.proof : programs();
  return proof.slice(0, 3).map(({ path, line }) => ({ path, line }));
}

/** Create the person and one `interacts` edge per action. */
export function buildPerson(ctx: BuildContext): void {
  const actions = personActions(ctx);
  if (actions.length === 0) return;
  ctx.addNode({
    id: PERSON_ID,
    kind: 'actor',
    level: 'A0',
    name: 'Person',
    parentId: null,
    layer: 'actor',
    summary: 'Someone who opens, starts or runs a part of this project.',
    evidence: { status: 'source-confirmed', method: 'deterministic', refs: actions.flatMap((a) => a.proof).map((p) => ctx.ref(p.path, p.line)), rationale: 'There is something to open, start or run.' },
    confidence: 1,
  });
  for (const a of actions) {
    ctx.addEdge({ kind: 'interacts', source: PERSON_ID, target: a.unit.id, label: a.verb, data: a.detail || undefined, refs: a.proof.map((p) => ctx.ref(p.path, p.line)) });
  }
}
