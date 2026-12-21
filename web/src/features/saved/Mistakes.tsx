/** Mistakes the reader noted with "Note a mistake". They stay on this computer; nobody is told. */
import type { Feedback } from '@codeatlas/shared';
import { ErrorState, List, Place, Row, Section } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { targetUrl } from '../../lib/nav';
import { agoText } from '../../lib/words';
import { useFeedbackList } from '../project/hooks';
import { targetText, type NameIndex } from '../project/names';

export const MISTAKE_KINDS: { id: Exclude<Feedback['kind'], 'reanalyze'>; label: string }[] = [
  { id: 'inaccurate', label: 'Something is wrong' },
  { id: 'missing', label: 'Something is missing' },
  { id: 'confusing', label: 'I do not understand it' },
  { id: 'other', label: 'Something else' },
];

export function Mistakes({ projectId, names }: { projectId: string; names: NameIndex | null }) {
  const list = useFeedbackList(projectId);
  if (list.error) {
    return (
      <Section title="Mistakes you noted">
        <ErrorState title="They could not be loaded" {...errorMessage(list.error)} onRetry={() => void list.refetch()} />
      </Section>
    );
  }
  if (!list.data?.length) return null;
  return (
    <Section title="Mistakes you noted">
      <List>
        {list.data.map((f) => (
          <Row
            key={f.id}
            title={f.message}
            note={`${kindText(f.kind)}. Noted ${agoText(f.createdAt)}${f.target && f.target.type !== 'home' ? ` on ${targetText(f.target, names)}` : ''}.`}
            to={f.target ? targetUrl(projectId, f.target) : undefined}
            end={f.sourcePointer ? <Place place={{ path: f.sourcePointer.path, line: f.sourcePointer.startLine ?? null, endLine: f.sourcePointer.endLine }} /> : undefined}
          />
        ))}
      </List>
    </Section>
  );
}

function kindText(kind: Feedback['kind']): string {
  return MISTAKE_KINDS.find((k) => k.id === kind)?.label ?? 'Something else';
}
