/**
 * Which database a program uses when its library works with several (SQLAlchemy, Prisma, Knex, plain SQL).
 *
 * The library does not say it, the connection address does: "sqlite:///data/app.db" in the code, "postgresql://..."
 * or a database image in a Compose file, or the provider of a Prisma schema. Every engine keeps the place it was
 * read from, so two engines are shown as "SQLite in config.py, PostgreSQL in docker-compose.yml".
 */
import { resourceForConnectionScheme, resourceForDataAccess, resourceForImage, SOME_DATABASE, type ResourceRef } from '../resources.js';
import type { BuildContext, FileEntry, Proof } from './context.js';
import type { DeploymentScan } from './deployment.js';
import { basename } from './util.js';

export interface Engine {
  resource: ResourceRef;
  /** "SQLite" */
  name: string;
  proof: Proof;
}

const ENGINE_NAMES: Record<string, string> = { 'store:sqlite': 'SQLite', 'store:postgresql': 'PostgreSQL', 'store:mysql': 'MySQL', 'store:mongodb': 'MongoDB' };
/**
 * An address with something behind the slashes, so a test such as `url.startsWith("sqlite://")` does not count, and
 * written out: one that is put together from pieces is often for a demo or a test run.
 */
const CONNECTION = /\b([a-z]+(?:\+[a-z0-9_]+)?):\/\/\/?[\w.%-]/gi;
const COMMENT = /^\s*(#|\/\/|\*|--)/;

/** Engines named by connection addresses and database images, each with the first place that names it. */
export function namedEngines(ctx: BuildContext, scan: DeploymentScan, isProduct: (f: FileEntry) => boolean): Engine[] {
  const out = new Map<string, Engine>();
  const add = (resource: ResourceRef | null, path: string, line: number) => {
    if (resource && ENGINE_NAMES[resource.id] && !out.has(resource.id)) out.set(resource.id, { resource, name: ENGINE_NAMES[resource.id], proof: { path, line } });
  };
  const isCompose = (f: FileEntry) => scan.composeFiles.includes(f.inv.path);
  // what the code says comes before what a Compose file sets
  for (const f of ctx.eligibleFiles().sort((a, b) => Number(isCompose(a)) - Number(isCompose(b)))) {
    const compose = isCompose(f);
    const prisma = /\.prisma$/i.test(f.inv.path);
    if (f.content === null || !(compose || prisma || isProduct(f))) continue;
    f.content.split(/\r?\n/).forEach((line, i) => {
      if (COMMENT.test(line)) return;
      for (const m of line.matchAll(CONNECTION)) add(resourceForConnectionScheme(m[1]), f.inv.path, i + 1);
      const provider = prisma ? /^\s*provider\s*=\s*"(\w+)"/.exec(line) : null;
      if (provider) add(resourceForConnectionScheme(provider[1]), f.inv.path, i + 1);
    });
  }
  for (const s of scan.compose) if (s.image) add(resourceForImage(s.image), s.path, s.line ?? 1);
  return [...out.values()];
}

/** "SQLite in config.py, PostgreSQL in docker-compose.yml" */
export function enginesText(engines: Engine[]): string {
  return engines.map((e) => `${e.name} in ${basename(e.proof.path)}`).join(', ');
}

/** store the library itself stands for (better-sqlite3 -> SQLite); null for a library that works with several engines */
export function engineOfLibrary(via: string): ResourceRef | null {
  const r = resourceForDataAccess(via);
  return r && ENGINE_NAMES[r.id] ? r : null;
}

/** The one engine when only one is named, else a database without a name; the engines say which ones. */
export function databaseFor(drivers: ResourceRef[], engines: Engine[]): ResourceRef {
  const ids = new Map([...drivers, ...engines.map((e) => e.resource)].map((r) => [r.id, r]));
  return ids.size === 1 ? [...ids.values()][0] : SOME_DATABASE;
}
