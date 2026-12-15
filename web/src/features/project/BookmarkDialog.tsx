/**
 * Bookmark the current view (FR-18): label + exact in-app URL + NavTarget derived from the route
 * (so the server can flag the bookmark stale when the target disappears in a newer revision).
 */
import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Bookmark as BookmarkIcon } from 'lucide-react';
import type { Bookmark, BookmarkCreate } from '@codeatlas/shared';
import { api, errorMessage, postJson } from '../../lib/api';
import { projectBase } from '../../lib/nav';
import { useProjectParams } from '../../lib/hooks';
import { Button, ErrorState } from '../../components/ui';
import { Dialog } from './Dialog';
import { defaultViewLabel, deriveViewTarget, describeViewTarget } from './viewTarget';
import { useTargetNames } from './names';
import { toast } from './toast';

export function BookmarkDialog({ open, onClose, projectId }: { open: boolean; onClose: () => void; projectId: string }) {
  return (
    <Dialog open={open} onClose={onClose} title="Bookmark this view" icon={<BookmarkIcon size={18} />} size="sm">
      <BookmarkForm projectId={projectId} onDone={onClose} />
    </Dialog>
  );
}

function BookmarkForm({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  const loc = useLocation();
  const qc = useQueryClient();
  const { rev } = useProjectParams();
  const url = `${loc.pathname}${loc.search}${loc.hash}`;
  const target = deriveViewTarget(loc.pathname, loc.search, loc.hash);
  // names of the bookmarked part / flow / step resolve as analysis data arrives; the label follows them
  // until the user edits it
  const names = useTargetNames(projectId, rev, target);
  const [edited, setEdited] = useState<string | null>(null);
  const label = edited ?? defaultViewLabel(loc.pathname, loc.search, loc.hash, names);
  const setLabel = (v: string) => setEdited(v);

  const save = useMutation({
    mutationFn: (body: BookmarkCreate) => postJson<Bookmark>(api.bookmarks(projectId), body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['project', projectId, 'bookmarks'] });
      toast('Bookmark saved.', { link: { to: `${projectBase(projectId)}/workspace`, label: 'Open workspace' } });
      onDone();
    },
  });

  return (
    <form
      className="col"
      style={{ gap: 'var(--s-3)' }}
      onSubmit={(e) => {
        e.preventDefault();
        if (label.trim()) save.mutate({ label: label.trim(), target, url });
      }}
    >
      <label className="field">
        Label
        <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={200} required autoFocus />
      </label>
      <div className="kv small">
        <span className="subtle">Points to</span>
        <span>{describeViewTarget(target, url, names)}</span>
        <span className="subtle">View</span>
        <span className="mono xs truncate" title={url}>
          {url}
        </span>
      </div>
      <p className="xs subtle" style={{ margin: 0 }}>
        The bookmark restores this exact view, including the revision when one is pinned. If the target disappears after a refresh, it is marked stale instead of being deleted.
      </p>
      {save.error ? <ErrorState title="Could not save the bookmark" {...errorMessage(save.error)} /> : null}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <Button onClick={onDone}>Cancel</Button>
        <Button type="submit" variant="primary" loading={save.isPending} disabled={!label.trim()}>
          Save bookmark
        </Button>
      </div>
    </form>
  );
}
