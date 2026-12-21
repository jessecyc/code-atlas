/** The reader's own notes, about the whole project or about one of the saved places. */
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pencil, Trash2 } from 'lucide-react';
import type { Bookmark, NavTarget, Note, NoteCreate } from '@codeatlas/shared';
import { Button, ErrorState, ListSkeleton, Section } from '../../components/ui';
import { Markdown } from '../../components/Markdown';
import { api, deleteJson, errorMessage, postJson, putJson } from '../../lib/api';
import { targetUrl } from '../../lib/nav';
import { agoText } from '../../lib/words';
import { useBookmarks, useNotes } from '../project/hooks';
import { targetText, type NameIndex } from '../project/names';
import { ConfirmButton } from '../settings/ConfirmButton';

const MAX_LENGTH = 20_000;

export function Notes({ projectId, names }: { projectId: string; names: NameIndex | null }) {
  const qc = useQueryClient();
  const notes = useNotes(projectId);
  const places = useBookmarks(projectId);
  const refresh = () => qc.invalidateQueries({ queryKey: ['project', projectId, 'notes'] });
  const add = useMutation({ mutationFn: (note: NoteCreate) => postJson<Note>(api.notes(projectId), note), onSuccess: refresh });

  return (
    <Section title="Notes">
      <NewNote key={add.data?.id} places={places.data ?? []} busy={add.isPending} onSave={(note) => add.mutate(note)} />
      {add.error ? <ErrorState title="The note could not be saved" {...errorMessage(add.error)} /> : null}
      {notes.isPending ? (
        <ListSkeleton rows={2} label="Loading your notes" />
      ) : !notes.data ? (
        <ErrorState title="Your notes could not be loaded" {...errorMessage(notes.error)} onRetry={() => void notes.refetch()} />
      ) : notes.data.length ? (
        <ul className="ui-list notes">
          {notes.data.map((n) => (
            <NoteRow key={n.id} projectId={projectId} note={n} names={names} onChanged={refresh} />
          ))}
        </ul>
      ) : null}
    </Section>
  );
}

function NewNote({ places, busy, onSave }: { places: Bookmark[]; busy: boolean; onSave: (note: NoteCreate) => void }) {
  const [about, setAbout] = useState('');
  return (
    <NoteForm label="Write a note" saveLabel="Save the note" busy={busy} onSave={(body) => onSave({ body, target: places.find((p) => p.id === about)?.target ?? null })}>
      {places.length ? (
        <label className="note-about">
          About
          <select className="select" value={about} onChange={(e) => setAbout(e.target.value)}>
            <option value="">the whole project</option>
            {places.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </NoteForm>
  );
}

interface NoteFormProps {
  label: string;
  saveLabel: string;
  text?: string;
  busy: boolean;
  onSave: (body: string) => void;
  onCancel?: () => void;
  children?: ReactNode;
}

function NoteForm({ label, saveLabel, text = '', busy, onSave, onCancel, children }: NoteFormProps) {
  const [body, setBody] = useState(text);
  return (
    <form
      className="note-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (body.trim()) onSave(body.trim());
      }}
    >
      <textarea className="textarea" rows={3} value={body} onChange={(e) => setBody(e.target.value)} maxLength={MAX_LENGTH} aria-label={label} placeholder="What do you want to remember?" autoFocus={Boolean(onCancel)} />
      <div className="note-form-end">
        {children}
        {onCancel ? <Button onClick={onCancel}>Cancel</Button> : null}
        <Button type="submit" variant={onCancel ? 'primary' : 'default'} loading={busy} disabled={!body.trim() || body.trim() === text}>
          {saveLabel}
        </Button>
      </div>
    </form>
  );
}

function NoteRow({ projectId, note, names, onChanged }: { projectId: string; note: Note; names: NameIndex | null; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const change = useMutation({
    mutationFn: (body: string) => putJson<Note>(api.note(projectId, note.id), { body, target: note.target }),
    onSuccess: () => {
      setEditing(false);
      onChanged();
    },
  });
  const remove = useMutation({ mutationFn: () => deleteJson(api.note(projectId, note.id)), onSuccess: onChanged });
  const error = change.error ?? remove.error;
  return (
    <li className="note">
      {editing ? (
        <NoteForm label="Change the note" saveLabel="Save" text={note.body} busy={change.isPending} onSave={(body) => change.mutate(body)} onCancel={() => setEditing(false)} />
      ) : (
        <>
          <div className="note-text">
            <Markdown>{note.body}</Markdown>
            <p>
              {note.target ? <AboutPlace projectId={projectId} target={note.target} gone={Boolean(note.stale)} names={names} /> : null}
              Written {agoText(note.updatedAt)}
            </p>
          </div>
          <div className="note-actions">
            <Button variant="ghost" size="sm" icon aria-label="Change this note" onClick={() => setEditing(true)}>
              <Pencil size={14} aria-hidden />
            </Button>
            <ConfirmButton icon label="Delete this note" question="Delete it?" confirm="Delete" keep="Keep" busy={remove.isPending} onConfirm={() => remove.mutate()}>
              <Trash2 size={15} aria-hidden />
            </ConfirmButton>
          </div>
        </>
      )}
      {error ? <ErrorState title="It did not work" {...errorMessage(error)} /> : null}
    </li>
  );
}

function AboutPlace({ projectId, target, gone, names }: { projectId: string; target: NavTarget; gone: boolean; names: NameIndex | null }) {
  const name = targetText(target, names);
  return <>{gone ? `About ${name}, which is not in the newest version. ` : <>About <Link to={targetUrl(projectId, target)}>{name}</Link>. </>}</>;
}
