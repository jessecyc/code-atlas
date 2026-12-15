/**
 * Personal workspace (FR-18): bookmarks, your notes (always labelled as yours, never mixed with
 * generated facts), conversations, reports, exports and per-project settings (AI consent, ignore rules).
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Bookmark as BookmarkIcon,
  FileDown,
  Flag,
  MessageCircleQuestion,
  NotebookPen,
  Pencil,
  Settings2,
  Trash2,
  TriangleAlert,
  UserRound,
} from 'lucide-react';
import type { Bookmark, NavTarget, Note, NoteCreate, Project } from '@codeatlas/shared';
import { api, deleteJson, errorMessage, patchJson, postJson, putJson } from '../lib/api';
import { targetUrl } from '../lib/nav';
import { useProject, useProjectParams, useSettings } from '../lib/hooks';
import { useUi } from '../state/ui';
import { Markdown } from '../components/Markdown';
import { Button, Callout, ErrorState, LoadingState } from '../components/ui';
import { ExportForm } from '../features/project/ExportDialog';
import { useBookmarks, useConversations, useFeedbackList, useHashScroll, useNotes } from '../features/project/hooks';
import { formatRelative } from '../features/project/format';
import { describeViewTarget } from '../features/project/viewTarget';
import { scopeText, targetText, useNameIndex, type NameIndex } from '../features/project/names';
import { toast } from '../features/project/toast';
import '../features/project/pages.css';

const SECTIONS = [
  { id: 'bookmarks', label: 'Bookmarks' },
  { id: 'notes', label: 'Notes' },
  { id: 'conversations', label: 'Conversations' },
  { id: 'feedback', label: 'Reports' },
  { id: 'export', label: 'Export' },
  { id: 'project-settings', label: 'Project settings' },
];

export function WorkspacePage() {
  const { projectId } = useProjectParams();
  const project = useProject(projectId);
  const p = project.data?.project;
  const activeRevId = project.data?.activeRevision?.id ?? null;
  // human names for bookmarked / noted / asked-about parts (ids are never shown as labels)
  const names = useNameIndex(projectId, activeRevId ? 'active' : null, { lessons: true });
  useHashScroll(Boolean(p));

  return (
    <div className="page ca-page workspace-page">
      <header className="page-head">
        <div className="grow">
          <h1>Workspace</h1>
          <p className="muted page-lede">Your bookmarks, notes, conversations and exports for this project. Stored locally; private to you.</p>
        </div>
      </header>
      <nav className="anchor-nav" aria-label="Workspace sections">
        {SECTIONS.map((s) => (
          <a key={s.id} href={`#${s.id}`}>
            {s.label}
          </a>
        ))}
      </nav>
      <div className="col" style={{ gap: 'var(--s-5)' }}>
        <BookmarksSection projectId={projectId} activeRevId={activeRevId} names={names} />
        <NotesSection projectId={projectId} activeRevId={activeRevId} names={names} />
        <ConversationsSection projectId={projectId} names={names} />
        <FeedbackSection projectId={projectId} names={names} />
        <section id="export" className="card card-pad" aria-labelledby="ws-export">
          <h2 id="ws-export" className="section-title" style={{ marginTop: 0 }}>
            <FileDown size={17} aria-hidden /> Export
          </h2>
          {p ? <ExportForm projectId={projectId} projectName={p.name} /> : <LoadingState />}
        </section>
        {p ? <ProjectSettingsSection project={p} /> : null}
      </div>
    </div>
  );
}

function BookmarksSection({ projectId, activeRevId, names }: { projectId: string; activeRevId: string | null; names: NameIndex | null }) {
  const qc = useQueryClient();
  const q = useBookmarks(projectId);
  const [confirm, setConfirm] = useState<string | null>(null);
  const del = useMutation({
    mutationFn: (id: string) => deleteJson(api.bookmark(projectId, id)),
    onSuccess: (_r, id) => {
      qc.setQueryData<Bookmark[]>(['project', projectId, 'bookmarks'], (old) => old?.filter((b) => b.id !== id));
      setConfirm(null);
      toast('Bookmark deleted.');
    },
  });
  return (
    <section id="bookmarks" className="card card-pad" aria-labelledby="ws-bm">
      <h2 id="ws-bm" className="section-title" style={{ marginTop: 0 }}>
        <BookmarkIcon size={17} aria-hidden /> Bookmarks
      </h2>
      {q.isLoading ? (
        <LoadingState label="Loading bookmarks" />
      ) : q.error ? (
        <ErrorState title="Could not load bookmarks" {...errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : q.data?.length ? (
        <ul className="ws-list">
          {q.data.map((b) => (
            <li key={b.id} className="ws-item">
              <div className="grow" style={{ minWidth: 0 }}>
                <Link to={b.url} className="choice-title">
                  {b.label}
                </Link>
                <div className="xs subtle">
                  {describeViewTarget(b.target, b.url, names)} · saved {formatRelative(b.createdAt)}
                  {activeRevId && b.revisionId !== activeRevId ? ' · made on an older revision' : ''}
                </div>
                {b.stale ? (
                  <div className="xs warn-text">
                    <TriangleAlert size={12} aria-hidden /> Stale: this target no longer exists in the latest revision. The link still opens the original view.
                  </div>
                ) : null}
              </div>
              {confirm === b.id ? (
                <span className="row" style={{ gap: 4 }}>
                  <Button size="sm" variant="danger" loading={del.isPending} onClick={() => del.mutate(b.id)}>
                    Delete
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>
                    Keep
                  </Button>
                </span>
              ) : (
                <span className="row" style={{ gap: 4 }}>
                  <Link to={b.url} className="btn sm">
                    Open
                  </Link>
                  <Button size="sm" variant="ghost" icon aria-label={`Delete bookmark ${b.label}`} onClick={() => setConfirm(b.id)}>
                    <Trash2 size={14} aria-hidden />
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted" style={{ margin: 0 }}>
          No bookmarks yet. Use <strong>Bookmark</strong> in the project header on any view — an architecture node, a flow step, a line of code.
        </p>
      )}
      {del.error ? <ErrorState title="Could not delete" {...errorMessage(del.error)} /> : null}
    </section>
  );
}

function NotesSection({ projectId, activeRevId, names }: { projectId: string; activeRevId: string | null; names: NameIndex | null }) {
  const qc = useQueryClient();
  const notes = useNotes(projectId);
  const bookmarks = useBookmarks(projectId);
  const [body, setBody] = useState('');
  const [anchor, setAnchor] = useState('');
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['project', projectId, 'notes'] });

  const create = useMutation({
    mutationFn: (n: NoteCreate) => postJson<Note>(api.notes(projectId), n),
    onSuccess: () => {
      setBody('');
      setAnchor('');
      invalidate();
      toast('Note saved.');
    },
  });
  const update = useMutation({
    mutationFn: (n: { id: string; body: string; target: NavTarget | null }) => putJson<Note>(api.note(projectId, n.id), { body: n.body, target: n.target }),
    onSuccess: () => {
      setEditing(null);
      invalidate();
    },
  });
  const del = useMutation({
    mutationFn: (id: string) => deleteJson(api.note(projectId, id)),
    onSuccess: () => {
      setConfirm(null);
      invalidate();
    },
  });

  const anchorTarget: NavTarget | null = anchor ? (bookmarks.data?.find((b) => b.id === anchor)?.target ?? null) : null;

  return (
    <section id="notes" className="card card-pad" aria-labelledby="ws-notes">
      <h2 id="ws-notes" className="section-title" style={{ marginTop: 0 }}>
        <NotebookPen size={17} aria-hidden /> Notes
      </h2>
      <form
        className="note-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (body.trim()) create.mutate({ body: body.trim(), target: anchorTarget });
        }}
      >
        <label className="field">
          New note <span className="xs subtle">(Markdown supported; stays private and is labelled as yours)</span>
          <textarea className="textarea" rows={3} value={body} onChange={(e) => setBody(e.target.value)} maxLength={20000} placeholder="What did you learn, or what do you want to remember?" />
        </label>
        <div className="row wrap" style={{ gap: 8 }}>
          <label className="field inline grow">
            <span>Anchor</span>
            <select className="select" value={anchor} onChange={(e) => setAnchor(e.target.value)}>
              <option value="">No anchor (whole project)</option>
              {(bookmarks.data ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  Same place as bookmark: {b.label}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" variant="primary" loading={create.isPending} disabled={!body.trim()}>
            Save note
          </Button>
        </div>
        {create.error ? <ErrorState title="Could not save the note" {...errorMessage(create.error)} /> : null}
      </form>

      {notes.isLoading ? (
        <LoadingState label="Loading notes" />
      ) : notes.error ? (
        <ErrorState title="Could not load notes" {...errorMessage(notes.error)} onRetry={() => void notes.refetch()} />
      ) : notes.data?.length ? (
        <ul className="ws-list">
          {notes.data.map((n) => (
            <li key={n.id} className="note-item">
              <div className="note-head">
                <span className="badge accent">
                  <UserRound size={12} aria-hidden /> Your note
                </span>
                {n.target ? (
                  <Link to={targetUrl(projectId, n.target)} className="xs">
                    {targetText(n.target, names)}
                  </Link>
                ) : (
                  <span className="xs subtle">Whole project</span>
                )}
                {n.stale ? (
                  <span className="badge warn" title="The anchored target no longer exists in the latest revision">
                    <TriangleAlert size={12} aria-hidden /> stale anchor
                  </span>
                ) : null}
                {activeRevId && n.revisionId !== activeRevId ? <span className="xs subtle">written on an older revision</span> : null}
                <span className="grow" />
                <span className="xs subtle">edited {formatRelative(n.updatedAt)}</span>
                {editing?.id !== n.id ? (
                  <>
                    <Button size="sm" variant="ghost" icon aria-label="Edit note" onClick={() => setEditing({ id: n.id, body: n.body })}>
                      <Pencil size={13} aria-hidden />
                    </Button>
                    {confirm === n.id ? (
                      <>
                        <Button size="sm" variant="danger" loading={del.isPending} onClick={() => del.mutate(n.id)}>
                          Delete
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>
                          Keep
                        </Button>
                      </>
                    ) : (
                      <Button size="sm" variant="ghost" icon aria-label="Delete note" onClick={() => setConfirm(n.id)}>
                        <Trash2 size={13} aria-hidden />
                      </Button>
                    )}
                  </>
                ) : null}
              </div>
              {editing?.id === n.id ? (
                <form
                  className="col"
                  style={{ gap: 6 }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (editing.body.trim()) update.mutate({ id: n.id, body: editing.body.trim(), target: n.target });
                  }}
                >
                  <label className="sr-only" htmlFor={`note-edit-${n.id}`}>
                    Edit note
                  </label>
                  <textarea id={`note-edit-${n.id}`} className="textarea" rows={4} value={editing.body} onChange={(e) => setEditing({ id: n.id, body: e.target.value })} autoFocus />
                  <div className="row" style={{ gap: 6 }}>
                    <Button size="sm" type="submit" variant="primary" loading={update.isPending}>
                      Save
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                      Cancel
                    </Button>
                  </div>
                  {update.error ? <ErrorState title="Could not save" {...errorMessage(update.error)} /> : null}
                </form>
              ) : (
                <div className="note-body">
                  <Markdown>{n.body}</Markdown>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted" style={{ margin: 0 }}>
          No notes yet.
        </p>
      )}
      {del.error ? <ErrorState title="Could not delete the note" {...errorMessage(del.error)} /> : null}
    </section>
  );
}

function ConversationsSection({ projectId, names }: { projectId: string; names: NameIndex | null }) {
  const q = useConversations(projectId);
  const setAskScope = useUi((s) => s.setAskScope);
  const setAskOpen = useUi((s) => s.setAskOpen);
  return (
    <section id="conversations" className="card card-pad" aria-labelledby="ws-conv">
      <h2 id="ws-conv" className="section-title" style={{ marginTop: 0 }}>
        <MessageCircleQuestion size={17} aria-hidden /> Conversations
      </h2>
      {q.isLoading ? (
        <LoadingState label="Loading conversations" />
      ) : q.error ? (
        <ErrorState title="Could not load conversations" {...errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : q.data?.length ? (
        <ul className="ws-list">
          {q.data.map((c) => (
            <li key={c.id} className="ws-item">
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="choice-title truncate">{c.title || 'Untitled conversation'}</div>
                <div className="xs subtle">
                  {scopeText(c.scope, names)} · {c.messageCount} {c.messageCount === 1 ? 'answer' : 'answers'} · {formatRelative(c.updatedAt)}
                </div>
                {c.stale ? (
                  <div className="xs warn-text">
                    <TriangleAlert size={12} aria-hidden /> Answers refer to an older revision; evidence may have changed.
                  </div>
                ) : null}
              </div>
              <Button
                size="sm"
                onClick={() => {
                  setAskScope(c.scope, scopeText(c.scope, names));
                  setAskOpen(true);
                }}
              >
                Ask again about this
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted" style={{ margin: 0 }}>
          No conversations yet. Use <strong>Ask</strong> in the header to question the current selection.
        </p>
      )}
    </section>
  );
}

function FeedbackSection({ projectId, names }: { projectId: string; names: NameIndex | null }) {
  const q = useFeedbackList(projectId);
  return (
    <section id="feedback" className="card card-pad" aria-labelledby="ws-fb">
      <h2 id="ws-fb" className="section-title" style={{ marginTop: 0 }}>
        <Flag size={17} aria-hidden /> Reports
      </h2>
      {q.isLoading ? (
        <LoadingState label="Loading reports" />
      ) : q.error ? (
        <ErrorState title="Could not load reports" {...errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : q.data?.length ? (
        <ul className="ws-list">
          {q.data.map((f) => (
            <li key={f.id} className="ws-item">
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="row wrap" style={{ gap: 6 }}>
                  <span className="badge">{f.kind}</span>
                  <span className={`badge ${f.status === 'resolved' ? 'ok' : f.status === 'reviewed' ? 'info' : ''}`}>{f.status}</span>
                  <span className="xs subtle">{formatRelative(f.createdAt)}</span>
                </div>
                <div className="small" style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>
                  {f.message}
                </div>
                <div className="xs subtle row wrap" style={{ gap: 8 }}>
                  {f.target ? <Link to={targetUrl(projectId, f.target)}>{targetText(f.target, names)}</Link> : null}
                  {f.sourcePointer ? (
                    <Link className="mono" to={targetUrl(projectId, { type: 'code', path: f.sourcePointer.path, startLine: f.sourcePointer.startLine, endLine: f.sourcePointer.endLine })}>
                      {f.sourcePointer.path}
                      {f.sourcePointer.startLine ? `:${f.sourcePointer.startLine}` : ''}
                      {f.sourcePointer.endLine && f.sourcePointer.endLine !== f.sourcePointer.startLine ? `-${f.sourcePointer.endLine}` : ''}
                    </Link>
                  ) : null}
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted" style={{ margin: 0 }}>
          No reports. Use <strong>Report</strong> in the header when something looks wrong — include a source pointer if you can.
        </p>
      )}
    </section>
  );
}

function ProjectSettingsSection({ project }: { project: Project }) {
  const qc = useQueryClient();
  const settings = useSettings();
  const [ignore, setIgnore] = useState(project.ignorePatterns.join('\n'));
  const aiAvailable = Boolean(settings.data?.ai.enabled && settings.data.ai.credentialConfigured && settings.data.ai.disclosureAccepted);
  const patch = useMutation({
    mutationFn: (body: { aiConsent?: boolean; ignorePatterns?: string[] }) => patchJson<Project>(api.project(project.id), body),
    onSuccess: (_r, body) => {
      void qc.invalidateQueries({ queryKey: ['project', project.id] });
      void qc.invalidateQueries({ queryKey: ['projects'] });
      toast(body.ignorePatterns ? 'Ignore patterns saved. They apply on the next refresh.' : body.aiConsent ? 'AI explanations allowed for this project.' : 'AI explanations turned off for this project.');
    },
  });
  const patterns = ignore
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  const dirty = patterns.join('\n') !== project.ignorePatterns.join('\n');
  return (
    <section id="project-settings" className="card card-pad" aria-labelledby="ws-ps">
      <h2 id="ws-ps" className="section-title" style={{ marginTop: 0 }}>
        <Settings2 size={17} aria-hidden /> Project settings
      </h2>
      <div className="col" style={{ gap: 'var(--s-4)' }}>
        <div>
          <label className="switch">
            <input
              type="checkbox"
              checked={project.aiConsent}
              disabled={patch.isPending || (!project.aiConsent && !aiAvailable)}
              onChange={(e) => patch.mutate({ aiConsent: e.target.checked })}
            />
            Allow AI explanations for this project
          </label>
          <p className="xs muted" style={{ margin: '4px 0 0' }}>
            When allowed, explanations and answers you request may send the relevant redacted snippets and analysis facts to the configured provider (Anthropic).
            Refreshing the project also sends short excerpts, to write summaries; to turn that off, set “Max AI calls per analysis” to 0 in Settings → AI provider.
            Answers you write in Learn exercises may be sent for feedback. Excluded files are never sent. Turning this off stops future calls; data already sent is governed by the provider’s retention policy.
          </p>
          {!aiAvailable && !project.aiConsent ? (
            <p className="xs subtle" style={{ margin: '4px 0 0' }}>
              AI is not enabled. Set it up in <Link to="/settings?tab=ai">Settings → AI provider</Link>.
            </p>
          ) : null}
        </div>
        <label className="field">
          Ignore patterns (.gitignore syntax, one per line)
          <textarea className="textarea mono" rows={5} value={ignore} onChange={(e) => setIgnore(e.target.value)} spellCheck={false} />
          <span className="xs subtle">Changes take effect the next time you refresh the project. Safe defaults (dependencies, build output, secrets) always apply.</span>
        </label>
        <div>
          <Button disabled={!dirty} loading={patch.isPending && patch.variables?.ignorePatterns !== undefined} onClick={() => patch.mutate({ ignorePatterns: patterns })}>
            Save ignore patterns
          </Button>
        </div>
        {patch.error ? <ErrorState title="Could not save" {...errorMessage(patch.error)} /> : null}
        <Callout>
          To delete this project and all its local data, use the project menu in the <Link to="/">project library</Link>.{' '}
          <Link to="/help#privacy">How deletion works</Link>
        </Callout>
      </div>
    </section>
  );
}
