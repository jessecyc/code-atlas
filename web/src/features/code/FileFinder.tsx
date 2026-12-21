/** All files of the project: in their folders or by what they are, with one field that finds file names and any text. */
import { memo, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, File, Folder, FolderOpen, Lock } from 'lucide-react';
import type { ReadingReport } from '@codeatlas/shared';
import { Segmented } from '../../components/ui';
import { count } from '../../lib/words';
import { buildTree, filterFiles, foldersAbove, groupByKind, splitPath, TREE_KEYS, treeKey, type TreeEntry, type TreeFolder } from './codeModel';
import type { ProjectFile } from './data';
import { SearchField, TextResults, useDebounced } from './TextSearch';

type Order = 'folder' | 'kind';
const ORDERS: { value: Order; label: string }[] = [
  { value: 'folder', label: 'By folder' },
  { value: 'kind', label: 'By kind' },
];
const ORDER_KEY = 'codeatlas.files-by';
/** rows shown at once; a list of thousands would make the page slow */
const MAX_ROWS = 200;
/** small projects are shown unfolded */
const FEW_FILES = 40;

function useOrder(): [Order, (order: Order) => void] {
  const [order, setOrder] = useState<Order>(() => {
    try {
      return localStorage.getItem(ORDER_KEY) === 'kind' ? 'kind' : 'folder';
    } catch {
      return 'folder';
    }
  });
  const choose = (next: Order) => {
    setOrder(next);
    try {
      localStorage.setItem(ORDER_KEY, next);
    } catch {
      /* storage unavailable: the choice lasts until the page is left */
    }
  };
  return [order, choose];
}

export type AddressOf = (path: string, keep?: string) => string;

interface FileFinderProps {
  files: ProjectFile[];
  reading: ReadingReport | null;
  current: string | null;
  addressOf: AddressOf;
  /** words that are looked for already, from the address */
  find: string;
}

export function FileFinder({ files, reading, current, addressOf, find }: FileFinderProps) {
  const [query, setQuery] = useState(find);
  const [order, setOrder] = useOrder();
  const words = useDebounced(query.trim());
  return (
    <>
      <div className="files-head">
        <SearchField value={query} onChange={setQuery} label="Find a file or any text" />
        {query.trim() ? null : <Segmented label="How the files are listed" options={ORDERS} value={order} onChange={setOrder} size="sm" />}
      </div>
      <div className="files-list">
        {query.trim() ? (
          <Found files={files} query={words} current={current} addressOf={addressOf} />
        ) : order === 'kind' && reading ? (
          <ByKind files={files} reading={reading} current={current} addressOf={addressOf} />
        ) : (
          <ByFolder files={files} current={current} addressOf={addressOf} />
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Found by name or text
// ---------------------------------------------------------------------------------------------------------------

function Found({ files, query, current, addressOf }: { files: ProjectFile[]; query: string; current: string | null; addressOf: AddressOf }) {
  const keep = `find=${encodeURIComponent(query)}`;
  const named = useMemo(() => filterFiles(files, query), [files, query]);
  return (
    <>
      <h2>{count(named.length, 'file')} with this name</h2>
      <FileRows files={named} current={current} addressOf={(path) => addressOf(path, keep)} />
      <h2>In the text of the files</h2>
      <TextResults query={query} keep={keep} />
      {query.length < 2 ? <p className="small muted">Type at least two letters.</p> : null}
    </>
  );
}

/** Files one below the other, each with the folder it is in. */
function FileRows({ files, current, addressOf }: { files: ProjectFile[]; current: string | null; addressOf: AddressOf }) {
  const [all, setAll] = useState(false);
  const shown = all ? files : files.slice(0, MAX_ROWS);
  if (!files.length) return null;
  return (
    <>
      <ul className="tree">
        {shown.map((f) => {
          const { folder, name } = splitPath(f.path);
          return (
            <li key={f.path}>
              <FileRow file={f} name={name} folder={folder} current={current === f.path} to={addressOf(f.path)} />
            </li>
          );
        })}
      </ul>
      {files.length > shown.length ? (
        <button type="button" className="ui-link" onClick={() => setAll(true)}>
          Show all {files.length.toLocaleString('en-US')}
        </button>
      ) : null}
    </>
  );
}

/** What a row of the folder tree needs: its place among the rows; the arrow keys move between them (see ByFolder). */
function treeItem(depth: number, key: string) {
  return { role: 'treeitem', 'aria-level': depth + 1, tabIndex: -1, 'data-key': key } as const;
}

const FileRow = memo(function FileRow({ file, name, folder, depth = 0, current, to, inTree = false }: { file: ProjectFile; name: string; folder?: string; depth?: number; current: boolean; to: string; inTree?: boolean }) {
  const closed = file.readState === 'closed';
  const Icon = closed ? Lock : File;
  return (
    <Link
      className={closed ? 'tree-row is-closed' : 'tree-row'}
      style={{ '--depth': depth } as CSSProperties}
      to={to}
      aria-current={current ? 'page' : undefined}
      {...(inTree ? treeItem(depth, file.path) : {})}
    >
      <Icon size={14} aria-hidden />
      <span className="tree-name">{name}</span>
      {folder ? <span className="tree-folder-name">{folder}</span> : null}
      {closed ? <span className="sr-only">, left closed</span> : null}
    </Link>
  );
});

// ---------------------------------------------------------------------------------------------------------------
// In their folders
// ---------------------------------------------------------------------------------------------------------------

function ByFolder({ files, current, addressOf }: { files: ProjectFile[]; current: string | null; addressOf: AddressOf }) {
  const tree = useMemo(() => buildTree(files), [files]);
  const unfolded = files.length <= FEW_FILES;
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(unfolded ? files.flatMap((f) => foldersAbove(f.path)) : []));
  // the open file is always in sight
  useEffect(() => {
    if (current) setOpen((before) => new Set([...before, ...foldersAbove(current)]));
  }, [current]);
  const toggle = (path: string) =>
    setOpen((before) => {
      const next = new Set(before);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  const roving = useRovingRows(current);
  return (
    <ul className="tree" role="tree" aria-label="Files in their folders" ref={roving.root} onKeyDown={roving.onKeyDown} onFocus={roving.onFocus}>
      <Entries entries={tree.children} depth={0} open={open} toggle={toggle} current={current} addressOf={addressOf} />
    </ul>
  );
}

/**
 * One row of the tree can be reached with Tab (the last one used, else the open file, else the first); the arrow keys
 * go from there. React gives every row tabIndex -1 once; which row is 0 is kept here, in the page itself.
 */
function useRovingRows(current: string | null) {
  const root = useRef<HTMLUListElement>(null);
  const stop = useRef<string | null>(null);
  const rows = () => [...(root.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])];
  const settle = (chosen: HTMLElement | undefined) => {
    for (const row of rows()) row.tabIndex = row === chosen ? 0 : -1;
  };
  useEffect(() => {
    const all = rows();
    settle(all.find((r) => r.dataset.key === stop.current) ?? all.find((r) => r.dataset.key === current) ?? all[0]);
  });
  const onFocus = (e: FocusEvent<HTMLUListElement>) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[role="treeitem"]');
    if (!row) return;
    stop.current = row.dataset.key ?? null;
    settle(row);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (!TREE_KEYS.has(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
    const all = rows();
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    const expanded = (row: HTMLElement) => (row.hasAttribute('aria-expanded') ? row.getAttribute('aria-expanded') === 'true' : null);
    const move = treeKey(all.map((row) => ({ level: Number(row.getAttribute('aria-level')), expanded: expanded(row) })), at, e.key);
    if (move && 'toggle' in move) all[move.toggle].click();
    else if (move) all[move.focus].focus();
  };
  return { root, onFocus, onKeyDown };
}

interface EntriesProps {
  entries: TreeEntry[];
  depth: number;
  open: ReadonlySet<string>;
  toggle: (path: string) => void;
  current: string | null;
  addressOf: AddressOf;
}

function Entries({ entries, ...rest }: EntriesProps) {
  const { depth, current, addressOf } = rest;
  const [all, setAll] = useState(false);
  const shown = all ? entries : entries.slice(0, MAX_ROWS);
  return (
    <>
      {shown.map((e) =>
        e.type === 'file' ? (
          <li key={e.file.path} role="none">
            <FileRow file={e.file} name={e.name} depth={depth} current={current === e.file.path} to={addressOf(e.file.path)} inTree />
          </li>
        ) : (
          <FolderEntry key={e.path} folder={e} {...rest} />
        ),
      )}
      {entries.length > shown.length ? (
        <li role="none">
          <button type="button" className="ui-link" onClick={() => setAll(true)} {...treeItem(depth, `more:${shown[0]?.type === 'file' ? shown[0].file.path : (shown[0]?.path ?? '')}`)}>
            Show all {entries.length.toLocaleString('en-US')}
          </button>
        </li>
      ) : null}
    </>
  );
}

function FolderEntry({ folder, ...rest }: Omit<EntriesProps, 'entries'> & { folder: TreeFolder }) {
  const { depth, open, toggle } = rest;
  const group = useId();
  const isOpen = open.has(folder.path);
  return (
    <li role="none">
      <button
        type="button"
        className="tree-row"
        style={{ '--depth': depth } as CSSProperties}
        aria-expanded={isOpen}
        aria-owns={isOpen ? group : undefined}
        onClick={() => toggle(folder.path)}
        {...treeItem(depth, folder.path)}
      >
        {isOpen ? <FolderOpen size={14} aria-hidden /> : <Folder size={14} aria-hidden />}
        <span className="tree-name">{folder.name}</span>
        <span className="tree-count">
          {folder.fileCount.toLocaleString('en-US')}
          <span className="sr-only"> {folder.fileCount === 1 ? 'file' : 'files'}</span>
        </span>
      </button>
      {isOpen ? (
        <ul className="tree" role="group" id={group}>
          <Entries {...rest} entries={folder.children} depth={depth + 1} />
        </ul>
      ) : null}
    </li>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// By what they are
// ---------------------------------------------------------------------------------------------------------------

function ByKind({ files, reading, current, addressOf }: { files: ProjectFile[]; reading: ReadingReport; current: string | null; addressOf: AddressOf }) {
  const groups = useMemo(() => groupByKind(files, reading.groups), [files, reading]);
  const currentGroup = groups.find((g) => g.files.some((f) => f.path === current))?.id;
  return (
    <div className="kinds">
      {groups.map((g) => (
        <details key={g.id} open={g.id === currentGroup || groups.length === 1 || undefined}>
          <summary>
            <ChevronRight size={14} aria-hidden />
            <span className="kinds-title">{g.title}</span>
            <span className="tree-count">{g.files.length.toLocaleString('en-US')}</span>
          </summary>
          <p className="kinds-what">{g.what}</p>
          <FileRows files={g.files} current={current} addressOf={addressOf} />
        </details>
      ))}
    </div>
  );
}
