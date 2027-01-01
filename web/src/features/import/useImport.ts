/** Sends the project, follows the reading until it ends, and opens the Overview when it is ready. */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { AnalysisJob, ImportResponse } from '@codeatlas/shared';
import { api, deleteJson, postJson, upload } from '../../lib/api';
import { projectBase } from '../../lib/nav';
import { rememberFolder } from '../project/folderAccess';
import { useJob } from '../project/status';
import { importRequest, suggestedName, type ProjectDraft } from './draft';

export interface ImportState {
  /** the form is done: files are being sent or the project is being read */
  started: boolean;
  name: string;
  /** bytes sent so far; null when there is nothing to send */
  sent: { loaded: number; total: number } | null;
  project: ImportResponse['project'] | null;
  job: AnalysisJob | null;
  jobError: unknown;
  /** the request itself was refused; the form is shown again */
  error: unknown;
  start: (draft: ProjectDraft, aiIsOn: boolean) => void;
  retried: (answer: ImportResponse) => void;
  /** back to the form: the attempt is removed, what was filled in stays */
  discard: () => void;
  discarding: boolean;
  /** the attempt could not be removed, so it is still in the library */
  discardError: unknown;
  refetchJob: () => void;
}

export function useImport(): ImportState {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [answer, setAnswer] = useState<ImportResponse | null>(null);
  const [sent, setSent] = useState<ImportState['sent']>(null);
  const [name, setName] = useState('');

  const send = useMutation({
    mutationFn: ({ draft, aiIsOn }: { draft: ProjectDraft; aiIsOn: boolean }) => {
      const request = importRequest(draft, aiIsOn);
      if ('json' in request) return postJson<ImportResponse>(api.importProject(), request.json);
      setSent({ loaded: 0, total: request.bytes });
      return upload<ImportResponse>(api.importProject(), request.form, (loaded, total) => setSent({ loaded, total }));
    },
    onSuccess: (result, { draft }) => {
      setAnswer(result);
      setName(result.project.name);
      void qc.invalidateQueries({ queryKey: ['projects'] });
      // the next reading then needs one press; without it the reader chooses the folder again
      if (draft.way === 'folder' && draft.folder?.handle) void rememberFolder(result.project.id, draft.folder.handle);
    },
    onSettled: () => setSent(null),
  });
  const remove = useMutation({
    mutationFn: (projectId: string) => deleteJson(api.project(projectId)),
    onSuccess: () => {
      setAnswer(null);
      send.reset();
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: ['projects'] }),
  });

  const projectId = answer?.project.id ?? '';
  const job = useJob(projectId, answer?.job.id, answer?.job);
  const finished = job.data?.status === 'ready' || job.data?.status === 'partial';
  useEffect(() => {
    if (!projectId || !finished) return;
    void qc.invalidateQueries({ queryKey: ['projects'] });
    void qc.invalidateQueries({ queryKey: ['project', projectId] });
    navigate(projectBase(projectId), { replace: true });
  }, [projectId, finished, navigate, qc]);

  return {
    started: send.isPending || answer !== null,
    name,
    sent,
    project: answer?.project ?? null,
    job: job.data ?? null,
    jobError: job.error,
    error: send.error,
    start: (draft, aiIsOn) => {
      setName(draft.name?.trim() || suggestedName(draft));
      send.mutate({ draft, aiIsOn });
    },
    retried: setAnswer,
    discard: () => projectId && remove.mutate(projectId),
    discarding: remove.isPending,
    discardError: remove.error,
    refetchJob: () => void job.refetch(),
  };
}
