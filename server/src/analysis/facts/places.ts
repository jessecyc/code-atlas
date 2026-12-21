/** Places on the computer as people read them, made from the values of evaluate.ts. */
import { PROJECT } from './evaluate.js';

/** "\0/server/../data/x.db" -> "data/x.db"; other texts (addresses, numbers) stay as they are */
export function placeText(value: string): string {
  if (!value.includes(PROJECT)) return value;
  const path = value.slice(value.lastIndexOf(PROJECT) + PROJECT.length);
  return cleanPath(path) || '.';
}

/** without "./", "//" and "folder/.."; a path that leaves the project keeps its leading ".." */
export function cleanPath(path: string): string {
  const out: string[] = [];
  for (const part of path.replace(/\\/g, '/').split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..' && out.length && out.at(-1) !== '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

export interface KnownPlace {
  /** path, or '' when only a setting says where */
  place: string;
  /** setting that can name another place or folder */
  setting: string | null;
}

/** the start of the path is decided while running, so the place cannot be named */
function unknownStart(value: string): boolean {
  if (/^[<~/]/.test(value)) return false;
  if (value.startsWith('*') || value === ':memory:' || value.startsWith('\\\\.\\')) return true;
  return /^\.?$|^\*/.test(placeText(value.startsWith(PROJECT) ? value : `${PROJECT}/${value}`));
}

/**
 * The places an expression can mean. `<DIR>/sessions/*.json` next to `data/sessions/*.json` is one place with a
 * setting that can move it; a setting on its own stays a place of its own.
 */
export function placesOf(values: string[]): KnownPlace[] {
  const known = values.filter((v) => !unknownStart(v) && !/^https?:/i.test(v) && !v.startsWith('<temp>'));
  const moved = known.flatMap((v) => {
    const m = /^<(\w+)>\/?(.*)$/.exec(v);
    return m ? [{ setting: m[1], inside: cleanPath(m[2]) }] : [];
  });
  const written = [...new Set(known.filter((v) => !v.startsWith('<')).map((v) => (v.startsWith('/') || v.startsWith('~') ? v : placeText(v).replace(/^\.\//, ''))).filter((v) => v !== '' && v !== '.'))];
  const places = written.map((place): KnownPlace => ({ place, setting: moved.find((m) => m.inside === '' || place.endsWith(m.inside))?.setting ?? null }));
  return places.length ? places : moved.map((m) => ({ place: `<${m.setting}>${m.inside ? `/${m.inside}` : ''}`, setting: null }));
}
