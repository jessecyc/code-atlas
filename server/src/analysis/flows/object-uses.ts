/** Where the project makes objects of its classes, and which functions it hands to them. Read once, when first asked. */
import type { ParsedFile, SymbolInfo } from '@codeatlas/shared';
import type { CallTarget } from './call-targets.js';

/** What is needed to know about the project. */
export interface ProjectCode {
  allFiles(): ParsedFile[];
  text(path: string): string;
  symbol(id: string): SymbolInfo | undefined;
  symbolsInFile(path: string): SymbolInfo[];
  params(scopeId: string): string[];
  resolveCall(ownerId: string, f: ParsedFile, callee: string, resolvedSymbolId: string | null): CallTarget;
}

const TEST_FILE = /(^|\/)(tests?|__tests__)\/|[._-](test|spec)\.\w+$|(^|\/)(test_[^/]*|conftest\.py)$/i;
const NOT_CODE = /^\s*(#|\/\/|\*|\/\*|import\b|from\b|export\s*\{)/;

export class ObjectUses {
  private readonly made = new Map<string, boolean>();
  private kept: Map<string, Set<string>> | null = null;
  private onLoad: Set<string> | null = null;

  constructor(private readonly p: ProjectCode) {}

  /**
   * False when only the tests of the project name the class: a stand-in that no way through the app can meet. A line of
   * code that names it counts as a use, whatever it does.
   */
  canExist(cls: SymbolInfo): boolean {
    let known = this.made.get(cls.id);
    if (known === undefined) this.made.set(cls.id, (known = this.isNamed(cls)));
    return known;
  }

  private isNamed(cls: SymbolInfo): boolean {
    const name = new RegExp(`(?<![\\w$."'\`])${cls.name.replace(/\$/g, '\\$')}(?![\\w$"'\`])`);
    return this.p.allFiles().some((f) => {
      const text = this.p.text(f.path);
      if (TEST_FILE.test(f.path) || !text.includes(cls.name)) return false;
      const imported = f.imports.some((i) => i.names.includes(cls.name));
      return text.split('\n').some((line, i) => {
        const inside = f.path === cls.path && i + 1 >= cls.startLine && i + 1 <= cls.endLine;
        // a name by itself on a line continues an import
        return !inside && name.test(line) && !NOT_CODE.test(line) && !(imported && /^\s*[\w$]+\s*,?\s*$/.test(line));
      });
    });
  }

  /** an object of the class is made when a file is loaded, before any function runs: `CACHE = Cache()` */
  isMadeOnLoad(classId: string): boolean {
    this.onLoad ??= new Set(this.p.allFiles().flatMap((f) => (TEST_FILE.test(f.path) ? [] : f.calls.flatMap((c) => (c.fromSymbolId === null ? (this.p.resolveCall(`mod:${f.path}`, f, c.callee, c.resolvedSymbolId).target ?? []) : [])))));
    return this.onLoad.has(classId);
  }

  /** `Tool("search", self._search)` with a field `fn`: every function that is kept under that name */
  functionsKeptAs(field: string): string[] {
    this.kept ??= this.readKept();
    return [...(this.kept.get(field) ?? [])];
  }

  private readKept(): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>();
    for (const f of this.p.allFiles()) {
      for (const c of f.calls) {
        if (!c.passes?.length || TEST_FILE.test(f.path)) continue;
        const cls = this.p.symbol(this.p.resolveCall(c.fromSymbolId ?? `mod:${f.path}`, f, c.callee, c.resolvedSymbolId).target ?? '');
        if (cls?.kind !== 'class') continue;
        const fields = this.fieldsOf(cls);
        for (const { index, name, symbolId } of c.passes) {
          const field = name ?? fields[index ?? -1];
          if (field) out.set(field, (out.get(field) ?? new Set()).add(symbolId));
        }
      }
    }
    return out;
  }

  /** the parameters of the constructor, or the fields of a class that is only a list of them (a dataclass) */
  private fieldsOf(cls: SymbolInfo): string[] {
    const ctor = this.p.symbolsInFile(cls.path).find((s) => s.parentId === cls.id && /^(__init__|constructor)$/.test(s.name));
    if (ctor) return this.p.params(ctor.id);
    const lines = this.p.text(cls.path).split('\n').slice(cls.startLine, cls.endLine);
    return lines.flatMap((l) => /^\s+([A-Za-z_]\w*)\s*:\s*\S/.exec(l)?.[1] ?? []);
  }
}
