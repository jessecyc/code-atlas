/**
 * Regex-based, clearly labelled reduced-fidelity extractors:
 *  - `python-heuristic`: used only when no Python >= 3.8 is available or a file could
 *    not be parsed by `ast`: imports, def/class (with indentation nesting), route
 *    decorators and the `__main__` guard. No call graph.
 *  - `heuristic`: other languages (Go, Java, Kotlin, Rust, Ruby, PHP, C#, C/C++, Swift,
 *    Scala, shell, ...): function/class/type declarations only, plus a few
 *    unambiguous relative includes. No call graph; the builder labels these 'symbols'.
 */
import type { SymbolInfo } from '@codeatlas/shared';
import { PARSER, basename, dirname, emptyParsed, firstParagraph, joinPath, joinRoutePath, newSymbol, oneSpace, uniqueQName } from './common.js';
import { newFileLink, type ParseUnit } from './linkTypes.js';
import { pythonPackageName, resolvePythonModule, type ResolverContext } from './resolve.js';

// ---------------------------------------------------------------------------
// Python fallback
// ---------------------------------------------------------------------------

export function heuristicPython(path: string, content: string, ctx: ResolverContext, language = 'python', reason?: string): ParseUnit {
  const pf = emptyParsed(path, language, PARSER.pythonHeuristic);
  if (reason) pf.parseError = reason;
  const link = newFileLink(path, 'py');
  const lines = content.split(/\r?\n/);
  const stack: { indent: number; sym: SymbolInfo; isClass: boolean }[] = [];
  const taken = new Map<string, SymbolInfo>();
  let pendingRoutes: { method: string; path: string; line: number; framework: string }[] = [];
  const web = /^\s*(from|import)\s+(fastapi|flask|aiohttp|starlette)\b/m.exec(content)?.[2] ?? null;
  const routerPrefix = new Map<string, string>();
  for (const m of content.matchAll(/^(\w+)\s*=\s*(?:\w+\.)?(APIRouter|Blueprint)\((.*)$/gm)) {
    const p = /(?:prefix|url_prefix)\s*=\s*['"]([^'"]*)['"]/.exec(m[3]);
    if (p) routerPrefix.set(m[1], p[1]);
  }
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const lineNo = i + 1;
    const t = oneSpace(raw.trim());
    if (!t || t.startsWith('#')) continue;
    const indent = raw.length - raw.trimStart().length;
    while (stack.length && indent <= stack[stack.length - 1].indent) {
      const done = stack.pop();
      if (done) done.sym.endLine = Math.max(done.sym.startLine, prevCodeLine(lines, i));
    }
    let m: RegExpExecArray | null;
    if ((m = /^import\s+(.+)$/.exec(t)) && indent === 0) {
      for (const part of m[1].split(',')) {
        const [mod, alias] = part.trim().split(/\s+as\s+/);
        if (!mod) continue;
        const r = resolvePythonModule(ctx, path, mod, 0);
        pf.imports.push({ specifier: mod, names: ['*'], line: lineNo, kind: 'import', resolvedPath: r.resolvedPath, isExternal: !r.internal, packageName: r.internal ? null : pythonPackageName(mod), isDynamic: false });
        link.bindings.set(alias ?? mod, { local: alias ?? mod, imported: '=', resolvedPath: r.resolvedPath, specifier: mod, line: lineNo });
      }
      continue;
    }
    if ((m = /^from\s+(\.*)([\w.]*)\s+import\s+(.+)$/.exec(t))) {
      let names = m[3];
      if (names.startsWith('(') && !names.includes(')')) {
        let j = i + 1;
        while (j < lines.length && !lines[j].includes(')')) names += ` ${lines[j++].trim()}`;
        if (j < lines.length) names += ` ${lines[j].trim()}`;
      }
      const list = names.replace(/[()]/g, '').split(',').map((s) => s.trim().split(/\s+as\s+/)[0]).filter((s) => s && !s.startsWith('#'));
      const level = m[1].length;
      const r = resolvePythonModule(ctx, path, m[2], level);
      const internal = r.internal || level > 0;
      pf.imports.push({ specifier: `${m[1]}${m[2]}`, names: list, line: lineNo, kind: 'from-import', resolvedPath: r.resolvedPath, isExternal: !internal, packageName: internal ? null : pythonPackageName(m[2]), isDynamic: false });
      continue;
    }
    if ((m = /^@(\w+)\.(get|post|put|patch|delete|route|api_route|websocket)\(\s*(?:path\s*=\s*)?['"]([^'"]*)['"](.*)$/.exec(t))) {
      const recv = m[1];
      const attr = m[2];
      let methods = [attr.toUpperCase()];
      if (attr === 'route' || attr === 'api_route') {
        const mm = /methods\s*=\s*\[([^\]]*)\]/.exec(m[4]);
        methods = mm ? mm[1].split(',').map((s) => s.trim().replace(/['"]/g, '').toUpperCase()).filter(Boolean) : ['GET'];
      }
      if (attr === 'websocket') methods = ['WS'];
      const prefix = routerPrefix.get(recv) ?? '';
      for (const method of methods) pendingRoutes.push({ method, path: prefix ? joinRoutePath(prefix, m[3]) : m[3], line: lineNo, framework: web === 'fastapi' ? 'fastapi' : web === 'flask' ? 'flask' : web ?? 'other' });
      continue;
    }
    if ((m = /^(async\s+)?def\s+(\w+)\s*\((.*)$/.exec(t)) || (m = /^class\s+(\w+)\s*(\(.*\))?\s*:/.exec(t))) {
      const isClass = t.startsWith('class');
      const name = isClass ? m[1] : m[2];
      const parent = stack.length ? stack[stack.length - 1] : null;
      const qname = parent ? `${parent.sym.qualifiedName}.${name}` : name;
      const q = uniqueQName(taken, qname, lineNo);
      const kind: SymbolInfo['kind'] = isClass ? 'class' : parent?.isClass ? 'method' : 'function';
      const sym = newSymbol(path, name, q, kind, lineNo, lineNo, !name.startsWith('_') && (!parent || parent.isClass));
      if (parent) sym.parentId = parent.sym.id;
      if (!isClass) {
        const sig = /^\(?(.*?)\)\s*(->\s*[^:]+)?:\s*$/.exec(m[3] ?? '');
        if (sig) sym.signature = `(${sig[1]})${sig[2] ? ` ${sig[2].trim()}` : ''}`.slice(0, 200);
        if (m[1]) sym.isAsync = true;
      }
      const doc = /^\s*(?:[rRuU]?)("""|''')([\s\S]*?)\1/.exec(lines.slice(i + 1, i + 30).join('\n'));
      if (doc && lines[i + 1] && /^\s*[rRuU]?("""|''')/.test(lines[i + 1])) sym.doc = firstParagraph(doc[2]) ?? undefined;
      pf.symbols.push(sym);
      taken.set(q, sym);
      stack.push({ indent, sym, isClass });
      if (pendingRoutes.length && !isClass) {
        for (const r of pendingRoutes) {
          const route = { method: r.method, path: r.path, handlerSymbolId: sym.id, handlerText: name, line: r.line, framework: r.framework, middleware: [] };
          pf.routes.push(route);
        }
      }
      pendingRoutes = [];
      continue;
    }
    if (/^if\s+__name__\s*==\s*['"]__main__['"]\s*:/.test(t)) {
      pf.isMainModule = true;
      pf.cliCommands.push({ name: basename(path).replace(/\.pyw?$/, ''), framework: '__main__', handlerSymbolId: null, line: lineNo });
    }
    if (!t.startsWith('@')) pendingRoutes = [];
    for (const em of t.matchAll(/os\.(?:environ\.get|getenv)\(\s*['"](\w+)['"]|os\.environ\[\s*['"](\w+)['"]\s*\]/g)) pf.envVars.push({ name: em[1] ?? em[2], line: lineNo });
  }
  for (const s of stack) s.sym.endLine = Math.max(s.sym.startLine, prevCodeLine(lines, lines.length));
  const doc = /^\s*(?:#![^\n]*\n)?\s*[rRuU]?("""|''')([\s\S]*?)\1/.exec(content);
  if (doc) pf.moduleDoc = firstParagraph(doc[2]);
  pf.exports = pf.symbols.filter((s) => !s.parentId && s.exported).map((s) => s.name);
  return { parsed: pf, link };
}

function prevCodeLine(lines: string[], idx: number): number {
  for (let j = idx - 1; j >= 0; j--) if (lines[j].trim() && !lines[j].trim().startsWith('#')) return j + 1;
  return idx;
}

// ---------------------------------------------------------------------------
// Other languages: declarations only
// ---------------------------------------------------------------------------

interface LangRules {
  /** regexes with named groups: name, and optionally kind hints */
  rules: { re: RegExp; kind: SymbolInfo['kind'] }[];
  /** brace-delimited bodies (endLine by brace matching) vs `end`/indent based */
  braces: boolean;
  comment?: RegExp;
}

const C_LIKE_SKIP = /^(if|for|while|switch|return|else|catch|sizeof|do|case|new|throw|delete|using|namespace|typedef|template)$/;

const RULES: Record<string, LangRules> = {
  go: {
    braces: true,
    rules: [
      { re: /^func\s+\(\s*\w+\s+\*?(?<recv>\w+)(?:\[[^\]]*\])?\s*\)\s*(?<name>\w+)\s*\(/, kind: 'method' },
      { re: /^func\s+(?<name>\w+)\s*[([]/, kind: 'function' },
      { re: /^type\s+(?<name>\w+)\s+struct\b/, kind: 'class' },
      { re: /^type\s+(?<name>\w+)\s+interface\b/, kind: 'interface' },
    ],
  },
  java: {
    braces: true,
    rules: [
      { re: /^(?:(?:public|protected|private|abstract|final|static|sealed|non-sealed|strictfp)\s+)*(?:class|enum|record)\s+(?<name>\w+)/, kind: 'class' },
      { re: /^(?:(?:public|protected|private|abstract|static|sealed)\s+)*@?interface\s+(?<name>\w+)/, kind: 'interface' },
      { re: /^(?:(?:public|protected|private|abstract|final|static|synchronized|native|default)\s+)+(?:<[^>]+>\s+)?[\w<>[\],.?\s]+?\s+(?<name>\w+)\s*\([^;]*$/, kind: 'method' },
    ],
  },
  kotlin: {
    braces: true,
    rules: [
      { re: /^(?:(?:public|private|internal|protected|open|abstract|data|sealed|enum|inner|value|annotation)\s+)*(?:class|object)\s+(?<name>\w+)/, kind: 'class' },
      { re: /^(?:(?:public|private|internal|protected|sealed|fun)\s+)*interface\s+(?<name>\w+)/, kind: 'interface' },
      { re: /^(?:(?:public|private|internal|protected|open|override|suspend|inline|operator|infix|tailrec|abstract)\s+)*fun\s+(?:<[^>]+>\s+)?(?:[\w.]+\.)?(?<name>\w+)\s*\(/, kind: 'function' },
    ],
  },
  scala: {
    braces: true,
    rules: [
      { re: /^(?:(?:case|abstract|final|sealed|private|protected|implicit)\s+)*(?:class|object|trait)\s+(?<name>\w+)/, kind: 'class' },
      { re: /^(?:(?:override|private|protected|implicit|final)\s+)*def\s+(?<name>\w+)/, kind: 'function' },
    ],
  },
  csharp: {
    braces: true,
    rules: [
      { re: /^(?:(?:public|private|protected|internal|abstract|sealed|static|partial|readonly|unsafe)\s+)*(?:class|struct|record|enum)\s+(?<name>\w+)/, kind: 'class' },
      { re: /^(?:(?:public|private|protected|internal|partial)\s+)*interface\s+(?<name>\w+)/, kind: 'interface' },
      { re: /^(?:(?:public|private|protected|internal|static|virtual|override|abstract|async|sealed|extern|unsafe|new|partial)\s+)+[\w<>[\],.?\s]+?\s+(?<name>\w+)\s*(?:<[^>]+>)?\s*\([^;]*$/, kind: 'method' },
    ],
  },
  rust: {
    braces: true,
    rules: [
      { re: /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:const\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]*"\s+)?fn\s+(?<name>\w+)/, kind: 'function' },
      { re: /^(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|union)\s+(?<name>\w+)/, kind: 'class' },
      { re: /^(?:pub(?:\([^)]*\))?\s+)?trait\s+(?<name>\w+)/, kind: 'interface' },
      { re: /^impl(?:<[^>]*>)?\s+(?:[\w:<>]+\s+for\s+)?(?<name>\w+)/, kind: 'class' },
    ],
  },
  swift: {
    braces: true,
    rules: [
      { re: /^(?:(?:public|private|fileprivate|internal|open|final)\s+)*(?:class|struct|enum|actor|extension)\s+(?<name>\w+)/, kind: 'class' },
      { re: /^(?:(?:public|private|fileprivate|internal|open)\s+)*protocol\s+(?<name>\w+)/, kind: 'interface' },
      { re: /^(?:(?:public|private|fileprivate|internal|open|static|class|override|mutating|final|@\w+)\s+)*func\s+(?<name>\w+)/, kind: 'function' },
    ],
  },
  php: {
    braces: true,
    rules: [
      { re: /^(?:(?:abstract|final|readonly)\s+)*(?:class|trait|enum)\s+(?<name>\w+)/, kind: 'class' },
      { re: /^interface\s+(?<name>\w+)/, kind: 'interface' },
      { re: /^(?:(?:public|private|protected|static|abstract|final)\s+)*function\s+&?(?<name>\w+)\s*\(/, kind: 'function' },
    ],
  },
  ruby: {
    braces: false,
    rules: [
      { re: /^class\s+(?<name>[\w:]+)/, kind: 'class' },
      { re: /^module\s+(?<name>[\w:]+)/, kind: 'class' },
      { re: /^def\s+(?:self\.)?(?<name>[\w?!=]+)/, kind: 'function' },
    ],
  },
  c: { braces: true, rules: [] },
  cpp: { braces: true, rules: [] },
  shell: {
    braces: true,
    rules: [
      { re: /^(?:function\s+)?(?<name>[\w-]+)\s*\(\s*\)\s*\{?/, kind: 'function' },
      { re: /^function\s+(?<name>[\w-]+)/, kind: 'function' },
    ],
  },
  lua: { braces: false, rules: [{ re: /^(?:local\s+)?function\s+(?<name>[\w.:]+)/, kind: 'function' }] },
  r: { braces: true, rules: [{ re: /^(?<name>[\w.]+)\s*(?:<-|=)\s*function\s*\(/, kind: 'function' }] },
  dart: {
    braces: true,
    rules: [
      { re: /^(?:abstract\s+)?(?:class|mixin|enum|extension)\s+(?<name>\w+)/, kind: 'class' },
      { re: /^(?:static\s+)?(?:Future<[^>]*>|[\w<>?]+)\s+(?<name>\w+)\s*\([^;]*$/, kind: 'function' },
    ],
  },
};

const LANG_ALIASES: Record<string, string> = {
  golang: 'go',
  'c#': 'csharp',
  cs: 'csharp',
  'c++': 'cpp',
  objc: 'c',
  'objective-c': 'c',
  bash: 'shell',
  sh: 'shell',
  zsh: 'shell',
  kt: 'kotlin',
  rb: 'ruby',
  rs: 'rust',
};

export function heuristicLanguageSupported(language: string): boolean {
  const l = LANG_ALIASES[language] ?? language;
  return l in RULES;
}

/** Brace-matching end line (naive: ignores braces in strings/comments). */
function braceEnd(lines: string[], start: number): number {
  let depth = 0;
  let seen = false;
  for (let i = start; i < lines.length && i < start + 3000; i++) {
    const l = lines[i].replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\/\/.*$/g, '');
    for (const ch of l) {
      if (ch === '{') {
        depth++;
        seen = true;
      } else if (ch === '}') depth--;
    }
    if (seen && depth <= 0) return i + 1;
    if (!seen && i > start + 2) return start + 1; // declaration without body
  }
  return start + 1;
}

function rubyEnd(lines: string[], start: number): number {
  const indent = lines[start].length - lines[start].trimStart().length;
  for (let i = start + 1; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;
    const ind = lines[i].length - lines[i].trimStart().length;
    if (ind <= indent && /^end\b/.test(t)) return i + 1;
    if (ind < indent) return i;
  }
  return lines.length;
}

export function heuristicOther(path: string, content: string, language: string, ctx: ResolverContext): ParseUnit {
  const lang = LANG_ALIASES[language] ?? language;
  const pf = emptyParsed(path, language, PARSER.heuristic);
  const link = newFileLink(path, 'other');
  const rules = RULES[lang];
  const lines = content.split(/\r?\n/);
  const taken = new Map<string, SymbolInfo>();
  const containers: { sym: SymbolInfo; end: number }[] = [];
  let inBlockComment = false;
  for (let i = 0; i < lines.length; i++) {
    let t = oneSpace(lines[i].trim());
    if (inBlockComment) {
      if (t.includes('*/')) inBlockComment = false;
      continue;
    }
    if (t.startsWith('/*') && !t.includes('*/')) {
      inBlockComment = true;
      continue;
    }
    if (!t || t.startsWith('//') || t.startsWith('#') && lang !== 'c' && lang !== 'cpp' || t.startsWith('*')) {
      // C/C++ includes
      if ((lang === 'c' || lang === 'cpp') && /^#\s*include\s*"([^"]+)"/.test(t)) {
        const spec = /^#\s*include\s*"([^"]+)"/.exec(t)?.[1] ?? '';
        const p = joinPath(dirname(path), spec);
        const resolved = p && ctx.paths.has(p) ? p : null;
        pf.imports.push({ specifier: spec, names: [], line: i + 1, kind: 'import', resolvedPath: resolved, isExternal: false, packageName: null, isDynamic: false });
      }
      continue;
    }
    if ((lang === 'c' || lang === 'cpp') && t.startsWith('#')) {
      const inc = /^#\s*include\s*([<"])([^>"]+)[>"]/.exec(t);
      if (inc) {
        const p = inc[1] === '"' ? joinPath(dirname(path), inc[2]) : null;
        const resolved = p && ctx.paths.has(p) ? p : null;
        pf.imports.push({ specifier: inc[2], names: [], line: i + 1, kind: 'import', resolvedPath: resolved, isExternal: inc[1] === '<', packageName: inc[1] === '<' ? inc[2].split('/')[0] : null, isDynamic: false });
      }
      continue;
    }
    if (lang === 'ruby') {
      const rr = /^require_relative\s+['"]([^'"]+)['"]/.exec(t);
      if (rr) {
        const p = joinPath(dirname(path), rr[1].endsWith('.rb') ? rr[1] : `${rr[1]}.rb`);
        pf.imports.push({ specifier: rr[1], names: [], line: i + 1, kind: 'require', resolvedPath: p && ctx.paths.has(p) ? p : null, isExternal: false, packageName: null, isDynamic: false });
        continue;
      }
    }
    t = t.replace(/^export\s+/, '');
    while (containers.length && i + 1 > containers[containers.length - 1].end) containers.pop();
    let matched: { name: string; kind: SymbolInfo['kind']; recv?: string } | null = null;
    if (lang === 'c' || lang === 'cpp') {
      const cm = /^(?:static\s+|inline\s+|extern\s+|virtual\s+|constexpr\s+)*(?:class|struct)\s+(\w+)\s*(?::[^{]*)?\{?\s*$/.exec(t);
      const fm = /^(?:[\w:<>*&,\s]+?)\s*[*&]?\s*((?:\w+::)*~?\w+)\s*\([^;]*\)\s*(?:const\s*)?(?:noexcept\s*)?(?:override\s*)?\{?\s*$/.exec(t);
      if (cm) matched = { name: cm[1], kind: 'class' };
      else if (fm && !C_LIKE_SKIP.test(fm[1].split('::').pop() ?? '') && !/;\s*$/.test(t) && /^[\w:<>*&~]/.test(t)) {
        const parts = fm[1].split('::');
        matched = parts.length > 1 ? { name: parts[parts.length - 1], kind: 'method', recv: parts[parts.length - 2] } : { name: fm[1], kind: 'function' };
      }
    } else if (rules) {
      for (const r of rules.rules) {
        const m = r.re.exec(t);
        if (m?.groups?.name && !C_LIKE_SKIP.test(m.groups.name)) {
          matched = { name: m.groups.name, kind: r.kind, recv: m.groups.recv };
          break;
        }
      }
    }
    if (!matched) continue;
    const parent = matched.recv ? taken.get(matched.recv) ?? null : containers.length ? containers[containers.length - 1].sym : null;
    let kind = matched.kind;
    if (kind === 'function' && parent && (parent.kind === 'class' || parent.kind === 'interface')) kind = 'method';
    const qname = parent ? `${parent.qualifiedName}.${matched.name}` : matched.recv ? `${matched.recv}.${matched.name}` : matched.name;
    const q = uniqueQName(taken, qname, i + 1);
    const end = (rules?.braces ?? true) ? braceEnd(lines, i) : lang === 'ruby' ? rubyEnd(lines, i) : i + 1;
    const exported = lang === 'go' ? /^[A-Z]/.test(matched.name) : !/\bprivate\b/.test(t);
    const sym = newSymbol(path, matched.name, q, kind, i + 1, end, exported);
    if (parent) sym.parentId = parent.id;
    const sig = /\(([^)]*)\)/.exec(t);
    if (sig && kind !== 'class' && kind !== 'interface') sym.signature = `(${sig[1].trim()})`.slice(0, 200);
    pf.symbols.push(sym);
    taken.set(q, sym);
    if (!taken.has(matched.name)) taken.set(matched.name, sym);
    if (kind === 'class' || kind === 'interface') containers.push({ sym, end });
  }
  if (lang === 'go' && /^package\s+main\b/m.test(content) && /^func\s+main\s*\(/m.test(content)) pf.isMainModule = true;
  if ((lang === 'java' || lang === 'kotlin' || lang === 'csharp') && /\bstatic\s+(?:async\s+)?(?:void|int|Task)\s+[Mm]ain\s*\(|^fun\s+main\s*\(/m.test(content)) pf.isMainModule = true;
  if (lang === 'rust' && /(^|\/)main\.rs$/.test(path) && /^fn\s+main\s*\(/m.test(content)) pf.isMainModule = true;
  if (lang === 'c' || lang === 'cpp') pf.isMainModule = /\bint\s+main\s*\(/.test(content);
  if (lang === 'shell' && content.startsWith('#!')) pf.isMainModule = true;
  pf.exports = pf.symbols.filter((s) => s.exported && !s.parentId).map((s) => s.name);
  const lead = /^\s*(?:\/\*\*?([\s\S]*?)\*\/|((?:\s*\/\/[^\n]*\n)+)|((?:\s*#[^\n]*\n)+))/.exec(content.replace(/^#![^\n]*\n/, ''));
  if (lead) {
    const text = (lead[1] ?? lead[2] ?? lead[3] ?? '').replace(/^\s*(\*|\/\/|#)\s?/gm, '');
    if (!/copyright|license|spdx/i.test(text.slice(0, 200))) pf.moduleDoc = firstParagraph(text);
  }
  return { parsed: pf, link };
}
