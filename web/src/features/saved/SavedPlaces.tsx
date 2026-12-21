/** Places the reader kept. Each one opens exactly what was on the screen then. */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Trash2 } from 'lucide-react';
import type { Bookmark } from '@codeatlas/shared';
import { EmptyState, ErrorState, List, ListSkeleton, Row, Section } from '../../components/ui';
import { api, deleteJson, errorMessage } from '../../lib/api';
import { projectBase } from '../../lib/nav';
import { agoText } from '../../lib/words';
import { useBookmarks } from '../project/hooks';
import type { NameIndex } from '../project/names';
import { describeViewTarget } from '../project/viewTarget';
import { ConfirmButton } from '../settings/ConfirmButton';

export function SavedPlaces({ projectId, names }: { projectId: string; names: NameIndex | null }) {
  const qc = useQueryClient();
  const places = useBookmarks(projectId);
  const remove = useMutation({
    mutationFn: (id: string) => deleteJson(api.bookmark(projectId, id)),
    onSuccess: (_answer, id) => qc.setQueryData<Bookmark[]>(['project', projectId, 'bookmarks'], (old) => old?.filter((b) => b.id !== id)),
  });
  return (
    <Section title="Places">
      {places.isPending ? (
        <ListSkeleton rows={3} label="Loading your places" />
      ) : !places.data ? (
        <ErrorState title="Your places could not be loaded" {...errorMessage(places.error)} onRetry={() => void places.refetch()} />
      ) : places.data.length ? (
        <List label="Saved places">
          {places.data.map((b) => (
            <Row
              key={b.id}
              title={b.label}
              to={b.url}
              note={placeNote(b, describeViewTarget(b.target, b.url, names))}
              end={
                <ConfirmButton icon label={`Delete the place ${b.label}`} question="Delete it?" confirm="Delete" keep="Keep" busy={remove.isPending} onConfirm={() => remove.mutate(b.id)}>
                  <Trash2 size={15} aria-hidden />
                </ConfirmButton>
              }
            />
          ))}
        </List>
      ) : (
        <EmptyState
          title="No place is saved yet"
          action={
            <Link className="btn" to={projectBase(projectId)}>
              Go to the Overview
            </Link>
          }
        >
          When you want to come back to something, press the name of the project at the top and choose “Save this place”. It then waits here.
        </EmptyState>
      )}
      {remove.error ? <ErrorState title="It could not be deleted" {...errorMessage(remove.error)} /> : null}
    </Section>
  );
}

/** What the place is, unless its name says so already; when it was saved; and whether it is still there. */
function placeNote(b: Bookmark, what: string): string {
  const saved = `${b.label === what ? 'Saved' : `${what}. Saved`} ${agoText(b.createdAt)}.`;
  return b.stale ? `${saved} It is not in the newest version anymore; the version from then opens.` : saved;
}
