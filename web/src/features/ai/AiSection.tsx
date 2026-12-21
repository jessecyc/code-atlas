/**
 * One text written by AI, in whatever state it is: ready, written from older code, being written, failed, not asked for
 * yet, or not possible right now. A text that exists is always shown, whatever happens to the key or the limit.
 *
 *   <AiSection slot="part" subjectId={box.id} gives="Why this part exists and what depends on it" size="line">
 *     {(text) => <AiClaims claims={text.howItWorks} />}
 *   </AiSection>
 */
import { useEffect, useRef, type ReactNode } from 'react';
import type { AiAccessInfo, AiContentBySlot, AiRun, AiSection as Section, AiSlotKind } from '@codeatlas/shared';
import { ErrorState, Skeleton } from '../../components/feedback';
import { errorMessage } from '../../lib/api';
import { useProjectParams } from '../../lib/hooks';
import { dayText, dollars } from '../../lib/words';
import { AiLocked, AiMark, AiSlotButton, AiSlotView } from './AiSlot';
import { isWriting, sectionOf, useAiState, useNextAiStep, useStopAi, useWriteAi } from './aiState';

type Size = 'block' | 'line';

interface AiSectionProps<K extends AiSlotKind> {
  slot: K;
  /** box id or door id; nothing for the project */
  subjectId?: string;
  /** what the text gives, without a full stop: "A plain summary of this project" */
  gives: string;
  size?: Size;
  children: (content: AiContentBySlot[K]) => ReactNode;
}

/** The button that was pressed goes away when the state changes; keyboard users stay at this place of the page. */
function useKeepFocus(status: string | undefined) {
  const box = useRef<HTMLDivElement>(null);
  const hadFocus = Boolean(box.current?.contains(document.activeElement));
  useEffect(() => {
    if (hadFocus && document.activeElement === document.body) box.current?.focus({ preventScroll: true });
    // only when the state changes; hadFocus is the value from just before that change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);
  return box;
}

export function AiSection<K extends AiSlotKind>({ slot, subjectId = '', gives, size = 'block', children }: AiSectionProps<K>) {
  const { projectId, rev } = useProjectParams();
  const state = useAiState(projectId, rev);
  const items = [{ slot, subjectId }];
  const write = useWriteAi(projectId, rev);
  const stop = useStopAi(projectId);
  const section = state.data ? sectionOf(state.data, slot, subjectId) : undefined;
  const box = useKeepFocus(section?.status);

  if (state.isPending) return <Skeleton lines={size === 'line' ? 1 : 2} label="Looking for the AI text" />;
  if (!state.data || !section) {
    return size === 'line' ? null : <ErrorState title="The AI text could not be loaded" {...errorMessage(state.error)} onRetry={() => void state.refetch()} />;
  }
  const { access, run } = state.data;
  return (
    <div ref={box} tabIndex={-1}>
      <AiSectionView
        section={section}
        access={access}
        run={run}
        gives={gives}
        size={size}
        busy={write.isPending || stop.isPending}
        error={write.error ?? stop.error}
        onWrite={(rewrite) => write.mutate({ items, rewrite })}
        onStop={() => run && stop.mutate(run.id)}
        locked={<AiLocked gives={gives} size={size} access={access} items={items} />}
      >
        {children}
      </AiSectionView>
    </div>
  );
}

interface ViewProps<K extends AiSlotKind> {
  section: Section<K>;
  access: AiAccessInfo;
  run: AiRun | null;
  gives: string;
  size: Size;
  busy?: boolean;
  error?: unknown;
  onWrite: (rewrite: boolean) => void;
  onStop: () => void;
  /** the slot for a missing text that cannot be written now */
  locked: ReactNode;
  children: (content: AiContentBySlot[K]) => ReactNode;
}

/** The states without the network part (tested in ai.test.ts). */
export function AiSectionView<K extends AiSlotKind>(props: ViewProps<K>) {
  const { section, size, gives, locked, children } = props;
  if (section.content) {
    return (
      <div>
        {children(section.content)}
        <Foot {...props} />
      </div>
    );
  }
  switch (section.status) {
    case 'writing':
      return <AiSlotView gives={gives} size={size} note={<WritingNote run={props.run} />} action={<StopButton {...props} />} />;
    case 'failed':
      return (
        <AiSlotView
          gives={gives}
          size={size}
          note={<span role="alert">{failureText(section)}</span>}
          action={
            <AiSlotButton size={size} loading={props.busy} onClick={() => props.onWrite(false)}>
              Try again
            </AiSlotButton>
          }
        />
      );
    case 'available':
      return (
        <AiSlotView
          gives={gives}
          size={size}
          note={props.error ? <span role="alert">{errorMessage(props.error).message}</span> : size === 'line' ? 'available with AI.' : 'Available with AI. Every statement links to the place it comes from.'}
          action={
            <AiSlotButton size={size} loading={props.busy} onClick={() => props.onWrite(false)}>
              Write it{price(section)}
            </AiSlotButton>
          }
        />
      );
    default:
      return <>{locked}</>;
  }
}

function price(section: Section): string {
  return section.estimatedUsd ? ` (about ${dollars(section.estimatedUsd)})` : '';
}
function failureText(section: Section): string {
  return [section.error?.message ?? 'The text could not be written.', section.error?.recovery].filter(Boolean).join(' ');
}

function WritingNote({ run }: { run: AiRun | null }) {
  const progress = run && run.total > 1 ? ` ${run.done} of ${run.total} texts are done.` : '';
  return <span role="status">AI is writing this. You can keep browsing.{progress}</span>;
}

function StopButton<K extends AiSlotKind>({ run, size, busy, onStop }: ViewProps<K>) {
  if (!isWriting(run)) return null;
  return (
    <AiSlotButton size={size} loading={busy} onClick={onStop}>
      Stop
    </AiSlotButton>
  );
}

/** Under a text: who wrote it and when, and what can be done with it now. */
function Foot<K extends AiSlotKind>(props: ViewProps<K>) {
  const { section, run, busy, error, onWrite } = props;
  const { written, status } = section;
  const codeChanged = section.outdatedReason === 'code-changed';
  return (
    <div className="ui-ai-foot">
      <AiMark size={14} />
      <span>{written ? `Written by AI on ${dayText(written.at)}.` : 'Written by AI.'}</span>
      {status === 'writing' ? (
        <>
          <span role="status">AI is writing it again.</span>
          <StopButton {...props} size="line" />
        </>
      ) : null}
      {status === 'outdated' && codeChanged ? <span>The code has changed since then.</span> : null}
      {status === 'failed' ? <span role="alert">{failureText(section)}</span> : null}
      {status !== 'writing' && !isWriting(run) ? <RewriteButton {...props} label={codeChanged ? `Update it${price(section)}` : 'Write it again'} busy={busy} onWrite={onWrite} /> : null}
      {error ? <span role="alert">{errorMessage(error).message}</span> : null}
    </div>
  );
}

/** Writing again needs AI to be usable; when it is not, the text stays and only the reason is offered. */
function RewriteButton<K extends AiSlotKind>({ access, section, label, busy, onWrite }: ViewProps<K> & { label: string }) {
  const { projectId, rev } = useProjectParams();
  const step = useNextAiStep(projectId, rev);
  const { action } = access;
  if (access.state === 'ready') {
    return (
      <AiSlotButton size="line" loading={busy} onClick={() => onWrite(section.status === 'ready')}>
        {label}
      </AiSlotButton>
    );
  }
  if (!action || section.status === 'ready') return null;
  return (
    <AiSlotButton size="line" loading={step.pending} onClick={() => step.run(action)}>
      {action.label}
    </AiSlotButton>
  );
}
