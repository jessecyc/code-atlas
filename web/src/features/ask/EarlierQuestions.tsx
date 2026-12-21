/**
 * Conversations kept for this project. Opening one shows it again at no cost; the next question continues it. Answers
 * an earlier CodeAtlas put together without AI are not shown, and one line says so.
 */
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { Answer, ConversationListResponse, ConversationSummary, HomeResponse } from '@codeatlas/shared';
import { ErrorState } from '../../components/ui';
import { api, errorMessage, getJson } from '../../lib/api';
import { agoText, count } from '../../lib/words';
import { linesText } from '../code/codeModel';
import { EMPTY_CONVERSATION, newTurnId, useAskStore, WHOLE_PROJECT, type About } from './askStore';

/** under the key that asking a question refreshes (useAsk) */
function useEarlierQuestions(projectId: string) {
  return useQuery({
    queryKey: ['project', projectId, 'conversations', 'list'],
    queryFn: ({ signal }) => getJson<ConversationListResponse>(api.conversations(projectId), signal),
    enabled: Boolean(projectId),
  });
}

/** "2 answers from an earlier CodeAtlas are not shown: it put them together without AI." */
export function earlierAnswersText(n: number): string {
  return n ? `${count(n, 'answer')} from an earlier CodeAtlas ${n === 1 ? 'is' : 'are'} not shown: it put ${n === 1 ? 'it' : 'them'} together without AI.` : '';
}

const SHOWN = 3;

/** The name of what an earlier question was about; places are named by their path, parts as on the map. */
export function aboutOf(scope: Answer['scope'], home: HomeResponse | undefined): About {
  switch (scope.type) {
    case 'project':
      return WHOLE_PROJECT;
    case 'code':
      return { scope, label: scope.startLine ? `${scope.path}, ${linesText(scope.startLine, scope.endLine)}` : scope.path };
    case 'node':
      return { scope, label: home?.map?.boxes.find((b) => b.nodeIds.includes(scope.nodeId))?.title ?? scope.nodeId.replace(/^[a-z]+:/, '').replace('#', ', ') };
    case 'edge':
      return { scope, label: 'a connection' };
    case 'flow':
      return { scope, label: scope.stepId ? 'one step' : 'one thing it can do' };
    case 'concept':
      return { scope, label: 'an idea' };
  }
}

export function EarlierQuestions({ projectId, home, showAll }: { projectId: string; home: HomeResponse | undefined; showAll: boolean }) {
  const list = useEarlierQuestions(projectId);
  const [all, setAll] = useState(showAll);
  const open = useMutation({
    mutationFn: (c: ConversationSummary) => getJson<{ answers: Answer[] }>(api.conversation(projectId, c.id)),
    onSuccess: ({ answers }, c) =>
      useAskStore.getState().update(projectId, () => ({
        ...EMPTY_CONVERSATION,
        conversationId: c.id,
        turns: answers.map((a) => ({
          id: a.id || newTurnId(),
          question: a.question,
          about: aboutOf(a.scope, home),
          depth: a.depth,
          variant: 'default',
          status: 'done',
          answer: { ...a, conversationId: c.id },
        })),
      })),
  });
  const conversations = list.data?.conversations ?? [];
  const hidden = earlierAnswersText(list.data?.earlierAnswers ?? 0);
  if (!conversations.length) {
    if (!list.isSuccess || (!hidden && !showAll)) return null;
    if (!hidden) return <p className="small muted">No question has been asked about this project yet.</p>;
    return (
      <section className="ask-part">
        <h3>Earlier questions</h3>
        <p className="small muted">{hidden}</p>
      </section>
    );
  }
  const shown = all ? conversations : conversations.slice(0, SHOWN);
  return (
    <section className="ask-part">
      <h3>Earlier questions</h3>
      {hidden ? <p className="small muted">{hidden}</p> : null}
      <ul className="ask-earlier">
        {shown.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => open.mutate(c)} disabled={open.isPending}>
              <span className="ask-earlier-title">{c.title}</span>
              <span className="ask-earlier-note">
                {count(c.messageCount, 'answer')}, {agoText(c.updatedAt)}
                {c.stale ? ', about an older version' : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {conversations.length > shown.length ? (
        <button type="button" className="ui-link" onClick={() => setAll(true)}>
          Show all {conversations.length}
        </button>
      ) : null}
      {open.error ? <ErrorState title="It could not be opened" {...errorMessage(open.error)} /> : null}
    </section>
  );
}
