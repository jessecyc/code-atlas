/**
 * Step inspector: what happens at this step and why, inputs/outputs/state changes,
 * an illustrative example (clearly labelled), evidence that jumps to code, concepts that
 * open as an overlay (keeping ?step), internal calls, on-demand explanation at any depth,
 * known gaps, and jumps to the architecture map / Ask.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  FileCode2,
  FlaskConical,
  GraduationCap,
  Map as MapIcon,
  MessageSquare,
  Network,
  Split,
} from 'lucide-react';
import type { ArchNode, Flow, FlowStep, FlowTransition } from '@codeatlas/shared';
import { Badge, Button } from '../../components/ui';
import { EvidenceSummary, SourceRefLink } from '../../components/Evidence';
import { Markdown } from '../../components/Markdown';
import { projectBase, shortId, targetUrl } from '../../lib/nav';
import { useUi } from '../../state/ui';
import { ExplainPanel } from '../ask/ExplainPanel';
import { useConceptHref, useConceptNames } from '../concept/links';
import { stepIndex, transitionLabel, validNext, type StepNumber, type WalkEntry } from './flowModel';
import { STEP_KIND, TRANSITION_KIND } from './stepKinds';

export function StepInspector({
  projectId,
  rev,
  pinnedRev,
  flow,
  step,
  numbers,
  mainLength,
  entry,
  nodesById,
  onSelect,
  onChoose,
  expanded,
  onToggleExpand,
}: {
  projectId: string;
  rev: string;
  pinnedRev: string | null;
  flow: Flow;
  step: FlowStep;
  /** step numbering (flowModel.stepNumbering): one number per step everywhere */
  numbers: Map<string, StepNumber>;
  /** number of steps on the main path */
  mainLength: number;
  entry: WalkEntry | null;
  nodesById: Map<string, ArchNode>;
  onSelect: (id: string) => void;
  onChoose: (fromStepId: string, t: FlowTransition) => void;
  expanded: boolean;
  onToggleExpand: (id: string) => void;
}) {
  const steps = stepIndex(flow);
  const conceptHref = useConceptHref();
  const conceptName = useConceptNames();
  const setAskScope = useUi((s) => s.setAskScope);
  const setAskOpen = useUi((s) => s.setAskOpen);
  const K = STEP_KIND[step.kind];
  const performer = nodesById.get(step.nodeId);
  const component = step.componentId ? nodesById.get(step.componentId) : null;
  const prev = entry?.from ? steps.get(entry.from) : null;
  const next = validNext(step, steps);
  const refs = step.evidence.refs;
  const extraRef = step.ref && !refs.some((r) => r.path === step.ref!.path && r.startLine === step.ref!.startLine) ? step.ref : null;
  const substeps = step.substeps.map((id) => steps.get(id)).filter((s): s is FlowStep => Boolean(s));
  const num = numbers.get(step.id);
  const where = num?.main ? `Step ${num.n} of ${mainLength}` : (num?.label ?? 'Branch step');
  const prevNum = prev ? numbers.get(prev.id) : undefined;
  const prevLabel = prevNum ? (prevNum.main ? `step ${prevNum.n}` : prevNum.label.charAt(0).toLowerCase() + prevNum.label.slice(1)) : 'the previous step';
  const label = `${num?.main ? `Step ${num.n}` : (num?.label ?? 'Branch step')}: ${step.title}`;

  return (
    <div className="step-inspector">
      <div className="step-insp-head">
        <span className="step-insp-kicker">
          <K.Icon size={13} aria-hidden /> {K.label} · {where}
          {num && !num.main ? <span className="subtle"> (not on the main path)</span> : null}
        </span>
        <h2 className="step-insp-title">{step.title}</h2>
        <div className="row wrap" style={{ gap: 6 }}>
          {component ? (
            <Link
              className="ca-chip"
              to={targetUrl(projectId, { type: 'node', nodeId: component.id }, pinnedRev)}
              title="Open this component on the architecture map"
            >
              <Network size={12} aria-hidden /> {component.name}
            </Link>
          ) : null}
          {performer && performer.id !== component?.id ? (
            <Link className="ca-chip" to={targetUrl(projectId, { type: 'node', nodeId: performer.id }, pinnedRev)}>
              {performer.name}
            </Link>
          ) : !performer ? (
            <span className="xs subtle mono">{shortId(step.nodeId)}</span>
          ) : null}
        </div>
      </div>

      {step.description ? (
        <div className="ca-block">
          <Markdown>{step.description}</Markdown>
        </div>
      ) : null}

      <div className="ca-block">
        <h3 className="ca-block-title">
          <Split size={13} aria-hidden /> Why this step happens
        </h3>
        {!entry || !prev ? (
          <p className="small">
            This is where the flow starts: <span className="muted">{flow.trigger.description || flow.technicalName}</span>
          </p>
        ) : entry.via && entry.via.kind !== 'normal' ? (
          <p className="small">
            Reached from {prevLabel} (<em>{prev.title}</em>) via <strong>{TRANSITION_KIND[entry.via.kind].label.toLowerCase()}</strong>
            {entry.via.condition ? (
              <>
                {' '}
                when <code>{entry.via.condition}</code>
              </>
            ) : null}
            .
          </p>
        ) : (
          <p className="small">
            Follows {prevLabel} (<em>{prev.title}</em>)
            {entry.via?.condition ? (
              <>
                {' '}
                when <code>{entry.via.condition}</code>
              </>
            ) : null}
            .
          </p>
        )}
        {step.evidence.status === 'inferred' ? (
          <p className="xs subtle">This transition is statically inferred; it may not occur on every run.</p>
        ) : null}
        {next.length > 1 || next.some((t) => t.kind === 'error' || t.kind === 'loop') ? (
          <div className="col" style={{ gap: 4, marginTop: 6 }}>
            <span className="xs subtle">What can happen next:</span>
            {next.map((t) => {
              const TK = TRANSITION_KIND[t.kind];
              return (
                <button key={`${t.stepId}-${t.kind}`} type="button" className="step-next-option" onClick={() => onChoose(step.id, t)}>
                  {TK.Icon ? <TK.Icon size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
                  <span className="grow">
                    {transitionLabel(t) || TK.label} → <strong>{steps.get(t.stepId)?.title ?? t.stepId}</strong>
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {step.inputs || step.outputs || step.stateChanges ? (
        <div className="ca-block">
          <h3 className="ca-block-title">Data at this step</h3>
          <dl className="ca-kv">
            {step.inputs ? (
              <>
                <dt>Inputs</dt>
                <dd>{step.inputs}</dd>
              </>
            ) : null}
            {step.outputs ? (
              <>
                <dt>Outputs</dt>
                <dd>{step.outputs}</dd>
              </>
            ) : null}
            {step.stateChanges ? (
              <>
                <dt>State changes</dt>
                <dd>{step.stateChanges}</dd>
              </>
            ) : null}
          </dl>
        </div>
      ) : null}

      {step.example && (step.example.input || step.example.output) ? (
        <div className="ca-block">
          <div className="ca-illustrative" role="note" aria-label="Illustrative example — not actual data">
            <div className="ca-illustrative-label">
              <FlaskConical size={13} aria-hidden /> Illustrative — not actual data
            </div>
            {step.example.input ? (
              <>
                <span className="xs subtle">Example input</span>
                <pre>{step.example.input}</pre>
              </>
            ) : null}
            {step.example.output ? (
              <>
                <span className="xs subtle">Example output</span>
                <pre>{step.example.output}</pre>
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="ca-block">
        <h3 className="ca-block-title">
          <FileCode2 size={13} aria-hidden /> Evidence
        </h3>
        <EvidenceSummary evidence={step.evidence} projectId={projectId} max={6} />
        {extraRef ? (
          <div style={{ marginTop: 6 }}>
            <SourceRefLink sref={extraRef} projectId={projectId} />
          </div>
        ) : null}
        {!refs.length && !extraRef ? <p className="xs subtle">No source location is attached to this step.</p> : null}
      </div>

      {step.concepts.length ? (
        <div className="ca-block">
          <h3 className="ca-block-title">
            <GraduationCap size={13} aria-hidden /> Concepts at work
          </h3>
          <div className="ca-chips">
            {step.concepts.map((c) => (
              <Link key={c} className="ca-chip" to={conceptHref(c)}>
                {conceptName(c)}
              </Link>
            ))}
          </div>
        </div>
      ) : null}

      {substeps.length ? (
        <div className="ca-block">
          <button type="button" className="step-substeps-toggle" aria-expanded={expanded} onClick={() => onToggleExpand(step.id)}>
            {expanded ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
            Internal calls ({substeps.length})
          </button>
          {expanded ? (
            <ol className="step-substeps">
              {substeps.map((s) => {
                const SK = STEP_KIND[s.kind];
                return (
                  <li key={s.id}>
                    <div className="row" style={{ gap: 6 }}>
                      <SK.Icon size={12} aria-hidden />
                      <strong className="small">{s.title}</strong>
                      <span className="xs subtle">{SK.label}</span>
                    </div>
                    {s.description ? (
                      <p className="small muted" style={{ margin: '2px 0' }}>
                        {s.description}
                      </p>
                    ) : null}
                    {s.ref ? <SourceRefLink sref={s.ref} projectId={projectId} /> : null}
                  </li>
                );
              })}
            </ol>
          ) : null}
        </div>
      ) : null}

      <div className="ca-block">
        <ExplainPanel
          projectId={projectId}
          rev={rev}
          subject={{ type: 'flow-step', flowId: flow.id, stepId: step.id }}
          variants={['simpler', 'deeper', 'concrete']}
          title="Explain this step"
        />
      </div>

      {flow.gaps.length || step.kind === 'unresolved' || step.evidence.status === 'unknown' ? (
        <div className="ca-block">
          <h3 className="ca-block-title">
            <CircleHelp size={13} aria-hidden /> Known gaps
          </h3>
          {step.kind === 'unresolved' || step.evidence.status === 'unknown' ? (
            <div className="callout warn small" style={{ marginBottom: 8 }}>
              <AlertTriangle size={13} aria-hidden /> This step could not be fully resolved from source (for example dynamic dispatch or missing
              code). Treat what follows as uncertain.
            </div>
          ) : null}
          {flow.gaps.length ? (
            <ul className="ca-bullets small">
              {flow.gaps.map((g, i) => (
                <li key={i}>{g}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className="ca-block step-actions">
        <Link
          className="btn sm"
          to={`${projectBase(projectId)}/explore?flow=${encodeURIComponent(flow.id)}${pinnedRev ? `&rev=${encodeURIComponent(pinnedRev)}` : ''}`}
        >
          <MapIcon size={13} aria-hidden /> Show on architecture map
        </Link>
        <Button
          size="sm"
          onClick={() => {
            setAskScope({ type: 'flow', flowId: flow.id, stepId: step.id }, label);
            setAskOpen(true);
          }}
        >
          <MessageSquare size={13} aria-hidden /> Ask about this step
        </Button>
        {step.evidence.status !== 'source-confirmed' ? <Badge tone="warn">Evidence: {step.evidence.status}</Badge> : null}
      </div>
    </div>
  );
}
