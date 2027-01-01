/** Which pages and code files load a style sheet. */
import { dirname, joinPath } from '../parsers/common.js';

const LINK = /<link\b[^>]*>/gi;
const IMPORT = /(?:\bimport\s+(?:(?:[\w*{},]+\s+){1,400}from\s*)?|@import\s+(?:url\(\s*)?|@use\s+|\brequire\(\s*)["']([^"']+\.(?:css|scss|less))["']/g;

/** style sheet -> files that load it, in path order */
export function styleSheetUsers(contents: ReadonlyMap<string, string>): Map<string, string[]> {
  const users = new Map<string, string[]>();
  const add = (from: string, target: string) => {
    const sheet = findSheet(from, target, contents);
    if (sheet && sheet !== from && !users.get(sheet)?.includes(from)) users.set(sheet, [...(users.get(sheet) ?? []), from]);
  };
  for (const [path, text] of contents) {
    if (/\.(?:html?|vue|svelte|astro|ejs|hbs|njk|jinja2?|php)$/i.test(path)) {
      for (const tag of text.matchAll(LINK)) {
        const href = /\bhref\s*=\s*["']([^"']+\.css)(?:\?[^"']*)?["']/i.exec(tag[0])?.[1];
        if (href) add(path, href);
      }
    }
    if (/\.(?:[cm]?[jt]sx?|vue|svelte|astro|css|scss|less)$/i.test(path)) for (const m of text.matchAll(IMPORT)) add(path, m[1]);
  }
  return users;
}

/** A web address such as /css/app.css is looked up beside the page and in the folders web servers usually serve. */
function findSheet(from: string, target: string, files: ReadonlyMap<string, string>): string | null {
  const rel = target.replace(/^\//, '');
  const bases = target.startsWith('/') ? [dirname(from), '', 'public', 'static'] : [dirname(from), ''];
  return bases.map((base) => joinPath(base, rel)).find((p): p is string => p !== null && files.has(p)) ?? null;
}
