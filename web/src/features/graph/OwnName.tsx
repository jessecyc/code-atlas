/**
 * A reader's own name for a part. It only changes what is shown in the diagram: the project and everything that was read
 * from it stay as they are, and the name from the project is always shown beside it.
 */
import { useId, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AliasesResponse, AliasUpsert, NodeAlias } from '@codeatlas/shared';
import { Button } from '../../components/ui';
import { api, deleteJson, errorMessage, getJson, putJson } from '../../lib/api';
import { NAME_MAX, nameProblem, tidyName } from './nameRules';

const keyOf = (projectId: string) => ['project', projectId, 'aliases'] as const;

export function useOwnNames(projectId: string) {
  return useQuery({
    queryKey: keyOf(projectId),
    queryFn: ({ signal }) => getJson<AliasesResponse>(api.aliases(projectId), signal),
    enabled: Boolean(projectId),
    staleTime: 5 * 60_000,
  });
}

interface Props {
  projectId: string;
  rev: string;
  nodeId: string;
  /** the name from the project */
  name: string;
}

export function OwnName({ projectId, rev, nodeId, name }: Props) {
  const own = useOwnNames(projectId).data?.aliases.find((a) => a.nodeId === nodeId);
  const [editing, setEditing] = useState(false);
  if (editing) return <NameForm projectId={projectId} rev={rev} nodeId={nodeId} name={name} own={own} onDone={() => setEditing(false)} />;
  return (
    <p className="dg-own">
      {own ? <>You named this part. In the project it is {name}. </> : null}
      <button type="button" className="ui-link" onClick={() => setEditing(true)}>
        {own ? 'Change the name' : 'Give it your own name'}
      </button>
    </p>
  );
}

function NameForm({ projectId, rev, nodeId, name, own, onDone }: Props & { own: NodeAlias | undefined; onDone: () => void }) {
  const qc = useQueryClient();
  const [typed, setTyped] = useState(own?.alias ?? '');
  const [tried, setTried] = useState(false);
  const id = useId();
  const problem = nameProblem(typed);
  const change = useMutation({
    mutationFn: async (next: string | null): Promise<unknown> =>
      next === null
        ? deleteJson(api.alias(projectId, nodeId))
        : putJson<NodeAlias>(`${api.alias(projectId, nodeId)}?rev=${encodeURIComponent(rev)}`, { alias: next, note: own?.note ?? null } satisfies AliasUpsert),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: keyOf(projectId) });
      onDone();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!problem) change.mutate(tidyName(typed));
  };
  const message = (tried && problem) || (change.error ? errorMessage(change.error).message : null);
  return (
    <form
      className="dg-own"
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onDone();
      }}
    >
      <label htmlFor={id}>Your name for {name}</label>
      <input id={id} className="input" value={typed} maxLength={NAME_MAX + 20} autoFocus autoComplete="off" onChange={(e) => setTyped(e.target.value)} aria-invalid={Boolean(message)} aria-describedby={`${id}-help`} />
      <p id={`${id}-help`} role={message ? 'alert' : undefined} className={message ? 'dg-own-problem' : undefined}>
        {message ?? 'Only shown to you in this diagram. Nothing in the project changes.'}
      </p>
      <div className="ui-actions">
        <Button type="submit" variant="primary" size="sm" loading={change.isPending}>
          Save
        </Button>
        {own ? (
          <Button size="sm" disabled={change.isPending} onClick={() => change.mutate(null)}>
            Use the project’s name
          </Button>
        ) : null}
        <Button variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
