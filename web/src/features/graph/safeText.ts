/**
 * Make repository-derived Markdown inert with respect to links before it is rendered (BRD section 17:
 * imported content is untrusted). A file's leading comment or README excerpt becomes a node's
 * "documented" text; without this, `[Sign in](//evil.example)` in a comment would render as a working
 * link inside the CodeAtlas inspector. Links become "text (`url`)", reference definitions become
 * "label: `url`", autolinks and bare URLs become code spans: the address stays visible and copyable,
 * but nothing is clickable. Code spans and fenced code blocks are left untouched. Idempotent.
 * (Mirrors the server's defangLinks for AI output; the shared Markdown renderer filters hrefs as well.)
 */
export function defangLinks(markdown: string): string {
  return markdown
    .split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/)
    .map((part, i) => {
      if (i % 2 === 1) return part;
      return (
        part
          // inline links and images: [text](url "title") / ![alt](<url>)
          .replace(/!?\[([^\]\n]*)\]\(\s*<?([^)\s>]*)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g, (_m, text: string, url: string) =>
            url ? `${text} (\`${url}\`)` : text,
          )
          // reference definitions: [label]: url "title"
          .replace(/^( {0,3})\[([^\]\n]+)\]:\s*<?([^\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*$/gm, (_m, indent: string, label: string, url: string) =>
            `${indent}${label}: \`${url}\``,
          )
          // autolinks: <https://...>, <mailto:...>
          .replace(/<((?:https?|ftp|mailto):[^>\s]+)>/gi, '`$1`')
          // bare URLs (GFM autolink literals)
          .replace(/(^|[\s(])((?:https?:\/\/|ftp:\/\/|www\.)[^\s)`<]+)/gi, '$1`$2`')
      );
    })
    .join('');
}
