/**
 * Which files only help to develop the project: tests, helper folders the app neither starts nor uses (units.ts), and
 * programs that only a check, build or release command starts, with the files nobody else uses.
 *
 * What such a file does is not what the app does. Its requests, settings and files are no facts about the app, and the
 * map draws no arrow for them; the files themselves are listed like all others.
 */
import type { BuildContext } from './context.js';
import { startCommands } from './starts.js';
import { dirname, joinPath, normalizePath } from './util.js';

/** names everybody gives to commands that check, build or prepare */
const UPKEEP =
  /^(pre|post)?(test|tests|lint|format|fmt|typecheck|type-check|tsc|check|validate|verify|doctor|build|clean|setup|install|prepare|ci|e2e|coverage|docs|help|release|publish|deploy|scan|watch|analyze|size|storybook|generate|codegen|migrate)\b/;

export const isUpkeepName = (command: string): boolean => UPKEEP.test(command);

const helpers = new WeakMap<BuildContext, Set<string>>();

/** Use it only after the parts are known (units.ts). */
export function isTooling(ctx: BuildContext, path: string): boolean {
  if (ctx.files.get(path)?.inv.fileClass === 'test') return true;
  const unit = ctx.unitOfFile.get(path);
  if (ctx.units.some((u) => u.id === unit && u.scope === 'development')) return true;
  if (!helpers.has(ctx)) helpers.set(ctx, upkeepFiles(ctx));
  return helpers.get(ctx)!.has(path);
}

/** Programs of upkeep commands and what they import, without everything that other code or another command uses. */
function upkeepFiles(ctx: BuildContext): Set<string> {
  const scripts = ctx.src.manifests.filter((m) => m.ecosystem !== 'ci' && m.ecosystem !== 'pypi').flatMap((m) => m.scripts.map((s) => ({ upkeep: isUpkeepName(s.name), files: filesIn(ctx, dirname(m.path), s.command) })));
  const started = startCommands(ctx).filter((c) => !ctx.src.manifests.some((m) => m.path === c.path)).flatMap((c) => filesIn(ctx, dirname(c.path), c.text));
  const wanted = new Set([...started, ...scripts.filter((s) => !s.upkeep).flatMap((s) => s.files)]);
  const found = new Set(scripts.filter((s) => s.upkeep).flatMap((s) => s.files));
  // a check also loads what it checks: the tests, and the parts of the app
  const helps = (path: string) => ctx.files.get(path)?.inv.fileClass !== 'test';
  for (const path of found) {
    if (!helps(path)) continue;
    for (const next of usedBy(ctx, path)) if (ctx.unitOfFile.get(next) === ctx.unitOfFile.get(path) && !ctx.parsedByPath.get(next)?.routes.length) found.add(next);
  }

  const keep = (path: string) => {
    if (!found.delete(path)) return;
    for (const next of usedBy(ctx, path)) keep(next);
  };
  for (const path of wanted) keep(path);
  for (const p of ctx.parsedFiles()) if (!found.has(p.path) && ctx.files.get(p.path)?.inv.fileClass !== 'test') for (const next of usedBy(ctx, p.path)) keep(next);
  return found;
}

/** files a program imports or starts */
function usedBy(ctx: BuildContext, path: string): string[] {
  const p = ctx.parsedByPath.get(path);
  return [...(p?.imports ?? []).flatMap((i) => i.resolvedPath ?? []), ...(p?.processStarts ?? []).flatMap((s) => s.script ?? [])];
}

/** program files a command line names: `node scripts/check.mjs` */
function filesIn(ctx: BuildContext, folder: string, command: string): string[] {
  const words = command.replace(/\\/g, '/').replace(/%~dp0/g, '').split(/[\s;&|"']+/);
  return words.map((w) => normalizePath(joinPath(folder, w))).filter((path) => ctx.parsedByPath.has(path));
}
