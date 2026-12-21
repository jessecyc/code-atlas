/** Folders this browser may open again for "Read again". Chrome and Edge can remember them; other browsers never do. */
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui';
import { listText } from '../../lib/words';
import { folderMemoryAvailable, forgetAllFolders, listRememberedFolders } from '../project/folderAccess';
import { useProjects } from '../project/hooks';
import { Setting } from './Setting';

const KEY = ['remembered-folders'] as const;

export function RememberedFolders() {
  const qc = useQueryClient();
  const folders = useQuery({ queryKey: KEY, queryFn: () => listRememberedFolders(), enabled: folderMemoryAvailable() });
  const projects = useProjects(true);
  const [failed, setFailed] = useState(false);
  const names = useMemo(() => new Map((projects.data ?? []).map((p) => [p.id, p.name])), [projects.data]);
  if (!folders.data?.length) return null;
  const forget = async () => {
    setFailed(!(await forgetAllFolders()));
    void qc.invalidateQueries({ queryKey: KEY });
  };
  return (
    <Setting
      title="Folders this browser may open again"
      note={
        <>
          So that “Read again” does not ask for the folder every time: {listText(folders.data.map((f) => names.get(f.projectId) ?? f.name))}.
          {failed ? <span className="setting-error"> The browser did not allow to forget them.</span> : null}
        </>
      }
      control={
        <Button size="sm" onClick={() => void forget()}>
          Forget them
        </Button>
      }
    />
  );
}
