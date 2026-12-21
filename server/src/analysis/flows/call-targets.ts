/**
 * Which project function a call runs. A call is followed only when the code shows it:
 *   1. the parsers or the architecture build resolved it
 *   2. this./self. method, function of the same file, imported name, member of an imported module or class
 *   3. the calling file reaches exactly one class with this method through its imports, and the receiver is named
 *      after it or the method has a name of its own (labelled inferred: the type of the receiver is not written down)
 * No call leads into another language, into a file without an import path to it, or to a function that is not a
 * method of a class, so `res.send()` never becomes a function `send` of another program.
 */
import type { ParsedFile, ParsedImport, SymbolInfo } from '@codeatlas/shared';
import { calleeSegments, isBuiltinRoot, isNoiseMember } from './classify.js';
import type { CallResolution } from './types.js';

export interface CallTarget {
  target: string | null;
  resolution: CallResolution;
  candidates?: string[];
  rationale?: string;
}

/** What the resolver needs to know about the project. */
export interface SymbolTable {
  file(path: string): ParsedFile | undefined;
  symbol(id: string): SymbolInfo | undefined;
  symbolsInFile(path: string): SymbolInfo[];
  symbolsNamed(name: string): SymbolInfo[];
  isExternalRoot(path: string, identifier: string): boolean;
}

/** shorter method names (`get`, `run`, `send`) are too common to mean one class */
const MIN_UNIQUE_NAME = 5;
/** names that half the libraries use: one class of the project with such a method proves nothing */
const COMMON_METHOD = new Set(
  ('listen stream close connect execute executemany commit rollback query fetch fetchone fetchall request render start parse batch write watch subscribe publish invoke create update delete insert ' +
    'remove clear reset handle process store search count filter apply build check print flush submit login logout register route mount compile train predict transform score encode decode forward ' +
    'backward detach evaluate fit_transform begin cursor scalar scalars first exists raise_for_status iter_lines transaction prepare finalize serialize validate format').split(' '),
);
const CALLABLE_KINDS = new Set(['function', 'method', 'class', 'route-handler', 'component', 'variable', 'constant']);
const NONE: CallTarget = { target: null, resolution: 'none' };
const found = (s: SymbolInfo): CallTarget => ({ target: s.id, resolution: 'static' });

function fileStem(path: string): string {
  return (path.split('/').pop() ?? path).replace(/\.[^.]+$/, '').toLowerCase();
}

/** languages that can call each other */
export function languageFamily(path: string): 'python' | 'javascript' | 'other' {
  if (/\.(pyi?|ipynb)$/i.test(path)) return 'python';
  return /\.([mc]?[jt]sx?|vue|svelte|html?)$/i.test(path) ? 'javascript' : 'other';
}

/** endings that say what a class is for: a receiver `sessions` can be a `SessionRepository`, never a `SessionError` */
const ROLE = /(repository|repo|service|store|cache|client|manager|registry|controller|handler|runner|model|dao|api|db|queue|provider|adapter|gateway|pipeline|engine|agent|system|loader|builder)$/;
const looseName = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/ies$/, 'y').replace(/s$/, '');
const sameRole = (a: string, b: string): boolean => a === b || (/^repo(sitory)?$/.test(a) && /^repo(sitory)?$/.test(b));

function namedAfter(receiver: string, className: string): boolean {
  const r = looseName(receiver);
  const c = looseName(className);
  const role = ROLE.exec(c)?.[1];
  return r.length >= 2 && (r === c || (role !== undefined && (r === looseName(c.slice(0, -role.length)) || sameRole(r, role))));
}

export class CallTargets {
  private readonly reach = new Map<string, Set<string>>();

  constructor(private readonly table: SymbolTable) {}

  resolve(ownerId: string, f: ParsedFile, callee: string, known: string | null): CallTarget {
    if (known && this.table.symbol(known)) return { target: known, resolution: 'static' };
    const segs = calleeSegments(callee);
    if (!segs.length) return NONE;
    const name = segs[segs.length - 1];
    const owner = this.table.symbol(ownerId);
    const recorded = owner?.calls.find((t) => this.table.symbol(t)?.name === name);
    if (recorded) return { target: recorded, resolution: 'static' };
    if (segs.length === 1) return this.byName(ownerId, owner, f, name);
    const own = segs[0] === 'this' || segs[0] === 'self';
    // `self.x()` can only mean the class itself; `self.repo.x()` means a field, whose name may tell the class
    if (own && segs.length === 2) return this.ownMethod(owner, name);
    if (!own) {
      const member = this.ofModule(f, segs[0], name);
      if (member) return found(member);
      if (isBuiltinRoot(segs[0]) || this.table.isExternalRoot(f.path, segs[0])) return NONE;
    }
    return this.byReceiver(ownerId, f, segs, name);
  }

  private ownMethod(owner: SymbolInfo | undefined, name: string): CallTarget {
    const classId = owner?.kind === 'class' ? owner.id : owner?.parentId;
    const m = owner && classId ? this.member(owner.path, name, classId) : undefined;
    return m ? found(m) : NONE;
  }

  /** bare name: same file, then imported by name, then the function itself */
  private byName(ownerId: string, owner: SymbolInfo | undefined, f: ParsedFile, name: string): CallTarget {
    // cls(...) inside a classmethod constructs the enclosing class
    const ownClass = owner?.parentId ? this.table.symbol(owner.parentId) : undefined;
    if (name === 'cls' && ownClass?.kind === 'class') return found(ownClass);
    const local = this.visibleFrom(owner, f.path, name);
    if (local && local.id !== ownerId) return found(local);
    for (const imp of f.imports) {
      if (!imp.resolvedPath || imp.isExternal || !imp.names.includes(name)) continue;
      const t = this.topLevel(imp.resolvedPath, name);
      if (t) return found(t);
      // default import bound to this name: the file's single exported function
      const exported = this.callables(imp.resolvedPath).filter((s) => s.exported && !s.parentId);
      if (exported.length === 1) return found(exported[0]);
    }
    return local ? found(local) : NONE;
  }

  /** module.member() / Class.member() on an imported or local module or class */
  private ofModule(f: ParsedFile, root: string, name: string): SymbolInfo | undefined {
    const path = importOf(f, root)?.resolvedPath;
    if (path) {
      const direct = this.topLevel(path, name);
      if (direct) return direct;
      const cls = this.topLevel(path, root);
      const member = cls && this.member(path, name, cls.id);
      if (member) return member;
    }
    const localClass = this.table.symbolsInFile(f.path).find((s) => s.name === root && s.kind === 'class');
    return localClass && this.member(f.path, name, localClass.id);
  }

  private byReceiver(ownerId: string, f: ParsedFile, segs: string[], name: string): CallTarget {
    const receiver = segs[segs.length - 2];
    const reachable = this.reachableFrom(f.path);
    const members = this.table.symbolsNamed(name).filter((s) => s.id !== ownerId && this.isMember(s) && languageFamily(s.path) === languageFamily(f.path) && reachable.has(s.path));
    const named = members.filter((s) => namedAfter(receiver, this.table.symbol(s.parentId!)!.name));
    if (named.length === 1) {
      return {
        target: named[0].id,
        resolution: 'inferred',
        rationale: `\`${segs.slice(0, -1).join('.')}\` has no written type; \`${named[0].qualifiedName}\` is the only method \`${name}\` of a class with that name among the files this one imports.`,
      };
    }
    const [only] = members;
    if (members.length === 1 && name.length >= MIN_UNIQUE_NAME && !isNoiseMember(name) && !COMMON_METHOD.has(name)) {
      return {
        target: only.id,
        resolution: 'inferred',
        rationale: `\`${segs.slice(0, -1).join('.')}\` has no written type; \`${only.qualifiedName}\` is the only method \`${name}\` of all classes among the files this one imports.`,
      };
    }
    return named.length > 1 && !isNoiseMember(name) ? { target: null, resolution: 'none', candidates: named.slice(0, 5).map((c) => c.id) } : NONE;
  }

  /** a method of a class, not a function that happens to sit inside another one */
  private isMember(s: SymbolInfo): boolean {
    return !!s.parentId && this.table.symbol(s.parentId)?.kind === 'class';
  }

  /** files that are loaded when this one is */
  private reachableFrom(path: string): Set<string> {
    const known = this.reach.get(path);
    if (known) return known;
    const out = new Set([path]);
    this.reach.set(path, out);
    for (const p of out) for (const i of this.table.file(p)?.imports ?? []) if (i.resolvedPath) out.add(i.resolvedPath);
    return out;
  }

  private callables(path: string): SymbolInfo[] {
    return this.table.symbolsInFile(path).filter((s) => CALLABLE_KINDS.has(s.kind));
  }

  private isTopLevel(s: SymbolInfo): boolean {
    const parent = s.parentId ? this.table.symbol(s.parentId) : undefined;
    return !parent || parent.kind === 'module';
  }

  private topLevel(path: string, name: string): SymbolInfo | undefined {
    return this.callables(path).find((s) => s.name === name && this.isTopLevel(s));
  }

  private member(path: string, name: string, parentId: string): SymbolInfo | undefined {
    return this.callables(path).find((s) => s.name === name && s.parentId === parentId);
  }

  /** a function of the file that can be called by its bare name here: top level, or inside a function around the caller */
  private visibleFrom(owner: SymbolInfo | undefined, path: string, name: string): SymbolInfo | undefined {
    const around = new Set<string>();
    for (let s = owner; s && !around.has(s.id); s = s.parentId ? this.table.symbol(s.parentId) : undefined) if (s.kind !== 'class') around.add(s.id);
    const named = this.callables(path).filter((s) => s.name === name);
    return named.find((s) => s.parentId && around.has(s.parentId)) ?? named.find((s) => this.isTopLevel(s));
  }
}

function importOf(f: ParsedFile, root: string): ParsedImport | undefined {
  return f.imports.find((imp) => {
    if (!imp.resolvedPath || imp.isExternal) return false;
    if (imp.names.includes(root)) return true;
    const spec = imp.specifier.split(/[/.]/).filter(Boolean).pop()?.toLowerCase();
    return fileStem(imp.resolvedPath) === root.toLowerCase() || spec === root.toLowerCase();
  });
}
