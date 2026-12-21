/** Where a question is typed, and the one line that says what it is about. */
import { useEffect, useId, useRef, type KeyboardEvent } from 'react';
import type { AiAccessInfo, HomeResponse } from '@codeatlas/shared';
import { Button } from '../../components/ui';
import { dollars } from '../../lib/words';
import { useUi } from '../../state/ui';
import { useAskStore, WHOLE_PROJECT, type About } from './askStore';

const MAX_LENGTH = 2000;
const HERE = 'here';
const PROJECT = 'project';

/** What the reader is looking at, as the open page reports it; null when that is the whole project. */
export function useSelection(): About | null {
  const scope = useUi((s) => s.askScope);
  const label = useUi((s) => s.askScopeLabel);
  return scope.type === 'project' ? null : { scope, label };
}

/** "About: server/index.js" with the other things a question can be about: what is selected, the whole project, or one part. */
export function AboutChoice({ about, onChange, home }: { about: About; onChange: (about: About) => void; home: HomeResponse | undefined }) {
  const id = useId();
  const selection = useSelection();
  const parts = (home?.map?.boxes ?? []).filter((b) => b.nodeIds.length && b.column !== 'people');
  const { scope } = about;
  const value = scope.type === 'project' ? PROJECT : selection && scope === selection.scope ? HERE : scope.type === 'node' ? scope.nodeId : HERE;
  const choose = (next: string) => {
    const part = parts.find((b) => b.nodeIds[0] === next);
    if (part) onChange({ scope: { type: 'node', nodeId: part.nodeIds[0] }, label: part.title });
    else onChange(next === HERE && selection ? selection : WHOLE_PROJECT);
  };
  return (
    <div className="ask-about">
      <label htmlFor={id}>About</label>
      <select id={id} className="select" value={value} onChange={(e) => choose(e.target.value)}>
        {selection ? <option value={HERE}>{selection.label}</option> : null}
        <option value={PROJECT}>{WHOLE_PROJECT.label}</option>
        {parts.length ? (
          <optgroup label="One part">
            {parts.map((b) => (
              <option key={b.id} value={b.nodeIds[0]}>
                {b.title}
                {b.sub ? ` (${b.sub})` : ''}
              </option>
            ))}
          </optgroup>
        ) : null}
      </select>
    </div>
  );
}

interface AskBoxProps {
  projectId: string;
  about: About;
  onAbout: (about: About) => void;
  home: HomeResponse | undefined;
  access: AiAccessInfo;
  waiting: boolean;
  onAsk: (question: string) => void;
  /** a conversation is on screen */
  next?: boolean;
}

export function AskBox({ projectId, about, onAbout, home, access, waiting, onAsk, next = false }: AskBoxProps) {
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const draft = useAskStore((s) => s.byProject[projectId]?.draft ?? '');
  const setDraft = (text: string) => useAskStore.getState().update(projectId, () => ({ draft: text }));
  // on a phone the keyboard would cover what can be asked
  useEffect(() => {
    if (!next && window.matchMedia('(min-width: 721px)').matches) field.current?.focus({ preventScroll: true });
  }, [next]);

  const send = () => {
    if (waiting || !draft.trim()) return;
    onAsk(draft);
    setDraft('');
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    send();
  };
  return (
    <form
      className="ask-box"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <label className="sr-only" htmlFor={id}>
        Your question
      </label>
      <textarea
        ref={field}
        id={id}
        className="textarea"
        rows={next ? 2 : 3}
        maxLength={MAX_LENGTH}
        placeholder={next ? 'Ask the next question' : 'Ask anything about it, in your own words'}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKey}
      />
      <div className="ask-box-end">
        <AboutChoice about={about} onChange={onAbout} home={home} />
        <Button type="submit" variant="primary" disabled={!draft.trim() || waiting}>
          Ask
        </Button>
      </div>
      <p className="ask-box-note">
        Sent to Anthropic with the code it is about. This month: {dollars(access.monthSpendUsd)}
        {access.capUsd === null ? '' : ` of ${dollars(access.capUsd)}`}.
      </p>
    </form>
  );
}
