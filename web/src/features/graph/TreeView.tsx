/**
 * Accessible hierarchy tree (WAI-ARIA tree pattern, flat rendering with aria-level).
 * Keyboard: Up/Down move, Right expands / enters, Left collapses / goes to parent, Home/End,
 * Enter or Space selects. Used by the Navigator (full hierarchy, lazy children) and by the
 * table view (exactly what the canvas shows).
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { AliasMarker } from './aliases';

export interface TreeRow {
  id: string;
  /** 1-based nesting level */
  level: number;
  label: string;
  /** set when `label` is a user alias: the generated name, shown next to it with a "your alias" marker */
  originalName?: string;
  kindLabel: string;
  Icon: LucideIcon;
  expandable: boolean;
  expanded: boolean;
  parentId: string | null;
  setSize: number;
  posInSet: number;
  meta?: string;
  badge?: ReactNode;
  /** dimmed row: e.g. not drawn on the canvas in the current view */
  muted?: boolean;
  mutedReason?: string;
  /** synthetic status row under an expanded node */
  status?: 'loading' | 'error' | 'empty';
  statusText?: string;
  accent?: string;
}

export interface TreeViewProps {
  rows: TreeRow[];
  label: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onToggle: (id: string, expand: boolean) => void;
  onRetry?: (id: string) => void;
  dense?: boolean;
}

export function TreeView({ rows, label, selectedId, onSelect, onToggle, onRetry, dense }: TreeViewProps) {
  const items = useMemo(() => rows.filter((r) => !r.status), [rows]);
  const [focusId, setFocusId] = useState<string | null>(null);
  const refs = useRef(new Map<string, HTMLLIElement>());
  const wantFocus = useRef(false);

  const activeId = focusId && items.some((r) => r.id === focusId) ? focusId : (selectedId && items.some((r) => r.id === selectedId) ? selectedId : items[0]?.id) ?? null;

  useEffect(() => {
    if (wantFocus.current && activeId) {
      refs.current.get(activeId)?.focus();
      wantFocus.current = false;
    }
  }, [activeId, rows]);

  const move = (id: string | undefined) => {
    if (!id) return;
    wantFocus.current = true;
    setFocusId(id);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLLIElement>, row: TreeRow) => {
    const idx = items.findIndex((r) => r.id === row.id);
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        move(items[idx + 1]?.id);
        break;
      case 'ArrowUp':
        e.preventDefault();
        move(items[idx - 1]?.id);
        break;
      case 'Home':
        e.preventDefault();
        move(items[0]?.id);
        break;
      case 'End':
        e.preventDefault();
        move(items[items.length - 1]?.id);
        break;
      case 'ArrowRight':
        e.preventDefault();
        if (row.expandable && !row.expanded) onToggle(row.id, true);
        else if (row.expanded) {
          const next = items[idx + 1];
          if (next && next.parentId === row.id) move(next.id);
        }
        break;
      case 'ArrowLeft':
        e.preventDefault();
        if (row.expandable && row.expanded) onToggle(row.id, false);
        else if (row.parentId) move(row.parentId);
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        onSelect(row.id);
        break;
      default:
        break;
    }
  };

  return (
    <ul role="tree" aria-label={label} className={`ax-tree ${dense ? 'is-dense' : ''}`}>
      {rows.map((row) => {
        if (row.status) {
          return (
            <li
              key={`${row.id}:status`}
              role="treeitem"
              aria-level={row.level + 1}
              aria-disabled="true"
              aria-selected={false}
              tabIndex={-1}
              className={`ax-tree__status is-${row.status}`}
              style={{ paddingLeft: 10 + row.level * 14 }}
            >
              {row.status === 'loading' ? <span className="spinner" aria-hidden /> : null}
              <span>{row.statusText}</span>
              {row.status === 'error' && onRetry ? (
                <button type="button" className="btn sm ghost" onClick={() => onRetry(row.id)}>
                  <RefreshCw size={12} aria-hidden /> Retry
                </button>
              ) : null}
            </li>
          );
        }
        const selected = row.id === selectedId;
        return (
          <li
            key={row.id}
            ref={(el) => {
              if (el) refs.current.set(row.id, el);
              else refs.current.delete(row.id);
            }}
            role="treeitem"
            aria-level={row.level}
            aria-setsize={row.setSize}
            aria-posinset={row.posInSet}
            aria-expanded={row.expandable ? row.expanded : undefined}
            aria-selected={selected}
            tabIndex={row.id === activeId ? 0 : -1}
            className={`ax-tree__item ${selected ? 'is-selected' : ''} ${row.muted ? 'is-muted' : ''} ${row.originalName !== undefined ? 'has-alias' : ''}`}
            style={{ paddingLeft: 4 + (row.level - 1) * 14 }}
            onKeyDown={(e) => onKeyDown(e, row)}
            onFocus={() => setFocusId(row.id)}
            onClick={() => onSelect(row.id)}
            onDoubleClick={() => row.expandable && onToggle(row.id, !row.expanded)}
            title={row.mutedReason}
          >
            <span
              className="ax-tree__caret"
              aria-hidden
              onClick={(e) => {
                e.stopPropagation();
                if (row.expandable) onToggle(row.id, !row.expanded);
              }}
            >
              {row.expandable ? row.expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} /> : null}
            </span>
            <row.Icon size={14} aria-hidden className="ax-tree__icon" style={row.accent ? { color: row.accent } : undefined} />
            <span className="ax-tree__label truncate" title={row.originalName !== undefined ? `${row.label} — your alias for “${row.originalName}”` : undefined}>
              {row.label}
            </span>
            {row.originalName !== undefined ? (
              <>
                <span className="ax-tree__orig truncate" aria-hidden>
                  {row.originalName}
                </span>
                <AliasMarker compact />
                <span className="sr-only">, your alias for {row.originalName}</span>
              </>
            ) : null}
            <span className="sr-only">, {row.kindLabel}</span>
            {row.meta ? <span className="ax-tree__meta">{row.meta}</span> : null}
            {row.badge}
          </li>
        );
      })}
    </ul>
  );
}
