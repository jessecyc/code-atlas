import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Project, ProjectPatchRequest } from '@codeatlas/shared';
import { api, patchJson } from '../../../lib/api';

/** Name and files to skip. The permission for AI has its own (useAllowAi), because more depends on it. */
export function useChangeProject(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Pick<ProjectPatchRequest, 'name' | 'ignorePatterns'>) => patchJson<Project>(api.project(projectId), patch),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['project', projectId] });
      void qc.invalidateQueries({ queryKey: ['projects'] });
    },
  });
}
