/** Pure helpers for the texts and places of one idea (tested in idea.test.ts). */
import { TEXT_LEVELS, type Concept, type ConceptInstance, type FactRef, type SourceRef, type TextLevel } from '@codeatlas/shared';

/** The code itself proves that the idea is in the project: not recognised by a name or a similar line. */
export function isProven(instance: ConceptInstance | null | undefined): boolean {
  return instance?.evidence.status === 'source-confirmed' && instance.evidence.method === 'deterministic';
}

/**
 * "133 async functions in 26 files, for example lifespan in app.py, line 47." -> "133 async functions in 26 files".
 * For lists that show the place as a link beside it. Null when the sentence is written in another way.
 */
export function countedPart(role: string): string | null {
  const end = role.search(/, for example |: /);
  return end > 0 ? role.slice(0, end) : null;
}

export interface TextPart {
  heading: string | null;
  note?: string;
  text: string;
}
const HEADINGS: Record<TextLevel, [string | null, string | null]> = {
  plain: [null, null],
  works: ['Example', 'What happens underneath'],
  deep: ['The theory', 'Choices and trade-offs'],
};
/** Both texts of a level, with their headings; a text the library does not have is left out. */
export function textsOf(concept: Pick<Concept, 'depths'>, level: TextLevel): TextPart[] {
  const { depths } = TEXT_LEVELS.find((l) => l.level === level)!;
  return depths.flatMap((d, i) => {
    const text = concept.depths[d]?.trim();
    if (!text) return [];
    const heading = HEADINGS[level][i];
    return heading === 'Example' ? [{ heading, note: 'The code here is made up to show the idea. It is not from this project.', text: withoutLabel(text) }] : [{ heading, text }];
  });
}

/**
 * "Illustrative example (LangGraph):" at the start of a text: the heading already says it, the rest stays. Later in the
 * text, after a few sentences, the same label says in plain words that an example follows.
 */
function withoutLabel(text: string): string {
  const label = /^\*{0,2}Illustrative example\*{0,2}(?: \(([^)\n]*)\))?[ \t]*[:.\u2014]?[ \t]*([^\n]*)/.exec(text);
  let rest = text;
  if (label) {
    const about = label[1] === 'not from this project' ? '' : (label[1] ?? '');
    const first = [about, label[2]].filter(Boolean).join(': ');
    rest = `${first.charAt(0).toUpperCase()}${first.slice(1)}${text.slice(label[0].length)}`.trim();
  }
  return rest.replace(/^\*{0,2}Illustrative example\*{0,2}(?: \(not from this project\))?/gm, 'For example');
}

/** "How to spot it in a codebase", "Recognise it by: ...", "How to recognise them in code: ..." */
const SPOTTING = /(?:^|\n|(?<=[.:] ))(?:\*\*How to spot it|How to recogni[sz]e|You can recogni[sz]e|Recogni[sz]e)\b/;
const LIST_ITEM = /^\s*(?:[-*]|\d+\.)\s/;
/**
 * Many plain texts contain a list of code to look for. It is the part that a reader who has never coded cannot use, so it
 * is shown separately, folded. What stands before and after it stays together.
 */
export function splitSpotting(text: string): { text: string; spotting: string | null } {
  const found = SPOTTING.exec(text);
  if (!found) return { text, spotting: null };
  const [lead, ...rest] = text.slice(found.index).trimStart().split('\n');
  const isList = (line: string) => LIST_ITEM.test(line) || /^\s+\S/.test(line);
  const listAt = rest.findIndex((line) => line.trim());
  if (listAt < 0 || !isList(rest[listAt])) {
    // one paragraph without a list: "Recognise it by `JSON.parse`, ..."
    const end = rest.findIndex((line) => !line.trim());
    const cut = end < 0 ? rest.length : end;
    return { text: joined(text.slice(0, found.index), rest.slice(cut)), spotting: [lead, ...rest.slice(0, cut)].join('\n') };
  }
  const after = rest.findIndex((line, i) => i > listAt && line.trim() !== '' && !isList(line));
  const cut = after < 0 ? rest.length : after;
  return { text: joined(text.slice(0, found.index), rest.slice(cut)), spotting: rest.slice(listAt, cut).join('\n').trim() };
}
function joined(before: string, after: string[]): string {
  return [before.trim(), after.join('\n').trim()].filter(Boolean).join('\n\n');
}

/**
 * The library writes a wrong belief and what is true in one line: "async runs in parallel — it interleaves work",
 * "fetch rejects on 404: it resolves", "Valid JSON means correct data; it only means the format is right".
 */
export function splitBelief(line: string): { belief: string; truth: string | null } {
  for (const mark of [' — ', ': ', '; ']) {
    for (let at = line.indexOf(mark); at >= 0; at = line.indexOf(mark, at + 1)) {
      const belief = line.slice(0, at);
      if (belief.split(/\s+/).length < 3 || openQuote(belief)) continue;
      return { belief: sentence(belief), truth: sentence(line.slice(at + mark.length)) };
    }
  }
  return { belief: sentence(line), truth: null };
}
function openQuote(text: string): boolean {
  return (text.match(/["`]/g)?.length ?? 0) % 2 === 1 || text.lastIndexOf('(') > text.lastIndexOf(')');
}
function sentence(text: string): string {
  const t = text.trim();
  // words written as code keep their small letter: "fetch rejects on 404"
  return /[.?!]$/.test(t) ? t : `${t}.`;
}

/** A place as the facts name it; a notebook place keeps its cell when the server gave one. */
export function factRef(ref: SourceRef): FactRef {
  const { path, startLine, endLine, cell, cellLine } = ref;
  return { path, line: startLine ?? null, endLine, ...(cell ? { cell, cellLine } : {}) };
}

const MAX_LINE = 160;
/** One line of a file as it can be quoted; in notebooks the code is stored as a JSON string. */
export function quotedLine(path: string, content: string | null | undefined, line: number | undefined): string | null {
  let text = line ? (content?.split('\n')[line - 1]?.trim() ?? '') : '';
  if (path.endsWith('.ipynb')) text = fromJsonString(text);
  if (!text) return null;
  return text.length > MAX_LINE ? `${text.slice(0, MAX_LINE).trimEnd()}…` : text;
}
function fromJsonString(text: string): string {
  try {
    const value: unknown = JSON.parse(text.replace(/,$/, ''));
    return typeof value === 'string' ? value.trim() : text;
  } catch {
    return text;
  }
}
