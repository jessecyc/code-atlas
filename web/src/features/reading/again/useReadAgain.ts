import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ImportResponse, Project, RefreshRequest } from '@codeatlas/shared';
import { api, postJson, upload } from '../../../lib/api';
import { rememberFolder } from '../../project/folderAccess';
import { buildSourceForm, type FolderSelection } from '../../project/folderSelection';

/** Where the files come from this time. */
export type NewSource = { kind: 'same-place'; request: RefreshRequest } | { kind: 'zip'; archive: File } | { kind: 'folder'; folder: FolderSelection };

export interface Sent {
  loaded: number;
  total: number;
}

/** Starts the reading. `sent` counts the bytes while files are copied from the browser. */
export function useReadAgain(project: Project, onStarted: (jobId: string) => void) {
  const qc = useQueryClient();
  const [sent, setSent] = useState<Sent | null>(null);
  const start = useMutation({
    mutationFn: async (source: NewSource) => {
      if (source.kind === 'same-place') return postJson<ImportResponse>(api.refresh(project.id), source.request);
      const form = source.kind === 'zip' ? buildSourceForm('zip', { archive: source.archive }) : buildSourceForm('folder', { folder: source.folder });
      return upload<ImportResponse>(api.refresh(project.id), form, (loaded, total) => setSent({ loaded, total }));
    },
    onSuccess: async ({ job }, source) => {
      if (source.kind === 'folder' && source.folder.handle) await rememberFolder(project.id, source.folder.handle);
      for (const key of [['project', project.id], ['projects']]) void qc.invalidateQueries({ queryKey: key });
      onStarted(job.id);
    },
    onSettled: () => setSent(null),
  });
  return { start, sent };
}
