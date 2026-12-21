/**
 * Imports by web address: `import { marked } from "/vendor/marked.js"` is not a missing file when a route of this
 * project answers that address with a file of an installed package, or with a file of its own.
 */
import type { ParsedRoute } from '@codeatlas/shared';
import { joinPath } from './common.js';
import type { Project, ProjectFile } from './callers.js';
import { jsPackageName } from './resolve.js';
import { openPlace } from './values.js';

interface ServingRoute {
  route: ParsedRoute;
  path: string;
}

export function servedImports(project: Project): void {
  const serving = new Map<string, ServingRoute>();
  for (const file of project.files) {
    for (const meta of file.link.routes) {
      const serves = meta.sends ? servedFile(project, file, meta.sends) : null;
      if (!serves) continue;
      meta.route.serves = serves;
      if (meta.route.method === 'GET' && !serving.has(meta.route.path)) serving.set(meta.route.path, { route: meta.route, path: file.pf.path });
    }
  }
  if (!serving.size) return;
  for (const file of project.files) {
    for (const i of file.pf.imports) {
      const from = i.resolvedPath || !i.specifier.startsWith('/') ? undefined : serving.get(i.specifier.replace(/[?#].*$/, ''));
      if (!from?.route.serves) continue;
      i.servedBy = { path: from.path, line: from.route.line, route: `${from.route.method} ${from.route.path}` };
      i.resolvedPath = from.route.serves.file;
      i.packageName = from.route.serves.packageName;
      i.isExternal = i.packageName !== null;
      for (const b of file.link.bindings.values()) if (b.specifier === i.specifier) b.resolvedPath = i.resolvedPath;
    }
  }
}

function servedFile(project: Project, file: ProjectFile, sends: NonNullable<ProjectFile['link']['routes'][number]['sends']>): ParsedRoute['serves'] | null {
  const text = project.values.render(sends, openPlace(file.link, null));
  if (!text?.literal) return null;
  const path = text.text.replace(/\\/g, '/');
  const inPackage = /(?:^|\/)node_modules\/(.+)$/.exec(path)?.[1];
  if (inPackage) return { file: null, packageName: jsPackageName(inPackage) };
  const own = joinPath(path);
  return own && project.context.paths.has(own) ? { file: own, packageName: null } : null;
}
