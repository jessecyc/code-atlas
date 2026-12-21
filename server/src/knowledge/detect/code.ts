/** The code of a project as the rules see it: what each file imports, and its text without comments. */
import type { ParsedFile, ParsedImport } from '@codeatlas/shared';
import { prepareNotebook } from '../../analysis/parsers/notebook.js';
import { maskText, type Family, type TextLiteral } from '../source-text.js';

const FAMILY_BY_EXTENSION: Record<string, Family> = {
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js', vue: 'js', svelte: 'js',
  py: 'py', pyw: 'py', ipynb: 'py',
  sql: 'sql',
  html: 'html', htm: 'html',
};

const TEST_PATHS = [
  /(^|\/)(test|tests|__tests__|spec|specs|e2e|cypress)\//i,
  /\.(test|spec)\.[cm]?[jt]sx?$/i,
  /(^|\/)(test_[^/]*|[^/]*_test|conftest)\.py$/i,
];

export function isTestPath(path: string): boolean {
  return TEST_PATHS.some((re) => re.test(path));
}

/** an import statement can be long, but not endless */
const MAX_IMPORT_LINES = 80;

export class CodeFile {
  readonly path: string;
  readonly family: Family | null;
  readonly isTest: boolean;
  /** imports of packages and of what the language brings along; type-only imports are left out */
  readonly packages: ParsedImport[];
  private names: Map<string, string> | null = null;
  private masked: ReturnType<typeof maskText> | null = null;

  constructor(
    readonly facts: ParsedFile,
    private readonly content: string,
  ) {
    this.path = facts.path;
    this.family = FAMILY_BY_EXTENSION[facts.path.split('.').pop()!.toLowerCase()] ?? null;
    this.isTest = isTestPath(facts.path);
    this.packages = facts.imports.filter((i) => !i.resolvedPath && !i.typeOnly && !i.isDynamic);
  }

  /** The lines without comments. A notebook keeps the line numbers of its file. */
  get code(): string[] {
    return this.text().withoutComments;
  }

  /** The lines without comments and without what is written inside quotes. */
  get bare(): string[] {
    return this.text().withoutTexts;
  }

  /** What is written inside quotes, outside comments. */
  get texts(): TextLiteral[] {
    return this.text().texts;
  }

  private text(): ReturnType<typeof maskText> {
    this.masked ??= maskText(this.path.endsWith('.ipynb') ? notebookText(this.path, this.content) : this.content, this.family ?? 'html');
    return this.masked;
  }

  importsFrom(modules: RegExp): boolean {
    return this.facts.imports.some((i) => !i.resolvedPath && modules.test(moduleOf(i)));
  }

  /** "np.linalg.norm" with `import numpy as np` is "numpy.linalg.norm"; null when the name does not come from a package. */
  fullName(callee: string): string | null {
    const plain = callee.replace(/^new /, '');
    const head = /^[\w$]+/.exec(plain)?.[0];
    this.names ??= this.importedNames();
    const full = head === undefined ? undefined : this.names.get(head);
    return full === undefined ? null : full + plain.slice(head!.length);
  }

  private importedNames(): Map<string, string> {
    const out = new Map<string, string>();
    for (const i of this.packages) {
      const module = moduleOf(i);
      const statement = this.statement(i);
      const isPython = this.family === 'py';
      for (const name of i.names) {
        if (isPython && name === '*') {
          const alias = new RegExp(`\\b${escape(i.specifier)}\\s+as\\s+(\\w+)`).exec(statement)?.[1];
          if (alias) out.set(alias, module);
          else out.set(module.split('.')[0], module.split('.')[0]);
        } else if (name === 'default' || name === '*') {
          const local = /\*\s+as\s+([\w$]+)/.exec(statement)?.[1] ?? /^\s*(?:import|(?:export\s+)?(?:const|let|var))\s+([\w$]+)/.exec(statement)?.[1];
          if (local) out.set(local, module);
        } else {
          const alias = new RegExp(`\\b${escape(name)}\\s*${isPython ? '\\sas\\s' : '(?:\\sas\\s|:)'}\\s*([\\w$]+)`).exec(statement)?.[1];
          out.set(alias ?? name, `${module}.${name}`);
        }
      }
    }
    return out;
  }

  /** the import statement, which can go over several lines */
  private statement({ line, specifier }: ParsedImport): string {
    const isPython = this.family === 'py';
    let text = '';
    for (const l of this.code.slice(line - 1, line - 1 + MAX_IMPORT_LINES)) {
      text += `${l}\n`;
      if (isPython ? !text.includes('(') || text.includes(')') : text.includes(specifier)) break;
    }
    return text;
  }
}

/** The module an import names; a file served by the project itself (`/vendor/marked.js`) counts as the package behind it. */
export function moduleOf(i: ParsedImport): string {
  return (/^[./]/.test(i.specifier) && i.packageName) || i.specifier;
}

/** the code cells only, each line where it stands in the file */
function notebookText(path: string, content: string): string {
  const { code, lineMap } = prepareNotebook(path, content);
  const lines: string[] = [];
  code.split('\n').forEach((text, i) => (lines[lineMap[i] - 1] = text));
  return Array.from(lines, (l) => l ?? '').join('\n');
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
