/** "Save this place" in the project menu: keeps the address of what is on the screen, under a name that can be changed. */
import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Bookmark, BookmarkCreate } from '@codeatlas/shared';
import { Button, ErrorState } from '../../components/ui';
import { api, errorMessage, postJson } from '../../lib/api';
import { useProjectParams } from '../../lib/hooks';
import { projectBase } from '../../lib/nav';
import { Dialog } from './Dialog';
import { useTargetNames } from './names';
import { toast } from './toast';
import { defaultViewLabel, deriveViewTarget } from './viewTarget';

export function BookmarkDialog({ open, onClose, projectId }: { open: boolean; onClose: () => void; projectId: string }) {
  const [typed, setTyped] = useState<string | null>(null);
  const close = () => {
    setTyped(null);
    onClose();
  };
  return (
    <Dialog open={open} onClose={close} dirty={typed !== null} title="Save this place" description="It opens exactly what you see now." size="sm">
      <SaveForm projectId={projectId} typed={typed} onType={setTyped} onDone={close} />
    </Dialog>
  );
}

function SaveForm({ projectId, typed, onType, onDone }: { projectId: string; typed: string | null; onType: (name: string) => void; onDone: () => void }) {
  const { pathname, search, hash } = useLocation();
  const { rev } = useProjectParams();
  const qc = useQueryClient();
  const target = deriveViewTarget(pathname, search, hash);
  // the suggested name follows what is being looked up, until the reader writes another one
  const names = useTargetNames(projectId, rev, target);
  const name = typed ?? defaultViewLabel(pathname, search, hash, names);
  const save = useMutation({
    mutationFn: (place: BookmarkCreate) => postJson<Bookmark>(api.bookmarks(projectId), place),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['project', projectId, 'bookmarks'] });
      toast('The place is saved.', { link: { to: `${projectBase(projectId)}/saved`, label: 'See all saved places' } });
      onDone();
    },
  });
  return (
    <form
      className="col"
      style={{ gap: 'var(--s-4)' }}
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) save.mutate({ label: name.trim(), target, url: `${pathname}${search}${hash}` });
      }}
    >
      <label className="field">
        Name
        <input className="input" value={name} onChange={(e) => onType(e.target.value)} maxLength={200} required autoFocus />
      </label>
      {save.error ? <ErrorState title="The place could not be saved" {...errorMessage(save.error)} /> : null}
      <div className="ui-actions" style={{ justifyContent: 'flex-end' }}>
        <Button onClick={onDone}>Cancel</Button>
        <Button type="submit" variant="primary" loading={save.isPending} disabled={!name.trim()}>
          Save
        </Button>
      </div>
    </form>
  );
}
