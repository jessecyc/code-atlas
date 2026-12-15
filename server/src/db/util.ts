import { randomBytes } from 'node:crypto';

/** Short random id with a readable prefix, e.g. "prj_Xk3...". URL-safe. */
export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(9).toString('base64url')}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function monthOf(iso: string): string {
  return iso.slice(0, 7);
}

export function parseJson<T>(text: unknown, fallback: T): T {
  if (typeof text !== 'string' || text === '') return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

export function str(v: unknown): string {
  return v === null || v === undefined ? '' : String(v);
}

export function strOrNull(v: unknown): string | null {
  return v === null || v === undefined ? null : String(v);
}

export function num(v: unknown): number {
  return v === null || v === undefined ? 0 : Number(v);
}

export function bool(v: unknown): boolean {
  return Number(v) === 1;
}
