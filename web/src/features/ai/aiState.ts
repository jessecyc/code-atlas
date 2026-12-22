/** What the browser knows and does about AI: whether it can be used for a project, and the next real step when it cannot. */
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { AiAccessInfo, AiStateResponse, AiTestResponse, AppSettings, ProjectPatchRequest } from '@codeatlas/shared';
import { api, deleteJson, getJson, insightApi, patchJson, postJson } from '../../lib/api';
import { useAiSetup } from './setupStore';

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
 * raise the limit, try the connection again).
 */
export function useNextAiStep(projectId: string) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const openSetup = useAiSetup((s) => s.open);
  const allow = useAllowProject();
  const test = useMutation({
    mutationFn: () => postJson<AiTestResponse>(api.aiTest()),
    onSettled: () => refreshAi(qc),
  });
  const run = (action: NonNullable<AiAccessInfo['action']>) => {
    switch (action.kind) {
      case 'set-up':
        return openSetup({ projectId });
      case 'replace-key':
        return openSetup({ projectId, replaceKey: true });
      case 'allow-project':
        return allow.mutate(projectId);
      case 'raise-limit':
        return navigate('/settings?tab=ai');
      case 'retry':
        return test.mutate();
    }
  };
  return { run, pending: allow.isPending || test.isPending, error: allow.error ?? test.error };
}
