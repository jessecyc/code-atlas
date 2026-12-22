/** Where AI may be used. Every project has its own permission, and nothing is sent before somebody presses or asks. */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Project, ProjectPatchRequest, ProjectSummary } from '@codeatlas/shared';
import { ErrorState } from '../../components/ui';
import { api, errorMessage, patchJson } from '../../lib/api';
import { refreshAi } from '../ai/aiState';
import { useProjects } from '../project/hooks';
import { SettingList, SwitchSetting } from './Setting';

export function useAllowAi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ projectId, allow }: { projectId: string; allow: boolean }) => patchJson<Project>(api.project(projectId), { aiConsent: allow } satisfies ProjectPatchRequest),
    onSuccess: (_project, { projectId, allow }) => {
      qc.setQueriesData<ProjectSummary[]>({ queryKey: ['projects'] }, (list) => list?.map((p) => (p.id === projectId ? { ...p, aiConsent: allow } : p)));
      void qc.invalidateQueries({ queryKey: ['project', projectId] });
      refreshAi(qc);
    },
  });
}

export function AiProjects({ on }: { on: boolean }) {
  const projects = useProjects(false);
  const allow = useAllowAi();
  if (!projects.data?.length) return null;
  return (
    <div className="settings-part">
      <h3>Projects that may use AI</h3>
      <p>Parts of their code may be sent to Anthropic{on ? '' : ' once AI is on again'}.</p>
      <SettingList label="Projects that may use AI">
        {projects.data.map((p) => (
          <SwitchSetting key={p.id} title={p.name} on={p.aiConsent} busy={allow.isPending && allow.variables.projectId === p.id} onChange={(next) => allow.mutate({ projectId: p.id, allow: next })} />
        ))}
      </SettingList>
      {allow.error ? <ErrorState title="It could not be changed" {...errorMessage(allow.error)} /> : null}
    </div>
  );
}
