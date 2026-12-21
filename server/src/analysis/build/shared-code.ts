/**
 * What shared code stores and contacts, by the parts that use it.
 *
 * Shared code has no box on the first map. When a server calls `saveOrder()` of a shared folder and that function
 * writes to the database, the server writes to the database: the call in the server and the write in the shared
 * file are the two lines that show it. Calls are followed through functions and the methods of created classes.
 */
import type { ArchEdge } from '@codeatlas/shared';
import type { BuildContext, Proof } from './context.js';

interface SharedUse {
  /** the relationship of the shared code */
  edge: ArchEdge;
  /** the line of the part that leads there */
  from: Proof;
}

const isOutsideCode = (id: string): boolean => id.startsWith('store:') || id.startsWith('ext:');

export class SharedCode {
  /** function -> what it stores or contacts itself */
  private readonly effects = new Map<string, ArchEdge[]>();
  private readonly members = new Map<string, string[]>();

  constructor(private readonly ctx: BuildContext, private readonly isShared: (path: string) => boolean) {
    for (const e of ctx.edges.values()) {
      if (e.source.startsWith('sym:') && isOutsideCode(e.target)) this.effects.set(e.source, [...(this.effects.get(e.source) ?? []), e]);
    }
    for (const s of ctx.symbolById.values()) if (s.parentId) this.members.set(s.parentId, [...(this.members.get(s.parentId) ?? []), s.id]);
  }

  /** Everything the given files store or contact through calls into shared code. */
  effectsOf(files: string[]): SharedUse[] {
    return files.flatMap((path) =>
      (this.ctx.parsedByPath.get(path)?.calls ?? []).flatMap((c) => {
        const target = c.resolvedSymbolId ? this.ctx.symbolById.get(c.resolvedSymbolId) : undefined;
        if (!target || !this.isShared(target.path)) return [];
        return this.reachedFrom(target.id).map((edge) => ({ edge, from: { path, line: c.line } }));
      }),
    );
  }

  /**
   * The same by import only, for one store or service no call leads to: an object of the shared code is handed
   * around, so its methods cannot be followed, but the file that uses the store is loaded by this part.
   */
  importedEffectsOf(files: string[], target: string): SharedUse[] {
    const edges = [...this.ctx.edges.values()].filter((e) => e.target === target && e.source.startsWith('file:') && this.isShared(e.source.slice('file:'.length)));
    return files.flatMap((path) =>
      (this.ctx.parsedByPath.get(path)?.imports ?? []).flatMap((i) => {
        if (!i.resolvedPath || i.typeOnly || !this.isShared(i.resolvedPath)) return [];
        const loaded = this.loadedBy(i.resolvedPath);
        return edges.filter((e) => loaded.has(e.source.slice('file:'.length))).map((edge) => ({ edge, from: { path, line: i.line } }));
      }),
    );
  }

  /** stores and services the shared files use */
  targets(): Set<string> {
    return new Set([...this.ctx.edges.values()].filter((e) => isOutsideCode(e.target) && e.source.startsWith('file:') && this.isShared(e.source.slice('file:'.length))).map((e) => e.target));
  }

  private reachedFrom(symbolId: string): ArchEdge[] {
    const seen = new Set<string>([symbolId]);
    for (const id of seen) {
      for (const next of [...(this.ctx.symbolById.get(id)?.calls ?? []), ...(this.members.get(id) ?? [])]) {
        if (this.isShared(this.ctx.symbolById.get(next)?.path ?? '')) seen.add(next);
      }
    }
    return [...seen].flatMap((id) => this.effects.get(id) ?? []);
  }

  private loadedBy(path: string): Set<string> {
    const seen = new Set<string>([path]);
    for (const p of seen) for (const i of this.ctx.parsedByPath.get(p)?.imports ?? []) if (i.resolvedPath && !i.typeOnly && this.isShared(i.resolvedPath)) seen.add(i.resolvedPath);
    return seen;
  }
}
