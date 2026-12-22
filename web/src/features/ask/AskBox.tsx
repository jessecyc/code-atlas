/** Where a question is typed, and the one line that says what it is about. */
import { useEffect, useId, useRef, type KeyboardEvent } from 'react';
import { BLUEPRINT_LAYERS, type AiAccessInfo, type BlueprintResponse } from '@codeatlas/shared';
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

/** "About: server/index.js" with the other things a question can be about: what is selected, the whole project, or one file. */
export function AboutChoice({ about, onChange, blueprint }: { about: About; onChange: (about: About) => void; blueprint: BlueprintResponse | undefined }) {
  const id = useId();
  const selection = useSelection();
  const { scope } = about;
  const value = scope.type === 'project' ? PROJECT : selection && scope === selection.scope ? HERE : scope.type === 'code' ? scope.path : HERE;
  const choose = (next: string) => {
    if (next === PROJECT) onChange(WHOLE_PROJECT);
    else if (next === HERE) onChange(selection ?? WHOLE_PROJECT);
    else onChange({ scope: { type: 'code', path: next }, label: next });
  };
  return (
    <div className="ask-about">
      <label htmlFor={id}>About</label>
      <select id={id} className="select" value={value} onChange={(e) => choose(e.target.value)}>
        {selection ? <option value={HERE}>{selection.label}</option> : null}
        <option value={PROJECT}>{WHOLE_PROJECT.label}</option>
        {BLUEPRINT_LAYERS.map((layer) => {
          const files = (blueprint?.files ?? []).filter((f) => f.layer === layer.id);
          return files.length ? (
            <optgroup key={layer.id} label={layer.label}>
              {files.map((f) => (
                <option key={f.path} value={f.path}>
                  {f.path}
                </option>
              ))}
            </optgroup>
          ) : null;
        })}
      </select>
    </div>
  );
}

interface AskBoxProps {
  projectId: string;
  about: About;
  onAbout: (about: About) => void;
  blueprint: BlueprintResponse | undefined;
  access: AiAccessInfo;
  waiting: boolean;
  onAsk: (question: string) => void;
  /** a conversation is on screen */
  next?: boolean;
}

export function AskBox({ projectId, about, onAbout, blueprint, access, waiting, onAsk, next = false }: AskBoxProps) {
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
        <AboutChoice about={about} onChange={onAbout} blueprint={blueprint} />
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
