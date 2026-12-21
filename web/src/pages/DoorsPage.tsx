/**
 * What it can do: the list of everything people, other programs and timers can start (/flows), and one entry step by
 * step (/flows?door=<id>&step=<id>). /flows/:flowId is an address of earlier versions.
 */
import { useEffect, useRef } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Button, EmptyState, ErrorState, LoadingState, PageHead } from '../components/ui';
import { DoorList } from '../features/doors/DoorList';
import { DoorPage } from '../features/doors/DoorPage';
import { OldPath } from '../features/doors/OldPath';
import { errorMessage } from '../lib/api';
import { useDoors, useProjectParams } from '../lib/hooks';
import { useUi } from '../state/ui';
import '../features/doors/doors.css';

export function DoorsPage() {
  const { projectId, rev } = useProjectParams();
  const { flowId } = useParams();
  const [sp] = useSearchParams();
  const doorId = sp.get('door');
  const doors = useDoors(projectId, rev);
  const lastOpened = useRef<string | null>(null);
  useEffect(() => {
    if (doorId) lastOpened.current = doorId;
  }, [doorId]);

  if (doors.isPending) return <LoadingState label="Looking up what it can do" />;
  if (!doors.data) {
    return (
      <div className="ui-page">
        <ErrorState title="The list could not be loaded" {...errorMessage(doors.error)} onRetry={() => void doors.refetch()} />
      </div>
    );
  }
  if (doors.data.state === 'needs-update' && !doors.data.doors.length) return <NotReadYet />;
  if (flowId) return <OldPath flowId={flowId} doors={doors.data.doors} />;
  if (doorId) return <DoorPage doorId={doorId} doors={doors.data.doors} />;
  return <DoorList data={doors.data} lastOpened={lastOpened.current} />;
}

/** Read by an older CodeAtlas. It is read again by itself when the project is opened; the line under the bar says so. */
function NotReadYet() {
  const openDialog = useUi((s) => s.setProjectDialog);
  return (
    <div className="ui-page">
      <PageHead title="What it can do" />
      <EmptyState title="This list is not ready yet" action={<Button onClick={() => openDialog('read-again')}>Read again</Button>}>
        This version was read by an older CodeAtlas. The list appears as soon as the project has been read again.
      </EmptyState>
    </div>
  );
}
