/** Colours for a few lines of code: pieces of text with the class names of the code page (.tok-keyword, ...). */
import { javascriptLanguage, jsxLanguage, tsxLanguage, typescriptLanguage } from '@codemirror/lang-javascript';
import { jsonLanguage } from '@codemirror/lang-json';
import { pythonLanguage } from '@codemirror/lang-python';
import type { Language } from '@codemirror/language';
import { classHighlighter, highlightCode } from '@lezer/highlight';

export interface CodePiece {
  text: string;
  className: string;
}

const LANGUAGES: Record<string, Language> = {
  js: javascriptLanguage,
  mjs: javascriptLanguage,
  cjs: javascriptLanguage,
  jsx: jsxLanguage,
  ts: typescriptLanguage,
  mts: typescriptLanguage,
  tsx: tsxLanguage,
  json: jsonLanguage,
  py: pythonLanguage,
  ipynb: pythonLanguage,
};

/** One list of pieces per line; plain text for languages without colours. */
export function colourLines(lines: string[], path: string): CodePiece[][] {
  const language = LANGUAGES[/\.(\w+)$/.exec(path)?.[1].toLowerCase() ?? ''];
  if (!language) return lines.map((text) => [{ text, className: '' }]);
  const code = lines.join('\n');
  const out: CodePiece[][] = [[]];
  highlightCode(
    code,
    language.parser.parse(code),
    classHighlighter,
    (text, className) => out.at(-1)!.push({ text, className }),
    () => out.push([]),
  );
  return out;
}
