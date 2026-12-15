/**
 * Unified file diff viewer for the Changes page. Content comes from the server (already redacted);
 * the line diff is computed client-side (Myers). +/- markers and labels accompany colors.
 */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { FileDiffResponse } from '@codeatlas/shared';
import { api, errorMessage, getJson } from '../../lib/api';
import { ErrorState, LoadingState } from '../../components/ui';
import { diffLines, splitLines, toHunks, type DiffLine } from './lineDiff';
import './pages.css';

const MAX_LINES = 20_000;

export function DiffViewer({ projectId, from, to, beforePath, afterPath }: { projectId: string; from: string; to: string; beforePath: string; afterPath: string }) {
  const [full, setFull] = useState(false);
  const same = beforePath === afterPath;
  const a = useQuery({
    queryKey: ['project', projectId, 'filediff', from, to, beforePath],
    queryFn: ({ signal }) => getJson<FileDiffResponse>(api.fileDiff(projectId, from, to, beforePath), signal),
    staleTime: 5 * 60_000,
  });
  const b = useQuery({
    queryKey: ['project', projectId, 'filediff', from, to, afterPath],
    queryFn: ({ signal }) => getJson<FileDiffResponse>(api.fileDiff(projectId, from, to, afterPath), signal),
    enabled: !same,
    staleTime: 5 * 60_000,
  });
  const before = a.data?.before ?? null;
  const after = same ? (a.data?.after ?? null) : (b.data?.after ?? null);
  const ready = a.data && (same || b.data);

  const result = useMemo(() => {
    if (!ready) return null;
    const bl = splitLines(before);
    const al = splitLines(after);
    if (bl.length + al.length > MAX_LINES * 2) return { tooBig: true as const, bl: bl.length, al: al.length };
    return { tooBig: false as const, diff: diffLines(bl, al) };
  }, [ready, before, after]);

  if (a.isLoading || (!same && b.isLoading)) return <LoadingState label="Loading file versions" />;
  const err = a.error ?? b.error;
  if (err) return <ErrorState title="Could not load the file versions" {...errorMessage(err)} onRetry={() => void (a.refetch(), b.refetch())} />;
  if (!result) return null;
  if (result.tooBig) {
    return <p className="small muted">This file is too large to diff in the browser ({result.bl.toLocaleString()} → {result.al.toLocaleString()} lines).</p>;
  }
  const { diff } = result;
  if (before === null && after === null) return <p className="small muted">Content is not available for either revision (excluded, binary or too large).</p>;
  const hunks = full ? [{ oldStart: 1, oldCount: 0, newStart: 1, newCount: 0, lines: diff.lines }] : toHunks(diff.lines, 3);

  return (
    <div className="diff-viewer">
      <div className="row wrap diff-toolbar">
        <span className="small">
          <span className="diff-stat add">+{diff.added}</span> <span className="diff-stat del">−{diff.removed}</span>
          {before === null ? <span className="badge ok">new file</span> : null}
          {after === null ? <span className="badge danger">deleted file</span> : null}
          {!same ? <span className="badge warn">possible rename (uncertain)</span> : null}
        </span>
        <div className="grow" />
        {diff.coarse ? <span className="xs subtle">Large change: shown as full replacement.</span> : null}
        <label className="choice small">
          <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} /> Show whole file
        </label>
      </div>
      {!diff.added && !diff.removed ? (
        <p className="small muted">No line changes{same ? '' : ' between these paths'}.</p>
      ) : (
        <div className="diff-scroll" role="region" aria-label={`Diff of ${afterPath}`} tabIndex={0}>
          <table className="diff-table">
            <caption className="sr-only">
              Unified diff. Lines starting with plus were added, minus were removed.
            </caption>
            <tbody>
              {hunks.map((h, hi) => (
                <HunkRows key={hi} lines={h.lines} header={full ? null : `@@ −${h.oldStart},${h.oldCount} +${h.newStart},${h.newCount} @@`} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function HunkRows({ lines, header }: { lines: DiffLine[]; header: string | null }) {
  return (
    <>
      {header ? (
        <tr className="diff-hunk">
          <td colSpan={4}>{header}</td>
        </tr>
      ) : null}
      {lines.map((l, i) => (
        <tr key={i} className={`diff-line ${l.type}`}>
          <td className="diff-no">{l.type !== 'add' ? l.oldNo : ''}</td>
          <td className="diff-no">{l.type !== 'del' ? l.newNo : ''}</td>
          <td className="diff-sign" aria-label={l.type === 'add' ? 'added' : l.type === 'del' ? 'removed' : undefined}>
            {l.type === 'add' ? '+' : l.type === 'del' ? '−' : ' '}
          </td>
          <td className="diff-code">{l.text || ' '}</td>
        </tr>
      ))}
    </>
  );
}
