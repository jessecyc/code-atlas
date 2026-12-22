/**
 * Deletion of projects and versions (BRD section 17): remove ALL derived data and report honestly what was
 * removed and what could not be (data sent to an AI provider, downloaded exports, backups).
 */
import fs from 'node:fs';
import type { DeleteResponse, Project } from '@codeatlas/shared';
import { removeProjectUploads } from '../jobs/uploads.js';
import { upgradeCopies, type RevisionRow } from '../db/index.js';
import type { AppContext } from './types.js';

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function madeAfter(file: string, iso: string): boolean {
  try {
    return fs.statSync(file).mtimeMs >= Date.parse(iso);
  } catch {
    return false;
  }
}

export async function deleteProject(app: AppContext, project: Project): Promise<DeleteResponse> {
  // stop everything that still works on this project first, so nothing writes after deletion
  await app.runner.cancelProject(project.id);
  const { db } = app.repos;
  const pid = project.id;
  const c = (sql: string) => db.count(sql, pid);
  const counts = {
    revisions: c('SELECT COUNT(*) AS n FROM revisions WHERE project_id = ?'),
    files: c('SELECT COUNT(*) AS n FROM files WHERE project_id = ?'),
    analyses: c('SELECT COUNT(*) AS n FROM analyses WHERE project_id = ?'),
    jobs: c('SELECT COUNT(*) AS n FROM jobs WHERE project_id = ?'),
    conversations: c('SELECT COUNT(*) AS n FROM conversations WHERE project_id = ?'),
    answers: c('SELECT COUNT(*) AS n FROM answers WHERE project_id = ?'),
    notes: c('SELECT COUNT(*) AS n FROM notes WHERE project_id = ?'),
    bookmarks: c('SELECT COUNT(*) AS n FROM bookmarks WHERE project_id = ?'),
    feedback: c('SELECT COUNT(*) AS n FROM feedback WHERE project_id = ?'),
    // kept by an earlier CodeAtlas; the ticks of its guided tour were the lessons of a path called 'tour'
    tourTicks: c("SELECT COUNT(*) AS n FROM lesson_progress WHERE project_id = ? AND path_id = 'tour' AND status = 'completed'"),
    olderLessons: c("SELECT COUNT(*) AS n FROM lesson_progress WHERE project_id = ? AND path_id <> 'tour'"),
    mastery: c('SELECT COUNT(*) AS n FROM mastery WHERE project_id = ?'),
    attempts: c('SELECT COUNT(*) AS n FROM attempts WHERE project_id = ?'),
    aliases: c('SELECT COUNT(*) AS n FROM node_aliases WHERE project_id = ?'),
    aiTexts: c('SELECT COUNT(*) AS n FROM ai_content WHERE project_id = ?'),
    generalTopics: db.count('SELECT COUNT(*) AS n FROM mastery WHERE project_id IS NULL'),
  };
  const aiUsageRows = app.repos.system.countUsage(pid);
  for (const version of app.repos.projects.listRevisions(pid)) await app.repos.projects.deleteContent(version.id);
  let events = 0;
  db.tx(() => {
    // explicit deletes (FK cascades would cover most, explicit is clearer and order-safe)
    for (const t of [
      'ai_content',
      'ai_runs',
      'answers',
      'conversations',
      'notes',
      'bookmarks',
      'feedback',
      'node_aliases',
      'lesson_progress',
      'learning_paths',
      'attempts',
      'mastery',
      'jobs',
      'revisions',
    ]) {
      db.run(`DELETE FROM ${t} WHERE project_id = ?`, pid);
    }
    app.repos.system.detachUsage(pid);
    events = app.repos.system.deleteProjectEvents(pid);
    app.repos.projects.deleteRow(pid);
  });
  db.checkpoint();
  app.bundles.invalidate(pid);
  const uploadsRemoved = removeProjectUploads(app.opts.dataDir, pid);

  const removed = [
    `Project "${project.name}" and its settings`,
    `${plural(counts.revisions, 'version')} with ${plural(counts.analyses, 'stored result')}`,
    `${plural(counts.files, 'stored copy of a file', 'stored copies of files')} (passwords were hidden before saving)`,
    `${plural(counts.jobs, 'record')} of when the project was read`,
    `${plural(counts.conversations, 'conversation')} (${plural(counts.answers, 'answer')})`,
    `${plural(events, 'usage record')} on this computer`,
  ];
  if (counts.aiTexts) removed.push(plural(counts.aiTexts, 'text written by AI', 'texts written by AI'));
  if (counts.notes || counts.bookmarks || counts.feedback) {
    removed.push(`${plural(counts.notes, 'note')}, ${plural(counts.bookmarks, 'saved place')} and ${plural(counts.feedback, 'report')}`);
  }
  if (counts.tourTicks) removed.push(`${plural(counts.tourTicks, 'tick')} on the guided tour`);
  if (counts.mastery || counts.attempts) removed.push(`${plural(counts.mastery, 'learned topic')} of this project and ${plural(counts.attempts, 'answered question')}`);
  if (counts.aliases) removed.push(plural(counts.aliases, 'name you chose', 'names you chose'));
  if (counts.olderLessons) removed.push(`Progress in ${plural(counts.olderLessons, 'lesson')} of an earlier CodeAtlas`);
  if (uploadsRemoved) removed.push('Stored copies of uploaded ZIP files and folders');

  const limitations = [
    'What AI cost this month stays counted, without a link to this project, so that the monthly limit stays right.',
    'Files you downloaded from CodeAtlas and copies of its data folder are not removed, because CodeAtlas does not know about them.',
  ];
  if (counts.generalTopics) limitations.push('What you learned about general topics stays in the database, because it does not belong to one project. No page shows it any more.');
  // a copy made before the project was added does not hold it
  const copies = upgradeCopies(app.opts.dataDir).filter((file) => madeAfter(file, project.createdAt));
  if (copies.length) {
    limitations.push(
      `${copies.length === 1 ? 'The copy' : 'The copies'} of the database made before an upgrade still ${copies.length === 1 ? 'holds' : 'hold'} this project as it was then: ${copies.join(', ')}. Delete ${copies.length === 1 ? 'that file' : 'those files'} to remove it there too.`,
    );
  }
  if (aiUsageRows > 0 || project.aiConsent) {
    limitations.unshift(
      'Parts of the code that were sent to the AI provider (Anthropic) cannot be called back. How long they are kept there is up to Anthropic.',
    );
  }
  return { deleted: true, removed, limitations };
}

export async function deleteRevision(app: AppContext, project: Project, revision: RevisionRow): Promise<DeleteResponse> {
  const { db } = app.repos;
  const pid = project.id;
  const files = db.count('SELECT COUNT(*) AS n FROM files WHERE project_id = ? AND revision_id = ?', pid, revision.id);
  const hadAnalysis = app.repos.projects.hasAnalysis(pid, revision.id);
  app.bundles.invalidate(pid, revision.id);
  app.repos.jobs.clearRevision(pid, revision.id);
  await app.repos.projects.deleteRevision(pid, revision.id);
  db.checkpoint();
  return {
    deleted: true,
    removed: [
      `Version ${revision.number} (${revision.label})`,
      hadAnalysis ? 'Its stored result' : 'No result was stored',
      `${plural(files, 'stored copy of a file', 'stored copies of files')}`,
    ],
    limitations: [
      'Your questions about this project and their answers are kept.',
    ],
  };
}
