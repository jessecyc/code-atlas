/** The blueprint of the project on screen (shared/src/blueprint.ts) and small questions about it. */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import type { BlueprintFile, BlueprintFileResponse, BlueprintResponse, Feature, FeatureResponse, FileLink } from '@codeatlas/shared';
import { getJson } from '../../lib/api';
import { projectBase } from '../../lib/nav';
import { groupBy } from './names';

const base = (pid: string, rev: string) => `/api/projects/${encodeURIComponent(pid)}/revisions/${encodeURIComponent(rev)}/blueprint`;

export function useBlueprint(pid: string, rev: string) {
  return useQuery({
    queryKey: ['rev', pid, rev, 'blueprint'],
    queryFn: ({ signal }) => getJson<BlueprintResponse>(base(pid, rev), signal),
    enabled: Boolean(pid) && rev !== 'active',
    staleTime: 60_000,
  });
}
export function useFeature(pid: string, rev: string, id: string | null, version: number) {
  return useQuery({
    queryKey: ['rev', pid, rev, 'blueprint', 'feature', id, version],
    queryFn: ({ signal }) => getJson<FeatureResponse>(`${base(pid, rev)}/feature?id=${encodeURIComponent(id!)}&version=${version}`, signal),
    enabled: Boolean(pid && id) && rev !== 'active',
    staleTime: 60_000,
  });
}
export function useFile(pid: string, rev: string, path: string | null) {
  return useQuery({
    queryKey: ['rev', pid, rev, 'blueprint', 'file', path],
    queryFn: ({ signal }) => getJson<BlueprintFileResponse>(`${base(pid, rev)}/file?path=${encodeURIComponent(path!)}`, signal),
    enabled: Boolean(pid && path) && rev !== 'active',
    staleTime: 60_000,
  });
}

/** Which of two versions of the server is shown: remembered in the address, so every page shows the same one. */
export function useVersion(): [number, (v: number) => void] {
  const [sp, setSp] = useSearchParams();
  const version = sp.get('v') === '2' ? 1 : 0;
  return [
    version,
    (v) =>
      setSp(
        (before) => {
          const next = new URLSearchParams(before);
          if (v) next.set('v', '2');
          else next.delete('v');
          return next;
        },
        { replace: true },
      ),
  ];
}

export interface Shown {
  files: BlueprintFile[];
  links: FileLink[];
  byPath: Map<string, BlueprintFile>;
  usedBy: Map<string, FileLink[]>;
  uses: Map<string, FileLink[]>;
}

/** The files and links of one version of the project. */
export function useShown(data: BlueprintResponse | undefined, version: number): Shown {
  return useMemo(() => {
    const files = (data?.files ?? []).filter((f) => f.version === undefined || f.version === version);
    const byPath = new Map(files.map((f) => [f.path, f]));
    const links = (data?.links ?? []).filter((l) => byPath.has(l.from) && byPath.has(l.to));
    return { files, links, byPath, usedBy: groupBy(links, (l) => l.to), uses: groupBy(links, (l) => l.from) };
  }, [data, version]);
}

export const filesOf = (f: Feature, version: number): string[] => f.files[version] ?? f.files[0] ?? [];

/** Addresses of the four pages. */
export function pageUrl(pid: string, page: '' | 'features' | 'files' | 'data', search: string, params: Record<string, string | null> = {}): string {
  const from = new URLSearchParams(search);
  const to = new URLSearchParams();
  for (const keep of ['rev', 'v']) if (from.get(keep)) to.set(keep, from.get(keep)!);
  for (const [k, v] of Object.entries(params)) if (v) to.set(k, v);
  const s = to.toString();
  return `${projectBase(pid)}${page ? `/${page}` : ''}${s ? `?${s}` : ''}`;
}
export interface Urls {
  file: (path: string) => string;
  files: () => string;
  feature: (id: string) => string;
  /** the drawing, with one feature followed through it */
  architecture: (feature?: string) => string;
  code: (path: string, line?: number | null, end?: number | null) => string;
}
export function useUrls(pid: string): Urls {
  const [sp] = useSearchParams();
  const search = sp.toString();
  return useMemo(
    () => ({
      file: (path: string) => pageUrl(pid, 'files', search, { path }),
      files: () => pageUrl(pid, 'files', search),
      feature: (id: string) => pageUrl(pid, 'features', search, { id }),
      architecture: (feature?: string) => pageUrl(pid, '', search, { feature: feature ?? null }),
      code: (path: string, line?: number | null, end?: number | null) => {
        const to = new URLSearchParams({ path });
        if (line) to.set('line', String(line));
        if (end) to.set('end', String(end));
        if (sp.get('rev')) to.set('rev', sp.get('rev')!);
        return `${projectBase(pid)}/code?${to.toString()}`;
      },
    }),
    // the parameters that are kept are part of `search`
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pid, search],
  );
}
