/**
 * How the result of one reading is stored: as many small compressed pieces instead of one text. The result of a big
 * project is longer than the longest string the engine allows, and reading it back piece by piece keeps the server
 * answering in between.
 *
 * A piece holds a JSON array. Long lists (nodes, flows, symbols, doors, ...) fill pieces of their own, named after
 * the list; everything else is in "core" as [name, value] pairs. The fields of `insight` are stored one by one
 * ("insight.doors"), because some of them are long lists too.
 */
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import type { AnalysisBundle } from '@codeatlas/shared';

const gunzip = promisify(zlib.gunzip);

const CORE = 'core';
const INSIGHT = 'insight.';
/** characters per piece before compression: small enough to be read back in a few milliseconds */
const PIECE_CHARS = 1_000_000;

export interface AnalysisPiece {
  part: string;
  seq: number;
  data: Uint8Array;
  /** length of the JSON text in `data` */
  chars: number;
}

export interface StoredPiece {
  part: string;
  data: Uint8Array;
}

/** Lists every reader relies on; a result stored by an older CodeAtlas may lack one. */
const LISTS = ['inventory', 'symbols', 'nodes', 'edges', 'entryPoints', 'flows', 'technologies', 'conceptInstances', 'lenses', 'issues'] as const satisfies readonly (keyof AnalysisBundle)[];

export function completeLists(bundle: AnalysisBundle): AnalysisBundle {
  for (const key of LISTS) bundle[key] ??= [] as never;
  return bundle;
}

function* fields(bundle: AnalysisBundle): Generator<[name: string, value: unknown]> {
  for (const [key, value] of Object.entries(bundle)) {
    if (key === 'insight' && value) for (const [name, inner] of Object.entries(value)) yield [INSIGHT + name, inner];
    else yield [key, value];
  }
}

function* pieces(part: string, items: readonly unknown[]): Generator<AnalysisPiece> {
  let seq = 0;
  let texts: string[] = [];
  let chars = 0;
  const pack = (): AnalysisPiece => {
    const piece = { part, seq: seq++, data: zlib.gzipSync(`[${texts.join(',')}]`, { level: 3 }), chars };
    texts = [];
    chars = 0;
    return piece;
  };
  for (const item of items) {
    const text = JSON.stringify(item) ?? 'null';
    texts.push(text);
    chars += text.length + 1;
    if (chars >= PIECE_CHARS) yield pack();
  }
  if (texts.length) yield pack();
}

export function* encodeAnalysis(bundle: AnalysisBundle): Generator<AnalysisPiece> {
  const core: [string, unknown][] = [];
  for (const [name, value] of fields(bundle)) {
    if (Array.isArray(value) && value.length > 0) yield* pieces(name, value);
    else if (value !== undefined) core.push([name, value]);
  }
  yield* pieces(CORE, core);
}

/** Puts pieces together again. Pieces of one part must be added in order. */
class Assembler {
  private readonly bundle: Record<string, unknown> = {};

  add(part: string, json: Buffer): void {
    const items = JSON.parse(json.toString('utf8')) as unknown[];
    if (part === CORE) {
      for (const [name, value] of items as [string, unknown][]) this.set(name, value);
      return;
    }
    const { owner, key } = this.slot(part);
    const list = owner[key] as unknown[] | undefined;
    if (list) for (const item of items) list.push(item);
    else owner[key] = items;
  }

  result(): AnalysisBundle {
    return completeLists(this.bundle as unknown as AnalysisBundle);
  }

  private set(name: string, value: unknown): void {
    const { owner, key } = this.slot(name);
    owner[key] = value;
  }

  private slot(name: string): { owner: Record<string, unknown>; key: string } {
    if (!name.startsWith(INSIGHT)) return { owner: this.bundle, key: name };
    const insight = (this.bundle.insight ??= {}) as Record<string, unknown>;
    return { owner: insight, key: name.slice(INSIGHT.length) };
  }
}

export function decodeAnalysis(stored: Iterable<StoredPiece>): AnalysisBundle {
  const out = new Assembler();
  for (const piece of stored) out.add(piece.part, zlib.gunzipSync(piece.data));
  return out.result();
}

/** The same in small steps: other requests are answered between two pieces. */
export async function decodeAnalysisInSteps(stored: Iterable<StoredPiece>): Promise<AnalysisBundle> {
  const out = new Assembler();
  for (const piece of stored) out.add(piece.part, await gunzip(piece.data));
  return out.result();
}
