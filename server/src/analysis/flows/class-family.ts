/**
 * Which methods a call can reach when the receiver is a base class or a Python Protocol: the code picks the class
 * while it runs, but the classes it can pick from are written in the project.
 */
import type { SymbolInfo } from '@codeatlas/shared';
import type { FactProvider } from './types.js';

/** bases that only describe a class and define no method one could call */
const DESCRIBING_BASE = /^(object|ABC|Protocol|Generic|NamedTuple|TypedDict|Enum|EventTarget)$/;
const CONSTRUCTOR = /^(constructor|__init__|__post_init__)$/;

export class ClassFamily {
  private classes: SymbolInfo[] | null = null;
  private readonly baseNames = new Map<string, string[]>();
  private readonly membersOf = new Map<string, SymbolInfo[]>();

  constructor(private readonly p: FactProvider) {}

  /** names of the classes a class is built on, as written */
  bases(cls: SymbolInfo): string[] {
    const known = this.baseNames.get(cls.id);
    if (known) return known;
    const list = /\(([^)]*)\)/.exec(cls.signature ?? '')?.[1] ?? this.p.classHeader?.(cls) ?? '';
    const names = list.split(',').map((b) => b.trim().replace(/[[<(].*$/, '').split('.').pop() ?? '').filter((b) => /^[A-Za-z_$][\w$]*$/.test(b));
    this.baseNames.set(cls.id, names);
    return names;
  }

  /** a method nobody in the project defines may come from a library class further up */
  inheritsFromLibrary(cls: SymbolInfo): boolean {
    return this.bases(cls).some((b) => !DESCRIBING_BASE.test(b) && !this.p.symbolsNamed(b).some((s) => s.kind === 'class'));
  }

  members(cls: SymbolInfo): SymbolInfo[] {
    let list = this.membersOf.get(cls.id);
    if (!list) this.membersOf.set(cls.id, (list = this.p.symbolsInFile(cls.path).filter((s) => s.parentId === cls.id)));
    return list;
  }

  constructorOf(cls: SymbolInfo): SymbolInfo | undefined {
    return this.members(cls).find((m) => CONSTRUCTOR.test(m.name));
  }

  /** the versions of a method that can run instead of this one, one per class */
  versionsOf(method: SymbolInfo): { method: SymbolInfo; cls: SymbolInfo }[] {
    const cls = method.parentId ? this.p.scope(method.parentId)?.symbol : undefined;
    if (cls?.kind !== 'class' || CONSTRUCTOR.test(method.name)) return [];
    const fits = this.bases(cls).includes('Protocol') ? this.fitsProtocol(cls) : () => false;
    return this.allClasses()
      .filter((c) => c.id !== cls.id && (this.extends(c, cls.name) || fits(c)))
      .flatMap((c) => {
        const own = this.members(c).find((m) => m.name === method.name);
        return own ? [{ method: own, cls: c }] : [];
      });
  }

  /** a class fits a Python Protocol when it has every field and method the Protocol describes, with the same parameters */
  private fitsProtocol(protocol: SymbolInfo): (cls: SymbolInfo) => boolean {
    const methods = this.members(protocol).filter((m) => m.kind === 'method' && !m.name.startsWith('_'));
    const fields = this.linesOf(protocol).flatMap((l) => /^\s+([A-Za-z_]\w*)\s*:\s*[\w[\]., |"']+$/.exec(l)?.[1] ?? []);
    return (cls) => {
      if (this.bases(cls).includes('Protocol') || !methods.length) return false;
      const own = this.members(cls);
      const text = this.linesOf(cls);
      return (
        methods.every((d) => own.some((m) => m.name === d.name && this.p.params(d.id).every((x) => this.p.params(m.id).includes(x)))) &&
        fields.every((x) => own.some((m) => m.name === x) || text.some((l) => new RegExp(`^\\s+(self\\.)?${x}\\s*[:=]`).test(l)))
      );
    };
  }

  private linesOf(cls: SymbolInfo): string[] {
    const lines: string[] = [];
    for (let n = cls.startLine + 1; n <= cls.endLine; n++) lines.push(this.p.lineText?.(cls.path, n) ?? '');
    return lines;
  }

  private extends(cls: SymbolInfo, base: string, seen = new Set<string>()): boolean {
    if (seen.has(cls.id)) return false;
    seen.add(cls.id);
    const bases = this.bases(cls);
    return bases.includes(base) || bases.some((b) => this.p.symbolsNamed(b).some((s) => s.kind === 'class' && this.extends(s, base, seen)));
  }

  private allClasses(): SymbolInfo[] {
    return (this.classes ??= this.p.classes?.() ?? []);
  }
}
