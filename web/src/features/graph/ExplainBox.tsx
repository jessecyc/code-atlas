/**
 * "Explain" box for the inspector: POST explain with an explicit user action, explanation depth
 * (D0-D5, defaults to the learner's effective depth) and variants. Always shows whether the text
 * came from an AI model or was composed offline from analysis facts.
 */
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BookOpen, Cpu, Sparkles, Wand2 } from 'lucide-react';
import type { Depth, ExplainRequest, ExplainResponse, ExplainSubject, ExplainVariant } from '@codeatlas/shared';
import { api, errorMessage, postJson } from '../../lib/api';
import { useDefaultDepth } from '../../lib/hooks';
import { shortId, targetUrl, withConceptOverlay } from '../../lib/nav';
import { Badge, Button, DepthControl, ErrorState, Spinner } from '../../components/ui';
import { ClaimBlock } from '../../components/Evidence';
import { defangLinks } from './safeText';

const VARIANTS: { v: ExplainVariant; label: string }[] = [
  { v: 'default', label: 'Standard' },
  { v: 'simpler', label: 'Simpler' },
  { v: 'deeper', label: 'Deeper' },
  { v: 'concrete', label: 'More concrete' },
  { v: 'shorter', label: 'Shorter' },
];

function subjectKey(s: ExplainSubject): string {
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

export function ExplainBox({
  projectId,
  rev,
  pinnedRev,
  subject,
  onJumpNode,
}: {
  projectId: string;
  rev: string;
  pinnedRev: string | null;
  subject: ExplainSubject;
  /** node jumps stay inside the explorer */
  onJumpNode?: (nodeId: string) => void;
}) {
  const defaultDepth = useDefaultDepth();
  const [chosenDepth, setChosenDepth] = useState<Depth | null>(null);
  const [variant, setVariant] = useState<ExplainVariant>('default');
  const [requested, setRequested] = useState(false);
  const depth = chosenDepth ?? defaultDepth;
  const location = useLocation();

  const q = useQuery({
    queryKey: ['rev', projectId, rev, 'explain', subjectKey(subject), depth, variant],
    queryFn: ({ signal }) => postJson<ExplainResponse>(api.explain(projectId, rev), { subject, depth, variant } satisfies ExplainRequest, signal),
    enabled: requested,
    staleTime: Infinity,
    retry: 0,
  });
  const ex = q.data;

  return (
    <section className="ax-explain" aria-labelledby="ax-explain-title">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <h3 id="ax-explain-title" className="ax-section-title" style={{ margin: 0 }}>
          <Wand2 size={15} aria-hidden /> Explain this
        </h3>
        {!requested ? (
          <Button size="sm" variant="primary" onClick={() => setRequested(true)}>
            Explain
          </Button>
        ) : null}
      </div>
      {requested ? (
        <>
          <DepthControl value={depth} onChange={(d) => setChosenDepth(d)} label="Explanation depth" />
          <div className="row wrap" style={{ gap: 4 }} role="group" aria-label="Explanation variant">
            {VARIANTS.map((x) => (
              <button key={x.v} type="button" className="btn sm" aria-pressed={variant === x.v} onClick={() => setVariant(x.v)}>
                {x.label}
              </button>
            ))}
          </div>
        </>
      ) : null}
      {!requested ? (
        <p className="xs subtle" style={{ margin: 0 }}>
          Get an explanation at level D{depth}. You can change the level and the style afterwards.
        </p>
      ) : q.isPending ? (
        <Spinner label="Preparing explanation" />
      ) : q.isError ? (
        <ErrorState title="Couldn’t explain this" message={errorMessage(q.error).message} recovery={errorMessage(q.error).recovery} onRetry={() => void q.refetch()} />
      ) : ex ? (
        <div className="ax-explain__result" aria-live="polite">
          <div className="row wrap" style={{ gap: 6 }}>
            {ex.mode === 'ai' ? (
              <Badge tone="accent" title={ex.modeNote}>
                <Sparkles size={12} aria-hidden /> AI-generated
              </Badge>
            ) : (
              <Badge title={ex.modeNote}>
                <Cpu size={12} aria-hidden /> Offline (no AI)
              </Badge>
            )}
            <Badge>{`D${ex.depth}`}</Badge>
            {ex.cached ? <Badge title="Served from the local explanation cache">cached</Badge> : null}
          </div>
          <p className="xs subtle" style={{ margin: '4px 0 8px' }}>
            {ex.modeNote}
          </p>
          {ex.title ? <h4 className="ax-explain__title">{ex.title}</h4> : null}
          {ex.blocks.map((b, i) => (
            // explanations can quote repository text: links are shown, never clickable
            <ClaimBlock key={i} block={{ ...b, text: defangLinks(b.text) }} projectId={projectId} />
          ))}
          {ex.droppedCitations > 0 ? (
            <p className="xs subtle">
              {ex.droppedCitations} citation{ex.droppedCitations === 1 ? '' : 's'} could not be validated against this snapshot and {ex.droppedCitations === 1 ? 'was' : 'were'} removed.
            </p>
          ) : null}
          {ex.prerequisites.length ? (
            <div className="col" style={{ gap: 4 }}>
              <span className="xs subtle">Helpful prerequisites</span>
              <div className="row wrap" style={{ gap: 6 }}>
                {ex.prerequisites.map((c) => (
                  <Link key={c} className="ax-chip" to={{ search: withConceptOverlay(location.search, c) }}>
                    <BookOpen size={12} aria-hidden /> {shortId(c).replace(/-/g, ' ')}
                  </Link>
                ))}
              </div>
            </div>
          ) : null}
          {ex.jumps.length ? (
            <div className="col" style={{ gap: 4, marginTop: 8 }}>
              <span className="xs subtle">Go to</span>
              <div className="row wrap" style={{ gap: 6 }}>
                {ex.jumps.map((j, i) =>
                  j.target.type === 'node' && onJumpNode ? (
                    <button key={i} type="button" className="ax-chip" onClick={() => onJumpNode((j.target as { nodeId: string }).nodeId)}>
                      {j.label}
                    </button>
                  ) : j.target.type === 'concept' ? (
                    <Link key={i} className="ax-chip" to={{ search: withConceptOverlay(location.search, j.target.conceptId, j.target.depth) }}>
                      {j.label}
                    </Link>
                  ) : (
                    <Link key={i} className="ax-chip" to={targetUrl(projectId, j.target, pinnedRev)}>
                      {j.label}
                    </Link>
                  ),
                )}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
