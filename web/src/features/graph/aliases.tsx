/**
 * User aliases for architecture nodes (BRD FR-06 P1): a display name the user chooses for a part of the
 * map. Aliases are user annotations: they never change generated facts (node names in the analysis stay
 * as they are) and every place that shows an alias also shows the generated name and a "your alias"
 * marker (pencil icon + text), so an alias is never mistaken for an analysis result.
 * Aliases are keyed by the stable node id and persist across revisions.
 */
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Pencil, X } from 'lucide-react';
import type { AliasesResponse, AliasUpsert, NodeAlias } from '@codeatlas/shared';
import { api, deleteJson, errorMessage, getJson, putJson } from '../../lib/api';
import { ALIAS_MAX, ALIAS_NOTE_MAX, validateAlias, type AliasMap } from './aliasModel';

export { ALIAS_MAX, ALIAS_NOTE_MAX, aliasLabel, displayName, validateAlias, type AliasMap } from './aliasModel';

const EMPTY: AliasMap = new Map();

export function aliasesKey(projectId: string) {
  return ['project', projectId, 'aliases'] as const;
}

/** All aliases of the project, indexed by node id (empty map while loading or on error). */
export function useAliases(projectId: string, enabled = true): { map: AliasMap; error: unknown; isPending: boolean } {
  const q = useQuery({
    queryKey: aliasesKey(projectId),
    queryFn: ({ signal }) => getJson<AliasesResponse>(api.aliases(projectId), signal),
    enabled: Boolean(projectId) && enabled,
    staleTime: 5 * 60_000,
  });
  const map = useMemo<AliasMap>(() => (q.data ? new Map(q.data.aliases.map((a) => [a.nodeId, a] as const)) : EMPTY), [q.data]);
  return { map, error: q.error, isPending: q.isPending };
}

/** Rename (create or replace an alias) and remove, keeping the cached list in sync. */
export function useAliasMutations(projectId: string, rev: string) {
  const qc = useQueryClient();
  const key = aliasesKey(projectId);
  const apply = (fn: (list: NodeAlias[]) => NodeAlias[]) =>
    qc.setQueryData<AliasesResponse>(key, (old) => (old ? { aliases: fn(old.aliases) } : old));
  const save = useMutation({
    mutationFn: (v: { nodeId: string } & AliasUpsert) => {
      // validate the node against the revision being viewed (pinned revisions included)
      const url = rev && rev !== 'active' ? `${api.alias(projectId, v.nodeId)}?rev=${encodeURIComponent(rev)}` : api.alias(projectId, v.nodeId);
      return putJson<NodeAlias>(url, { alias: v.alias, note: v.note ?? null } satisfies AliasUpsert);
    },
    onSuccess: (saved) => {
      apply((list) => [...list.filter((a) => a.nodeId !== saved.nodeId), saved]);
      void qc.invalidateQueries({ queryKey: key });
    },
  });
  const remove = useMutation({
    mutationFn: (nodeId: string) => deleteJson<{ ok: true }>(api.alias(projectId, nodeId)),
    onSuccess: (_r, nodeId) => {
      apply((list) => list.filter((a) => a.nodeId !== nodeId));
      void qc.invalidateQueries({ queryKey: key });
    },
  });
  return { save, remove };
}

// ---------------------------------------------------------------------------
// context: components deep in the explorer read the map without prop drilling
// ---------------------------------------------------------------------------

const AliasContext = createContext<AliasMap>(EMPTY);

export function AliasProvider({ value, children }: { value: AliasMap; children: ReactNode }) {
  return <AliasContext.Provider value={value}>{children}</AliasContext.Provider>;
}

export function useAliasMap(): AliasMap {
  return useContext(AliasContext);
}

// ---------------------------------------------------------------------------
// presentational pieces
// ---------------------------------------------------------------------------

/** "your alias" marker: pencil icon + text (never color or icon alone). */
export function AliasMarker({ compact, title }: { compact?: boolean; title?: string }) {
  return (
    <span className={`ax-alias-mark ${compact ? 'is-compact' : ''}`} title={title ?? 'Your alias: a display name you chose. The generated name is shown next to it.'}>
      <Pencil size={compact ? 9 : 10} aria-hidden />
      <span>your alias</span>
    </span>
  );
}

/**
 * A node name that respects aliases: the alias, then the generated name in smaller text and the marker.
 * Without an alias it renders just the generated name.
 */
export function AliasedName({ node, aliases, className, showOriginal = true }: { node: { id: string; name: string }; aliases: AliasMap; className?: string; showOriginal?: boolean }) {
  const a = aliases.get(node.id);
  if (!a) return <span className={className}>{node.name}</span>;
  return (
    <span className={`ax-aliased ${className ?? ''}`} title={`${a.alias} — your alias for “${node.name}”${a.note ? `\n${a.note}` : ''}`}>
      <span className="ax-aliased__alias">{a.alias}</span>
      {showOriginal ? <span className="ax-aliased__orig">{node.name}</span> : null}
      <AliasMarker compact />
    </span>
  );
}

// ---------------------------------------------------------------------------
// inspector: rename / remove
// ---------------------------------------------------------------------------

/**
 * Inline form to set or change the alias of one node. Saving never changes the code or the analysis;
 * the generated name stays visible next to the alias everywhere.
 */
export function AliasEditor({
  projectId,
  rev,
  node,
  current,
  onDone,
}: {
  projectId: string;
  rev: string;
  node: { id: string; name: string };
  current: NodeAlias | undefined;
  onDone: (result: 'saved' | 'cancelled') => void;
}) {
  const { save } = useAliasMutations(projectId, rev);
  const [alias, setAlias] = useState(current?.alias ?? '');
  const [note, setNote] = useState(current?.note ?? '');
  const [touched, setTouched] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const formId = useId();
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);
  const problem = validateAlias(alias, note);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (problem) return;
    save.mutate(
      { nodeId: node.id, alias: alias.normalize('NFC').trim(), note: note.trim() ? note.normalize('NFC').trim() : null },
      { onSuccess: () => onDone('saved') },
    );
  };
  return (
    <form
      className="ax-alias-form"
      onSubmit={submit}
      aria-labelledby={`${formId}-h`}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onDone('cancelled');
        }
      }}
    >
      <div id={`${formId}-h`} className="ax-mini-title">
        {current ? 'Rename (your alias)' : 'Give this part your own name'}
      </div>
      <label className="ax-alias-form__field">
        <span className="xs">Your name for “{node.name}”</span>
        <input
          ref={inputRef}
          className="input"
          value={alias}
          maxLength={ALIAS_MAX + 20}
          onChange={(e) => setAlias(e.target.value)}
          onBlur={() => setTouched(true)}
          aria-invalid={touched && Boolean(problem)}
          aria-describedby={`${formId}-help`}
          placeholder="e.g. Checkout service"
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      <label className="ax-alias-form__field">
        <span className="xs">Note (optional)</span>
        <textarea className="input" rows={2} value={note} maxLength={ALIAS_NOTE_MAX + 50} onChange={(e) => setNote(e.target.value)} placeholder="Why this name?" />
      </label>
      <p id={`${formId}-help`} className="xs subtle" style={{ margin: 0 }}>
        Only changes how CodeAtlas shows this part to you (map, navigator, table, search, exports). The code and the analysis are not changed, and the generated name stays visible next to your alias. Kept across refreshes.
      </p>
      {touched && problem ? (
        <p className="xs" role="alert" style={{ margin: 0, color: 'var(--danger)' }}>
          {problem}
        </p>
      ) : null}
      {save.isError ? (
        <p className="xs" role="alert" style={{ margin: 0, color: 'var(--danger)' }}>
          Couldn’t save: {errorMessage(save.error).message}
        </p>
      ) : null}
      <div className="row" style={{ gap: 6 }}>
        <button type="submit" className="btn sm primary" disabled={save.isPending || (touched && Boolean(problem))}>
          <Check size={13} aria-hidden /> {save.isPending ? 'Saving…' : 'Save alias'}
        </button>
        <button type="button" className="btn sm" onClick={() => onDone('cancelled')}>
          Cancel
        </button>
        <span className="xs subtle grow" style={{ textAlign: 'right' }}>
          {alias.trim().length}/{ALIAS_MAX}
        </span>
      </div>
    </form>
  );
}

/** Rename / remove actions for the inspector header. */
export function AliasActions({ projectId, rev, node, current, onEdit }: { projectId: string; rev: string; node: { id: string; name: string }; current: NodeAlias | undefined; onEdit: () => void }) {
  const { remove } = useAliasMutations(projectId, rev);
  return (
    <>
      <button type="button" className="btn sm" onClick={onEdit} title="Give this part your own display name (does not change the code or the analysis)">
        <Pencil size={13} aria-hidden /> {current ? 'Rename' : 'Add alias'}
      </button>
      {current ? (
        <button type="button" className="btn sm" onClick={() => remove.mutate(node.id)} disabled={remove.isPending} title={`Remove your alias and show the generated name “${node.name}” again`}>
          <X size={13} aria-hidden /> {remove.isPending ? 'Removing…' : 'Remove alias'}
        </button>
      ) : null}
      {remove.isError ? (
        <span className="xs" role="alert" style={{ color: 'var(--danger)' }}>
          Couldn’t remove the alias: {errorMessage(remove.error).message}
        </span>
      ) : null}
    </>
  );
}
