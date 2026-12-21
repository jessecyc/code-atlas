/** Persistence entry point: open the database and group repositories. */
import { AiRepo } from './ai.js';
import type { Db } from './database.js';
import { JobRepo } from './jobs.js';
import { LearningRepo } from './learning.js';
import { ProjectRepo } from './projects.js';
import { WORKSPACE_ID } from './schema.js';
import { SystemRepo } from './system.js';
import { WorkspaceRepo } from './workspace.js';

export { Db, migrate, openDatabase, upgradeCopies } from './database.js';
export { WORKSPACE_ID, MIGRATIONS } from './schema.js';
export { ProjectRepo, publicRevision, type AsideFile, type RevisionRow } from './projects.js';
export { JobRepo, publicJob, ACTIVE_STATUSES, TERMINAL_STATUSES, type JobParams, type JobRow } from './jobs.js';
export { LearningRepo, defaultProfile, masteryProjectId } from './learning.js';
export { WorkspaceRepo, type ConversationRow } from './workspace.js';
export { AiRepo, publicRun, type AiContentInfo, type AiContentKey, type AiRunItem, type AiRunRow } from './ai.js';
export { SystemRepo, type TelemetryEvent, type UsageRow } from './system.js';
export { newId, nowIso } from './util.js';

export interface Repos {
  db: Db;
  workspaceId: string;
  projects: ProjectRepo;
  jobs: JobRepo;
  learning: LearningRepo;
  workspace: WorkspaceRepo;
  system: SystemRepo;
  ai: AiRepo;
}

export function createRepos(db: Db, workspaceId: string = WORKSPACE_ID): Repos {
  return {
    db,
    workspaceId,
    projects: new ProjectRepo(db, workspaceId),
    jobs: new JobRepo(db, workspaceId),
    learning: new LearningRepo(db, workspaceId),
    workspace: new WorkspaceRepo(db, workspaceId),
    system: new SystemRepo(db, workspaceId),
    ai: new AiRepo(db),
  };
}
