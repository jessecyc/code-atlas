/**
 * /flows/:flowId, the address of one path in earlier versions and in stored links: go to the entry the path belongs to,
 * at the same step. Controls that do the same thing are one entry now, so a path is also found by the line that starts
 * it. A path that belongs to no entry is shown by itself.
 */
import { Navigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { Door, Flow, FlowDetailResponse } from '@codeatlas/shared';
import { EmptyState, ErrorState, LoadingState, Notice, PageHead, Place } from '../../components/ui';
import { api, errorMessage, getJson, isNotFound } from '../../lib/api';
import { useDoor, useHome, useProjectParams } from '../../lib/hooks';
import { projectBase } from '../../lib/nav';
import { StepsSection } from '../flow/StepsSection';
import { stepAtLineOf } from '../flow/steps';
import { patched } from './address';
import { BackToList } from './DoorPage';

/**
 * The entry of a path, and which of its versions: the entry the path belongs to, else the entry of the control at the
 * line where the path starts, else the entry started from inside the code where the path starts (a script that runs a
 * command).
 */
export function doorOfPath(doors: Door[], flowId: string, flow?: Pick<Flow, 'trigger'>): { door: Door; version: number } | null {
  for (const door of doors) {
    const version = door.answeredBy.findIndex((a) => a.flowId === flowId);
    if (version >= 0) return { door, version };
  }
  const start = flow?.trigger.ref;
  const first = start?.startLine;
  if (!start || first === undefined) return null;
  const last = start.endLine ?? first;
  const at = (inside: (line: number) => boolean) => doors.find((d) => d.usedBy.some((u) => u.ref.path === start.path && u.ref.line !== null && inside(u.ref.line)));
  const door = at((line) => line === first) ?? at((line) => line >= first && line <= last);
  return door ? { door, version: 0 } : null;
}

export function OldPath({ flowId, doors }: { flowId: string; doors: Door[] }) {
  const { projectId, rev } = useProjectParams();
  const [sp] = useSearchParams();
  const oldStep = sp.get('step');
  const known = doorOfPath(doors, flowId);
  const path = useQuery({
    queryKey: ['rev', projectId, rev, 'flow', flowId],
    queryFn: ({ signal }) => getJson<FlowDetailResponse>(api.flow(projectId, rev, flowId), signal),
    enabled: !known || Boolean(oldStep),
    staleTime: Infinity,
  });
  const entry = known ?? (path.data ? doorOfPath(doors, flowId, path.data.flow) : null);
  const detail = useDoor(projectId, rev, oldStep && entry ? entry.door.id : null, entry?.version);

  if (path.isLoading || detail.isLoading) return <LoadingState label="Opening it" />;
  if (entry) {
    const old = path.data?.flow.steps.find((s) => s.id === oldStep);
    const step = stepAtLineOf(old, detail.data?.steps ?? [])?.id ?? null;
    return <Navigate replace to={`${projectBase(projectId)}/flows${patched(sp, { mode: null, door: entry.door.id, version: entry.version, step })}`} />;
  }
  if (path.data) return <PathByItself flow={path.data.flow} />;
  return (
    <div className="ui-page">
      <BackToList />
      {isNotFound(path.error) ? (
        <EmptyState title="This is not in this version of the project">It may have been renamed or removed since the link was made.</EmptyState>
      ) : (
        <ErrorState title="It could not be opened" {...errorMessage(path.error)} onRetry={() => void path.refetch()} />
      )}
    </div>
  );
}

function PathByItself({ flow }: { flow: Flow }) {
  const { projectId, rev } = useProjectParams();
  const [sp, setSp] = useSearchParams();
  const home = useHome(projectId, rev);
  const set = (key: 'step' | 'view', value: string | null) => setSp((now) => patched(now, { [key]: value }).slice(1), { replace: true });
  return (
    <div className="ui-page door">
      <BackToList />
      <PageHead title={flow.name} lede="A way through the code that has no entry of its own in the list." />
      {flow.trigger.ref ? (
        <p className="door-quiet">
          Starts in <Place place={flow.trigger.ref} />
        </p>
      ) : null}
      {flow.outline?.steps.length ? (
        <StepsSection
          steps={flow.outline.steps}
          helperSteps={flow.outline.helperSteps}
          stepId={sp.get('step')}
          onStep={(step) => set('step', step)}
          view={sp.get('view') === 'picture' ? 'picture' : 'list'}
          onView={(view) => set('view', view === 'picture' ? view : null)}
          map={home.data?.map ?? null}
        />
      ) : (
        <Notice>Its steps are not listed. The code where it starts shows what it does.</Notice>
      )}
    </div>
  );
}
