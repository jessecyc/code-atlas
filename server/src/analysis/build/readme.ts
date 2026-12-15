/**
 * Documentation helpers: locate the README, extract its first real paragraph (the
 * documented purpose claim) and iterate documentation lines for technology claims and
 * documented rationale. README text is treated strictly as data.
 */
import type { BuildContext } from './context.js';
import { basename, dirname, extname, segments } from './util.js';

export interface DocLine {
  path: string;
  line: number;
  text: string;
}

const README_RE = /^readme(\.(md|markdown|rst|txt|adoc))?$/i;
const DOC_EXT = new Set(['.md', '.markdown', '.rst', '.txt', '.adoc', '']);

/** Root README preferred, else the shallowest README in the snapshot. */
export function findReadme(ctx: BuildContext): string | null {
  const candidates = [...ctx.files.values()]
    .filter((f) => f.inv.status !== 'excluded' && README_RE.test(basename(f.inv.path)) && f.content !== null)
    .map((f) => f.inv.path)
    .sort((a, b) => segments(a).length - segments(b).length || a.localeCompare(b));
  return candidates[0] ?? null;
}

/** README located directly in a directory (unit READMEs) */
export function readmeIn(ctx: BuildContext, dir: string): string | null {
  for (const f of ctx.files.values()) {
    if (f.inv.status === 'excluded' || f.content === null) continue;
    if (dirname(f.inv.path) === dir && README_RE.test(basename(f.inv.path))) return f.inv.path;
  }
  return null;
}

/**
 * First prose paragraph: skips headings, badges, images, HTML, tables, code fences,
 * front matter and very short lines. Returns null when nothing qualifies.
 */
export function firstParagraph(text: string): { text: string; startLine: number; endLine: number } | null {
  const lines = text.split(/\r?\n/);
  let inFence = false;
  let inFront = false;
  let inHtmlComment = false;
  let buf: string[] = [];
  let start = 0;
  const flush = (end: number) => {
    const t = buf.join(' ').replace(/\s+/g, ' ').trim();
    buf = [];
    if (t.length >= 30 && t.split(' ').length >= 5) return { text: cleanMarkdown(t), startLine: start, endLine: end };
    return null;
  };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const t = raw.trim();
    if (i === 0 && t === '---') {
      inFront = true;
      continue;
    }
    if (inFront) {
      if (t === '---') inFront = false;
      continue;
    }
    if (inHtmlComment) {
      if (t.includes('-->')) inHtmlComment = false;
      continue;
    }
    if (t.startsWith('<!--')) {
      if (!t.includes('-->')) inHtmlComment = true;
      continue;
    }
    if (/^(```|~~~)/.test(t)) {
      inFence = !inFence;
      if (buf.length) {
        const r = flush(i);
        if (r) return r;
      }
      continue;
    }
    if (inFence) continue;
    const skip =
      t === '' ||
      /^#{1,6}\s/.test(t) ||
      /^(=+|-+|\*+|_+)$/.test(t) ||
      /^(\[!\[|!\[)/.test(t) ||
      /^<\/?[a-z]/i.test(t) ||
      /^\|/.test(t) ||
      /^([-*+]|\d+\.)\s/.test(t) ||
      /^>\s*\[!/.test(t);
    if (skip) {
      if (buf.length) {
        const r = flush(i);
        if (r) return r;
      }
      continue;
    }
    if (!buf.length) start = i + 1;
    buf.push(t.replace(/^>\s?/, ''));
  }
  return buf.length ? flush(lines.length) : null;
}

/** strip inline markdown (links, emphasis, code ticks) from a paragraph */
export function cleanMarkdown(s: string): string {
  return s
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(\S.*?\S|\S)\1/g, '$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** All lines of documentation files (README anywhere, docs/**), in a stable order. */
export function docLines(ctx: BuildContext, maxFiles = 40): DocLine[] {
  const docs = [...ctx.files.values()]
    .filter((f) => f.inv.status !== 'excluded' && f.content !== null)
    .filter((f) => {
      const p = f.inv.path;
      if (README_RE.test(basename(p))) return true;
      return f.inv.fileClass === 'doc' && DOC_EXT.has(extname(p));
    })
    .map((f) => f.inv.path)
    .sort((a, b) => segments(a).length - segments(b).length || a.localeCompare(b))
    .slice(0, maxFiles);
  const out: DocLine[] = [];
  for (const p of docs) {
    const text = ctx.files.get(p)!.content!;
    text.split(/\r?\n/).forEach((t, i) => {
      if (t.trim()) out.push({ path: p, line: i + 1, text: t });
    });
  }
  return out;
}

/**
 * Documented purpose for the system node (root README) and unit nodes (README in the unit
 * directory, else the unit manifest's description). Stored in node.documented, labelled as
 * documentation - never merged into the fact-based summary.
 */
export function attachDocumentation(ctx: BuildContext): void {
  const root = findReadme(ctx);
  const sys = ctx.nodes.get(ctx.sysId);
  if (sys && root && dirname(root) === '') {
    const para = firstParagraph(ctx.files.get(root)?.content ?? '');
    if (para) sys.documented = { text: para.text, ref: ctx.ref(root, para.startLine, para.endLine, { kind: 'doc' }) };
  }
  for (const u of ctx.units) {
    const node = ctx.nodes.get(u.id);
    if (!node || node.documented) continue;
    const readme = u.root ? readmeIn(ctx, u.root) : null;
    const para = readme ? firstParagraph(ctx.files.get(readme)?.content ?? '') : null;
    if (readme && para) {
      node.documented = { text: para.text, ref: ctx.ref(readme, para.startLine, para.endLine, { kind: 'doc' }) };
    } else if (u.manifest?.description && u.root) {
      node.documented = { text: u.manifest.description, ref: ctx.ref(u.manifest.path, undefined, undefined, { configKey: 'description' }) };
    }
  }
}
