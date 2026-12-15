/**
 * Tagged-template helper for authoring concept markdown inside TypeScript.
 *
 *  - Removes the common leading indentation (so indented source does not turn
 *    into markdown code blocks) and trims surrounding blank lines.
 *  - Lines starting with `~~~` become ``` fences, so code examples can be
 *    written without escaping triple backticks inside template literals.
 *
 * Inline code still uses escaped backticks (\`like this\`).
 */
export function md(strings: TemplateStringsArray, ...values: unknown[]): string {
  let text = '';
  strings.forEach((s, i) => {
    text += s;
    if (i < values.length) text += String(values[i]);
  });
  const lines = text.replace(/^\s*\n/, '').replace(/\s+$/, '').split('\n');
  const indents = lines.filter((l) => l.trim().length > 0).map((l) => /^ */.exec(l)![0].length);
  const cut = indents.length ? Math.min(...indents) : 0;
  return lines
    .map((l) => l.slice(Math.min(cut, /^ */.exec(l)![0].length)))
    .join('\n')
    .replace(/^~~~/gm, '```');
}
