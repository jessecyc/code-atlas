/**
 * The JSON refresh request (RefreshRequest) of a GitHub or local-folder project, built from the Refresh
 * dialog's fields. No React here so it can be unit-tested.
 *  - github: a new version (branch, tag or commit), or "follow the repository's default branch"
 *    (useDefaultBranch: the stored version is dropped and the server resolves the current default branch);
 *  - github / local-path: the sub-folder, sent only when it changed; an empty field sends null, which clears it
 *    (the whole repository / folder is analyzed again).
 */
import type { AnalysisJob, ProjectSource, RefreshRequest, Revision } from '@codeatlas/shared';
import { checkRef, normalizeSubdir } from './githubUrl';

export interface RefreshFields {
  ref: string;
  useDefaultBranch: boolean;
  subdir: string;
  /** the project's current sub-folder ("" = whole source) */
  storedSubdir: string;
}

export function buildRefreshBody(kind: ProjectSource['kind'], input: RefreshFields): { body: RefreshRequest; error: string | null } {
  const body: RefreshRequest = {};
  if (kind === 'github') {
    if (input.useDefaultBranch) body.useDefaultBranch = true;
    else {
      const ref = input.ref.trim();
      const refError = checkRef(ref);
      if (refError) return { body, error: refError };
      if (ref) body.ref = ref;
    }
  }
  if (kind === 'github' || kind === 'local-path') {
    const sub = normalizeSubdir(input.subdir);
    if (sub.error !== null) return { body, error: sub.error };
    const stored = normalizeSubdir(input.storedSubdir).value ?? input.storedSubdir;
    if (sub.value !== stored) body.subdir = sub.value ? sub.value : null;
  }
  return { body, error: null };
}

/** What a finished reading means for the reader: compared with the version that was on screen when it began. */
export function readingOutcome(job: Pick<AnalysisJob, 'revisionId' | 'issues'>, before: Pick<Revision, 'id'> | null): 'new-version' | 'nothing-changed' | 'updated' {
  if (job.issues.some((i) => i.code === 'source-unchanged')) return 'nothing-changed';
  return job.revisionId && job.revisionId !== before?.id ? 'new-version' : 'updated';
}
