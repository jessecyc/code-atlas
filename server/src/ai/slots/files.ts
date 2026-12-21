/** Which files a text is about, and which of them are worth showing to the model. */
import { posix } from 'node:path';
import type { FactRef, MapBox, StartFact } from '@codeatlas/shared';
import { clip } from '../source.js';
import { trimAtSentence } from '../text.js';
import { verifyQuote } from '../quotes.js';
import { excerpts, startOf } from './material.js';
import type { SlotContext } from './types.js';

const MAX_NOTES = 150;
const NOTE_CHARS = 140;
const MAX_HEADINGS = 40;

/** path and content hash, in a fixed order: the input of "has the code changed?" */
export function fileVersions(ctx: SlotContext, paths: Iterable<string>): [string, string][] {
  return [...new Set(paths)].sort().flatMap((p): [string, string][] => {
    const file = ctx.source.file(p);
    return file ? [[p, file.sha]] : [];
  });
}

/** People are drawn on the map too, but there is no code to explain. */
export const hasCode = (box: MapBox): boolean => box.column !== 'people';

/** Only parts of the project consist of files; a database or an outside service is known from the places that use it. */
export const hasOwnFiles = (box: MapBox): boolean => box.column === 'see' || box.column === 'work';

/** The places that show the box and its connections. */
export function boxProofs(ctx: SlotContext, box: MapBox): FactRef[] {
  return [...box.proof, ...ctx.insight.map.arrows.filter((a) => a.from === box.id || a.to === box.id).flatMap((a) => a.proof)];
}

/** The files a box is about. */
export function boxFiles(ctx: SlotContext, box: MapBox): string[] {
  const { ix } = ctx.scope.entry;
  const paths = hasOwnFiles(box) ? box.nodeIds.flatMap((id) => ix.nodeById.get(id)?.files ?? []) : boxProofs(ctx, box).map((r) => r.path);
  return [...new Set(paths)].sort();
}

/** The first sentence a file says about itself, quoted from the file. */
export function authorNotes(ctx: SlotContext, only?: Set<string>): string[] {
  const { nodes, inventory } = ctx.scope.entry.bundle;
  const size = new Map(inventory.map((f) => [f.path, f.symbolCount]));
  return nodes
    .flatMap((n) => (n.level === 'A3' && n.documented ? [n.documented] : []))
    .filter(({ ref }) => isCode(ctx, ref.path) && (!only || only.has(ref.path)))
    .sort((a, b) => (size.get(b.ref.path) ?? 0) - (size.get(a.ref.path) ?? 0) || a.ref.path.localeCompare(b.ref.path))
    .slice(0, MAX_NOTES)
    .flatMap(({ text, ref }) => {
      const note = verifyQuote(ctx.source, { path: ref.path, line: ref.startLine ?? 1, quote: trimAtSentence(text, NOTE_CHARS) });
      return note ? [`- ${ref.path}:${note.ref.line}| ${clip(note.quote, NOTE_CHARS)}`] : [];
    });
}

/** Titles and headings a person sees on the pages of the project. */
export function pageHeadings(ctx: SlotContext, only?: Set<string>): string[] {
  const pages = ctx.scope.entry.bundle.inventory
    .filter((f) => f.language === 'html' && f.fileClass === 'source' && (!only || only.has(f.path)))
    .sort((a, b) => a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path))
    .slice(0, 3);
  return pages.flatMap((f) =>
    (ctx.source.lines(f.path) ?? [])
      .filter((l) => /<(?:title|h[1-3]|summary|legend)\b[^>]*>\s*[^<\s]/i.test(l.text))
      .slice(0, MAX_HEADINGS)
      .map((l) => `- ${f.path}:${l.line}| ${clip(l.text.trim(), NOTE_CHARS)}`),
  );
}

const STARTS_ITSELF = new Set<StartFact['kind']>(['python-file', 'notebook', 'script']);

/** The files a start command names ("node server/index.js" in a folder), or the file that is started itself. */
function startedFiles(start: StartFact): string[] {
  const named = (start.runs ?? '').split(/\s+/).map((word) => posix.join(start.folder, word));
  return STARTS_ITSELF.has(start.kind) ? [start.ref.path, ...named] : named;
}

/** Where the program starts: servers, start commands, then the places that prove the boxes of the map. */
export function entryFiles(ctx: SlotContext, max: number): string[] {
  const { facts, map } = ctx.insight;
  const starts = [...facts.start.starts].sort((a, b) => Number(b.main) - Number(a.main));
  const candidates = [
    ...facts.servers.items.map((s) => s.ref.path),
    ...starts.slice(0, 4).flatMap(startedFiles),
    ...map.boxes.filter((b) => b.column === 'see' || b.column === 'work').flatMap((b) => b.proof.map((r) => r.path)),
  ];
  return [...new Set(candidates)].filter((p) => isCode(ctx, p)).slice(0, max);
}

export function isCode(ctx: SlotContext, path: string): boolean {
  const kind = ctx.source.file(path)?.fileClass;
  return kind === 'source' || kind === 'notebook';
}

export function fileStarts(ctx: SlotContext, paths: string[], lines: number, budget: { lines: number; chars: number }): string {
  return excerpts(ctx, paths.flatMap((p) => startOf(ctx, p, lines)), budget);
}

/** refs grouped by the files they are in, files with the most refs first */
export function filesByRefs(refs: (FactRef | null)[]): string[] {
  const count = new Map<string, number>();
  for (const r of refs) if (r) count.set(r.path, (count.get(r.path) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([path]) => path);
}
