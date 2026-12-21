/** What was filled in on "Add a project", what is still missing, and the request it becomes. Pure functions. */
import type { ImportJsonRequest } from '@codeatlas/shared';
import { deriveName } from '../project/format';
import { buildSourceForm, folderSelectionProblem, type FolderSelection } from '../project/folderSelection';
import { checkRef, normalizeSubdir, parseGitHubInput, planGitHubImport, type GitHubImportPlan } from '../project/githubUrl';

export type SourceWay = 'folder' | 'github' | 'zip' | 'path' | 'practice';

export interface ProjectDraft {
  way: SourceWay;
  folder: FolderSelection | null;
  archive: File | null;
  link: string;
  path: string;
  /** null until the reader types one: the project is then named after its folder, file or repository */
  name: string | null;
  /** GitHub: branch, tag or commit */
  version: string;
  /** GitHub and path: only this folder inside it */
  inside: string;
  /** names and patterns of files to leave out, one per line */
  skip: string;
  allowAi: boolean;
}

export const EMPTY_DRAFT: ProjectDraft = { way: 'folder', folder: null, archive: null, link: '', path: '', name: null, version: '', inside: '', skip: '', allowAi: false };

const MAX_NAME = 120;

/** The repository, version and folder a link stands for; null while the link is empty or not usable. */
export function gitHubPlan({ link, version, inside }: Pick<ProjectDraft, 'link' | 'version' | 'inside'>): GitHubImportPlan | null {
  const parsed = parseGitHubInput(link);
  return parsed.ok ? planGitHubImport(parsed.value, checkRef(version) ? '' : version, inside) : null;
}

/** What is wrong with a field that was filled in; null while it is empty or fine. */
export function fieldProblems({ link, version, inside }: Pick<ProjectDraft, 'link' | 'version' | 'inside'>): { link: string | null; version: string | null; inside: string | null } {
  const parsed = parseGitHubInput(link);
  return { link: link.trim() && !parsed.ok ? parsed.error : null, version: checkRef(version), inside: normalizeSubdir(inside).error };
}

/** The one thing to do before the project can be read; null when everything is there. */
export function whatIsMissing(draft: ProjectDraft, maxUploadBytes: number): string | null {
  const problems = fieldProblems(draft);
  switch (draft.way) {
    case 'folder':
      return folderSelectionProblem(draft.folder);
    case 'zip':
      if (!draft.archive) return 'Choose a ZIP file.';
      return draft.archive.size > maxUploadBytes ? 'This ZIP file is larger than the limit. Choose a smaller one, or add the project as a folder.' : null;
    case 'github':
      return draft.link.trim() ? (problems.link ?? problems.version ?? problems.inside) : 'Paste a link.';
    case 'path':
      return draft.path.trim() ? problems.inside : 'Type the path of a folder.';
    case 'practice':
      return 'Choose one of the practice projects.';
  }
}

/** The name the project gets unless another one is typed. */
export function suggestedName(draft: ProjectDraft): string {
  const lastFolder = (path: string) => path.split('/').filter(Boolean).pop() ?? '';
  switch (draft.way) {
    case 'folder':
      return draft.folder?.rootName ?? '';
    case 'zip':
      return draft.archive ? deriveName(draft.archive.name) : '';
    case 'path':
      return [deriveName(draft.path), lastFolder(normalizeSubdir(draft.inside).value ?? '')].filter(Boolean).join(' · ').slice(0, MAX_NAME);
    case 'github': {
      const plan = gitHubPlan(draft);
      if (!plan) return '';
      const repository = lastFolder(plan.repository);
      const folder = plan.folderNote === 'whole' ? '' : lastFolder(plan.folder);
      return (folder && folder !== repository ? `${repository} · ${folder}` : repository).slice(0, MAX_NAME);
    }
    case 'practice':
      return '';
  }
}

/** One name or pattern per line; empty lines and lines that start with # do not count. */
export function skipPatterns(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

export type ImportRequest = { json: ImportJsonRequest } | { form: FormData; bytes: number };

/** The request for a complete draft (whatIsMissing() is null). `aiIsOn` is checked again here: permission without AI means nothing. */
export function importRequest(draft: ProjectDraft, aiIsOn: boolean): ImportRequest {
  const skip = skipPatterns(draft.skip);
  const common = {
    name: (draft.name ?? suggestedName(draft)).trim() || undefined,
    ignorePatterns: skip.length ? skip : undefined,
    aiConsent: aiIsOn && draft.allowAi,
  };
  switch (draft.way) {
    case 'folder':
      return { form: buildSourceForm('folder', { folder: draft.folder, ...common }), bytes: draft.folder?.bytes ?? 0 };
    case 'zip':
      return { form: buildSourceForm('zip', { archive: draft.archive, ...common }), bytes: draft.archive?.size ?? 0 };
    case 'path': {
      const inside = normalizeSubdir(draft.inside).value;
      return { json: { kind: 'local-path', path: draft.path.trim(), ...(inside ? { subdir: inside } : {}), ...common } };
    }
    default: {
      const plan = gitHubPlan(draft);
      if (!plan) throw new Error('Paste a link to a project on GitHub.');
      return { json: { kind: 'github', ...plan.request, ...common } };
    }
  }
}
