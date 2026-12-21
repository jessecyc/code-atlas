/** GET .../ai: what AI has written, what it could write and what it would cost. Reading the state never starts anything. */
import type { AiAccessInfo, AiSection, AiSlotKind, AiStateResponse, Project } from '@codeatlas/shared';
import { publicRun, type AiContentInfo, type AiRunItem, type AiRunRow } from '../db/ai.js';
import type { RevisionScope } from '../routes/helpers.js';
import type { AppContext } from '../services/types.js';
import { contentKey, estimateUsd, slotContext, subjectExists, type SlotContext } from './slots/index.js';
import { findText, type StoredText } from './stored.js';

export interface Subject {
  slot: AiSlotKind;
  subjectId: string;
}

/** stop codes that repeat the answer of AiAccessInfo */
const ACCESS_STATES = new Set<string>(['off', 'no-key', 'key-rejected', 'not-allowed', 'limit-reached', 'provider-problem'] satisfies AiAccessInfo['state'][]);

interface Known {
  app: AppContext;
  project: Project;
  access: AiAccessInfo;
  rows: AiContentInfo[];
  /** newest first */
  runs: AiRunRow[];
}

export function aiState(app: AppContext, scope: RevisionScope, alsoAbout: Subject[] = []): AiStateResponse {
  const { project } = scope;
  const known: Known = { app, project, access: app.settings.access(project), rows: app.repos.ai.listContent(project.id), runs: app.repos.ai.listRuns(project.id) };
  const ctx = slotContext(app, scope);
  const sections = ctx ? subjects(ctx, known, alsoAbout).map((s) => sectionOf(ctx, known, s)) : [unreadProject(known)];
  return { access: known.access, sections, run: visibleRun(ctx, known) };
}

const isOpen = (run: AiRunRow): boolean => run.status === 'queued' || run.status === 'running';
const sameSubject = (a: Subject, b: Subject): boolean => a.slot === b.slot && a.subjectId === b.subjectId;

/** The project always; parts and doors that were written, are being written or failed, if this version still has them. */
function subjects(ctx: SlotContext, { rows, runs }: Known, alsoAbout: Subject[]): Subject[] {
  const asked = runs.flatMap((run) => run.items.filter((i) => isOpen(run) || i.status === 'failed'));
  const all: Subject[] = [{ slot: 'project', subjectId: '' }, ...alsoAbout, ...rows, ...asked];
  return all
    .filter((s, i) => all.findIndex((other) => sameSubject(s, other)) === i)
    .filter((s) => subjectExists(ctx, s.slot, s.subjectId))
    .map(({ slot, subjectId }) => ({ slot, subjectId }));
}

/** What the latest run that had this text on its list says about it. */
function lastAttempt({ runs }: Known, subject: Subject): { item: AiRunItem; open: boolean } | null {
  for (const run of runs) {
    const item = run.items.findLast((i) => sameSubject(i, subject));
    if (item) return { item, open: isOpen(run) && (item.status === 'waiting' || item.status === 'writing') };
  }
  return null;
}

function sectionOf(ctx: SlotContext, known: Known, subject: Subject): AiSection {
  const { slot, subjectId } = subject;
  const text = findText(known.app, ctx, slot, subjectId, known.rows);
  const last = lastAttempt(known, subject);
  // a failure counts only for the code it happened with
  const failed = last?.item.status === 'failed' && last.item.sourceHash === contentKey(ctx, slot, subjectId).sourceHash ? last.item : null;
  return {
    slot,
    subjectId,
    status: last?.open ? 'writing' : statusOf(text, known.access, failed !== null),
    content: text?.content ?? null,
    written: text ? writtenBy(text.info) : null,
    ...(text?.outdatedReason ? { outdatedReason: text.outdatedReason } : {}),
    ...(failed?.error ? { error: failed.error } : {}),
    estimatedUsd: estimateUsd(known.app, ctx, slot, subjectId, known.access.model),
  };
}

function statusOf(text: StoredText | null, access: AiAccessInfo, failed: boolean): AiSection['status'] {
  if (text) return text.current ? 'ready' : 'outdated';
  if (access.state !== 'ready') return 'locked';
  return failed ? 'failed' : 'available';
}

const writtenBy = (info: AiContentInfo): AiSection['written'] => ({ model: info.model, at: info.createdAt, versionNumber: info.revisionNumber });

/** A project read by an older CodeAtlas is read again when it is opened; until then its old text is all there is. */
function unreadProject({ app, project, access, rows }: Known): AiSection<'project'> {
  const info = rows.find((r) => r.slot === 'project');
  const content = info ? app.repos.ai.getContent(project.id, { ...info, slot: 'project' }) : null;
  return {
    slot: 'project',
    subjectId: '',
    status: content ? 'outdated' : access.state === 'ready' ? 'available' : 'locked',
    content,
    written: info && content ? writtenBy(info) : null,
    ...(content ? { outdatedReason: 'analysis-improved' as const } : {}),
    estimatedUsd: null,
  };
}

/** A run that stopped because AI could not be used is worth mentioning only while that is still so. */
function visibleRun(ctx: SlotContext | null, { app, project, access, runs }: Known): AiStateResponse['run'] {
  const run = runs[0];
  if (!run) return null;
  if (run.stop && ACCESS_STATES.has(run.stop.code)) {
    const next = ctx && run.items.find((i) => i.status === 'waiting' && subjectExists(ctx, i.slot, i.subjectId));
    const neededUsd = next ? estimateUsd(app, ctx, next.slot, next.subjectId, access.model) : 0;
    if (app.settings.access(project, neededUsd).state !== run.stop.code) return null;
  }
  return publicRun(run);
}
