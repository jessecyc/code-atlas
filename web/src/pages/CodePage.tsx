/**
 * Code: every file as it was read, with what was found in it and an explanation on request beside it.
 * The address holds the file and the lines (?path=&line=&end=), and the words that were looked for (&find=).
 */
import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ErrorState, Skeleton } from '../components/ui';
import { CodeLanding } from '../features/code/CodeLanding';
import { useProjectFiles, type ProjectFile } from '../features/code/data';
import { FileFinder, type AddressOf } from '../features/code/FileFinder';
import { OpenFile } from '../features/code/OpenFile';
import { errorMessage } from '../lib/api';
import { useHome, useProjectParams } from '../lib/hooks';
import { targetUrl } from '../lib/nav';
import '../features/code/code.css';

export function CodePage() {
  const { projectId, rev, pinned } = useProjectParams();
  const [sp] = useSearchParams();
  const path = sp.get('path');
  const { files, reading, error, retry } = useProjectFiles(projectId, rev);
  const addressOf: AddressOf = useCallback(
    (file, keep) => {
      const url = targetUrl(projectId, { type: 'code', path: file }, pinned ? rev : null);
      return keep ? `${url}&${keep}` : url;
    },
    [projectId, rev, pinned],
  );
  return (
    <div className="code-page">
      <div className={path ? 'code-layout has-file' : 'code-layout'}>
        <aside className="files" aria-label="Files">
          {files ? (
            <FileFinder files={files} reading={reading} current={path} addressOf={addressOf} find={sp.get('find') ?? ''} />
          ) : error ? (
            <ErrorState title="The files could not be listed" {...errorMessage(error)} onRetry={retry} />
          ) : (
            <Skeleton lines={12} label="Loading the files" />
          )}
        </aside>
        <div className="code-main">
          {path ? (
            <OpenFile key={path} path={path} file={files?.find((f) => f.path === path)} hiddenValues={reading?.hidden.find((h) => h.path === path)?.count ?? 0} />
          ) : files ? (
            <Landing files={files} addressOf={addressOf} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Landing({ files, addressOf }: { files: ProjectFile[]; addressOf: AddressOf }) {
  const { projectId, rev } = useProjectParams();
  const home = useHome(projectId, rev);
  return <CodeLanding first={home.isPending ? null : (home.data?.firstFiles ?? [])} files={files} addressOf={addressOf} />;
}
