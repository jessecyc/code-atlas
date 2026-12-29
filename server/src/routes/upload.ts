/**
 * multipart/form-data intake for ZIP and folder uploads (import + refresh).
 *   fields: kind ("zip" | "folder"), name?, ignorePatterns? (newline separated), aiConsent? ("true"),
 *           grantedFolder? ("true" | "false"; folder only: the files were read from a directory the user granted
 *           the browser access to, which keeps the handle so a refresh can re-read it. Informational only.),
 *           leftOut? (folder only: JSON list of { path, size, reason } for files the browser did not send. They are
 *           listed with the project, so it can say what is missing. Paths start with the folder name, like file names.)
 *   zip:    one file field "archive"
 *   folder: many file fields "files" whose filename is the relative path (webkitRelativePath)
 * Payloads are streamed to <dataDir>/uploads/<projectId>/<jobId>/ (bounded by multipart limits) and kept
 * only until an analysis of them succeeds (or, after a failure/cancel, for Retry; see jobs/uploads.ts).
 * Folder files that are secret-bearing by name (.env, private keys, credentials.json, ...) are drained
 * without being written: only their path and size are recorded, so the excluded content never reaches
 * the disk. The archive is never extracted here — the ingest module validates entries and limits.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { FOLDER_MANIFEST, ZIP_FILE, normalizeRelativePath, removeDir, type FolderManifestEntry } from '../jobs/uploads.js';
import { pathParts } from '../analysis/inventory/classify.js';
import { LEFT_OUT_AT_IMPORT } from '../analysis/inventory/closed.js';
import { formatBytes } from '../import/collector.js';
import { secretFileRule } from '../analysis/inventory/secret-files.js';
import { OWNER_ONLY_FOLDER } from '../private-files.js';
import type { AppContext } from '../services/types.js';
import { ApiHttpError } from './errors.js';

export interface UploadResult {
  kind: 'zip' | 'folder';
  name: string | null;
  ignorePatterns: string[] | null;
  aiConsent: boolean | null;
  /** original archive file name (zip) */
  fileName: string | null;
  /** top-level folder name (folder) */
  rootName: string | null;
  /** folder: read from a directory handle the user granted (field grantedFolder="true") */
  grantedFolder: boolean;
  fileCount: number;
  totalBytes: number;
}

const MAX_FIELD_CHARS = 32_000;
/** room for the list of left-out files of a large folder; no other field may be this long */
export const MAX_LEFT_OUT_CHARS = 16_000_000;
/** every field an upload may have (see the header); the parser refuses more than this many */
export const UPLOAD_FIELDS: ReadonlySet<string> = new Set(['kind', 'name', 'ignorePatterns', 'aiConsent', 'grantedFolder', 'leftOut']);

/** why the browser did not send a file -> the reason it is listed with */
const LEFT_OUT_REASONS = { 'too-large': 'too-large', unreadable: 'unreadable', limit: LEFT_OUT_AT_IMPORT } as const;
const leftOutList = z.array(
  z.object({ path: z.string(), size: z.number().nonnegative(), reason: z.enum(Object.keys(LEFT_OUT_REASONS) as (keyof typeof LEFT_OUT_REASONS)[]) }),
);

function unsafePath(): ApiHttpError {
  return new ApiHttpError(
    400,
    'invalid_path',
    'The upload contains a file with an unsafe or empty relative path.',
    'Upload the folder again from the folder picker, or upload a ZIP archive instead.',
  );
}

function parseLeftOut(field: string): FolderManifestEntry[] {
  let raw: unknown;
  try {
    raw = JSON.parse(field);
  } catch {
    raw = null;
  }
  const list = leftOutList.safeParse(raw);
  if (!list.success) throw new ApiHttpError(400, 'invalid_request', 'Field "leftOut" must be a JSON list of { path, size, reason }.');
  return list.data.map((f) => {
    const relativePath = normalizeRelativePath(f.path);
    if (!relativePath) throw unsafePath();
    return { relativePath, blob: null, size: f.size, excluded: LEFT_OUT_REASONS[f.reason] };
  });
}

function tooLarge(maxUploadBytes: number): ApiHttpError {
  return new ApiHttpError(
    413,
    'upload_too_large',
    `The upload exceeds the ${formatBytes(maxUploadBytes)} upload limit.`,
    'Exclude dependency folders (node_modules, .venv), build output and large data files, upload a smaller ZIP archive, or raise CODEATLAS_MAX_UPLOAD_BYTES (for example 5GB, or "unlimited") and restart CodeAtlas.',
  );
}

/** True when an uploaded folder file must never be written to disk (secret-bearing by name). */
export function isSecretUploadPath(relativePath: string): boolean {
  const segments = relativePath.split('/');
  // check the path as uploaded and without the selected top-level folder (what the inventory sees)
  return (
    secretFileRule(pathParts(relativePath)) === 'exclude' ||
    (segments.length > 1 && secretFileRule(pathParts(segments.slice(1).join('/'))) === 'exclude')
  );
}

/** A sink that discards a stream while counting its bytes. */
function countingSink(): Writable & { bytes: number } {
  const sink = new Writable({
    write(chunk: Buffer, _enc, cb) {
      sink.bytes += chunk.length;
      cb();
    },
  }) as Writable & { bytes: number };
  sink.bytes = 0;
  return sink;
}

function safeBaseName(name: string): string {
  const b = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  return b.replace(/[\u0000-\u001f]/g, '').slice(0, 200);
}

/** Stream the multipart body into absDir. Cleans absDir and rethrows on any failure. */
export async function receiveUpload(app: AppContext, req: FastifyRequest, absDir: string): Promise<UploadResult> {
  const limits = app.opts.limits;
  const fields: Record<string, string> = {};
  const manifest: FolderManifestEntry[] = [];
  let zipSaved = false;
  let fileName: string | null = null;
  let totalBytes = 0;
  await fsp.mkdir(absDir, { recursive: true, mode: OWNER_ONLY_FOLDER });
  try {
    for await (const part of req.parts({ preservePath: true })) {
      if (part.type === 'field') {
        if (!UPLOAD_FIELDS.has(part.fieldname) || Object.hasOwn(fields, part.fieldname)) {
          throw new ApiHttpError(400, 'invalid_request', `Unexpected field "${part.fieldname.slice(0, 40)}".`, `An upload has each of these fields at most once: ${[...UPLOAD_FIELDS].join(', ')}.`);
        }
        const v = typeof part.value === 'string' ? part.value : String(part.value ?? '');
        if (v.length > (part.fieldname === 'leftOut' ? MAX_LEFT_OUT_CHARS : MAX_FIELD_CHARS)) throw new ApiHttpError(400, 'invalid_request', `Field "${part.fieldname}" is too long.`);
        fields[part.fieldname] = v;
        continue;
      }
      if (part.fieldname === 'archive') {
        if (zipSaved) {
          part.file.resume();
          throw new ApiHttpError(400, 'invalid_request', 'Upload exactly one archive file.', 'Select a single .zip file.');
        }
        const dest = path.join(absDir, ZIP_FILE);
        await pipeline(part.file, fs.createWriteStream(dest));
        if (part.file.truncated) throw tooLarge(limits.maxUploadBytes);
        const size = (await fsp.stat(dest)).size;
        totalBytes += size;
        zipSaved = true;
        fileName = safeBaseName(part.filename || 'archive.zip');
      } else if (part.fieldname === 'files') {
        const rel = normalizeRelativePath(part.filename || '');
        if (!rel) {
          part.file.resume();
          throw unsafePath();
        }
        if (isSecretUploadPath(rel)) {
          // never written: the inventory excludes these files by name anyway
          const sink = countingSink();
          await pipeline(part.file, sink);
          if (part.file.truncated) throw tooLarge(limits.maxUploadBytes);
          totalBytes += sink.bytes;
          manifest.push({ relativePath: rel, blob: null, size: sink.bytes, excluded: 'secret-file' });
        } else {
          const blob = `${String(manifest.length + 1).padStart(6, '0')}.bin`;
          const dest = path.join(absDir, blob);
          await pipeline(part.file, fs.createWriteStream(dest));
          if (part.file.truncated) throw tooLarge(limits.maxUploadBytes);
          const size = (await fsp.stat(dest)).size;
          totalBytes += size;
          manifest.push({ relativePath: rel, blob, size });
        }
      } else {
        part.file.resume();
        throw new ApiHttpError(400, 'invalid_request', `Unexpected file field "${part.fieldname}".`, 'Use "archive" for a ZIP file or "files" for folder uploads.');
      }
      if (totalBytes > limits.maxUploadBytes) throw tooLarge(limits.maxUploadBytes);
    }

    const kind = fields.kind;
    if (kind !== 'zip' && kind !== 'folder') {
      throw new ApiHttpError(400, 'invalid_request', 'Field "kind" must be "zip" or "folder" for uploads.', 'Choose ZIP or folder upload.');
    }
    if (kind === 'zip' && !zipSaved) {
      throw new ApiHttpError(400, 'invalid_request', 'No archive file was uploaded (field "archive").', 'Select a .zip file.');
    }
    if (kind === 'zip' && manifest.length) {
      throw new ApiHttpError(400, 'invalid_request', 'A ZIP upload must not include folder files.', 'Upload either a ZIP archive or a folder.');
    }
    if (kind === 'folder' && !manifest.length) {
      throw new ApiHttpError(400, 'invalid_request', 'No files were uploaded (field "files").', 'Select a folder that contains files.');
    }
    if (kind === 'folder' && zipSaved) {
      throw new ApiHttpError(400, 'invalid_request', 'A folder upload must not include an archive.', 'Upload either a ZIP archive or a folder.');
    }
    if (kind === 'folder') {
      const leftOut = fields.leftOut === undefined ? [] : parseLeftOut(fields.leftOut);
      await fsp.writeFile(path.join(absDir, FOLDER_MANIFEST), JSON.stringify([...manifest, ...leftOut]));
    }

    let name: string | null = null;
    if (fields.name !== undefined && fields.name.trim()) {
      name = fields.name.trim();
      if (name.length > 120) throw new ApiHttpError(400, 'invalid_request', 'Invalid body: name: must be at most 120 characters.');
    }
    let ignorePatterns: string[] | null = null;
    if (fields.ignorePatterns !== undefined) {
      ignorePatterns = fields.ignorePatterns
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (ignorePatterns.length > 200 || ignorePatterns.some((p) => p.length > 300)) {
        throw new ApiHttpError(400, 'invalid_request', 'Too many or too long ignore patterns (max 200 patterns of 300 characters).');
      }
    }
    const aiConsent = fields.aiConsent === undefined ? null : fields.aiConsent === 'true';
    if (fields.grantedFolder !== undefined && fields.grantedFolder !== 'true' && fields.grantedFolder !== 'false') {
      throw new ApiHttpError(400, 'invalid_request', 'Field "grantedFolder" must be "true" or "false".');
    }
    const grantedFolder = kind === 'folder' && fields.grantedFolder === 'true';
    const rootName = kind === 'folder' ? (manifest[0].relativePath.split('/')[0] ?? null) : null;
    return {
      kind,
      name,
      ignorePatterns,
      aiConsent,
      fileName,
      rootName: manifest.length > 0 && manifest[0].relativePath.includes('/') ? rootName : null,
      grantedFolder,
      fileCount: kind === 'zip' ? 1 : manifest.length,
      totalBytes,
    };
  } catch (err) {
    removeDir(absDir);
    throw err;
  }
}
