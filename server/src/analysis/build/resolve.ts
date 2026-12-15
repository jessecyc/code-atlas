/**
 * Builder-side call resolution (heuristic, labelled as such).
 *
 * Parsers resolve what they can syntactically. This step resolves the remaining
 * simple callee expressions (`validateTask`, `taskService.create`, `self.repo.save`)
 * through the file's own symbols and its internal imports. Only unambiguous matches
 * are accepted. Resolved calls are written back into ParsedCall.resolvedSymbolId and
 * SymbolInfo.calls so the flow builder sees the same call graph, and are remembered
 * in ctx.heuristicCalls so edges built from them are marked 'inferred'.
 */
import type { ParsedCall, ParsedFile, ParsedImport, SymbolInfo } from '@codeatlas/shared';
import type { BuildContext } from './context.js';
import { basename, dirname, looseKey, stem } from './util.js';

const CALLABLE = new Set(['function', 'method', 'class', 'component', 'route-handler']);
const SUFFIXES = ['routes', 'router', 'route', 'controllers', 'controller', 'handlers', 'handler', 'services', 'service', 'module', 'api', 'blueprint', 'bp', 'views', 'view'];

/** logical module name of an import: "./services/taskService" -> "taskService", "app.services.search" -> "search" */
export function moduleNameOf(imp: ParsedImport): string {
  if (imp.resolvedPath) {
    const b = stem(imp.resolvedPath);
    if (b === 'index' || b === '__init__') return basename(dirname(imp.resolvedPath)) || b;
    return b;
  }
  const spec = imp.specifier.replace(/\/+$/, '');
  if (spec.includes('/')) return stem(spec);
  if (!spec.startsWith('.') && spec.includes('.')) return spec.split('.').pop() ?? spec;
  return stem(spec.replace(/^\.+/, '')) || spec;
}

function stripSuffixes(k: string): string {
  let cur = k;
  for (let changed = true; changed; ) {
    changed = false;
    for (const s of SUFFIXES) {
      if (cur.length > s.length + 1 && cur.endsWith(s)) {
        cur = cur.slice(0, -s.length);
        changed = true;
      }
    }
  }
  return cur.endsWith('s') && cur.length > 3 ? cur.slice(0, -1) : cur;
}

/**
 * Find the import that most plausibly binds the local identifier `ident`.
 * Named imports match exactly; module bindings (default / namespace / require / python
 * module import) match by module file name (loosely, e.g. taskRoutes ~ routes/tasks.js).
 */
export function findImportForBinding(file: ParsedFile, ident: string): ParsedImport | null {
  const named = file.imports.filter((i) => !i.isExternal && i.names.includes(ident));
  if (named.length === 1) return named[0];
  if (named.length > 1) return named.find((i) => i.resolvedPath) ?? named[0];

  const a = looseKey(ident);
  const internal = file.imports.filter((i) => !i.isExternal);
  const strong = internal.filter((i) => looseKey(moduleNameOf(i)) === a);
  if (strong.length === 1) return strong[0];
  if (strong.length > 1) return null;
  const sa = stripSuffixes(a);
  if (!sa) return null;
  const weak = internal.filter((i) => {
    const sb = stripSuffixes(looseKey(moduleNameOf(i)));
    return sb === sa;
  });
  return weak.length === 1 ? weak[0] : null;
}

function unique<T>(items: T[]): T | null {
  return items.length === 1 ? items[0] : null;
}

function isTopLevel(ctx: BuildContext, s: SymbolInfo): boolean {
  return !s.parentId || !ctx.symbolById.has(s.parentId);
}

/** For Python "from pkg import module": the import resolves to pkg/__init__.py, the module is a sibling file. */
function moduleFileFor(ctx: BuildContext, imp: ParsedImport, head: string): string | null {
  const t = imp.resolvedPath;
  if (!t) return null;
  if (basename(t) === '__init__.py') {
    const sibling = `${dirname(t)}/${head}.py`;
    if (ctx.symbolsByFile.has(sibling)) return sibling;
    const pkgInit = `${dirname(t)}/${head}/__init__.py`;
    if (ctx.symbolsByFile.has(pkgInit)) return pkgInit;
  }
  return t;
}

function resolveCallee(ctx: BuildContext, file: ParsedFile, call: ParsedCall): string | null {
  const text = call.callee.trim().replace(/^await\s+/, '').replace(/^new\s+/, '');
  if (!/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(text)) return null;
  const parts = text.split('.');
  const local = ctx.symbolsByFile.get(file.path) ?? [];

  // this.x() / self.x() -> method of the enclosing class
  if (parts[0] === 'this' || parts[0] === 'self' || parts[0] === 'cls') {
    if (parts.length !== 2) return null;
    const caller = call.fromSymbolId ? ctx.symbolById.get(call.fromSymbolId) : undefined;
    const cls = caller?.parentId;
    if (!cls) return null;
    return unique(local.filter((s) => s.parentId === cls && s.name === parts[1] && CALLABLE.has(s.kind)))?.id ?? null;
  }

  if (parts.length === 1) {
    const name = parts[0];
    const own = unique(local.filter((s) => s.name === name && CALLABLE.has(s.kind) && isTopLevel(ctx, s)));
    if (own) return own.id;
    const imp = file.imports.find((i) => !i.isExternal && i.resolvedPath && i.names.includes(name));
    if (!imp?.resolvedPath) return null;
    const target = moduleFileFor(ctx, imp, name) ?? imp.resolvedPath;
    const tsyms = ctx.symbolsByFile.get(target) ?? [];
    const cands = tsyms.filter((s) => s.name === name && CALLABLE.has(s.kind) && isTopLevel(ctx, s));
    const exported = cands.filter((s) => s.exported);
    return (unique(exported) ?? unique(cands))?.id ?? null;
  }

  if (parts.length !== 2) return null;
  const [head, member] = parts;

  // static method on a class defined in the same file
  const localClass = unique(local.filter((s) => s.name === head && s.kind === 'class' && isTopLevel(ctx, s)));
  if (localClass) {
    return unique(local.filter((s) => s.parentId === localClass.id && s.name === member))?.id ?? null;
  }

  const imp = findImportForBinding(file, head);
  if (!imp?.resolvedPath) return null;
  const target = imp.names.includes(head) ? (moduleFileFor(ctx, imp, head) ?? imp.resolvedPath) : imp.resolvedPath;
  const tsyms = ctx.symbolsByFile.get(target) ?? [];
  if (tsyms.length === 0) return null;

  if (imp.names.includes(head)) {
    // named import of a class / instance / submodule
    const cls = unique(tsyms.filter((s) => s.name === head && s.kind === 'class'));
    if (cls) return unique(tsyms.filter((s) => s.parentId === cls.id && s.name === member))?.id ?? null;
    const qualified = unique(tsyms.filter((s) => s.qualifiedName === `${head}.${member}`));
    if (qualified) return qualified.id;
  }
  // module binding: top-level function first
  const top = unique(tsyms.filter((s) => s.name === member && CALLABLE.has(s.kind) && isTopLevel(ctx, s)));
  if (top) return top.id;
  // `module.exports = new TaskService()` / exported instance: method of the only class defining it
  const methods = tsyms.filter((s) => s.name === member && s.kind === 'method');
  if (methods.length > 0 && new Set(methods.map((m) => m.parentId)).size === 1) return methods[0].id;
  const qual = unique(tsyms.filter((s) => s.qualifiedName.endsWith(`.${member}`) && CALLABLE.has(s.kind)));
  return qual?.id ?? null;
}

/**
 * Resolve remaining simple calls. Returns the number of calls resolved by the builder.
 * Parser-resolved calls are also mirrored into SymbolInfo.calls for consistency.
 */
export function resolveCalls(ctx: BuildContext): number {
  let resolved = 0;
  for (const file of ctx.parsedFiles()) {
    for (const call of file.calls) {
      let target = call.resolvedSymbolId;
      if (!target) {
        target = resolveCallee(ctx, file, call);
        if (!target || target === call.fromSymbolId) continue;
        call.resolvedSymbolId = target;
        ctx.heuristicCalls.add(`${call.fromSymbolId ?? `file:${file.path}`}->${target}`);
        resolved++;
      }
      const caller = call.fromSymbolId ? ctx.symbolById.get(call.fromSymbolId) : undefined;
      if (caller && ctx.symbolById.has(target)) {
        if (!caller.calls.includes(target)) caller.calls.push(target);
        const idx = caller.unresolvedCalls.indexOf(call.callee);
        if (idx >= 0) caller.unresolvedCalls.splice(idx, 1);
      }
    }
  }
  return resolved;
}
