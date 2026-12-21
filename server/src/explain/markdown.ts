/** Explanations are shown as Markdown, but what the model and the project write is plain text: nothing in it may turn into formatting. */

const CODE_SPAN = /(`[^`\n]+`)/;
/** an underscore inside a name (save_lunch) does nothing */
const SPECIAL = /[\\`*[\]<~]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu;
const LINE_START = /^(\s*)([#>+-]|\d+[.)])(?=\s)/;

/** Short code in backticks stays code. */
export function asMarkdown(text: string): string {
  return text
    .split(CODE_SPAN)
    .map((part, i) => (i % 2 ? part : part.replace(SPECIAL, '\\$&')))
    .join('')
    .replace(LINE_START, (_m, space: string, mark: string) => `${space}${mark.slice(0, -1)}\\${mark.slice(-1)}`);
}

/** Code that cannot leave its span, whatever it contains. */
export function codeSpan(code: string): string {
  const longest = Math.max(0, ...[...code.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  return longest ? `${fence} ${code} ${fence}` : `${fence}${code}${fence}`;
}
