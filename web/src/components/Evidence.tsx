/**
 * Evidence display primitives (BRD FR-04): status badge with icon + text, clickable
 * source references that jump to exact code, and claim blocks that label
 * repo facts vs general knowledge vs inference vs unknown.
 */
import { Link, useParams } from 'react-router-dom';
import { CheckCircle2, CircleDashed, CircleHelp, Activity, FileCode2, BookOpen, Lightbulb, FileText, FlaskConical } from 'lucide-react';
import type { AnswerBlock, ClaimType, Evidence, EvidenceStatus, SourceRef } from '@codeatlas/shared';
import { targetUrl } from '../lib/nav';
import { Markdown } from './Markdown';

const EV: Record<EvidenceStatus, { label: string; color: string; Icon: typeof CheckCircle2; help: string }> = {
  'source-confirmed': {
    label: 'Source-confirmed',
    color: 'var(--ev-confirmed)',
    Icon: CheckCircle2,
    help: 'Directly supported by inspected source or configuration. Not proof of production behaviour.',
  },
  'runtime-observed': {
    label: 'Runtime-observed',
    color: 'var(--ev-runtime)',
    Icon: Activity,
    help: 'Backed by a user-supplied trace or log.',
  },
  inferred: {
    label: 'Inferred',
    color: 'var(--ev-inferred)',
    Icon: CircleDashed,
    help: 'A plausible interpretation or statically inferred path. See rationale.',
  },
  unknown: {
    label: 'Unknown',
    color: 'var(--ev-unknown)',
    Icon: CircleHelp,
    help: 'Insufficient evidence, unsupported construct or missing source.',
  },
};

export function EvidenceBadge({ status, compact }: { status: EvidenceStatus; compact?: boolean }) {
  const e = EV[status];
  return (
    <span className="badge" style={{ color: e.color, borderColor: 'currentColor', background: 'transparent' }} title={e.help}>
      <e.Icon size={12} aria-hidden />
      {compact ? <span className="sr-only">{e.label}</span> : e.label}
    </span>
  );
}

/** Link to the exact source region. Unavailable/stale refs are shown, not hidden. */
export function SourceRefLink({ sref, projectId, label }: { sref: SourceRef; projectId?: string; label?: string }) {
  const params = useParams();
  const pid = projectId ?? params.projectId ?? '';
  const range = sref.startLine ? `:${sref.startLine}${sref.endLine && sref.endLine !== sref.startLine ? `-${sref.endLine}` : ''}` : '';
  const text = label ?? `${sref.path}${range}${sref.symbol ? ` (${sref.symbol})` : ''}`;
  if (sref.status === 'unavailable' || sref.status === 'stale') {
    return (
      <span className="badge warn" title={sref.note ?? 'This reference could not be resolved in the current snapshot.'}>
        <FileCode2 size={12} aria-hidden /> {text} — {sref.status}
      </span>
    );
  }
  return (
    <Link
      className="source-ref mono xs"
      to={targetUrl(pid, { type: 'code', path: sref.path, startLine: sref.startLine, endLine: sref.endLine })}
      title={`Open ${text} in the code explorer`}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
    >
      <FileCode2 size={12} aria-hidden />
      {text}
    </Link>
  );
}

export function EvidenceSummary({ evidence, projectId, max = 4 }: { evidence: Evidence; projectId?: string; max?: number }) {
  return (
    <div className="col" style={{ gap: 4 }}>
      <div className="row wrap" style={{ gap: 6 }}>
        <EvidenceBadge status={evidence.status} />
        <span className="xs subtle">via {evidence.method}</span>
      </div>
      {evidence.rationale ? <div className="small muted">{evidence.rationale}</div> : null}
      {evidence.refs.length ? (
        <div className="row wrap" style={{ gap: 6 }}>
          {evidence.refs.slice(0, max).map((r, i) => (
            <SourceRefLink key={`${r.path}:${r.startLine}:${i}`} sref={r} projectId={projectId} />
          ))}
          {evidence.refs.length > max ? <span className="xs subtle">+{evidence.refs.length - max} more</span> : null}
        </div>
      ) : null}
    </div>
  );
}

const CLAIM: Record<ClaimType, { label: string; Icon: typeof FileCode2; tone: string }> = {
  'repo-fact': { label: 'From this repository', Icon: FileCode2, tone: 'var(--ev-confirmed)' },
  documented: { label: 'Documented claim', Icon: FileText, tone: 'var(--info)' },
  general: { label: 'General knowledge', Icon: BookOpen, tone: 'var(--text-3)' },
  inference: { label: 'Inference', Icon: Lightbulb, tone: 'var(--ev-inferred)' },
  unknown: { label: 'Not determinable from this snapshot', Icon: CircleHelp, tone: 'var(--ev-unknown)' },
  illustrative: { label: 'Illustrative example (not actual data)', Icon: FlaskConical, tone: 'var(--layer-ai)' },
};

export function ClaimBlock({ block, projectId }: { block: AnswerBlock; projectId?: string }) {
  const c = CLAIM[block.type];
  return (
    <div className="claim-block" style={{ borderLeft: `3px solid ${c.tone}`, paddingLeft: 10, marginBottom: 12 }}>
      <div className="xs row" style={{ color: c.tone, fontWeight: 650, gap: 4, marginBottom: 2 }}>
        <c.Icon size={12} aria-hidden /> {c.label}
      </div>
      {/* "documented" text comes from the repository (README, comments): its links are shown, never clickable */}
      <Markdown links={block.type === 'documented' ? 'inert' : 'safe'}>{block.text}</Markdown>
      {block.refs.length ? (
        <div className="row wrap" style={{ gap: 6, marginTop: 4 }}>
          {block.refs.map((r, i) => (
            <SourceRefLink key={`${r.path}:${r.startLine}:${i}`} sref={r} projectId={projectId} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function ClaimLegend() {
  return (
    <div className="row wrap xs" style={{ gap: 10 }}>
      {(Object.keys(CLAIM) as ClaimType[]).map((k) => {
        const c = CLAIM[k];
        return (
          <span key={k} className="row" style={{ gap: 4, color: c.tone }}>
            <c.Icon size={12} aria-hidden /> {c.label}
          </span>
        );
      })}
    </div>
  );
}
