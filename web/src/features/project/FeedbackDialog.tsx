/** "Note a mistake" in the project menu: a note to oneself that something on this page is wrong. Nobody is told. */
import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Feedback, FeedbackCreate, NavTarget } from '@codeatlas/shared';
import { Button, ErrorState } from '../../components/ui';
import { api, errorMessage, postJson } from '../../lib/api';
import { useProjectParams } from '../../lib/hooks';
import { projectBase } from '../../lib/nav';
import { MISTAKE_KINDS } from '../saved/Mistakes';
import { Dialog } from './Dialog';
import { useTargetNames } from './names';
import { toast } from './toast';
import { defaultViewLabel, deriveViewTarget } from './viewTarget';

export function FeedbackDialog({ open, onClose, projectId }: { open: boolean; onClose: () => void; projectId: string }) {
  const [message, setMessage] = useState('');
  const close = () => {
    setMessage('');
    onClose();
  };
  return (
    <Dialog open={open} onClose={close} dirty={message.trim() !== ''} title="Note a mistake" description="A note for yourself. It stays on this computer and is sent to nobody.">
      <MistakeForm projectId={projectId} message={message} onType={setMessage} onDone={close} />
    </Dialog>
  );
}

/** the lines on the screen, when it is a file */
function linesOf(target: NavTarget): FeedbackCreate['sourcePointer'] {
  return target.type === 'code' ? { path: target.path, startLine: target.startLine, endLine: target.endLine } : undefined;
}

function MistakeForm({ projectId, message, onType, onDone }: { projectId: string; message: string; onType: (text: string) => void; onDone: () => void }) {
  const { pathname, search, hash } = useLocation();
  const qc = useQueryClient();
  const { rev } = useProjectParams();
  const target = deriveViewTarget(pathname, search, hash);
  const place = defaultViewLabel(pathname, search, hash, useTargetNames(projectId, rev, target));
  const [kind, setKind] = useState<Feedback['kind']>('inaccurate');
  const save = useMutation({
    mutationFn: (mistake: FeedbackCreate) => postJson<Feedback>(api.feedback(projectId), mistake),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['project', projectId, 'feedback'] });
      toast('The mistake is noted.', { link: { to: `${projectBase(projectId)}/saved`, label: 'See your notes' } });
      onDone();
    },
  });
  return (
    <form
      className="col"
      style={{ gap: 'var(--s-4)' }}
      onSubmit={(e) => {
        e.preventDefault();
        if (message.trim()) save.mutate({ target, kind, message: message.trim(), sourcePointer: linesOf(target) });
      }}
    >
      <div className="small">
        About <strong>{place}</strong>
      </div>
      <fieldset className="fieldset">
        <legend>What kind of mistake?</legend>
        <div className="col" style={{ gap: 'var(--s-2)' }}>
          {MISTAKE_KINDS.map((k) => (
            <label key={k.id} className="choice">
              <input type="radio" name="mistake-kind" checked={kind === k.id} onChange={() => setKind(k.id)} />
              <span>{k.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="field">
        What is wrong, and what would be right?
        <textarea className="textarea" rows={4} value={message} onChange={(e) => onType(e.target.value)} required maxLength={4000} />
      </label>
      {save.error ? <ErrorState title="The note could not be saved" {...errorMessage(save.error)} /> : null}
      <div className="ui-actions" style={{ justifyContent: 'flex-end' }}>
        <Button onClick={onDone}>Cancel</Button>
        <Button type="submit" variant="primary" loading={save.isPending} disabled={!message.trim()}>
          Save
        </Button>
      </div>
    </form>
  );
}
