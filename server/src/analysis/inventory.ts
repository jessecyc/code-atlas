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
import { LARGE_DATA_BYTES, buildDirContext, classifyFilePath, classifyParts, pathExclusion, pathParts } from './inventory/classify.js';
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

/** Data files above this size are excluded as "large-data". */
export { LARGE_DATA_BYTES };

/** Exclusion reasons that mean "secret-bearing" (counted in the secrets issue). */
export const SECRET_REASONS: ReadonlySet<string> = new Set(['secret-file', 'secret-content']);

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
  return raw.path.endsWith('/') && !raw.content;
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
  if (fileClass === 'data' && raw.size > LARGE_DATA_BYTES) return exclude('large-data');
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
  if (GENERATED_CANDIDATES.has(fileClass) && hasGeneratedHeader(text)) entry.fileClass = 'generated';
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
  'For ZIP and folder uploads, the raw upload is kept in the local data folder only until an analysis of it succeeds (it is then deleted; after a failed or canceled analysis it is kept for Retry until a later revision succeeds or the project is deleted). Folder uploads never write files that are secret-bearing by name; a ZIP archive is kept as uploaded until then.';

function buildIssues(files: InventoryFile[], markers: InventoryFile[], ignore: IgnoreMatcher, redactedValues: number): AnalysisIssue[] {
  const issues: AnalysisIssue[] = [];
  const push = (issue: Omit<AnalysisIssue, 'id'> & { id?: string }) =>
    issues.push({ id: issue.id ?? `inventory:${issue.code}`, ...issue } as AnalysisIssue);

  // real files only: directory markers (pruned dependency / VCS / cache / build-output / ignored folders) are not files
  const real = files;
  const byReason = (reason: string) => real.filter((f) => f.status === 'excluded' && f.reason === reason).map((f) => f.path);

  const secretPaths = real.filter((f) => f.status === 'excluded' && f.reason && SECRET_REASONS.has(f.reason)).map((f) => f.path);
  if (secretPaths.length > 0) {
    push({
      severity: 'warning',
      stage: 'inventorying',
      code: 'secret-files-excluded',
      message: `${plural(secretPaths.length, 'secret-bearing file')} (credentials, .env files or private keys) ${secretPaths.length === 1 ? 'was' : 'were'} excluded from analysis: ${examples(secretPaths)}. Their contents are not analyzed, not stored in the CodeAtlas database and never sent anywhere.`,
      recovery:
        `Rotate any real credentials committed to the repository; rename template files to .env.example if they only contain placeholders. ${RAW_UPLOAD_NOTE}`,
    });
  }
  if (redactedValues > 0) {
    const redactedFiles = real.filter((f) => f.redactions > 0).map((f) => f.path);
    push({
      severity: 'info',
      stage: 'inventorying',
      code: 'secrets-redacted',
      message: `${plural(redactedValues, 'likely secret value')} ${redactedValues === 1 ? 'was' : 'were'} redacted in ${plural(redactedFiles.length, 'file')} before the file copies were stored (${examples(redactedFiles)}). The values are not stored in the CodeAtlas database, shown, exported or sent to AI.`,
      recovery:
        `Automatic detection is best-effort and never guaranteed complete: add ignore patterns for files that must not be analyzed, and rotate any real credentials found in the repository. ${RAW_UPLOAD_NOTE}`,
    });
  }
  const prunedDirs = markers.filter((m) => m.reason === 'build-output' || m.reason === 'ignore-rule');
  if (prunedDirs.length > 0) {
    const ignoredDirs = prunedDirs.filter((m) => m.reason === 'ignore-rule').map((m) => m.path);
    const buildDirs = prunedDirs.filter((m) => m.reason === 'build-output').map((m) => m.path);
    const parts: string[] = [];
    if (buildDirs.length) parts.push(`${plural(buildDirs.length, 'build-output folder')} (${examples(buildDirs)})`);
    if (ignoredDirs.length) parts.push(`${plural(ignoredDirs.length, 'folder')} matched by ignore rules (${examples(ignoredDirs)})`);
    push({
      severity: 'info',
      stage: 'importing',
      code: 'folders-skipped',
      message: `Skipped during import without reading their files: ${parts.join('; ')}. They do not count against the import limits.`,
      recovery: 'Edit the project ignore patterns (or the repository .gitignore / .codeatlasignore) if one of these folders holds source you want analyzed.',
    });
  }
  const tooLarge = byReason('too-large');
  if (tooLarge.length > 0) {
    push({
      severity: 'info',
      stage: 'inventorying',
      code: 'files-too-large',
      message: `${plural(tooLarge.length, 'file')} exceeded the per-file size limit and ${tooLarge.length === 1 ? 'was' : 'were'} not analyzed: ${examples(tooLarge)}.`,
      recovery: 'Raise CODEATLAS_MAX_FILE_BYTES if these files matter for understanding the project.',
    });
  }
  const notUtf8 = byReason('not-utf8');
  if (notUtf8.length > 0) {
    push({
      severity: 'info',
      stage: 'inventorying',
      code: 'non-utf8-files',
      message: `${plural(notUtf8.length, 'file')} could not be decoded as UTF-8 text and ${notUtf8.length === 1 ? 'was' : 'were'} not analyzed: ${examples(notUtf8)}.`,
      recovery: 'Convert these files to UTF-8 to include them.',
    });
  }
  const symlinks = byReason('symlink');
  if (symlinks.length > 0) {
    push({
      severity: 'info',
      stage: 'importing',
      code: 'symlinks-skipped',
      message: `${plural(symlinks.length, 'symbolic link')} ${symlinks.length === 1 ? 'was' : 'were'} recorded but not followed: ${examples(symlinks)}.`,
      recovery: 'Symbolic links are never followed for safety. Import the link target directly if it is part of the project.',
    });
  }
  const ignored = byReason('ignore-rule');
  if (ignored.length > 0) {
    push({
      severity: 'info',
      stage: 'inventorying',
      code: 'ignored-by-rules',
      message: `${plural(ignored.length, 'file')} ${ignored.length === 1 ? 'was' : 'were'} excluded by ignore rules${ignore.sources.length ? ` (${ignore.sources.join(', ')})` : ''}.`,
      recovery: 'Edit the project ignore patterns (or the repository .gitignore / .codeatlasignore) if important files were excluded.',
    });
  }
  if (ignore.invalidPatterns.length > 0) {
    push({
      severity: 'warning',
      stage: 'inventorying',
      code: 'invalid-ignore-pattern',
      message: `${plural(ignore.invalidPatterns.length, 'ignore pattern')} could not be parsed and ${ignore.invalidPatterns.length === 1 ? 'was' : 'were'} skipped.`,
      recovery: 'Use gitignore syntax, one pattern per line (e.g. "data/", "*.log").',
    });
  }

  const excluded = real.filter((f) => f.status === 'excluded').length;
  const eligible = real.filter((f) => f.status !== 'excluded').length;
  if (real.length >= 10 && excluded > real.length / 2) {
    push({
      severity: 'warning',
      stage: 'inventorying',
      code: 'many-excluded',
      message: `${excluded} of ${real.length} files were excluded (build output, binaries, data, secrets or ignore rules); only ${eligible} remain eligible for analysis.`,
      recovery: 'Open the Coverage page to review exclusion reasons and adjust ignore patterns if important files were excluded.',
    });
  }
  if (eligible === 0) {
    push({
      severity: 'warning',
      stage: 'inventorying',
      code: 'no-eligible-files',
      message: 'No eligible text files were found, so nothing can be analyzed.',
      recovery: 'Check that the archive or folder contains the project source and that ignore patterns are not too broad.',
    });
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
  const markerPaths = new Set(snapshot.files.filter(isPrunedMarker).map((f) => f.path));
  const issues = buildIssues(
    files.filter((f) => !markerPaths.has(f.path)),
    files.filter((f) => markerPaths.has(f.path)),
    ignore,
    redactedValues,
  );
  return { files, contents: ctx.contents, issues, redactedValues };
}

export function classifyPath(path: string): { language: string | null; fileClass: FileClass } {
  return classifyFilePath(path);
}

/** Redact likely secrets in text content. Never guaranteed complete. */
export function redactSecrets(text: string, path: string): { text: string; count: number } {
  return redactSecretsInText(text, path);
}
