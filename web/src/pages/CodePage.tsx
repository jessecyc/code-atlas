/**
 * Code explorer (BRD FR-15, AC-03): /p/:pid/code?path=&line=&end=
 * Left: file tree with analysis status. Centre: read-only CodeMirror showing the REAL
 * (redacted) source of the selected revision. Right: file facts, what references the
 * selected lines (code -> architecture/flows/concepts), symbols and explanations.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  ChevronRight,
  Code2,
  Lock,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Search,
  ShieldCheck,
} from 'lucide-react';
import type { CodeAnnotation, FileContentResponse, FilesResponse } from '@codeatlas/shared';
import { api, ApiRequestError, errorMessage, getJson } from '../lib/api';
import { useProjectParams } from '../lib/hooks';
import { useUi } from '../state/ui';
import { Badge, Button, EmptyState, ErrorState, LoadingState } from '../components/ui';
import { FileTree, FILE_STATUS } from '../features/code/FileTree';
import { CodeViewer, type CodeViewerHandle, type LineRange } from '../features/code/CodeViewer';
import { CodeSidePanel } from '../features/code/CodeSidePanel';
import { rangeLabel } from '../features/code/codeModel';
import { canGoBack } from '../features/concept/links';
import '../features/concept/common.css';
import '../features/code/code.css';

function toInt(v: string | null): number | null {
  if (!v) return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function CodePage() {
  const { projectId, rev, pinned } = useProjectParams();
  const pinnedRev = pinned ? rev : null;
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const path = sp.get('path');
  const line = toInt(sp.get('line'));
  const end = toInt(sp.get('end'));
  const navCollapsed = useUi((s) => s.navigatorCollapsed);
  const toggleNavigator = useUi((s) => s.toggleNavigator);
  const inspectorCollapsed = useUi((s) => s.inspectorCollapsed);
  const toggleInspector = useUi((s) => s.toggleInspector);
  const setAskScope = useUi((s) => s.setAskScope);
  const viewer = useRef<CodeViewerHandle>(null);
  const [selection, setSelection] = useState<LineRange | null>(null);
  const [backable] = useState(canGoBack);

  const files = useQuery({
    queryKey: ['rev', projectId, rev, 'files'],
    queryFn: ({ signal }) => getJson<FilesResponse>(api.files(projectId, rev), signal),
    enabled: Boolean(projectId),
  });
  const file = useQuery({
    queryKey: ['rev', projectId, rev, 'file', path],
    queryFn: ({ signal }) => getJson<FileContentResponse>(api.file(projectId, rev, path ?? ''), signal),
    enabled: Boolean(projectId && path),
  });

  // new file or new URL range: reset the working selection
  useEffect(() => {
    setSelection(line ? { start: line, end: Math.max(end ?? line, line) } : null);
  }, [path, line, end]);

  // the Ask drawer follows the selection; reset on leaving the page
  useEffect(() => {
    if (!path) return;
    if (selection)
      setAskScope(
        { type: 'code', path, startLine: selection.start, endLine: selection.end },
        `${path} ${rangeLabel(selection.start, selection.end)}`,
      );
    else setAskScope({ type: 'code', path }, path);
  }, [path, selection, setAskScope]);
  useEffect(() => () => setAskScope({ type: 'project' }, 'Whole project'), [setAskScope]);

  const openFile = (p: string) => {
    const n = new URLSearchParams();
    n.set('path', p);
    if (pinnedRev) n.set('rev', pinnedRev);
    setSp(n);
  };
  const pinRange = useCallback(
    (start: number, finish: number) =>
      setSp(
        (prev) => {
          const n = new URLSearchParams(prev);
          n.set('line', String(start));
          if (finish !== start) n.set('end', String(finish));
          else n.delete('end');
          return n;
        },
        { replace: true },
      ),
    [setSp],
  );
  const onAnnotationClick = useCallback(
    (anns: CodeAnnotation[]) => {
      const s = Math.min(...anns.map((a) => a.startLine));
      const e = Math.max(...anns.map((a) => a.endLine));
      pinRange(s, e);
    },
    [pinRange],
  );

  const highlight = line ? { start: line, end: Math.max(end ?? line, line) } : null;
  const data = file.data;

  return (
    <div className={`codepage${navCollapsed ? ' nav-collapsed' : ''}${inspectorCollapsed ? ' insp-collapsed' : ''}`}>
      {navCollapsed ? (
        <div className="code-rail left">
          <button type="button" className="btn ghost sm icon" onClick={toggleNavigator} aria-label="Show file tree" title="Show files">
            <PanelLeftOpen size={15} aria-hidden />
          </button>
        </div>
      ) : (
        <aside className="code-tree ca-panel" aria-label="Files">
          <div className="ca-panel-head">
            <Code2 size={15} aria-hidden />
            <h2 className="grow">Files</h2>
            <button type="button" className="btn ghost sm icon" onClick={toggleNavigator} aria-label="Collapse file tree" title="Collapse">
              <PanelLeftClose size={15} aria-hidden />
            </button>
          </div>
          <div className="ca-panel-body">
            {files.isPending ? (
              <LoadingState label="Loading files" />
            ) : files.isError ? (
              <ErrorState
                title="Files could not be loaded"
                message={errorMessage(files.error).message}
                recovery={errorMessage(files.error).recovery}
                onRetry={() => files.refetch()}
              />
            ) : (
              <FileTree files={files.data.files} selectedPath={path} onOpen={openFile} />
            )}
          </div>
        </aside>
      )}

      <section className="code-main" aria-label="Source viewer">
        <header className="code-head">
          {backable ? (
            <Button size="sm" variant="ghost" onClick={() => navigate(-1)} title="Back to where you came from">
              <ArrowLeft size={14} aria-hidden /> Back
            </Button>
          ) : null}
          <div className="code-path grow" aria-label="File path">
            {path ? (
              path.split('/').map((seg, i, arr) => (
                <span key={i} className="row" style={{ gap: 2 }}>
                  {i > 0 ? <ChevronRight size={12} aria-hidden className="subtle" /> : null}
                  <span className={i === arr.length - 1 ? 'code-path-file' : 'code-path-dir'}>{seg}</span>
                </span>
              ))
            ) : (
              <span className="muted">No file open</span>
            )}
          </div>
          {data && data.content !== null ? (
            <>
              <Badge title="This is the actual source of the analyzed snapshot, with secret-like values redacted. It is not a simplified example.">
                <ShieldCheck size={11} aria-hidden /> Real source · read-only
              </Badge>
              {data.file.redactions > 0 ? (
                <Badge tone="warn">
                  <Lock size={11} aria-hidden /> {data.file.redactions} redacted
                </Badge>
              ) : null}
              <Button size="sm" onClick={() => viewer.current?.openSearch()} title="Search in this file (Ctrl+F)">
                <Search size={13} aria-hidden /> Find
              </Button>
            </>
          ) : null}
        </header>
        {data && data.content !== null ? (
          <LineRangeForm max={data.file.lines || data.content.split('\n').length} onSelect={(s, e) => pinRange(s, e)} />
        ) : null}

        <div className="code-body">
          {!path ? (
            <CodeLanding files={files.data?.files} onOpen={openFile} />
          ) : file.isPending ? (
            <LoadingState label="Loading source" />
          ) : file.isError ? (
            <div className="page">
              <ErrorState
                title={
                  file.error instanceof ApiRequestError && file.error.status === 404
                    ? 'This file is not in this revision'
                    : 'The file could not be loaded'
                }
                message={errorMessage(file.error).message}
                recovery={
                  errorMessage(file.error).recovery ??
                  'The link may point to an older revision or a file that was removed. Pick a file from the tree, or go back.'
                }
                onRetry={() => file.refetch()}
              />
            </div>
          ) : data && data.content === null ? (
            <div className="page">
              <div className="callout warn">
                <div className="row" style={{ fontWeight: 650 }}>
                  <Lock size={15} aria-hidden /> Content not shown
                </div>
                <p style={{ margin: '4px 0 0' }}>
                  {data.unavailableReason ?? data.file.reason ?? 'This file is not available for viewing in this snapshot.'}
                </p>
                <p className="small" style={{ margin: '6px 0 0' }}>
                  Status: {FILE_STATUS[data.file.status].label}. Files can be excluded because they look like secrets, are binary, generated or too
                  large. Excluded content is never displayed.
                </p>
              </div>
            </div>
          ) : data && data.content !== null ? (
            <CodeViewer
              ref={viewer}
              path={data.path}
              content={data.content}
              language={data.language}
              highlight={highlight}
              annotations={data.annotations}
              onSelection={setSelection}
              onAnnotationClick={onAnnotationClick}
            />
          ) : null}
        </div>
      </section>

      {inspectorCollapsed ? (
        <div className="code-rail right">
          <button type="button" className="btn ghost sm icon" onClick={toggleInspector} aria-label="Show code details panel" title="Show details">
            <PanelRightOpen size={15} aria-hidden />
          </button>
        </div>
      ) : (
        <aside className="code-aside ca-panel" aria-label="Code details">
          <div className="ca-panel-head">
            <h2 className="grow">Details</h2>
            <button type="button" className="btn ghost sm icon" onClick={toggleInspector} aria-label="Collapse code details panel" title="Collapse">
              <PanelRightClose size={15} aria-hidden />
            </button>
          </div>
          <div className="ca-panel-body">
            {data ? (
              <CodeSidePanel
                projectId={projectId}
                rev={rev}
                pinnedRev={pinnedRev}
                data={data}
                selection={selection}
                onSelectLines={(s, e) => pinRange(s, e)}
                onPinSelection={() => selection && pinRange(selection.start, selection.end)}
              />
            ) : (
              <p className="small muted">Open a file to see its status, symbols and what in the architecture refers to it.</p>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}

function LineRangeForm({ max, onSelect }: { max: number; onSelect: (start: number, end: number) => void }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  return (
    <form
      className="code-lineform"
      onSubmit={(e) => {
        e.preventDefault();
        const a = Number(from);
        const b = to ? Number(to) : a;
        if (!Number.isInteger(a) || a < 1) return;
        onSelect(Math.min(a, max), Math.min(Math.max(a, b), max));
      }}
    >
      <span className="xs subtle">Select lines</span>
      <label className="sr-only" htmlFor="code-line-from">
        From line
      </label>
      <input
        id="code-line-from"
        className="input"
        type="number"
        min={1}
        max={max}
        value={from}
        onChange={(e) => setFrom(e.target.value)}
        placeholder="from"
      />
      <label className="sr-only" htmlFor="code-line-to">
        To line
      </label>
      <input
        id="code-line-to"
        className="input"
        type="number"
        min={1}
        max={max}
        value={to}
        onChange={(e) => setTo(e.target.value)}
        placeholder="to"
      />
      <button type="submit" className="btn sm">
        Go
      </button>
      <span className="xs subtle code-lineform-hint">or click a line · gutter letters mark linked code (R route, D data, F flow step …)</span>
    </form>
  );
}

function CodeLanding({ files, onOpen }: { files: FilesResponse['files'] | undefined; onOpen: (p: string) => void }) {
  const picks = (files ?? [])
    .filter((f) => f.status === 'analyzed')
    .sort((a, b) => b.symbolCount - a.symbolCount)
    .slice(0, 6);
  return (
    <div className="page">
      <EmptyState title="Choose a file to read" icon={<Code2 size={22} aria-hidden />}>
        The viewer shows the real source of this snapshot (read-only, with secret-like values redacted). Select lines to see which components, flows
        and concepts refer to them, and ask for an explanation at your depth.
      </EmptyState>
      {picks.length ? (
        <div style={{ maxWidth: 560, margin: '0 auto' }}>
          <h3 className="ca-block-title">Files with the most structure</h3>
          <ul className="ca-list">
            {picks.map((f) => (
              <li key={f.path}>
                <button type="button" className="ca-linkbtn mono small" onClick={() => onOpen(f.path)}>
                  {f.path}
                </button>{' '}
                <span className="xs subtle">{f.symbolCount} symbols</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
