/** Words that put doors into groups: the part of the address, the page, or the program they belong to. */
import type { EntryPoint } from '@codeatlas/shared';
import { capitalize, splitWords } from '../flows/text.js';
import { basename, dirname, stem } from '../build/util.js';

const isParameter = (part: string): boolean => /^[:{<[*]/.test(part);
const partsOf = (route: string): string[] => (route.startsWith('/^') ? [] : route.split('/').filter((s) => s && !/^(api|v\d+)$/i.test(s)));

/**
 * Area of every address of one server: the first fixed word behind what most addresses begin with. Of
 * `/api/projects/:id/notes` and fifty more under `/api/projects/:id`, the area is "notes".
 */
export function addressAreas(routes: EntryPoint[]): Map<string, string> {
  const out = new Map<string, string>();
  const visit = (under: { id: string; parts: string[]; before: string }[]) => {
    const next = new Map<string, typeof under>();
    for (const r of under) if (r.parts.length > 1 && !isParameter(r.parts[0])) next.set(r.parts[0], [...(next.get(r.parts[0]) ?? []), r]);
    const common = [...next].find(([, list]) => list.length > under.length / 2 && list.length > 2);
    const deeper = common ? common[1].map((r) => ({ id: r.id, before: common[0], parts: r.parts.slice(1 + r.parts.slice(1).findIndex((p) => !isParameter(p))) })).filter((r) => !isParameter(r.parts[0]) && r.parts[0] !== common[0]) : [];
    const moved = new Set(deeper.map((r) => r.id));
    for (const r of under) if (!moved.has(r.id)) out.set(r.id, (r.parts.find((p) => !isParameter(p)) ?? r.before) || '/');
    if (deeper.length) visit(deeper);
  };
  visit(routes.map((ep) => ({ id: ep.id, parts: partsOf(ep.route ?? ''), before: '' })));
  return out;
}

const PAGE_FOLDER = /(^|\/)(views?|pages?|screens?|routes)$/i;
/** file names that say nothing about the page */
const NAMELESS = /^(index|main|app|util|utils|ui|common|shared|helpers?|components?|script|scripts)$/i;

/** "Library page" for views/library.js and LibraryPage.tsx; the file itself when its name says nothing */
export function pageArea(path: string): string {
  const name = stem(path);
  if (NAMELESS.test(name)) return basename(path);
  const words = splitWords(name);
  if (words[words.length - 1] !== 'page' && PAGE_FOLDER.test(dirname(path))) words.push('page');
  return capitalize(words.join(' '));
}
