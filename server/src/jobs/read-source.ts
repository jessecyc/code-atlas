/**
 * Gets the files of a project from where they are: GitHub, an uploaded ZIP file or folder, a folder on this computer
 * or a bundled demo. Knows nothing about jobs or the database, because it runs in the thread that reads projects.
 */
import path from 'node:path';
import type { ProjectSource } from '@codeatlas/shared';
import type { ImportLimits } from '../config.js';
import { ImportError, importGitHub, importLocalPath, importUploadedFiles, importZip } from '../import/index.js';
import type { ImportOptions, RawSnapshot } from '../import/types.js';
import { readDemoManifest, resolveDemoVersion } from './demos.js';
import { ZIP_FILE, readFolderUpload } from './uploads.js';

export interface SourceRequest {
  source: ProjectSource;
  /** absolute folder of the stored upload (ZIP and folder uploads) */
  uploadDir: string | null;
  demoDir: string;
  limits: ImportLimits;
  /** read-only token, sent to api.github.com only */
  githubToken: string | null;
  /** why folders of this computer may not be read; null when they may */
  localPathRefusal: string | null;
}

/** Where the files came from, for the version and the project. */
export interface SourceInfo {
  label: string;
  commitSha: string | null;
  ref: string | null;
  sourceLinkBase: string | null;
  /** the source as it turned out to be: ref of a demo, visibility and folder of a repository */
  source: ProjectSource;
}

type Report = (message: string) => void;

/** What a version is called until its files are here, and afterwards when they say nothing better. */
export function provisionalLabel(source: ProjectSource): string {
  switch (source.kind) {
    case 'github':
      return source.ref ? `${source.ref}` : 'default branch';
    case 'zip':
      return source.fileName ? `Upload: ${source.fileName}` : 'ZIP upload';
    case 'folder':
      return 'Folder upload';
    case 'local-path':
      return 'Folder on this computer';
    case 'demo':
      return source.ref ? `Demo ${source.ref}` : 'Demo';
  }
}

export function uploadMissing(): ImportError {
  return new ImportError('upload_missing', 'The uploaded files are no longer there.', 'Choose "Update" and upload the ZIP file or folder again.', 409);
}

export async function readSource(req: SourceRequest, opts: Omit<ImportOptions, 'limits'>, report: Report): Promise<{ snapshot: RawSnapshot; info: SourceInfo }> {
  const { snapshot, label } = await importFiles(req, { ...opts, limits: req.limits }, report);
  return {
    snapshot,
    info: {
      label: label ?? versionLabel(req.source, snapshot),
      commitSha: snapshot.commitSha ?? null,
      ref: snapshot.resolvedRef ?? req.source.ref ?? null,
      sourceLinkBase: snapshot.sourceLinkBase ?? null,
      source: resolvedSource(req.source, snapshot),
    },
  };
}

async function importFiles(req: SourceRequest, opts: ImportOptions, report: Report): Promise<{ snapshot: RawSnapshot; label?: string }> {
  const { source } = req;
  switch (source.kind) {
    case 'github': {
      if (!source.url) throw new ImportError('invalid_source', 'The address of the GitHub project is missing.', 'Add the project again.');
      report('Downloading the project from GitHub');
      return { snapshot: await importGitHub(source.url, source.ref, { ...opts, githubToken: req.githubToken ?? undefined, subdir: source.subdir ?? null }) };
    }
    case 'zip': {
      if (!req.uploadDir) throw uploadMissing();
      report('Opening the ZIP file');
      try {
        return { snapshot: await importZip(path.join(req.uploadDir, ZIP_FILE), opts) };
      } catch (err) {
        throw (err as NodeJS.ErrnoException)?.code === 'ENOENT' ? uploadMissing() : err;
      }
    }
    case 'folder': {
      if (!req.uploadDir) throw uploadMissing();
      report('Listing files');
      const files = await readFolderUpload(req.uploadDir).catch(() => {
        throw uploadMissing();
      });
      return { snapshot: await importUploadedFiles(files, opts) };
    }
    case 'local-path': {
      if (req.localPathRefusal) throw new ImportError('local_path_disabled', 'Reading a folder of this computer is turned off.', req.localPathRefusal, 403);
      if (!source.localPath) throw new ImportError('invalid_source', 'The folder of this project is missing.', 'Add the folder again.');
      report('Listing files');
      return { snapshot: await importLocalPath(source.localPath, { ...opts, subdir: source.subdir ?? null }) };
    }
    case 'demo':
      report('Listing files');
      return importDemo(req, opts);
  }
}

async function importDemo({ source, demoDir }: SourceRequest, opts: ImportOptions): Promise<{ snapshot: RawSnapshot; label: string }> {
  const manifest = source.demoId ? readDemoManifest(demoDir, source.demoId) : null;
  if (!manifest) throw new ImportError('demo_not_found', `Demo "${source.demoId ?? ''}" is not available.`, 'Choose a demo from the library.', 404);
  const version = resolveDemoVersion(demoDir, manifest, source.ref);
  if (!version) {
    throw new ImportError(
      'demo_version_not_found',
      `Demo "${manifest.id}" has no version "${source.ref ?? ''}".`,
      `Available versions: ${manifest.versions.map((v) => v.ref).join(', ')}.`,
      404,
    );
  }
  const snapshot = await importLocalPath(version.dir, opts);
  const named = version.label && version.label !== version.ref;
  const label = !named ? version.ref : version.label.startsWith(version.ref) ? version.label : `${version.ref}: ${version.label}`;
  return { snapshot: { ...snapshot, rootName: manifest.id, resolvedRef: version.ref, sourceLinkBase: null }, label };
}

function versionLabel(source: ProjectSource, snapshot: RawSnapshot): string {
  if (source.kind !== 'github') return provisionalLabel(source);
  const ref = snapshot.resolvedRef ?? source.ref ?? 'default branch';
  return snapshot.commitSha ? `${ref} @ ${snapshot.commitSha.slice(0, 7)}` : ref;
}

function resolvedSource(asked: ProjectSource, snapshot: RawSnapshot): ProjectSource {
  const source = { ...asked };
  if (source.kind === 'demo' && snapshot.resolvedRef) source.ref = snapshot.resolvedRef;
  if (source.kind === 'github') {
    // visibility as seen by this import (a download without a token proves that the repository is public)
    if (typeof snapshot.private === 'boolean') source.private = snapshot.private;
    // a folder named by a /tree/ or /blob/ link that was resolved during the import
    if (!source.subdir && snapshot.subdir) source.subdir = snapshot.subdir;
  }
  return source;
}
