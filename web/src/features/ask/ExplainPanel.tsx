/**
 * On-demand explanation of a subject (flow step, code range, concept, node) at a chosen
 * depth (D0-D5) with variants (simpler / deeper / concrete / line-by-line ...). BRD FR-10/15.
 * Rendered as labelled claim blocks; the AI/offline mode is always shown.
 */
import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BookOpen, Cpu, Info, Sparkles } from 'lucide-react';
import type { Depth, ExplainRequest, ExplainResponse, ExplainSubject, ExplainVariant, Explanation } from '@codeatlas/shared';
import { DEPTH_LABELS } from '@codeatlas/shared';
import { api, errorMessage, postJson } from '../../lib/api';
import { useDefaultDepth } from '../../lib/hooks';
import { Badge, Button, DepthControl, ErrorState, Spinner } from '../../components/ui';
import { ClaimBlock, ClaimLegend } from '../../components/Evidence';
import { useConceptHref, useConceptNames, useTargetHref } from '../concept/links';
import '../concept/common.css';
import './ask.css';

export const VARIANT_LABELS: Record<ExplainVariant, string> = {
  default: 'Standard',
  simpler: 'Simpler',
  deeper: 'Deeper',
  concrete: 'Concrete example',
  formal: 'More formal',
  shorter: 'Shorter',
  math: 'Show the math',
  'line-by-line': 'Line by line',
};

export function subjectKey(s: ExplainSubject): string {
  switch (s.type) {
    case 'node':
      return `node|${s.nodeId}`;
    case 'edge':
      return `edge|${s.edgeId}`;
    case 'flow-step':
      return `step|${s.flowId}|${s.stepId}`;
    case 'code':
      return `code|${s.path}|${s.startLine}|${s.endLine}`;
    case 'concept':
      return `concept|${s.conceptId}`;
  }
}

/** Prominent AI vs offline label (BRD honesty requirement). */
export function ModeBadge({ mode, note }: { mode: 'ai' | 'offline'; note?: string }) {
  return (
    <span className="row wrap" style={{ gap: 6 }}>
      {mode === 'ai' ? (
        <Badge tone="accent" title={note}>
          <Sparkles size={12} aria-hidden /> AI-generated
        </Badge>
      ) : (
        <Badge tone="info" title={note}>
          <Cpu size={12} aria-hidden /> Offline · from analysis facts
        </Badge>
      )}
      {note ? <span className="xs subtle">{note}</span> : null}
    </span>
  );
}

export interface ExplainPanelProps {
  projectId: string;
  rev: string;
  subject: ExplainSubject;
  /** variants offered besides the standard explanation */
  variants: ExplainVariant[];
  title?: string;
  /** controlled depth (e.g. the concept drawer's depth selector) */
  depth?: Depth;
  onDepthChange?: (d: Depth) => void;
  /** hide the panel's own depth control (when the parent shows one) */
  hideDepth?: boolean;
  startLabel?: string;
  /** request immediately instead of waiting for a click */
  autoStart?: boolean;
}

export function ExplainPanel({
  projectId,
  rev,
  subject,
  variants,
  title = 'Explanation',
  depth: controlledDepth,
  onDepthChange,
  hideDepth,
  startLabel,
  autoStart,
}: ExplainPanelProps) {
  const headingId = useId();
  const defaultDepth = useDefaultDepth();
  const [localDepth, setLocalDepth] = useState<Depth | null>(null);
  const depth: Depth = controlledDepth ?? localDepth ?? defaultDepth;
  const [requested, setRequested] = useState(Boolean(autoStart));
  const [variant, setVariant] = useState<ExplainVariant>('default');
  const key = subjectKey(subject);

  const q = useQuery({
    queryKey: ['rev', projectId, rev, 'explain', key, depth, variant],
    queryFn: ({ signal }) => postJson<ExplainResponse>(api.explain(projectId, rev), { subject, depth, variant } satisfies ExplainRequest, signal),
    enabled: requested && Boolean(projectId),
    staleTime: Infinity,
    retry: 0,
    // keep the previous explanation visible while a new depth/variant of the SAME subject loads
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[4] === key ? prev : undefined),
  });

  const changeDepth = (d: Depth) => {
    if (onDepthChange) onDepthChange(d);
    else setLocalDepth(d);
  };

  return (
    <section className="explain-panel" aria-labelledby={headingId} aria-busy={q.isFetching || undefined}>
      <div className="explain-head">
        <h4 id={headingId} className="grow">
          {title}
        </h4>
        {!hideDepth ? <DepthControl compact value={depth} onChange={changeDepth} label={`${title}: explanation depth`} /> : null}
      </div>
      {!requested ? (
        <div className="col" style={{ gap: 6, alignItems: 'flex-start' }}>
          <Button size="sm" onClick={() => setRequested(true)}>
            <BookOpen size={13} aria-hidden /> {startLabel ?? `Explain at ${DEPTH_LABELS[depth]}`}
          </Button>
          <span className="xs subtle">Explanations are composed on request and labelled as AI or offline.</span>
        </div>
      ) : (
        <>
          {q.isPending ? (
            <Spinner label="Composing explanation" />
          ) : q.isError && !q.data ? (
            <ErrorState
              title="Explanation unavailable"
              message={errorMessage(q.error).message}
              recovery={errorMessage(q.error).recovery ?? 'Try again, or pick a different depth.'}
              onRetry={() => q.refetch()}
            />
          ) : q.data ? (
            <div className={q.isPlaceholderData ? 'explain-stale' : undefined}>
              {q.isPlaceholderData ? <Spinner label="Updating" /> : null}
              <ExplanationView explanation={q.data} projectId={projectId} />
            </div>
          ) : null}
          <div className="explain-variants" role="group" aria-label="Explain differently">
            <span className="xs subtle">Explain differently:</span>
            {(['default', ...variants] as ExplainVariant[]).map((v) => (
              <button
                key={v}
                type="button"
                className="btn sm"
                aria-pressed={variant === v}
                onClick={() => setVariant(v)}
                disabled={q.isFetching && variant !== v}
              >
                {VARIANT_LABELS[v]}
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

export function ExplanationView({ explanation: e, projectId }: { explanation: Explanation; projectId: string }) {
  const conceptHref = useConceptHref();
  const targetHref = useTargetHref(projectId);
  const conceptName = useConceptNames();
  const [legend, setLegend] = useState(false);
  return (
    <div className="explanation">
      <div className="row wrap" style={{ gap: 6, marginBottom: 8 }}>
        <ModeBadge mode={e.mode} note={e.modeNote} />
      </div>
      <div className="row wrap xs subtle" style={{ gap: 8, marginBottom: 8 }}>
        <span>{DEPTH_LABELS[e.depth]}</span>
        {e.variant !== 'default' ? <span>· {VARIANT_LABELS[e.variant]}</span> : null}
        {e.cached ? <span>· cached</span> : null}
        <button type="button" className="btn ghost sm" aria-expanded={legend} onClick={() => setLegend(!legend)}>
          <Info size={12} aria-hidden /> What do the labels mean?
        </button>
      </div>
      {legend ? (
        <div className="explain-legend">
          <ClaimLegend />
        </div>
      ) : null}
      {e.title ? <h5 className="explain-title">{e.title}</h5> : null}
      {e.blocks.length ? (
        e.blocks.map((b, i) => <ClaimBlock key={i} block={b} projectId={projectId} />)
      ) : (
        <p className="small muted">No explanation content was returned for this subject.</p>
      )}
      {e.droppedCitations > 0 ? (
        <p className="xs subtle">
          {e.droppedCitations} citation{e.droppedCitations === 1 ? '' : 's'} could not be verified against this revision and{' '}
          {e.droppedCitations === 1 ? 'was' : 'were'} removed.
        </p>
      ) : null}
      {e.prerequisites.length ? (
        <div className="explain-row">
          <span className="xs subtle">Prerequisites:</span>
          {e.prerequisites.map((c) => (
            <Link key={c} className="ca-chip" to={conceptHref(c)}>
              {conceptName(c)}
            </Link>
          ))}
        </div>
      ) : null}
      {e.jumps.length ? (
        <div className="explain-row">
          <span className="xs subtle">Go to:</span>
          {e.jumps.map((j, i) => (
            <Link key={i} className="ca-chip" to={targetHref(j.target)}>
              {j.label}
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}
