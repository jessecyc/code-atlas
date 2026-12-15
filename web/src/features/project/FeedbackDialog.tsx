/**
 * Report an inaccuracy / request reanalysis with a source pointer (BRD 13.2, P0).
 */
import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Flag } from 'lucide-react';
import type { Feedback, FeedbackCreate } from '@codeatlas/shared';
import { api, errorMessage, postJson } from '../../lib/api';
import { projectBase, targetLabel } from '../../lib/nav';
import { Button, ErrorState } from '../../components/ui';
import { Dialog } from './Dialog';
import { deriveViewTarget } from './viewTarget';
import { parseSourcePointer } from './format';
import { toast } from './toast';

const KINDS: { id: Feedback['kind']; label: string; hint: string }[] = [
  { id: 'inaccurate', label: 'Something is inaccurate', hint: 'A component, relationship, flow step or explanation does not match the source.' },
  { id: 'missing', label: 'Something is missing', hint: 'A component, entry point, flow or dependency was not found.' },
  { id: 'confusing', label: 'An explanation is confusing', hint: 'Wording, depth or example did not help.' },
  { id: 'reanalyze', label: 'Please reanalyze this', hint: 'The analysis looks outdated or incomplete for this part.' },
  { id: 'other', label: 'Other', hint: 'Anything else about this view.' },
];

export function FeedbackDialog({ open, onClose, projectId }: { open: boolean; onClose: () => void; projectId: string }) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Report an inaccuracy"
      icon={<Flag size={18} />}
      description="Reports are stored locally with this project so you can review them in your Workspace. Nothing is sent anywhere."
    >
      <FeedbackForm projectId={projectId} onDone={onClose} />
    </Dialog>
  );
}

function FeedbackForm({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  const loc = useLocation();
  const qc = useQueryClient();
  const viewTarget = deriveViewTarget(loc.pathname, loc.search, loc.hash);
  const [kind, setKind] = useState<Feedback['kind']>('inaccurate');
  const [message, setMessage] = useState('');
  const [pointer, setPointer] = useState(() => (viewTarget.type === 'code' ? `${viewTarget.path}${viewTarget.startLine ? `:${viewTarget.startLine}${viewTarget.endLine && viewTarget.endLine !== viewTarget.startLine ? `-${viewTarget.endLine}` : ''}` : ''}` : ''));
  const [attach, setAttach] = useState(viewTarget.type !== 'home');
  const parsed = parseSourcePointer(pointer);
  const pointerInvalid = pointer.trim() !== '' && !parsed;

  const send = useMutation({
    mutationFn: (body: FeedbackCreate) => postJson<Feedback>(api.feedback(projectId), body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['project', projectId, 'feedback'] });
      toast('Thanks — your report was saved.', { link: { to: `${projectBase(projectId)}/workspace#feedback`, label: 'View reports' } });
      onDone();
    },
  });

  return (
    <form
      className="col"
      style={{ gap: 'var(--s-3)' }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!message.trim() || pointerInvalid) return;
        send.mutate({ target: attach ? viewTarget : null, kind, message: message.trim(), sourcePointer: parsed ?? undefined });
      }}
    >
      <fieldset className="fieldset">
        <legend>What kind of problem?</legend>
        <div className="col" style={{ gap: 4 }}>
          {KINDS.map((k) => (
            <label key={k.id} className="choice">
              <input type="radio" name="fb-kind" value={k.id} checked={kind === k.id} onChange={() => setKind(k.id)} />
              <span>
                <span className="choice-title">{k.label}</span>
                <span className="xs subtle"> — {k.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="field">
        Details
        <textarea
          className="textarea"
          rows={4}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          required
          maxLength={4000}
          placeholder="What did you expect, and what does the source actually show?"
        />
      </label>
      <label className="field">
        Source pointer (optional)
        <input
          className="input mono"
          value={pointer}
          onChange={(e) => setPointer(e.target.value)}
          placeholder="src/routes/tasks.ts:12-30"
          spellCheck={false}
          aria-invalid={pointerInvalid || undefined}
          aria-describedby="fb-pointer-hint"
        />
        <span id="fb-pointer-hint" className={`xs ${pointerInvalid ? '' : 'subtle'}`} style={pointerInvalid ? { color: 'var(--danger)' } : undefined}>
          {pointerInvalid ? 'Use the form path/to/file.ext or path/to/file.ext:12-30.' : 'A file path, optionally with a line or line range, that shows the correct behaviour.'}
        </span>
      </label>
      {viewTarget.type !== 'home' ? (
        <label className="choice">
          <input type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} />
          <span>
            Attach the current view: <strong>{targetLabel(viewTarget)}</strong>
          </span>
        </label>
      ) : null}
      {send.error ? <ErrorState title="Could not save the report" {...errorMessage(send.error)} /> : null}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <Button onClick={onDone}>Cancel</Button>
        <Button type="submit" variant="primary" loading={send.isPending} disabled={!message.trim() || pointerInvalid}>
          Save report
        </Button>
      </div>
    </form>
  );
}
