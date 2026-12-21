/** Adding a project: one screen, then the live progress of the reading, then the Overview opens. */
import { useSearchParams } from 'react-router-dom';
import { PageHead } from '../components/ui';
import { AddProject } from '../features/import/AddProject';
import { useDocumentTitle } from '../features/project/hooks';

export function ImportPage() {
  useDocumentTitle('Add a project');
  const [sp] = useSearchParams();
  return (
    <div className="ui-page">
      <PageHead title="Add a project" lede="CodeAtlas reads it and shows what it is and how it works." />
      <AddProject firstWay={sp.get('source') === 'demo' ? 'practice' : 'folder'} />
    </div>
  );
}
