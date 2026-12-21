import { useQuery } from '@tanstack/react-query';
import type { ExportRequest, ExportResponse, ReadingResponse } from '@codeatlas/shared';
import { api, postJson } from '../../../lib/api';

const REQUEST: Omit<ExportRequest, 'revision'> = { format: 'brief', sections: [], includeSnippets: false };

/** The brief of one version: checked facts only, made in a moment and without AI. */
export function useBrief(projectId: string, rev: string) {
  return useQuery({
    queryKey: ['rev', projectId, rev, 'brief'],
    queryFn: ({ signal }) => postJson<ExportResponse>(api.exportProject(projectId), { ...REQUEST, revision: rev }, signal),
    enabled: Boolean(projectId),
    staleTime: Infinity,
    retry: false,
  });
}

/** size of all files that were read */
export function bytesRead(reading: ReadingResponse | undefined): number {
  return (reading?.files ?? []).filter((f) => f.readState !== 'closed').reduce((sum, f) => sum + f.size, 0);
}

export const bytesOf = (text: string): number => new TextEncoder().encode(text).length;

/** how many times smaller the brief is than the files; null for a project so small that there is no point in saying it */
export function timesSmaller(briefBytes: number, filesBytes: number): number | null {
  const times = Math.floor(filesBytes / Math.max(1, briefBytes));
  return times >= 2 ? times : null;
}

/** about four letters per token, and one token for every Chinese, Japanese or Korean character; the server counts the same way */
export function tokensOf(text: string): number {
  const other = text.match(/[^\u0000-\u007f]/g)?.length ?? 0;
  return Math.ceil((text.length - other) / 4 + other);
}
