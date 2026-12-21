/**
 * The text of a file without its comments, and without what is written inside quotes. A commented-out line, a note
 * such as "TODO: retry" or a word in a message is not something the code does. Nothing moves: what is left out
 * becomes spaces, so line numbers stay exact. The texts in quotes are kept apart, each with what stands around it.
 */
export type Family = 'js' | 'py' | 'sql' | 'html';

/** One text in quotes. A template keeps its `${...}` parts as `${}`. */
export interface TextLiteral {
  /** 1-based line of the opening quote */
  line: number;
  text: string;
  /** the code just before the opening quote, without spaces and without a Python prefix such as f or r: "(", "=", "sql" */
  before: string;
  /** the first character of code after the closing quote, '' at the end of the file */
  after: string;
}

export interface MaskedText {
  withoutComments: string[];
  withoutTexts: string[];
  texts: TextLiteral[];
}

/** longer lines are generated code */
const MAX_LINE_LENGTH = 1000;
/** what a character belongs to */
const CODE = 0;
const COMMENT = 1;
const IN_QUOTES = 2;

export function maskText(original: string, family: Family): MaskedText {
  const text = original.replace(/\r\n/g, '\n');
  const scanner = new Scanner(text, family);
  const parts = scanner.scan();
  return {
    withoutComments: linesWith(text, (i) => parts[i] !== COMMENT),
    withoutTexts: linesWith(text, (i) => parts[i] === CODE),
    texts: literalsOf(text, parts, scanner.literals),
  };
}

/** a word before the quote: a tag of a template, or the end of a name */
const WORD_BEFORE = /[\w$.]+$/;
const PYTHON_PREFIX = /(^|[^\w$.])[rRuUbBfF]{1,2}$/;

function literalsOf(text: string, parts: Uint8Array, literals: Literal[]): TextLiteral[] {
  let line = 1;
  let counted = 0;
  return [...literals]
    .sort((a, b) => a.open - b.open)
    .map((l) => {
      for (; counted < l.open; counted++) if (text[counted] === '\n') line++;
      return literalAt(text, parts, l, line);
    });
}

function literalAt(text: string, parts: Uint8Array, { open, close, segments }: Literal, line: number): TextLiteral {
  let i = open - 1;
  while (i >= 0 && (parts[i] === COMMENT || /\s/.test(text[i]))) i--;
  let before = text.slice(Math.max(0, i - 39), i + 1);
  if (PYTHON_PREFIX.test(before)) before = before.replace(/[rRuUbBfF]{1,2}$/, '').trimEnd();
  const word = WORD_BEFORE.exec(before)?.[0];
  let j = close;
  while (j < text.length && (parts[j] === COMMENT || /\s/.test(text[j]))) j++;
  return { line, text: segments.join('${}'), before: word ?? before.slice(-1), after: text[j] ?? '' };
}

function linesWith(text: string, isKept: (index: number) => boolean): string[] {
  let start = 0;
  return text.split('\n').map((line) => {
    let out = '';
    if (line.length <= MAX_LINE_LENGTH) for (let i = 0; i < line.length; i++) out += isKept(start + i) ? line[i] : ' ';
    start += line.length + 1;
    return out;
  });
}

/** a text in quotes: where its quotes stand, and its parts between `${...}` */
interface Literal {
  open: number;
  close: number;
  segments: string[];
}

/** Says of every character what it belongs to, and keeps the texts in quotes. */
class Scanner {
  readonly literals: Literal[] = [];
  private readonly parts: Uint8Array;
  private at = 0;

  constructor(
    private readonly text: string,
    private readonly family: Family,
  ) {
    this.parts = new Uint8Array(text.length);
  }

  scan(): Uint8Array {
    if (this.family === 'js') this.javascript(false);
    else if (this.family === 'py') this.python();
    else this.sqlOrHtml();
    return this.parts;
  }

  private javascript(insideTemplate: boolean): void {
    for (let depth = 0; this.at < this.text.length; ) {
      const c = this.text[this.at];
      if (this.isAt('//')) this.comment(this.find('\n', 2));
      else if (this.isAt('/*')) this.comment(this.find('*/', 2) + 2);
      else if (c === '"' || c === "'") this.quoted(c);
      else if (c === '`') this.template();
      else if (c === '/' && this.regexCanStart()) this.regex();
      else if (insideTemplate && c === '}' && depth === 0) return;
      else {
        if (c === '{') depth++;
        else if (c === '}') depth--;
        this.at++;
      }
    }
  }

  private python(): void {
    while (this.at < this.text.length) {
      const c = this.text[this.at];
      const triple = this.isAt('"""') ? '"""' : this.isAt("'''") ? "'''" : null;
      if (c === '#') this.comment(this.find('\n', 1));
      else if (triple) {
        const end = this.find(triple, 3) + 3;
        if (this.isDocumentation()) this.comment(end);
        else this.literal(end, 3);
      } else if (c === '"' || c === "'") this.quoted(c);
      else this.at++;
    }
  }

  private sqlOrHtml(): void {
    const marks: [string, string][] = this.family === 'sql' ? [['--', '\n'], ['/*', '*/']] : [['<!--', '-->']];
    while (this.at < this.text.length) {
      const mark = marks.find(([open]) => this.isAt(open));
      if (mark) this.comment(this.find(mark[1], mark[0].length) + (mark[1] === '\n' ? 0 : mark[1].length));
      else this.at++;
    }
  }

  private quoted(quote: string): void {
    let end = this.at + 1;
    while (end < this.text.length && this.text[end] !== quote && this.text[end] !== '\n') end += this.text[end] === '\\' ? 2 : 1;
    this.literal(this.text[end] === quote ? end + 1 : end, 1);
  }

  /** a text in quotes that ends at `end`; `quote` is the length of its quotes */
  private literal(end: number, quote: number): void {
    this.literals.push({ open: this.at, close: end, segments: [this.text.slice(this.at + quote, end - quote)] });
    this.inQuotes(end);
  }

  private template(): void {
    const open = this.at;
    const segments: string[] = [];
    let from = this.at + 1;
    let end = from;
    while (end < this.text.length && this.text[end] !== '`') {
      if (this.text.startsWith('${', end)) {
        segments.push(this.text.slice(from, end));
        this.inQuotes(end + 1);
        this.at = end + 2;
        this.javascript(true);
        end = this.at + 1;
        from = end;
      } else end += this.text[end] === '\\' ? 2 : 1;
    }
    segments.push(this.text.slice(from, end));
    this.inQuotes(end + 1);
    this.literals.push({ open, close: end + 1, segments });
  }

  private regex(): void {
    let end = this.at + 1;
    for (let inClass = false; end < this.text.length && this.text[end] !== '\n' && (inClass || this.text[end] !== '/'); ) {
      if (this.text[end] === '[') inClass = true;
      else if (this.text[end] === ']') inClass = false;
      end += this.text[end] === '\\' ? 2 : 1;
    }
    if (this.text[end] === '/') this.inQuotes(end + 1);
    else this.at++;
  }

  /** after a name, a number or a closing bracket a slash divides; after `<` it closes a JSX tag */
  private regexCanStart(): boolean {
    const i = this.lastCodeBefore(this.at);
    if (i >= 0 && this.text[i] === '<') return false;
    return i < 0 || !/[\w$)\]}"'`]/.test(this.text[i]) || /(^|\W)(return|typeof|case)$/.test(this.text.slice(Math.max(0, i - 7), i + 1));
  }

  /** a text that stands alone on its line and is not a value */
  private isDocumentation(): boolean {
    const lineStart = this.text.lastIndexOf('\n', this.at - 1) + 1;
    if (!/^[ \t]*[rRuUbBfF]{0,2}$/.test(this.text.slice(lineStart, this.at))) return false;
    const i = this.lastCodeBefore(lineStart);
    return i < 0 || !/[([{,=+%\\]/.test(this.text[i]);
  }

  private lastCodeBefore(index: number): number {
    let i = index - 1;
    while (i >= 0 && (this.parts[i] === COMMENT || /\s/.test(this.text[i]))) i--;
    return i;
  }

  private isAt(mark: string): boolean {
    return this.text.startsWith(mark, this.at);
  }

  private find(mark: string, skip: number): number {
    const i = this.text.indexOf(mark, this.at + skip);
    return i < 0 ? this.text.length : i;
  }

  private comment(end: number): void {
    this.parts.fill(COMMENT, this.at, end);
    this.at = end;
  }

  /** the quotes themselves stay, so that it is still visible that a text stands there */
  private inQuotes(end: number): void {
    this.parts.fill(IN_QUOTES, this.at + 1, end - 1);
    this.at = end;
  }
}
