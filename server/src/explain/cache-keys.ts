/** Explanation cache keys: (project, revision, subject, depth, variant, language, style, mode). */
import type { Depth, ExplainSubject, ExplainVariant, ExplanationStyle, UiLanguage } from '@codeatlas/shared';

export function subjectKey(s: ExplainSubject): string {
  switch (s.type) {
    case 'node':
      return `node:${s.nodeId}`;
    case 'edge':
      return `edge:${s.edgeId}`;
    case 'flow-step':
      return `step:${s.flowId}:${s.stepId}`;
    case 'code':
      return `code:${s.path}:${s.startLine}-${s.endLine}`;
    case 'concept':
      return `concept:${s.conceptId}`;
  }
}

/**
 * Bump when the offline composers change their wording: offline text is free to rebuild, so an updated CodeAtlas
 * should not keep showing the old one. AI text was paid for and keeps its own version.
 */
const OFFLINE_TEXT_VERSION = 'v2';
const AI_TEXT_VERSION = 'v1';

export function explanationCacheKey(p: {
  projectId: string;
  revisionId: string;
  subject: ExplainSubject;
  depth: Depth;
  variant: ExplainVariant;
  language: UiLanguage;
  style: ExplanationStyle;
  /** 'offline' or 'ai:<model>' */
  mode: string;
}): string {
  return ['explain', p.mode === 'offline' ? OFFLINE_TEXT_VERSION : AI_TEXT_VERSION, p.projectId, p.revisionId, subjectKey(p.subject), `d${p.depth}`, p.variant, p.language, p.style, p.mode].join('|');
}
