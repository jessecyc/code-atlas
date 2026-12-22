/** One open file: its header, the text (as code, as a notebook or as a page), and beside it what was found in it. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ExternalLink, Search, Workflow } from 'lucide-react';
import type { FileContentResponse } from '@codeatlas/shared';
import { Button, EmptyState, ErrorState, Segmented, Skeleton } from '../../components/ui';
import { ApiRequestError, errorMessage } from '../../lib/api';
import { useDoors, useFacts, useProjectParams } from '../../lib/hooks';
import { targetUrl } from '../../lib/nav';
import { useUi } from '../../state/ui';
import { languageKey, linesText } from './codeModel';
import { CodeViewer, type CodeViewerHandle, type Jump, type LineMark } from './CodeViewer';
import { useFileConnections, useFileContent, type ProjectFile } from './data';
import { DocumentPage } from './DocumentPage';
import { fileFacts, fileLinks, functionsOutline, headingsOutline, type Lines, type OutlineEntry } from './fileFacts';
import { FileHead } from './FileHead';
import { FilePanel } from './FilePanel';
import { cellText, notebookCells } from './notebook';
import { NotebookView } from './NotebookView';

interface OpenFileProps {
  path: string;
  file: ProjectFile | undefined;
  hiddenValues: number;
}

export function OpenFile({ path, file, hiddenValues }: OpenFileProps) {
  const { projectId, rev, pinned } = useProjectParams();
  const content = useFileContent(projectId, rev, path);
  const { data, error } = content;
  if (data && data.content !== null) return <FileSheet path={path} file={file} hiddenValues={hiddenValues} data={data} text={data.content} />;
  return (
    <>
      <BackToList />
      <FileHead path={path} file={file} hiddenValues={hiddenValues} />
      <div className="code-message">
        {error instanceof ApiRequestError && error.status === 404 ? (
          <EmptyState title="This file is not in this version">It may have been deleted or renamed, or the link is about another version. Choose a file from the list.</EmptyState>
        ) : error ? (
          <ErrorState title="The file could not be opened" {...errorMessage(error)} onRetry={() => void content.refetch()} />
        ) : !data ? (
          <Skeleton lines={10} label="Opening the file" />
        ) : (
          <EmptyState
            title="This file was left closed"
            action={
              <Link className="ui-link" to={targetUrl(projectId, { type: 'facts', section: 'read' }, pinned ? rev : null)}>
                See everything that was read
              </Link>
            }
          >
            {closedReason(file?.reason)}
          </EmptyState>
        )}
      </div>
    </>
  );
}

/** "Left closed: a picture, not text." -> "A picture, not text." */
function closedReason(reason: string | null | undefined): string {
  const why = reason?.replace(/^Left closed: ?/i, '');
  return why ? `${why[0].toUpperCase()}${why.slice(1)}` : 'Its content was not read, so it cannot be shown.';
}

/** Where the list and the file do not fit side by side. */
function BackToList() {
  const { projectId, rev, pinned } = useProjectParams();
  return (
    <div className="code-back">
      <Link className="ui-link" to={targetUrl(projectId, { type: 'code', path: '' }, pinned ? rev : null)}>
        <ArrowLeft size={14} aria-hidden /> All files
      </Link>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// A file with text
// ---------------------------------------------------------------------------------------------------------------

function lineFrom(sp: URLSearchParams, key: string): number | null {
  const n = Number(sp.get(key));
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** The selected lines, from the address or from a press, and the request to bring them into view. */
function useSelectedLines() {
  const [sp] = useSearchParams();
  const { key } = useLocation();
  const line = lineFrom(sp, 'line');
  const end = lineFrom(sp, 'end');
  const [selected, setSelected] = useState<Lines | null>(null);
  const [jump, setJump] = useState<Jump | null>(null);
  const jumpTo = useCallback((lines: Lines | null) => {
    setSelected(lines);
    if (lines) setJump({ ...lines });
  }, []);
  useEffect(() => {
    jumpTo(line ? { start: line, end: Math.max(end ?? line, line) } : null);
    // `key`: following the same link again goes back to its lines
  }, [line, end, key, jumpTo]);
  return { selected, setSelected, jump, jumpTo, fromAddress: line !== null };
}

type Side = 'code' | 'about';
const SIDES: { value: Side; label: string }[] = [
  { value: 'code', label: 'Text' },
  { value: 'about', label: 'What is in it' },
];
type Look = 'page' | 'lines';
const LOOKS: { value: Look; label: string }[] = [
  { value: 'page', label: 'As a page' },
  { value: 'lines', label: 'Line by line' },
];

function FileSheet({ path, file, hiddenValues, data, text }: OpenFileProps & { data: FileContentResponse; text: string }) {
  const { projectId, rev, pinned } = useProjectParams();
  const { selected, setSelected, jump, jumpTo, fromAddress } = useSelectedLines();
  const viewer = useRef<CodeViewerHandle>(null);
  // where there is no room for both, one of them is shown
  const [side, setSide] = useState<Side>('code');
  const isDocument = languageKey(data.language, path) === 'markdown';
  const [look, setLook] = useState<Look>(isDocument && !fromAddress ? 'page' : 'lines');
  const [heading, setHeading] = useState<OutlineEntry | null>(null);

  const cells = useMemo(() => (path.endsWith('.ipynb') ? notebookCells(text) : null), [path, text]);
  const nameOf = useCallback(({ start, end }: Lines) => (cells && cellText(cells, start, end)) ?? linesText(start, end), [cells]);
  const outline = useMemo(() => (isDocument ? headingsOutline(text) : functionsOutline(data.symbols)), [isDocument, text, data.symbols]);
  const { groups, links } = useFoundInFile(path, file);
  const marks = useMemo<LineMark[]>(() => groups.flatMap((g) => g.facts.flatMap((f) => f.lines.map((l) => ({ ...l, text: `${g.title}: ${f.text}` })))), [groups]);
  useAskAbout(path, selected, nameOf);
  useEffect(() => {
    if (fromAddress) setLook('lines');
  }, [fromAddress, jump]);

  const choose = (lines: Lines | null) => {
    jumpTo(lines);
    if (!lines) return;
    setSide('code');
    setLook('lines');
  };
  const openEntry = (entry: OutlineEntry) => {
    if (look === 'lines') return choose(entry);
    setSide('code');
    setHeading({ ...entry });
  };

  return (
    <>
      <BackToList />
      <FileHead
        path={path}
        file={file}
        hiddenValues={hiddenValues}
        actions={
          <>
            <span className="code-sides">
              <Segmented label="What to show" options={SIDES} value={side} onChange={setSide} size="sm" />
            </span>
            {isDocument ? <Segmented label="How to show the document" options={LOOKS} value={look} onChange={setLook} size="sm" /> : null}
            {cells || look === 'page' ? null : (
              <Button size="sm" onClick={() => viewer.current?.openSearch()}>
                <Search size={13} aria-hidden /> Find in this file
              </Button>
            )}
            {file?.kind === 'code' || file?.kind === 'starter' ? (
              <Link className="btn sm" to={targetUrl(projectId, { type: 'node', nodeId: `file:${path}` }, pinned ? rev : null)}>
                <Workflow size={13} aria-hidden /> How it is connected
              </Link>
            ) : null}
            {data.externalUrl?.startsWith('https://') ? (
              <a className="btn sm" href={data.externalUrl} target="_blank" rel="noopener noreferrer nofollow">
                <ExternalLink size={13} aria-hidden /> On GitHub<span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : null}
          </>
        }
      />
      <div className={`code-sheet shows-${side}`}>
        <div className="code-text">
          {cells ? (
            <NotebookView cells={cells} language={data.language} selected={selected} jump={jump} onSelect={setSelected} />
          ) : look === 'page' ? (
            <DocumentPage text={text} at={heading} />
          ) : (
            <CodeViewer ref={viewer} path={path} content={text} language={data.language} wrap={isDocument || file?.kind === 'document'} marks={marks} selected={selected} jump={jump} onSelect={setSelected} />
          )}
          {selected ? <SelectedBar name={nameOf(selected)} onExplain={() => setSide('about')} /> : null}
        </div>
        <aside className="code-about" aria-label="What is in this file">
          <FilePanel data={data} groups={groups} links={links} outline={outline} selected={selected} nameOf={nameOf} onSelect={choose} onOpen={openEntry} />
        </aside>
      </div>
    </>
  );
}

/** Where the panel is not beside the code, the selected lines bring their two actions with them. */
function SelectedBar({ name, onExplain }: { name: string; onExplain: () => void }) {
  return (
    <div className="code-selected-bar">
      <span className="truncate">
        {name[0].toUpperCase()}
        {name.slice(1)}
      </span>
      <Button size="sm" onClick={onExplain}>
        Explain
      </Button>
      <Button size="sm" onClick={() => useUi.getState().setAskOpen(true)}>
        Ask
      </Button>
    </div>
  );
}

const CAN_BE_CONNECTED = new Set<ProjectFile['kind']>(['code', 'test', 'notebook', 'setup', 'starter', 'app-text', 'styling']);

/** Everything proven about one file; `links` is null while it loads. */
function useFoundInFile(path: string, file: ProjectFile | undefined) {
  const { projectId, rev } = useProjectParams();
  const doors = useDoors(projectId, rev);
  const facts = useFacts(projectId, rev);
  const connections = useFileConnections(projectId, rev, path, file !== undefined && CAN_BE_CONNECTED.has(file.kind));
  const groups = useMemo(() => fileFacts(path, doors.data?.doors ?? [], facts.data?.facts), [path, doors.data, facts.data]);
  const links = useMemo(() => (connections.isLoading ? null : fileLinks(path, connections.data)), [path, connections.isLoading, connections.data]);
  return { groups, links };
}

/** A question asked now is about the selected lines, else about the open file. */
function useAskAbout(path: string, selected: Lines | null, nameOf: (lines: Lines) => string) {
  const setAskScope = useUi((s) => s.setAskScope);
  useEffect(() => {
    if (selected) setAskScope({ type: 'code', path, startLine: selected.start, endLine: selected.end }, `${path}, ${nameOf(selected)}`);
    else setAskScope({ type: 'code', path }, path);
  }, [path, selected, nameOf, setAskScope]);
  useEffect(() => () => setAskScope({ type: 'project' }, ''), [setAskScope]);
}
