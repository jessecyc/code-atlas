/**
 * The lines of one file in two versions: new lines with a plus, gone lines with a minus, and a few lines around them.
 * The text comes from the server as it was stored (hidden values stay hidden); the comparison is made in the browser.
 */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { FileDiffResponse } from '@codeatlas/shared';
import { api, errorMessage, getJson } from '../../lib/api';
import { ErrorState, Skeleton } from '../../components/ui';
import { count } from '../../lib/words';
import { diffLines, splitLines, toHunks, type DiffLine } from './lineDiff';
import './DiffViewer.css';

/** both versions together; more would stop the browser for seconds */
const MAX_LINES = 40_000;
const LINES_AROUND = 3;

interface DiffViewerProps {
  projectId: string;
  from: string;
  to: string;
  /** the two differ when the file was moved */
  beforePath: string;
  afterPath: string;
}

function useBothTexts({ projectId, from, to, beforePath, afterPath }: DiffViewerProps) {
  const load = (path: string) => ({
    queryKey: ['project', projectId, 'filediff', from, to, path],
    queryFn: ({ signal }: { signal: AbortSignal }) => getJson<FileDiffResponse>(api.fileDiff(projectId, from, to, path), signal),
    staleTime: 5 * 60_000,
  });
  const before = useQuery(load(beforePath));
  const after = useQuery({ ...load(afterPath), enabled: afterPath !== beforePath });
  const second = afterPath === beforePath ? before : after;
  return {
    texts: before.data && second.data ? { before: before.data.before, after: second.data.after } : null,
    error: before.error ?? second.error,
    reload: () => void Promise.all([before.refetch(), second.refetch()]),
  };
}

export function DiffViewer(props: DiffViewerProps) {
  const { texts, error, reload } = useBothTexts(props);
  if (error) return <ErrorState title="The lines could not be loaded" {...errorMessage(error)} onRetry={reload} />;
  if (!texts) return <Skeleton lines={4} label="Loading the lines" />;
  if (texts.before === null && texts.after === null) return <p className="diff-none">CodeAtlas did not keep the text of this file, so its lines cannot be shown.</p>;
  return <Lines before={texts.before} after={texts.after} path={props.afterPath} />;
}

function Lines({ before, after, path }: { before: string | null; after: string | null; path: string }) {
  const [whole, setWhole] = useState(false);
  const diff = useMemo(() => {
    const [old, now] = [splitLines(before), splitLines(after)];
    return old.length + now.length > MAX_LINES ? null : diffLines(old, now);
  }, [before, after]);
  if (!diff) return <p className="diff-none">This file is too long to compare its lines here.</p>;
  if (!diff.added && !diff.removed) return <p className="diff-none">Every line is the same.</p>;
  const pieces = whole ? [diff.lines] : toHunks(diff.lines, LINES_AROUND).map((h) => h.lines);
  const unchanged = diff.lines.length - diff.added - diff.removed;
  return (
    <div className="diff-viewer">
      <div className="diff-head">
        <span>
          {[diff.added ? `${count(diff.added, 'new line')}` : '', diff.removed ? `${count(diff.removed, 'line')} gone` : ''].filter(Boolean).join(', ')}
          {diff.coarse ? '. So much is different that the old text is shown first, then the new one' : ''}
        </span>
        {unchanged > 0 ? (
          <label className="choice">
            <input type="checkbox" checked={whole} onChange={(e) => setWhole(e.target.checked)} />
            <span>Show the lines that stayed the same</span>
          </label>
        ) : null}
      </div>
      <div className="diff-scroll" role="region" aria-label={`Lines of ${path}`} tabIndex={0}>
        <table className="diff-table">
          <caption className="sr-only">A plus marks a new line, a minus a line that is gone. The numbers are the line numbers before and now.</caption>
          {pieces.map((lines, i) => (
            <tbody key={i}>
              {lines.map((l, n) => (
                <Line key={n} line={l} />
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </div>
  );
}

const SIGN = { add: { sign: '+', words: 'new' }, del: { sign: '−', words: 'gone' }, equal: null } as const;

function Line({ line }: { line: DiffLine }) {
  const sign = SIGN[line.type];
  return (
    <tr className={`diff-line ${line.type}`}>
      <td className="diff-no">{line.type === 'add' ? '' : line.oldNo}</td>
      <td className="diff-no">{line.type === 'del' ? '' : line.newNo}</td>
      <td className="diff-sign">
        {sign ? (
          <>
            <span aria-hidden>{sign.sign}</span>
            <span className="sr-only">{sign.words}</span>
          </>
        ) : null}
      </td>
      <td className="diff-code">{line.text || ' '}</td>
    </tr>
  );
}
