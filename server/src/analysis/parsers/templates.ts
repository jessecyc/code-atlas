/**
 * Pages that a server fills in and sends: which code sends which page, which page includes which, and where a form of
 * such a page goes. `<form method="post">` without an address goes back to the address that showed the page, and
 * `{{ url_for('add_task') }}` or `{% url 'add_task' %}` name the function or the route instead of the address.
 */
import type { ParsedFile, ParsedRoute, SymbolInfo } from '@codeatlas/shared';
import type { FileLink, FormSite } from './linkTypes.js';

interface TemplateFile {
  pf: ParsedFile;
  link: FileLink;
}
/** who sends a page: the function, or null for code outside of any function */
type SentBy = Map<string, (SymbolInfo | null)[]>;

export const TEMPLATE_FOLDER = /(^|\/)(templates|views|jinja2|pages)\//;
const VIEW_ENDINGS = ['', '.html', '.ejs', '.hbs', '.handlebars', '.njk', '.pug', '.jinja', '.jinja2', '.j2'];

export function settleTemplates(files: TemplateFile[], allPaths: Iterable<string>): void {
  const paths = [...allPaths].filter((p) => TEMPLATE_FOLDER.test(p));
  const sentBy: SentBy = new Map();
  for (const { pf, link } of files) {
    for (const t of link.templates) {
      const page = findTemplate(paths, t.name, pf.path);
      if (!page || page === pf.path) continue;
      if (!pf.imports.some((i) => i.resolvedPath === page)) pf.imports.push({ specifier: t.name, names: [], line: t.line, kind: 'dynamic', resolvedPath: page, isExternal: false, packageName: null, isDynamic: false });
      if (!t.part) sentBy.set(page, [...(sentBy.get(page) ?? []), t.scope]);
    }
  }
  const routes = files.flatMap((f) => f.pf.routes);
  for (const file of files) for (const form of file.link.forms) settleForm(file, form, routes, sentBy);
}

/** "blog/list.html" is the end of a path under a templates folder; the one nearest to the code wins when several fit */
function findTemplate(paths: string[], name: string, from: string): string | null {
  const wanted = name.replace(/^\.?\//, '');
  for (const ending of VIEW_ENDINGS) {
    const fits = paths.filter((p) => p.endsWith(`/${wanted}${ending}`) || p === wanted + ending);
    if (fits.length) return fits.sort((a, b) => shared(b, from) - shared(a, from) || a.length - b.length)[0];
  }
  return null;
}

const shared = (a: string, b: string): number => {
  const [x, y] = [a.split('/'), b.split('/')];
  let n = 0;
  while (n < x.length && x[n] === y[n]) n++;
  return n;
};

function settleForm({ pf }: TemplateFile, form: FormSite, routes: ParsedRoute[], sentBy: SentBy): void {
  const [answer] = routesOf(form, pf.path, routes, sentBy);
  const url = answer ? answer.path.replace(/<[^>]+>|\{[^}]+\}|:[A-Za-z_]\w*/g, '{id}') : null;
  pf.httpCalls.push({ method: form.method, url, line: form.line, via: 'form', fromSymbolId: null });
}

function routesOf(form: FormSite, page: string, routes: ParsedRoute[], sentBy: SentBy): ParsedRoute[] {
  const answers = (r: ParsedRoute) => r.method === form.method || r.method === 'ALL';
  if (form.endpoint) {
    const parts = form.endpoint.split(/[.:]+/);
    const fn = parts.at(-1)!;
    const named = routes.filter((r) => answers(r) && (r.name === fn || handlerName(r) === fn));
    const area = parts.length > 1 ? named.filter((r) => symbolPath(r).includes(parts.at(-2)!)) : [];
    return area.length ? area : named;
  }
  const senders = sentBy.get(page) ?? [];
  return routes.filter((r) => answers(r) && r.handlerSymbolId && senders.some((s) => s?.id === r.handlerSymbolId));
}

/** "sym:app/auth/routes.py#login" */
const symbolPath = (r: ParsedRoute): string => r.handlerSymbolId?.split('#')[0] ?? '';
const handlerName = (r: ParsedRoute): string => (r.handlerSymbolId?.split('#')[1] ?? r.handlerText).split('.').pop()!;
