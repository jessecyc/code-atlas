/**
 * Inventory, classification, exclusion and secret redaction (BRD FR-02,
 * FR-03 inventory, §17). Produces one InventoryFile per RawFile (pruned
 * directories included as excluded entries) and the REDACTED text of every
 * eligible file. Repository content is treated as untrusted data only.
 *
 * Exclusion order (first match wins, the reason is shown to the user):
 *   import skip reason (pruned dir, symlink, too-large, limit-reached, ...)
 *   -> secret file name -> build output / binary / weights / archive (path)
 *   -> ignore rules -> large data -> binary content -> encoding
 *   -> private key content -> credential config content
 * Eligible text files become status 'inventoried' (the pipeline upgrades
 * parsed files to 'analyzed'); unsupported languages are still inventoried.
 *
 * The importer applies the path-based part of these rules already (import/filter.ts), so ignored and
 * build-output folders arrive as one directory marker (path ending in "/", skipReason "build-output" or
 * "ignore-rule") and excluded files arrive unread with their reason as skipReason.
 * Import warnings / truncation are reported by the pipeline and the job, not here.
 */
import type { AnalysisIssue, FileClass, InventoryFile } from '@codeatlas/shared';
import type { RawFile, RawSnapshot } from '../import/types.js';
import { PRUNED_DIRECTORY_SKIP_REASON, prunedCategory } from '../import/paths.js';
import { buildDirContext, classifyParts, isLargeData, pathExclusion, pathParts } from './inventory/classify.js';
import type { BuildDirContext, PathParts } from './inventory/classify.js';
import { containsAuthEntries, containsPrivateKeyBlock, secretFileRule } from './inventory/secret-files.js';
import { redactSecretsInText } from './inventory/redact.js';
import { buildIgnoreMatcher } from './inventory/ignore.js';
import type { IgnoreMatcher } from './inventory/ignore.js';
import { countLines, decodeText, hasGeneratedHeader, hasUtf16Bom, looksBinary, sha256Hex } from './inventory/text.js';

export interface InventoryResult {
  files: InventoryFile[];
  /** redacted UTF-8 text for every eligible (non-excluded, text) file, keyed by path */
  contents: Map<string, string>;
  issues: AnalysisIssue[];
  redactedValues: number;
}

export interface InventoryOptions {
  revisionId: string;
  /** user ignore patterns (gitignore syntax) */
  ignorePatterns: string[];
}

/** A folder that was left closed is listed as one entry whose path ends with "/". It is never counted as a file. */
export function isFolderEntry(f: { path: string }): boolean {
  return f.path.endsWith('/');
}

/** Exclusion reasons that mean "secret-bearing" (counted in the secrets issue). */
export const SECRET_REASONS: ReadonlySet<string> = new Set(['secret-file', 'secret-content']);

/**
 * A short file that a tool wrote is still a part of how the app works: Lovable puts "automatically generated" over the
 * lines that connect an app to its database. What is set aside is the bulk that nobody reads.
 */
const SHORT_FILE = 60;

/** Classes whose content may carry a generated-file header. */
const GENERATED_CANDIDATES: ReadonlySet<FileClass> = new Set(['source', 'test', 'schema', 'config', 'other']);

interface Context {
  build: BuildDirContext;
  ignore: IgnoreMatcher;
  contents: Map<string, string>;
}

function baseEntry(raw: RawFile, language: string | null, fileClass: FileClass): InventoryFile {
  return {
    path: raw.path,
    size: raw.size,
    language,
    fileClass,
    status: 'excluded',
    redactions: 0,
    sha: '',
    lines: 0,
    symbolCount: 0,
    mappedNodeId: null,
    auxiliary: null,
    unresolvedReason: null,
  };
}

function prunedEntry(raw: RawFile): InventoryFile {
  const dirName = raw.path.replace(/\/$/, '').split('/').pop() ?? '';
  const category = prunedCategory(dirName);
  // import-time markers carry their reason ("build-output", "ignore-rule"); stored inventories carry the final reason
  const reason = raw.skipReason && raw.skipReason !== PRUNED_DIRECTORY_SKIP_REASON ? raw.skipReason : (category ?? 'pruned-directory');
  const fileClass = reason === 'dependency-folder' ? 'vendored' : reason === 'build-output' ? 'generated' : 'other';
  const entry = baseEntry(raw, null, fileClass);
  entry.reason = reason;
  return entry;
}

/**
 * Directory marker: a pruned directory from an import, or one rebuilt from a stored inventory (reason
 * kept as skipReason). Real file paths never end with "/", so any content-less "dir/" entry is a marker.
 */
export function isPrunedMarker(raw: RawFile): boolean {
  if (raw.skipReason === PRUNED_DIRECTORY_SKIP_REASON) return true;
  return isFolderEntry(raw) && !raw.content;
}

function inventoryOne(raw: RawFile, ctx: Context): InventoryFile {
  if (isPrunedMarker(raw)) return prunedEntry(raw);

  const parts: PathParts = pathParts(raw.path);
  const { language, fileClass } = classifyParts(parts);
  const entry = baseEntry(raw, language, fileClass);
  const exclude = (reason: string): InventoryFile => {
    entry.status = 'excluded';
    entry.reason = reason;
    return entry;
  };

  if (raw.skipReason) return exclude(raw.skipReason);
  const secretRule = secretFileRule(parts);
  if (secretRule === 'exclude') return exclude('secret-file');
  const pathReason = pathExclusion(parts, ctx.build);
  if (pathReason) return exclude(pathReason);
  if (ctx.ignore.match(raw.path)) return exclude('ignore-rule');
  if (isLargeData(parts, raw.size)) return exclude('large-data');
  if (!raw.content) return exclude('not-read');

  const content = raw.content;
  if (!hasUtf16Bom(content) && looksBinary(content)) return exclude('binary');
  const text = decodeText(content);
  if (text === null) return exclude('not-utf8');
  if (containsPrivateKeyBlock(text)) return exclude('secret-content');
  if (secretRule === 'check-auth' && containsAuthEntries(text)) return exclude('secret-file');

  const redacted = redactSecretsInText(text, raw.path);
  ctx.contents.set(raw.path, redacted.text);
  entry.status = 'inventoried';
  entry.redactions = redacted.count;
  entry.sha = sha256Hex(content);
  entry.lines = countLines(text);
  if (GENERATED_CANDIDATES.has(fileClass) && entry.lines > SHORT_FILE && hasGeneratedHeader(text)) entry.fileClass = 'generated';
  return entry;
}

/** Decoded text of ignore files (.gitignore at any depth, root .codeatlasignore) that are themselves eligible. */
function collectIgnoreFiles(files: RawFile[], build: BuildDirContext): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of files) {
    if (!f.content || f.skipReason) continue;
    const name = f.path.split('/').pop();
    if (name !== '.gitignore' && name !== '.codeatlasignore') continue;
    if (pathExclusion(pathParts(f.path), build)) continue;
    const text = decodeText(f.content);
    if (text !== null) out.set(f.path, text);
  }
  return out;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function examples(paths: string[], max = 5): string {
  const shown = paths.slice(0, max).join(', ');
  return paths.length > max ? `${shown}, ...` : shown;
}

/** What happens to the raw upload (shared wording; see jobs/uploads.ts for the behaviour). */
const RAW_UPLOAD_NOTE =
  'For ZIP and folder uploads, the raw upload is kept in the local data folder only until an analysis of it succeeds (it is then deleted; after a failed or canceled analysis it is kept for Retry until a later version succeeds or the project is deleted). Folder uploads never write files that are secret-bearing by name; a ZIP archive is kept as uploaded until then.';

const wasWere = (n: number) => (n === 1 ? 'was' : 'were');

/** Notes about files that were left closed. `files` are real files, `folders` the folders that were not opened. */
function buildIssues(files: InventoryFile[], folders: InventoryFile[], ignore: IgnoreMatcher, redactedValues: number): AnalysisIssue[] {
  const issues: AnalysisIssue[] = [];
  const push = (severity: AnalysisIssue['severity'], code: string, message: string, recovery: string) =>
    issues.push({ id: `inventory:${code}`, severity, stage: 'inventorying', code, message, recovery });
  const closedFor = (...reasons: string[]) => files.filter((f) => f.status === 'excluded' && f.reason && reasons.includes(f.reason)).map((f) => f.path);

  const secret = closedFor(...SECRET_REASONS);
  if (secret.length) {
    push(
      'warning',
      'secret-files-excluded',
      `${plural(secret.length, 'file')} that may contain passwords or keys ${wasWere(secret.length)} left closed: ${examples(secret)}. Their contents are not stored in the CodeAtlas database and never sent anywhere.`,
      `If the project is public, replace any real passwords or keys in these files. If a file only holds examples, rename it to .env.example. ${RAW_UPLOAD_NOTE}`,
    );
  }
  if (redactedValues > 0) {
    const hiddenIn = files.filter((f) => f.redactions > 0).map((f) => f.path);
    push(
      'info',
      'secrets-redacted',
      `${plural(redactedValues, 'value')} in the form of ${redactedValues === 1 ? 'a password or key was' : 'passwords or keys were'} hidden in ${plural(hiddenIn.length, 'file')} before saving (${examples(hiddenIn)}). The values are not stored in the CodeAtlas database, shown, exported or sent to AI.`,
      `This check can miss a value, so leave out files that must stay private, and replace any real keys found in the project. ${RAW_UPLOAD_NOTE}`,
    );
  }
  const folderList = folders.filter((f) => f.reason === 'build-output' || f.reason === 'ignore-rule').map((f) => f.path);
  if (folderList.length) {
    push(
      'info',
      'folders-skipped',
      `${plural(folderList.length, 'folder')} ${wasWere(folderList.length)} left closed, because a tool made ${folderList.length === 1 ? 'it' : 'them'} or an ignore rule lists ${folderList.length === 1 ? 'it' : 'them'}: ${examples(folderList)}.`,
      'If one of these folders holds code you wrote, change the list of files to skip in the project settings, or .gitignore.',
    );
  }
  const tooLarge = closedFor('too-large');
  if (tooLarge.length) {
    push(
      'info',
      'files-too-large',
      `${plural(tooLarge.length, 'file')} ${wasWere(tooLarge.length)} left closed, because ${tooLarge.length === 1 ? 'it is' : 'they are'} larger than the limit for one file: ${examples(tooLarge)}.`,
      'Raise CODEATLAS_MAX_FILE_BYTES if you need these files.',
    );
  }
  const unknownText = closedFor('not-utf8');
  if (unknownText.length) {
    push(
      'info',
      'non-utf8-files',
      `${plural(unknownText.length, 'file')} ${wasWere(unknownText.length)} left closed, because the text format could not be recognised: ${examples(unknownText)}.`,
      'Save these files as UTF-8 to include them.',
    );
  }
  const links = closedFor('symlink');
  if (links.length) {
    push(
      'info',
      'symlinks-skipped',
      `${plural(links.length, 'link')} to another place ${wasWere(links.length)} not followed: ${examples(links)}.`,
      'Links are never followed, for safety. If the place they point to belongs to the project, add it as a project of its own.',
    );
  }
  const ignored = closedFor('ignore-rule');
  if (ignored.length) {
    push(
      'info',
      'ignored-by-rules',
      `${plural(ignored.length, 'file')} ${wasWere(ignored.length)} left closed, because ignore rules list ${ignored.length === 1 ? 'it' : 'them'}${ignore.sources.length ? ` (${ignore.sources.join(', ')})` : ''}.`,
      'If important files are missing, change the list of files to skip in the project settings, or .gitignore.',
    );
  }
  if (ignore.invalidPatterns.length) {
    push(
      'warning',
      'invalid-ignore-pattern',
      `${plural(ignore.invalidPatterns.length, 'line')} in the list of files to skip could not be understood and ${wasWere(ignore.invalidPatterns.length)} not used.`,
      'Write one pattern per line, as in .gitignore, for example "data/" or "*.log".',
    );
  }
  if (files.every((f) => f.status === 'excluded')) {
    push(
      'warning',
      'no-eligible-files',
      'No text files were found, so there is nothing to read.',
      'Check that the folder or ZIP file contains the code of the project, and that the list of files to skip is not too broad.',
    );
  }
  return issues;
}

export function buildInventory(snapshot: RawSnapshot, opts: InventoryOptions): InventoryResult {
  const realFiles = snapshot.files.filter((f) => !isPrunedMarker(f));
  const build = buildDirContext(realFiles.map((f) => f.path));
  const ignore = buildIgnoreMatcher(collectIgnoreFiles(realFiles, build), opts.ignorePatterns ?? []);
  const ctx: Context = { build, ignore, contents: new Map() };

  const files = snapshot.files.map((raw) => inventoryOne(raw, ctx));
  const redactedValues = files.reduce((sum, f) => sum + f.redactions, 0);
  const issues = buildIssues(
    files.filter((f) => !isFolderEntry(f)),
    files.filter(isFolderEntry),
    ignore,
    redactedValues,
  );
  return { files, contents: ctx.contents, issues, redactedValues };
}

/** Redact likely secrets in text content. Never guaranteed complete. */
export function redactSecrets(text: string, path: string): { text: string; count: number } {
  return redactSecretsInText(text, path);
}
