/** One entry: what it is, the facts with their places, what AI can add, and what happens step by step. */
import { useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';
import type { Door, DoorDetailResponse } from '@codeatlas/shared';
import { EmptyState, ErrorState, LoadingState, Section, Segmented } from '../../components/ui';
import { errorMessage, isNotFound } from '../../lib/api';
import { useDoor, useHome, useProjectParams } from '../../lib/hooks';
import { projectBase } from '../../lib/nav';
import { useUi } from '../../state/ui';
import { Breakable } from '../flow/Breakable';
import { StepsSection, type StepView } from '../flow/StepsSection';
import { listSearch, patched } from './address';
import { doorFacts, versionedDoor } from './doorFacts';
import { DoorFactsList } from './DoorFactsList';
import { entryName } from './entries';
import { EntryName } from './DoorRows';
import { DoorText } from './DoorText';

export function DoorPage({ doorId, doors }: { doorId: string; doors: Door[] }) {
  const { projectId, rev } = useProjectParams();
  const [sp] = useSearchParams();
  const listed = doors.find((d) => d.id === doorId);
  const versioned = listed ? versionedDoor(listed, doors) : null;
  const version = versioned && sp.get('version') === '1' ? 1 : 0;
  const detail = useDoor(projectId, rev, doorId, version);
  useStartAtTop(doorId);

  if (detail.isPending) return <LoadingState label="Opening it" />;
  if (!detail.data) {
    return (
      <div className="ui-page">
        <BackToList />
        {isNotFound(detail.error) ? (
          <EmptyState title="This is not in this version of the project">It may have been renamed or removed since the link was made.</EmptyState>
        ) : (
          <ErrorState title="It could not be opened" {...errorMessage(detail.error)} onRetry={() => void detail.refetch()} />
        )}
      </div>
    );
  }
  return <Entry detail={detail.data} doors={doors} versioned={versioned} version={version} />;
}

function Entry({ detail, doors, versioned, version }: { detail: DoorDetailResponse; doors: Door[]; versioned: Door | null; version: number }) {
  const { door, steps, helperSteps } = detail;
  const { projectId, rev } = useProjectParams();
  const [sp, setSp] = useSearchParams();
  const home = useHome(projectId, rev);
  const set = (patch: Parameters<typeof patched>[1]) => setSp((now) => patched(now, patch).slice(1), { replace: true });
  const view: StepView = sp.get('view') === 'picture' ? 'picture' : 'list';
  const name = entryName(door).text;
  useAskAbout(door, version, name);
  return (
    <div className="ui-page door">
      <BackToList />
      <EntryHead door={door} />
      {versioned ? (
        <div className="door-version">
          <span>Two servers answer {versioned === door ? 'this' : 'it'}. Show the one in</span>
          <Segmented
            label="Which server"
            size="sm"
            options={versioned.answeredBy.map((a, i) => ({ value: String(i), label: a.title }))}
            value={String(version)}
            // the steps of the other server are other steps
            onChange={(v) => set({ version: Number(v), step: null })}
          />
        </div>
      ) : null}
      <DoorText doorId={door.id} />
      <Section title="In short">
        <DoorFactsList rows={doorFacts(detail, doors, version)} />
      </Section>
      {steps.length ? (
        <StepsSection
          // text from the screen stands in quotation marks here as well
          steps={door.kind === 'action' ? steps.map((s, i) => (i === 0 ? { ...s, text: name } : s)) : steps}
          helperSteps={helperSteps}
          stepId={sp.get('step')}
          onStep={(step) => set({ step })}
          view={view}
          onView={(v) => set({ view: v === 'picture' ? v : null })}
          map={home.data?.map ?? null}
        />
      ) : (
        <Section title="What happens, step by step">
          <p className="door-quiet">Its steps are not listed. The places above show where its code is.</p>
        </Section>
      )}
    </div>
  );
}

const KIND_TEXT: Record<Door['kind'], string> = {
  action: 'On screen',
  address: 'An address of the server. Pages and other programs send requests to it.',
  command: 'A command. A person types it to start something.',
  schedule: 'Runs by itself, on a timer.',
  message: 'Runs by itself when a message arrives.',
  notebook: 'A notebook. A person opens it in Jupyter and runs it from top to bottom.',
};

function EntryHead({ door }: { door: Door }) {
  const { kind, label, labelFrom, labelHint, literal, area, containers, usedBy } = door;
  const quote = kind === 'command' && labelFrom === 'author-text' ? label : null;
  const isForDocker = containers?.length && !usedBy.length;
  const where = kind === 'action' ? `${KIND_TEXT.action}: ${area}.` : isForDocker ? 'A script. With Docker, a container runs it by itself.' : KIND_TEXT[kind];
  return (
    <header className="door-head">
      <h1>
        <EntryName door={door} />
      </h1>
      {quote ? (
        <p className="door-quote" lang="und" dir="auto">
          “{quote}”
        </p>
      ) : null}
      <p>
        {entryName(door).text === literal ? null : (
          <code>
            <Breakable text={literal} />
          </code>
        )}
        <span>{where}</span>
        {labelHint ? <span>{labelHint.charAt(0).toUpperCase() + labelHint.slice(1)}.</span> : null}
      </p>
    </header>
  );
}

export function BackToList() {
  const { projectId } = useProjectParams();
  const [sp] = useSearchParams();
  return (
    <Link className="ui-link door-back" to={`${projectBase(projectId)}/flows${listSearch(sp)}`}>
      <ChevronLeft size={15} aria-hidden /> What it can do
    </Link>
  );
}

/** Another entry is another page, although only the search part of the address changes. */
function useStartAtTop(doorId: string) {
  useEffect(() => {
    document.getElementById('project-content')?.scrollTo({ top: 0 });
    if (!document.activeElement || document.activeElement === document.body) document.getElementById('main')?.focus({ preventScroll: true });
  }, [doorId]);
}

/** The Ask panel asks about the open entry. */
function useAskAbout(door: Door, version: number, name: string) {
  const setAskScope = useUi((s) => s.setAskScope);
  const flowId = (door.answeredBy[version] ?? door.answeredBy[0])?.flowId;
  useEffect(() => {
    if (flowId) setAskScope({ type: 'flow', flowId }, name);
    return () => setAskScope({ type: 'project' }, 'Whole project');
  }, [flowId, name, setAskScope]);
}
