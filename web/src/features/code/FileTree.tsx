/**
 * Source tree for the code explorer. Every file shows its analysis status with an icon
 * AND text (analyzed / inventoried / excluded / unsupported / error, reason on hover and
 * for screen readers). Excluded files stay visible but cannot be opened.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleSlash,
  File,
  Folder,
  FolderOpen,
  Lock,
  Search,
  AlertTriangle,
  Circle,
} from 'lucide-react';
import type { FileStatus, InventoryFile } from '@codeatlas/shared';
import { ancestorFolders, buildTree, filterFiles, type TreeEntry, type TreeFolder } from './codeModel';

export const FILE_STATUS: Record<FileStatus, { label: string; Icon: typeof File; tone: string }> = {
  analyzed: { label: 'Analyzed', Icon: CircleCheck, tone: 'var(--ok)' },
  inventoried: { label: 'Inventoried only', Icon: Circle, tone: 'var(--text-3)' },
  excluded: { label: 'Excluded', Icon: Ban, tone: 'var(--warn)' },
  unsupported: { label: 'Unsupported', Icon: CircleSlash, tone: 'var(--text-3)' },
  error: { label: 'Error', Icon: AlertTriangle, tone: 'var(--danger)' },
};

type StatusFilter = 'all' | 'analyzed' | 'not-analyzed';

export function FileTree({ files, selectedPath, onOpen }: { files: InventoryFile[]; selectedPath: string | null; onOpen: (path: string) => void }) {
  const [filter, setFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [open, setOpen] = useState<Set<string>>(() => new Set(selectedPath ? ancestorFolders(selectedPath) : []));

  useEffect(() => {
    if (!selectedPath) return;
    setOpen((s) => {
      const n = new Set(s);
      for (const a of ancestorFolders(selectedPath)) n.add(a);
      return n;
    });
  }, [selectedPath]);

  const shown = useMemo(() => {
    const byStatus =
      statusFilter === 'all'
        ? files
        : statusFilter === 'analyzed'
          ? files.filter((f) => f.status === 'analyzed')
          : files.filter((f) => f.status !== 'analyzed');
    return filterFiles(byStatus, filter);
  }, [files, filter, statusFilter]);
  const tree = useMemo(() => buildTree(shown), [shown]);
  const filtering = filter.trim().length > 0;
  const counts = useMemo(() => {
    const c: Record<FileStatus, number> = { analyzed: 0, inventoried: 0, excluded: 0, unsupported: 0, error: 0 };
    for (const f of files) c[f.status]++;
    return c;
  }, [files]);

  const toggle = (p: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });

  return (
    <div className="file-tree">
      <div className="file-tree-tools">
        <div className="ca-search">
          <Search size={14} aria-hidden />
          <input
            className="input"
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={`Filter ${files.length} files`}
            aria-label="Filter files by path"
          />
        </div>
        <label className="sr-only" htmlFor="file-status-filter">
          Show files
        </label>
        <select id="file-status-filter" className="select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}>
          <option value="all">All files</option>
          <option value="analyzed">Analyzed ({counts.analyzed})</option>
          <option value="not-analyzed">Not analyzed ({files.length - counts.analyzed})</option>
        </select>
      </div>
      <p className="file-tree-summary xs subtle">
        {counts.analyzed} analyzed · {counts.inventoried} inventoried · {counts.excluded} excluded
        {counts.unsupported ? ` · ${counts.unsupported} unsupported` : ''}
        {counts.error ? ` · ${counts.error} with errors` : ''}
      </p>
      {shown.length === 0 ? (
        <p className="small muted" style={{ padding: '8px 4px' }}>
          No files match.
        </p>
      ) : (
        <ul className="tree-list" aria-label="Files">
          {tree.children.map((c) => (
            <TreeItem
              key={c.path}
              entry={c}
              depth={0}
              open={open}
              forceOpen={filtering}
              toggle={toggle}
              selectedPath={selectedPath}
              onOpen={onOpen}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function TreeItem({
  entry,
  depth,
  open,
  forceOpen,
  toggle,
  selectedPath,
  onOpen,
}: {
  entry: TreeEntry;
  depth: number;
  open: Set<string>;
  forceOpen: boolean;
  toggle: (p: string) => void;
  selectedPath: string | null;
  onOpen: (p: string) => void;
}) {
  const indent = { paddingLeft: 6 + depth * 14 };
  if (entry.type === 'folder') {
    const isOpen = forceOpen || open.has(entry.path);
    return (
      <li>
        <button
          type="button"
          className="tree-row tree-folder"
          style={indent}
          aria-expanded={isOpen}
          aria-label={`${entry.name} folder, ${(entry as TreeFolder).fileCount} files`}
          onClick={() => toggle(entry.path)}
        >
          {isOpen ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />}
          {isOpen ? <FolderOpen size={14} aria-hidden /> : <Folder size={14} aria-hidden />}
          <span className="tree-name">{entry.name}</span>
          <span className="tree-count" aria-hidden>
            {(entry as TreeFolder).fileCount}
          </span>
        </button>
        {isOpen ? (
          <ul className="tree-list">
            {entry.children.map((c) => (
              <TreeItem
                key={c.path}
                entry={c}
                depth={depth + 1}
                open={open}
                forceOpen={forceOpen}
                toggle={toggle}
                selectedPath={selectedPath}
                onOpen={onOpen}
              />
            ))}
          </ul>
        ) : null}
      </li>
    );
  }
  const f = entry.file;
  const st = FILE_STATUS[f.status];
  const reason = f.reason ?? (f.status === 'inventoried' ? 'Listed and classified, but not parsed for structure.' : undefined);
  const tip = `${st.label}${reason ? ` — ${reason}` : ''}${f.redactions ? ` · ${f.redactions} secret-like value(s) redacted` : ''}`;
  const name = `${entry.name}, ${tip}${f.status === 'excluded' ? ' (cannot be opened)' : ''}`;
  const content = (
    <>
      <span className="tree-status-icon" style={{ color: st.tone }}>
        <st.Icon size={12} aria-hidden />
      </span>
      <span className="tree-name">{entry.name}</span>
      {f.redactions ? <Lock size={11} aria-hidden className="tree-lock" /> : null}
      {f.status !== 'analyzed' ? (
        <span className="tree-status" aria-hidden>
          {st.label.toLowerCase()}
        </span>
      ) : null}
    </>
  );
  return (
    <li>
      {f.status === 'excluded' ? (
        <span className="tree-row tree-file disabled" style={indent} title={tip} role="img" aria-label={name}>
          {content}
        </span>
      ) : (
        <button
          type="button"
          className="tree-row tree-file"
          style={indent}
          title={tip}
          aria-label={name}
          aria-current={selectedPath === f.path ? 'page' : undefined}
          onClick={() => onOpen(f.path)}
        >
          {content}
        </button>
      )}
    </li>
  );
}
