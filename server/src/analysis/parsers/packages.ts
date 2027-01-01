/**
 * Which package an object comes from: `getClient().beta.messages` -> getClient() returns `client` -> set to
 * `new Anthropic()` -> imported from "@anthropic-ai/sdk". Every step is written in the code; a name alone proves nothing.
 */
import type { SymbolInfo } from '@codeatlas/shared';
import type { PackageOrigin } from './callers.js';
import { returnTypeOf } from './common.js';
import type { Linker, Unit } from './link.js';
import { packageSpec } from './resolve.js';

const MAX_DEPTH = 12;
const CALL = '(...)';

export class PackageTracer {
  constructor(private readonly linker: Linker) {}

  trace(u: Unit, expr: string, scope: SymbolInfo | null, depth = 0): PackageOrigin | null {
    if (depth > MAX_DEPTH || !expr) return null;
    const text = expr.replace(/^(new|await) /, '');
    const call = text.indexOf(CALL);
    // getClient(...).beta.messages: what is read from an object of a package belongs to that package
    if (call > 0) return madeFrom(this.trace(u, text.slice(0, call), scope, depth + 1));
    if (/[()[\]\s]/.test(text)) return null;
    const named = this.linker.reference(u, text, scope);
    if (named?.kind === 'symbol' && (named.sym.kind === 'function' || named.sym.kind === 'method')) return this.result(named.unit, named.sym, depth);
    return this.variable(u, text.split('.'), scope, depth);
  }

  /** What a project function hands back: the objects it returns, else its return annotation. */
  private result(u: Unit, fn: SymbolInfo, depth: number): PackageOrigin | null {
    for (const returned of u.link.returned.get(fn) ?? []) {
      const found = this.trace(u, returned, fn, depth + 1);
      if (found) return madeFrom(found);
    }
    return madeFrom(this.trace(u, returnTypeOf(fn.signature ?? '') ?? '', null, depth + 1));
  }

  private variable(u: Unit, parts: string[], scope: SymbolInfo | null, depth: number): PackageOrigin | null {
    const [root, field] = parts;
    if (/^(this|self|cls)$/.test(root)) {
      const cls = this.linker.enclosingClass(u, scope);
      const type = cls && field ? this.linker.fieldTypeText(u, cls, field, 0) : null;
      return type ? madeFrom(this.trace(type.unit, type.type, cls, depth + 1)) : null;
    }
    const type = this.linker.instanceTypeText(u, root, scope);
    if (type && type !== root) return madeFrom(this.trace(u, type, scope, depth + 1));
    for (let k = parts.length; k > 0; k--) {
      const b = u.link.bindings.get(parts.slice(0, k).join('.'));
      if (!b) continue;
      if (b.resolvedPath) return this.exported(u, parts.slice(0, Math.max(k, 2)).join('.'), depth) ?? this.exported(u, parts.slice(0, k).join('.'), depth);
      return this.linker.isExternalSpec(u, b.specifier) ? { module: packageSpec(b.specifier), imported: b.imported, direct: true } : null;
    }
    return null;
  }

  /** An object made in another project file: `import { client } from './client.js'`, `clients.main`. */
  private exported(u: Unit, text: string, depth: number): PackageOrigin | null {
    const r = this.linker.reference(u, text, null);
    const name = r?.kind === 'var' ? r.name : r?.kind === 'symbol' ? r.sym.qualifiedName : null;
    return r && name && (r.unit !== u || name !== text) ? madeFrom(this.trace(r.unit, name, null, depth + 1)) : null;
  }
}

function madeFrom(origin: PackageOrigin | null): PackageOrigin | null {
  return origin ? { ...origin, direct: false } : null;
}
