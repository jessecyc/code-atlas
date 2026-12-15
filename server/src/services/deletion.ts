/**
 * Project and revision deletion (BRD section 17): remove ALL derived data and report honestly what was
 * removed and what could not be (data sent to an AI provider, downloaded exports, backups).
 */
import type { DeleteResponse, Project } from '@codeatlas/shared';
import { removeProjectUploads } from '../jobs/uploads.js';
import type { RevisionRow } from '../db/index.js';
import type { AppContext } from './types.js';

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export async function deleteProject(app: AppContext, project: Project): Promise<DeleteResponse> {
  // stop queued/running analysis for this project first so nothing writes after deletion
  await app.runner.cancelProject(project.id);
  const { db } = app.repos;
  const pid = project.id;
  const c = (sql: string) => db.count(sql, pid);
  const counts = {
    revisions: c('SELECT COUNT(*) AS n FROM revisions WHERE project_id = ?'),
    files: c('SELECT COUNT(*) AS n FROM files WHERE project_id = ?'),
    analyses: c('SELECT COUNT(*) AS n FROM analyses WHERE project_id = ?'),
    jobs: c('SELECT COUNT(*) AS n FROM jobs WHERE project_id = ?'),
    cache: c('SELECT COUNT(*) AS n FROM explanation_cache WHERE project_id = ?'),
    conversations: c('SELECT COUNT(*) AS n FROM conversations WHERE project_id = ?'),
    answers: c('SELECT COUNT(*) AS n FROM answers WHERE project_id = ?'),
    notes: c('SELECT COUNT(*) AS n FROM notes WHERE project_id = ?'),
    bookmarks: c('SELECT COUNT(*) AS n FROM bookmarks WHERE project_id = ?'),
    feedback: c('SELECT COUNT(*) AS n FROM feedback WHERE project_id = ?'),
    paths: c('SELECT COUNT(*) AS n FROM learning_paths WHERE project_id = ?'),
    lessonProgress: c('SELECT COUNT(*) AS n FROM lesson_progress WHERE project_id = ?'),
    mastery: c('SELECT COUNT(*) AS n FROM mastery WHERE project_id = ?'),
    attempts: c('SELECT COUNT(*) AS n FROM attempts WHERE project_id = ?'),
    dismissed: c('SELECT COUNT(*) AS n FROM dismissed_recommendations WHERE project_id = ?'),
    aliases: c('SELECT COUNT(*) AS n FROM node_aliases WHERE project_id = ?'),
  };
  const aiUsageRows = app.repos.system.countUsage(pid);
  let events = 0;
  db.tx(() => {
    // explicit deletes (FK cascades would cover most, explicit is clearer and order-safe)
    for (const t of [
      'explanation_cache',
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
      'dismissed_recommendations',
      'files',
      'analyses',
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
    `${plural(counts.revisions, 'revision')} with ${plural(counts.analyses, 'analysis result')}`,
    `${plural(counts.files, 'stored (redacted) source file copy', 'stored (redacted) source file copies')}`,
    `${plural(counts.jobs, 'analysis job')} and their logs`,
    `${plural(counts.cache, 'cached explanation')}`,
    `${plural(counts.conversations, 'conversation')} (${plural(counts.answers, 'answer')})`,
    `${plural(counts.notes, 'note')}, ${plural(counts.bookmarks, 'bookmark')} and ${plural(counts.feedback, 'feedback item')}`,
    `${plural(counts.paths, 'learning path')} and ${plural(counts.lessonProgress, 'lesson progress record')}`,
    `${plural(counts.mastery, 'project-specific mastery record')} and ${plural(counts.attempts, 'check attempt')}`,
    `${plural(events, 'telemetry event')}`,
  ];
  if (counts.aliases) removed.push(plural(counts.aliases, 'user alias', 'user aliases'));
  if (counts.dismissed) removed.push(plural(counts.dismissed, 'dismissed recommendation'));
  if (uploadsRemoved) removed.push('Stored copies of uploaded ZIP archives / folders');

  const limitations = [
    'General concept progress (not specific to this project) stays in your learner profile; reset it from Learn or Settings if you want it gone.',
    'AI usage totals for this month are kept without a link to this project so the monthly spend cap stays accurate.',
    'Exports you downloaded and any backups or copies of the data directory are not tracked by CodeAtlas and were not removed.',
  ];
  if (aiUsageRows > 0 || project.aiConsent) {
    limitations.unshift(
      'Source excerpts or analysis facts previously sent to the AI provider (Anthropic) cannot be recalled by CodeAtlas; the provider’s retention policy applies.',
    );
  }
  return { deleted: true, removed, limitations };
}

export function deleteRevision(app: AppContext, project: Project, revision: RevisionRow): DeleteResponse {
  const { db } = app.repos;
  const pid = project.id;
  const files = db.count('SELECT COUNT(*) AS n FROM files WHERE project_id = ? AND revision_id = ?', pid, revision.id);
  const cache = db.count('SELECT COUNT(*) AS n FROM explanation_cache WHERE project_id = ? AND revision_id = ?', pid, revision.id);
  const hadAnalysis = app.repos.projects.hasAnalysis(pid, revision.id);
  db.tx(() => {
    db.run('DELETE FROM explanation_cache WHERE project_id = ? AND revision_id = ?', pid, revision.id);
    db.run('DELETE FROM files WHERE project_id = ? AND revision_id = ?', pid, revision.id);
    db.run('DELETE FROM analyses WHERE project_id = ? AND revision_id = ?', pid, revision.id);
    app.repos.jobs.clearRevision(pid, revision.id);
    app.repos.projects.deleteRevisionRow(pid, revision.id);
  });
  db.checkpoint();
  app.bundles.invalidate(pid, revision.id);
  return {
    deleted: true,
    removed: [
      `Revision ${revision.number} (${revision.label})`,
      hadAnalysis ? 'Its analysis result' : 'No analysis result was stored',
      `${plural(files, 'stored (redacted) source file copy', 'stored (redacted) source file copies')}`,
      `${plural(cache, 'cached explanation')}`,
    ],
    limitations: [
      'Notes, bookmarks, aliases, conversations and learning paths created while this revision was active are kept; they are shown as stale where their targets no longer exist.',
      'Diffs against this revision are no longer available.',
    ],
  };
}
