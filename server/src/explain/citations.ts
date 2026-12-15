/**
 * Validation of AI-produced blocks and citations against the snapshot (BRD FR-04, section 13.3).
 * A citation is kept only when its path is in the inventory, not excluded, has stored (redacted)
 * content, and the line range lies inside the file. A 'repo-fact' (or 'documented') block left
 * without any valid citation is downgraded to 'inference'. Counts are disclosed to the user.
 */
import type { AnswerBlock, ClaimType, SourceRef } from '@codeatlas/shared';
import { defangLinks, scrubSecrets } from '../ai/prompts.js';
import type { KnowledgeContext } from './types.js';
import { derived, fileLines } from './graph.js';
import { refKindFor } from './util.js';

export interface AiRef {
  path: string;
  startLine: number;
  endLine: number;
}

export interface AiBlock {
  type: ClaimType;
  text: string;
  refs: AiRef[];
}

const MAX_BLOCK_CHARS = 4000;
const MAX_BLOCKS = 14;

export function validateAiRef(ctx: KnowledgeContext, r: AiRef): SourceRef | null {
  if (!r || typeof r.path !== 'string') return null;
  const path = r.path.trim().replace(/^\.\//, '');
  const file = derived(ctx).inventory.get(path);
  if (!file || file.status === 'excluded') return null;
  const lines = fileLines(ctx, path);
  if (!lines) return null;
  const s = r.startLine;
  const e = r.endLine;
  if (!Number.isInteger(s) || !Number.isInteger(e) || s < 1 || e < s || e > lines.length) return null;
  return {
    revisionId: ctx.revisionId,
    path,
    startLine: s,
    endLine: e,
    kind: refKindFor(file),
    status: 'valid',
    note: 'AI citation validated against the snapshot',
  };
}

export function validateAiBlocks(ctx: KnowledgeContext, blocks: AiBlock[]): { blocks: AnswerBlock[]; dropped: number; downgraded: number } {
  let dropped = 0;
  let downgraded = 0;
  const out: AnswerBlock[] = [];
  for (const b of blocks.slice(0, MAX_BLOCKS)) {
    const text = defangLinks(scrubSecrets(String(b.text ?? ''))).trim().slice(0, MAX_BLOCK_CHARS);
    const refs: SourceRef[] = [];
    for (const r of b.refs ?? []) {
      const v = validateAiRef(ctx, r);
      if (!v) {
        dropped++;
        continue;
      }
      if (!refs.some((x) => x.path === v.path && x.startLine === v.startLine && x.endLine === v.endLine)) refs.push(v);
    }
    if (!text) continue;
    let type = b.type;
    if ((type === 'repo-fact' || type === 'documented') && refs.length === 0) {
      type = 'inference';
      downgraded++;
    }
    out.push({ type, text, refs: refs.slice(0, 8) });
  }
  return { blocks: out, dropped, downgraded };
}
