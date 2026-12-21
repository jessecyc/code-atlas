/** Saved places and notes of one project, and the mistakes the reader noted. All of it stays on this computer. */
import { PageHead } from '../components/ui';
import { useBookmarks, useFeedbackList, useNotes } from '../features/project/hooks';
import { useNameIndex } from '../features/project/names';
import { Mistakes } from '../features/saved/Mistakes';
import { Notes } from '../features/saved/Notes';
import { SavedPlaces } from '../features/saved/SavedPlaces';
import { useProjectParams } from '../lib/hooks';
import '../features/saved/saved.css';
import '../features/settings/settings.css';

/** Parts and paths of the detailed diagram are saved by their id; their names have to be looked up. */
function useNamesOfTargets(projectId: string, rev: string) {
  const targets = [...(useBookmarks(projectId).data ?? []), ...(useNotes(projectId).data ?? []), ...(useFeedbackList(projectId).data ?? [])].map((item) => item.target?.type);
  const needed = targets.some((type) => type === 'node' || type === 'edge' || type === 'flow');
  return useNameIndex(projectId, needed ? rev : null);
}

export function SavedPage() {
  const { projectId, rev } = useProjectParams();
  const names = useNamesOfTargets(projectId, rev);
  return (
    <div className="ui-page">
      <PageHead title="Saved places and notes" lede="Only you can see this. It is kept on this computer." />
      <SavedPlaces projectId={projectId} names={names} />
      <Notes projectId={projectId} names={names} />
      <Mistakes projectId={projectId} names={names} />
    </div>
  );
}
