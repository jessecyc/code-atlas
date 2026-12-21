/** What the Code page loads: the list of files as they were read, one file, and how that file is connected. */
import { useQuery } from '@tanstack/react-query';
import type { FileContentResponse, FilesResponse, InventoryFile, NodeDetailResponse, ReadingResponse } from '@codeatlas/shared';
import { api, getJson } from '../../lib/api';
import { useReading } from '../../lib/hooks';

export type ProjectFile = ReadingResponse['files'][number];

/** The list of files of a version. One that was read by an older CodeAtlas only has names and sizes. */
export function useProjectFiles(projectId: string, rev: string) {
  const reading = useReading(projectId, rev);
  const onlyNames = Boolean(reading.data && !reading.data.files.length);
  const inventory = useQuery({
    queryKey: ['rev', projectId, rev, 'files'],
    queryFn: ({ signal }) => getJson<FilesResponse>(api.files(projectId, rev), signal),
    enabled: onlyNames,
    staleTime: 60_000,
  });
  const files = reading.data?.files.length ? reading.data.files : inventory.data?.files.filter((f) => !f.path.endsWith('/')).map(withoutDetails);
  return {
    files,
    reading: reading.data?.reading ?? null,
    error: files ? null : (reading.error ?? inventory.error),
    retry: () => void (reading.error ? reading.refetch() : inventory.refetch()),
  };
}

function withoutDetails(f: InventoryFile): ProjectFile {
  return { path: f.path, kind: 'other', readState: f.status === 'excluded' ? 'closed' : 'text-only', factLine: null, reason: null, size: f.size, lines: f.lines };
}

export function useFileContent(projectId: string, rev: string, path: string | null) {
  return useQuery({
    queryKey: ['rev', projectId, rev, 'file', path],
    queryFn: ({ signal }) => getJson<FileContentResponse>(api.file(projectId, rev, path ?? ''), signal),
    enabled: Boolean(projectId && path),
    staleTime: 60_000,
    retry: false,
  });
}

/** The file on the detailed diagram, with everything connected to it. Files without code have none. */
export function useFileConnections(projectId: string, rev: string, path: string, enabled: boolean) {
  return useQuery({
    queryKey: ['rev', projectId, rev, 'node', `file:${path}`],
    queryFn: ({ signal }) => getJson<NodeDetailResponse>(api.node(projectId, rev, `file:${path}`), signal),
    enabled,
    staleTime: 60_000,
    retry: false,
  });
}
