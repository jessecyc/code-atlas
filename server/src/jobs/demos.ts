/**
 * Bundled demo repositories: demo/<id>/demo.json = { id, name, description, archetype, versions: [{ ref, dir, label }] }.
 * Importing a demo uses versions[0]; refreshing with { ref } imports the matching version (Scenario E).
 * Demo source trees are imported read-only via importLocalPath, never executed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { DemoInfo } from '@codeatlas/shared';

const versionSchema = z.object({
  ref: z.string().min(1).max(100),
  dir: z.string().min(1).max(300),
  label: z.string().max(200).default(''),
});

const manifestSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
  name: z.string().min(1).max(200),
  description: z.string().max(4000).default(''),
  archetype: z.string().max(200).default(''),
  versions: z.array(versionSchema).min(1),
});

export type DemoManifest = z.infer<typeof manifestSchema>;

export interface DemoVersion {
  ref: string;
  label: string;
  /** absolute directory of this version's source tree */
  dir: string;
}

const SKIP_DIRS = new Set(['node_modules', '.git', '__pycache__', '.venv', 'dist', 'build']);
const MAX_COUNT = 50_000;

function countFiles(dir: string): number {
  let n = 0;
  const stack = [dir];
  while (stack.length && n < MAX_COUNT) {
    const d = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) stack.push(path.join(d, e.name));
      } else if (e.isFile()) n++;
    }
  }
  return n;
}

function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export function readDemoManifest(demoDir: string, id: string): DemoManifest | null {
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)) return null;
  const file = path.join(demoDir, id, 'demo.json');
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  try {
    const parsed = manifestSchema.safeParse(JSON.parse(raw));
    if (!parsed.success || parsed.data.id !== id) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

let listCache: { demoDir: string; at: number; demos: DemoInfo[] } | null = null;

export function listDemos(demoDir: string): DemoInfo[] {
  if (listCache && listCache.demoDir === demoDir && Date.now() - listCache.at < 10_000) return listCache.demos;
  let ids: string[] = [];
  try {
    ids = fs
      .readdirSync(demoDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  } catch {
    ids = [];
  }
  const demos: DemoInfo[] = [];
  for (const id of ids) {
    const m = readDemoManifest(demoDir, id);
    if (!m) continue;
    const first = resolveDemoVersion(demoDir, m, undefined);
    demos.push({
      id: m.id,
      name: m.name,
      description: m.description,
      archetype: m.archetype,
      fileCount: first ? countFiles(first.dir) : 0,
      versions: m.versions.map((v) => ({ ref: v.ref, label: v.label || v.ref })),
    });
  }
  listCache = { demoDir, at: Date.now(), demos };
  return demos;
}

/** Resolve a version (first when ref is undefined). Null when ref is unknown or the directory is unsafe/missing. */
export function resolveDemoVersion(demoDir: string, manifest: DemoManifest, ref: string | undefined | null): DemoVersion | null {
  const v = ref ? manifest.versions.find((x) => x.ref === ref) : manifest.versions[0];
  if (!v) return null;
  const root = path.resolve(demoDir, manifest.id);
  const dir = path.resolve(root, v.dir);
  if (!isInside(root, dir)) return null;
  try {
    if (!fs.statSync(dir).isDirectory()) return null;
  } catch {
    return null;
  }
  return { ref: v.ref, label: v.label || v.ref, dir };
}

/** test hook */
export function clearDemoCache(): void {
  listCache = null;
}
