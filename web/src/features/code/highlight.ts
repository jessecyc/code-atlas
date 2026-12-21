/** Colours for short pieces of code outside the editor, with the same classes as the editor (tok-...). */
import type { Language } from '@codemirror/language';
import { pythonLanguage } from '@codemirror/lang-python';
import { classHighlighter, highlightTree } from '@lezer/highlight';

export interface Piece {
  text: string;
  className?: string;
}

const LANGUAGES: Record<string, Language> = { python: pythonLanguage };

/** One list of coloured pieces per line. A language without colours gives plain lines. */
export function colouredLines(code: string, language: string | null): Piece[][] {
  const lines: Piece[][] = [[]];
  const add = (text: string, className?: string) => {
    text.split('\n').forEach((part, i) => {
      if (i) lines.push([]);
      if (part) lines[lines.length - 1].push({ text: part, className });
    });
  };
  let at = 0;
  const parser = LANGUAGES[language ?? '']?.parser;
  if (parser) {
    highlightTree(parser.parse(code), classHighlighter, (from, to, className) => {
      if (from > at) add(code.slice(at, from));
      add(code.slice(from, to), className);
      at = to;
    });
  }
  add(code.slice(at));
  return lines;
}
