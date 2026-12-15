/**
 * Final safety pass for exports (FR-18, BRD section 17): run the inventory redactor over the
 * finished output, then a conservative, high-precision local pattern pass as defense in depth.
 * Automatic secret detection is never guaranteed to be complete; exports say so.
 */
import { redactSecrets } from '../analysis/inventory.js';
import { applyDefensePatterns } from '../analysis/inventory/defense-patterns.js';

/*
 * Local pass: the shared defence-in-depth patterns (analysis/inventory/defense-patterns.ts, also used
 * by the AI scrubber), independent of the inventory redactor so a regression there does not remove
 * this second layer. They cover token formats, URL credentials, keyword connection strings
 * (Password=/Pwd=/AccountKey=) and secret-like assignments such as `SECRET_KEY = '...'`.
 */

export interface SafetyResult {
  text: string;
  /** number of replacements made by both passes */
  redactions: number;
  /** false when the inventory redactor was unavailable (only the local pass ran) */
  primaryRedactorUsed: boolean;
}

export function finalSafetyPass(text: string, fileName: string): SafetyResult {
  let out = text;
  let redactions = 0;
  let primaryRedactorUsed = true;
  try {
    const r = redactSecrets(out, fileName);
    if (r && typeof r.text === 'string') {
      out = r.text;
      redactions += r.count ?? 0;
    } else {
      primaryRedactorUsed = false;
    }
  } catch {
    primaryRedactorUsed = false;
  }
  const local = applyDefensePatterns(out);
  out = local.text;
  redactions += local.count;
  return { text: out, redactions, primaryRedactorUsed };
}

/** Apply the safety pass to every string leaf of a JSON-able value (keeps the JSON valid). */
export function deepSafety<T>(value: T, fileName: string, acc: { redactions: number; primary: boolean }): T {
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const r = finalSafetyPass(v, fileName);
      acc.redactions += r.redactions;
      acc.primary = acc.primary && r.primaryRedactorUsed;
      return r.text;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const o: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) o[k] = walk(x);
      return o;
    }
    return v;
  };
  return walk(value) as T;
}
