/**
 * Everything the browser knows and does about AI text: the state of a project's texts (asked again only while something
 * is being written), writing and stopping, and the next real step when AI cannot be used yet.
 */
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  AiAccessInfo,
  AiGenerateRequest,
  AiGenerateResponse,
  AiRun,
  AiSection,
  AiSlotKind,
  AiStateResponse,
  AiTestResponse,
  AppSettings,
  ProjectPatchRequest,
} from '@codeatlas/shared';
import { api, deleteJson, getJson, insightApi, patchJson, postJson } from '../../lib/api';
import { useAiSetup } from './setupStore';

export type AiItems = AiGenerateRequest['items'];

const WRITING_POLL_MS = 1500;

export function isWriting(run: AiRun | null | undefined): boolean {
  return run?.status === 'queued' || run?.status === 'running';
}

/** AI is set up in general; a project still needs its own permission. */
export function aiIsOn(settings: AppSettings | undefined): boolean {
  if (!settings) return false;
  const { access, enabled, credentialConfigured, disclosureAccepted } = settings.ai;
  if (access) return !['off', 'no-key', 'key-rejected'].includes(access.state);
  return enabled && credentialConfigured && disclosureAccepted;
}

/** After a change of key, switch or permission: everything that says whether AI can be used is asked again. */
export function refreshAi(qc: QueryClient): void {
  void qc.invalidateQueries({ queryKey: ['settings'] });
  void qc.invalidateQueries({ queryKey: ['ai'] });
  void qc.invalidateQueries({ queryKey: ['usage'] });
  // explanations are stored with "written with or without AI" in them
  void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'rev' && q.queryKey[3] === 'explain' });
}

export function useAiState(projectId: string, rev: string, enabled = true) {
  return useQuery({
    queryKey: ['ai', projectId, rev],
    queryFn: ({ signal }) => getJson<AiStateResponse>(insightApi.ai(projectId, rev), signal),
    enabled: Boolean(projectId) && enabled,
    refetchInterval: (q) => (isWriting(q.state.data?.run) ? WRITING_POLL_MS : false),
  });
}

/** The state of one text. The server lists parts and doors only once they were asked for; others are free or locked. */
export function sectionOf<K extends AiSlotKind>(state: AiStateResponse, slot: K, subjectId = ''): AiSection<K> {
  const found = state.sections.find((s) => s.slot === slot && s.subjectId === subjectId);
  return (
    (found as AiSection<K> | undefined) ?? {
      slot,
      subjectId,
      status: state.access.state === 'ready' ? 'available' : 'locked',
      content: null,
      written: null,
      estimatedUsd: null,
    }
  );
}

/** Ask for texts. The answer comes at once; the texts follow in the background (useAiState). */
export function useWriteAi(projectId: string, rev: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AiGenerateRequest) => postJson<AiGenerateResponse>(insightApi.aiGenerate(projectId, rev), body),
    onSuccess: ({ run }) => {
      if (run) qc.setQueryData<AiStateResponse>(['ai', projectId, rev], (old) => (old ? { ...old, run } : old));
    },
    // also after an error: "not allowed" and "limit reached" change what the page offers
    onSettled: () => void qc.invalidateQueries({ queryKey: ['ai', projectId] }),
  });
}

export function useStopAi(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) => postJson<unknown>(insightApi.aiCancel(projectId, runId)),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['ai', projectId] }),
  });
}

/** Delete every AI text of a project, on the reader's own request. */
export function useDeleteAiTexts(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => deleteJson<unknown>(insightApi.aiDelete(projectId)),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['ai', projectId] }),
  });
}

export function useAllowProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (projectId: string) => patchJson<unknown>(api.project(projectId), { aiConsent: true } satisfies ProjectPatchRequest),
    onSuccess: (_result, projectId) => {
      void qc.invalidateQueries({ queryKey: ['project', projectId] });
      refreshAi(qc);
    },
  });
}

/**
 * The one button of a place that waits for AI: it does the next real step (set up, another key, allow this project,
 * raise the limit, try the connection again) and then asks for `items`, so the reader never has to come back and press again.
 */
export function useNextAiStep(projectId: string, rev: string, items?: AiItems) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const openSetup = useAiSetup((s) => s.open);
  const allow = useAllowProject();
  const write = useWriteAi(projectId, rev);
  const test = useMutation({
    mutationFn: () => postJson<AiTestResponse>(api.aiTest()),
    onSettled: () => refreshAi(qc),
  });
  const continueWriting = () => {
    if (items?.length) write.mutate({ items });
  };
  const run = (action: NonNullable<AiAccessInfo['action']>) => {
    switch (action.kind) {
      case 'set-up':
        return openSetup({ projectId, rev, items });
      case 'replace-key':
        return openSetup({ projectId, rev, items, replaceKey: true });
      case 'allow-project':
        return allow.mutate(projectId, { onSuccess: continueWriting });
      case 'raise-limit':
        return navigate('/settings?tab=ai');
      case 'retry':
        return test.mutate(undefined, { onSuccess: (r) => r.ok && continueWriting() });
    }
  };
  return { run, pending: allow.isPending || test.isPending || write.isPending, error: allow.error ?? test.error ?? write.error };
}
