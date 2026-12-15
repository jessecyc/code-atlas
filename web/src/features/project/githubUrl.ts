/**
 * Client-side preview of what a GitHub link will import: owner/repo, branch/tag/commit and
 * sub-folder. Pure functions (no React) so they can be unit-tested.
 *
 * The server is authoritative. It re-validates everything, and for /tree/<ref>/<folder> and
 * /blob/<ref>/<file> links it works out where a branch name that contains "/" (feature/login)
 * ends and the folder begins. The preview therefore marks such splits as "assumed".
 */

export type GitHubLinkKind = 'repo' | 'tree' | 'blob' | 'commit' | 'release' | 'page';

export interface GitHubPreview {
  owner: string;
  repo: string;
  /** normalized https://github.com/<owner>/<repo> */
  repoUrl: string;
  /** URL to send to the server: the repository URL, or .../tree/<rest> and .../blob/<rest> links (server splits ref / folder) */
  requestUrl: string;
  kind: GitHubLinkKind;
  /** the ref the link points at (first segment after tree/blob; the SHA of a commit link; the tag of a release link) */
  ref: string | null;
  /** a ref that is not part of requestUrl and must be sent as `ref` unless the user typed one (commit, release, commits pages) */
  impliedRef: string | null;
  /** folder the link points at, assuming a single-segment ref: the path of a /tree/ link, the file's folder of a /blob/ link; null = the whole repository */
  subdir: string | null;
  /** blob links: the linked file, assuming a single-segment ref */
  file: string | null;
  /** tree / blob links: the decoded text after /tree/ or /blob/ ("<ref>/<path>") */
  refPath: string | null;
  /** the ref might contain "/" so the split between ref and path is a guess - the server decides */
  ambiguous: boolean;
  /** the GitHub page the link pointed at when it was not code (issues, pulls, ...) */
  page: string | null;
}

export type GitHubParseResult = { ok: true; value: GitHubPreview } | { ok: false; error: string };

const MAX_INPUT = 2048;
const OWNER_RE = /^[A-Za-z0-9_.-]{1,39}$/;
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const SHA_RE = /^[0-9a-f]{7,64}$/i;
const FULL_SHA_RE = /^[0-9a-f]{40}([0-9a-f]{24})?$/i;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

/** Top-level github.com paths that are site pages, not user or organization names. */
const RESERVED_OWNERS = new Set([
  'about',
  'account',
  'apps',
  'codespaces',
  'collections',
  'contact',
  'customer-stories',
  'dashboard',
  'enterprise',
  'events',
  'explore',
  'features',
  'issues',
  'join',
  'login',
  'logout',
  'marketplace',
  'new',
  'notifications',
  'organizations',
  'orgs',
  'pricing',
  'pulls',
  'readme',
  'search',
  'security',
  'sessions',
  'settings',
  'signup',
  'site',
  'sponsors',
  'stars',
  'topics',
  'trending',
]);

const PAGE_LABELS: Record<string, string> = {
  issues: 'issues',
  pull: 'a pull request',
  pulls: 'pull requests',
  actions: 'Actions',
  wiki: 'the wiki',
  discussions: 'discussions',
  projects: 'projects',
  security: 'security',
  pulse: 'insights',
  graphs: 'insights',
  network: 'insights',
  settings: 'settings',
  branches: 'branches',
  tags: 'tags',
  releases: 'releases',
  compare: 'a comparison',
  stargazers: 'stargazers',
  forks: 'forks',
  watchers: 'watchers',
  labels: 'labels',
  milestones: 'milestones',
  deployments: 'deployments',
  packages: 'packages',
  activity: 'activity',
  commits: 'the commit history',
};

const fail = (error: string): GitHubParseResult => ({ ok: false, error });

/**
 * Validate a branch, tag or commit name with the same conservative rules as the server.
 * Returns an error message, or null when the ref is acceptable (or empty).
 */
export function checkRef(ref: string): string | null {
  const r = ref.trim();
  if (!r) return null;
  if (r.length > 255) return 'That branch, tag or commit name is too long.';
  if (/\s/.test(r)) return 'Branch, tag and commit names cannot contain spaces.';
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._/+-]*$/.test(r) ||
    r.includes('..') ||
    r.includes('//') ||
    r.endsWith('/') ||
    r.endsWith('.') ||
    r.endsWith('.lock') ||
    r.split('/').some((seg) => seg.startsWith('.'))
  ) {
    return 'That is not a valid branch, tag or commit name (letters, digits, “.”, “_”, “-”, “+” and “/” only).';
  }
  return null;
}

/**
 * Normalize an optional sub-folder ("packages/api", "./src/", "src\\server") to a POSIX path relative
 * to the repository root. Returns the normalized value ('' = whole repository) or an error.
 */
export function normalizeSubdir(input: string): { value: string; error: null } | { value: null; error: string } {
  const raw = input.trim();
  if (!raw) return { value: '', error: null };
  if (raw.length > 400) return { value: null, error: 'That folder path is too long.' };
  if (CONTROL_RE.test(raw)) return { value: null, error: 'The folder path contains control characters.' };
  if (/^[A-Za-z]:/.test(raw) || raw.startsWith('\\\\')) {
    return { value: null, error: 'Enter a folder inside the repository (for example packages/api), not a path on this computer.' };
  }
  const segs = raw
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => s !== '' && s !== '.');
  if (segs.some((s) => s === '..')) return { value: null, error: 'The folder path cannot go up (“..”).' };
  if (segs.some((s) => s.trim() !== s)) return { value: null, error: 'Folder names cannot start or end with spaces.' };
  return { value: segs.join('/'), error: null };
}

function validName(s: string, re: RegExp): boolean {
  return re.test(s) && !/^\.+$/.test(s);
}

/** Parse anything a user may paste: a github.com page URL, "owner/repo", or an SSH clone URL. */
export function parseGitHubInput(input: string): GitHubParseResult {
  let text = input.trim();
  if (!text) return fail('Enter a GitHub repository URL, for example https://github.com/owner/repository.');
  if (text.length > MAX_INPUT) return fail('That URL is too long.');
  if (CONTROL_RE.test(text) || /\s/.test(text)) return fail('The URL contains spaces or control characters. Paste the address exactly as shown in the browser.');
  if (text.includes('\\')) return fail('The URL contains backslashes. Use forward slashes, as in https://github.com/owner/repository.');

  // SSH clone URL: git@github.com:owner/repo(.git)
  const ssh = /^(?:ssh:\/\/)?git@github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(text);
  if (ssh) text = `https://github.com/${ssh[1]}/${ssh[2]}`;
  // "owner/repo" shorthand (GitHub logins are letters, digits and hyphens)
  else if (/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(text)) text = `https://github.com/${text}`;
  else if (/^(www\.)?github\.com(\/|$)/i.test(text)) text = `https://${text}`;
  else if (/^[a-z][a-z0-9+.-]*\.[a-z]{2,}\//i.test(text) && !/^[a-z][a-z0-9+.-]*:/i.test(text)) text = `https://${text}`;

  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return fail('This does not look like a GitHub address. Use https://github.com/owner/repository or owner/repository.');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return fail('Use an https://github.com/… address.');
  const host = u.hostname.toLowerCase();
  if (host === 'gist.github.com') return fail('Gists are not supported. Use a repository URL (https://github.com/owner/repository).');
  if (host === 'raw.githubusercontent.com' || host === 'api.github.com' || host === 'codeload.github.com') {
    return fail('That is a file or download link. Paste the repository page URL instead (https://github.com/owner/repository).');
  }
  if (host !== 'github.com' && host !== 'www.github.com') {
    return fail('Only github.com repositories can be imported by URL. For other hosts, download a ZIP and upload it.');
  }
  if (u.username || u.password) return fail('Remove the user name or password from the URL; CodeAtlas never takes credentials in a link.');
  if (u.port) return fail('GitHub URLs do not use a port number. Remove the “:port” part.');
  const segs = u.pathname.split('/').filter(Boolean);
  if (!segs.length) return fail('Include the owner and the repository: https://github.com/owner/repository.');
  if (segs[0].includes('%') || (segs[1] ?? '').includes('%')) return fail('The owner or repository name contains encoded characters (%), which GitHub does not use.');
  const owner = segs[0];
  if (RESERVED_OWNERS.has(owner.toLowerCase())) return fail('That is a GitHub site page, not a repository. Open the repository and copy its address.');
  if (!validName(owner, OWNER_RE)) return fail('The owner name in the URL contains characters GitHub does not allow.');
  if (segs.length < 2) return fail(`That is the page of “${owner}”. Add the repository name: https://github.com/${owner}/<repository>.`);
  const repo = segs[1].replace(/\.git$/i, '');
  if (!validName(repo, REPO_RE)) return fail('The repository name in the URL contains characters GitHub does not allow.');

  const repoUrl = `https://github.com/${owner}/${repo}`;
  const base: GitHubPreview = {
    owner,
    repo,
    repoUrl,
    requestUrl: repoUrl,
    kind: 'repo',
    ref: null,
    impliedRef: null,
    subdir: null,
    file: null,
    refPath: null,
    ambiguous: false,
    page: null,
  };
  const [section, ...rest] = segs.slice(2);
  if (!section) return { ok: true, value: base };

  if ((section === 'tree' || section === 'blob') && rest.length) {
    if (section === 'blob' && rest.length < 2) return fail('A /blob/ link must name a branch and a file.');
    const parts: string[] = [];
    for (const raw of rest) {
      let d = raw;
      try {
        d = decodeURIComponent(raw);
      } catch {
        return fail('The link contains malformed percent-encoding (%).');
      }
      if (d === '.' || d === '..' || /[/\\]/.test(d) || CONTROL_RE.test(d)) return fail('The link contains an unsafe path segment.');
      parts.push(d);
    }
    const refErr = checkRef(parts[0]);
    if (refErr) return fail(refErr);
    const after = parts.slice(1).join('/') || null;
    const fileDir = section === 'blob' && after ? after.split('/').slice(0, -1).join('/') || null : null;
    // a full commit SHA cannot contain "/", and a /blob/ link always ends with the file name
    const ambiguous = !FULL_SHA_RE.test(parts[0]) && parts.length > (section === 'blob' ? 2 : 1);
    return {
      ok: true,
      value: {
        ...base,
        kind: section,
        requestUrl: `${repoUrl}/${section}/${rest.join('/')}`,
        ref: parts[0],
        subdir: section === 'tree' ? after : fileDir,
        file: section === 'blob' ? after : null,
        refPath: parts.join('/'),
        ambiguous,
      },
    };
  }
  if (section === 'tree' || section === 'blob') return { ok: true, value: base };

  if (section === 'commit' && rest.length) {
    const sha = rest[0];
    if (!SHA_RE.test(sha)) return fail('A commit link must end with a commit SHA (7–64 hexadecimal characters).');
    return { ok: true, value: { ...base, kind: 'commit', ref: sha, impliedRef: sha } };
  }
  if (section === 'releases' && rest[0] === 'tag' && rest.length >= 2) {
    const tag = rest.slice(1).join('/');
    const refErr = checkRef(tag);
    if (refErr) return fail(refErr);
    return { ok: true, value: { ...base, kind: 'release', ref: tag, impliedRef: tag } };
  }
  if (section === 'commits' && rest.length) {
    const ref = rest.join('/');
    if (!checkRef(ref)) return { ok: true, value: { ...base, kind: 'page', page: PAGE_LABELS.commits, ref, impliedRef: ref } };
  }
  return { ok: true, value: { ...base, kind: 'page', page: PAGE_LABELS[section] ?? 'another page of the repository' } };
}

export interface GitHubImportPlan {
  /** fields for ImportJsonRequest */
  request: { url: string; ref?: string; subdir?: string };
  /** human-readable preview rows */
  repository: string;
  version: string;
  versionNote: 'entered' | 'from-link' | 'assumed' | 'default';
  folder: string;
  folderNote: 'entered' | 'from-link' | 'assumed' | 'whole';
  /** extra explanations to show under the preview */
  notes: string[];
}

/**
 * Combine the parsed link with the optional explicit ref / sub-folder fields into the request the
 * server receives and the preview the user sees. Explicit fields win over what the link implies.
 */
export function planGitHubImport(p: GitHubPreview, explicitRef: string, explicitSubdir: string): GitHubImportPlan {
  const ref = explicitRef.trim();
  const sub = normalizeSubdir(explicitSubdir).value ?? '';
  const request: GitHubImportPlan['request'] = { url: p.requestUrl };
  if (ref) request.ref = ref;
  else if (p.impliedRef) request.ref = p.impliedRef;
  if (sub) request.subdir = sub;

  const notes: string[] = [];
  // the folder the link names; with an explicit ref that starts the link's "<ref>/<path>", the server strips it
  let linkFolder = p.subdir;
  let linkAssumed = p.ambiguous;
  let refFromLink = false;
  if (ref && p.refPath && (p.kind === 'tree' || p.kind === 'blob')) {
    if (p.refPath === ref || p.refPath.startsWith(`${ref}/`)) {
      const restPath = p.refPath.slice(ref.length + 1);
      linkFolder = p.kind === 'tree' ? restPath || null : restPath.split('/').slice(0, -1).join('/') || null;
      linkAssumed = false;
      refFromLink = true;
    }
  }
  let version: string;
  let versionNote: GitHubImportPlan['versionNote'];
  if (ref) {
    version = ref;
    versionNote = 'entered';
    if (p.ref && !refFromLink && p.ref !== ref) notes.push(`The branch, tag or commit you entered replaces “${p.ref}” from the link.`);
  } else if (p.ref) {
    version = p.kind === 'commit' ? p.ref.slice(0, 12) : p.ref;
    versionNote = p.ambiguous ? 'assumed' : 'from-link';
  } else {
    version = 'default branch';
    versionNote = 'default';
  }

  let folder: string;
  let folderNote: GitHubImportPlan['folderNote'];
  if (sub) {
    folder = sub;
    folderNote = 'entered';
  } else if (linkFolder) {
    folder = linkFolder;
    folderNote = linkAssumed ? 'assumed' : 'from-link';
  } else {
    folder = 'whole repository';
    folderNote = 'whole';
  }

  if (linkAssumed && !ref) {
    notes.push(
      `Branch names can contain “/” (for example feature/login), so reading “${p.ref}” as the branch is a best guess. The server checks the repository’s branches and tags and splits the link correctly.`,
    );
  }
  if (p.kind === 'blob' && p.file) {
    notes.push(
      sub
        ? `The link points at the file “${p.file}”; the sub-folder you entered is analyzed instead of the file’s folder.`
        : `The link points at the file “${p.file}”. CodeAtlas analyzes the folder that contains it${linkFolder ? '' : ' (here: the whole repository)'}, not just this one file.`,
    );
  }
  if (p.kind === 'page' && p.page) {
    notes.push(`The link points at ${p.page}; CodeAtlas imports the repository’s code${p.impliedRef ? ` at “${p.impliedRef}”` : ''}.`);
  }
  if (p.kind === 'release' && p.ref) notes.push(`Release links import the code at the release tag “${p.ref}”.`);
  return { request, repository: `${p.owner}/${p.repo}`, version, versionNote, folder, folderNote, notes };
}

/**
 * Light client-side check of a pasted GitHub token, before it is sent (once) to the local server.
 * Never logs or echoes the token. `error` blocks saving; `warning` is advice.
 */
export function checkGitHubToken(input: string): { error: string | null; warning: string | null } {
  const t = input.trim();
  if (!t) return { error: null, warning: null };
  if (/^(bearer|token)\s/i.test(t)) return { error: 'Paste only the token itself, without “Bearer” or “token” in front.', warning: null };
  if (/\s/.test(t)) return { error: 'The token contains spaces or line breaks. Copy it again from GitHub.', warning: null };
  if (!/^[A-Za-z0-9_]+$/.test(t)) return { error: 'That does not look like a GitHub token (only letters, digits and “_”).', warning: null };
  if (t.length < 20) return { error: 'That token is too short. Copy the whole token from GitHub.', warning: null };
  if (t.length > 255) return { error: 'That token is too long. Copy only the token.', warning: null };
  if (t.startsWith('github_pat_')) return { error: null, warning: null };
  if (t.startsWith('ghp_') || /^[0-9a-f]{40}$/.test(t)) {
    return {
      error: null,
      warning: 'This is a classic token. It works, but it needs the “repo” scope, which grants read and write access to all your private repositories — more than CodeAtlas needs. A fine-grained token (github_pat_…) is safer.',
    };
  }
  if (/^gh[ousr]_/.test(t)) {
    return { error: null, warning: 'This looks like an OAuth or app token. A fine-grained personal access token (github_pat_…) with read-only access is recommended.' };
  }
  return { error: null, warning: 'This does not look like a current GitHub token format (github_pat_… or ghp_…). It will be checked with GitHub after saving.' };
}
