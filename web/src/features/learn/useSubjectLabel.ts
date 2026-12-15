/**
 * Human label for a mastery subject id (concept name, flow name, node id fallback), shared by the
 * Progress and Review tabs.
 */
import { useQuery } from '@tanstack/react-query';
import type { FlowListResponse, ProjectConceptsResponse } from '@codeatlas/shared';
import { api, getJson } from '../../lib/api';
import { useConceptNames } from '../concept/links';
import { humanizeId, subjectTarget } from './learnModel';

export function useSubjectLabel(projectId: string): (subjectId: string) => string {
  const conceptName = useConceptNames();
  const concepts = useQuery({
    queryKey: ['rev', projectId, 'active', 'concepts'],
    queryFn: ({ signal }) => getJson<ProjectConceptsResponse>(api.projectConcepts(projectId, 'active'), signal),
  });
  const flows = useQuery({
    queryKey: ['rev', projectId, 'active', 'flows'],
    queryFn: ({ signal }) => getJson<FlowListResponse>(api.flows(projectId, 'active'), signal),
  });
  const names = new Map<string, string>();
  for (const c of concepts.data?.concepts ?? []) names.set(c.concept.id, c.concept.name);
  for (const f of flows.data?.flows ?? []) names.set(f.id, f.name);
  return (subjectId: string) => {
    const t = subjectTarget(subjectId, projectId);
    const id = t?.type === 'concept' ? t.conceptId : t?.type === 'flow' ? t.flowId : t?.type === 'node' ? t.nodeId : subjectId;
    return names.get(id) ?? (t?.type === 'concept' ? conceptName(t.conceptId) : humanizeId(subjectId));
  };
}
