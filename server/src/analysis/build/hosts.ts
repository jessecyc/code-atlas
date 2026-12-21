/**
 * Web addresses written in the code, and what the code does with them.
 *
 *   contacted  the address reaches a request (see trace.ts)
 *   loaded     a page loads something from it: a script, a picture, a style sheet
 *   mentioned  everything else: links, messages, help texts
 *
 * Only the first kind says that the program gets in touch with someone. An address in a file that also sends
 * requests is not enough: most of those are links.
 */
import type { ParsedCall } from '@codeatlas/shared';
import type { BuildContext, Proof } from './context.js';
import { functionAt, insideString, ValueTracer, type CodeText } from './trace.js';

interface HostPlace extends Proof {
  host: string;
  use: 'contacted' | 'loaded' | 'mentioned';
  /** line that sends the request */
  sentAt: Proof | null;
  /** function the address is written in */
  fromSymbolId: string | null;
}

const ADDRESS = /https?:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?=[/:?#'"`\s)\\{$]|$)/gi;
const HTTP_PACKAGE = /^((node:)?https?|axios|got|ky|undici|node-fetch|cross-fetch|superagent|needle|httpx2?|requests|aiohttp|urllib3?|python:(urllib|http|requests)(\..+)?)$/;
const REQUEST_FUNCTION = /^((window|globalThis|self)\.)?(fetch|axios|got|ky|needle|superagent|urlopen)$/;
const REQUEST_METHOD = /\.(get|post|put|patch|delete|head|request|stream|send|urlopen|urlretrieve)$/;
/** a client that is bound to one address */
const CLIENT_FACTORY = /^((axios|ky)\.create|got\.extend|httpx2?\.(Client|AsyncClient)|aiohttp\.ClientSession)$/;
/** what a page or a message shows; the address is not used */
const SHOWN = /^(default|href|label|title|description|message|help)$/;

/** a request of fetch or of an HTTP package the file imports; a method called `get` alone is not enough */
function isRequest(code: CodeText, call: ParsedCall): boolean {
  const callee = call.callee.replace(/^(await|new)\s+/, '');
  return REQUEST_FUNCTION.test(callee) || CLIENT_FACTORY.test(callee) || (REQUEST_METHOD.test(callee) && code.parsed.imports.some((i) => HTTP_PACKAGE.test(i.packageName ?? i.specifier)));
}

/** Every web address written in program files, in file order. */
export function findHosts(ctx: BuildContext): HostPlace[] {
  const tracer = new ValueTracer(ctx, { isCall: isRequest, isFunction: (name) => name === 'fetch', ignoredNames: SHOWN });
  return ctx
    .eligibleFiles()
    .filter((f) => f.inv.fileClass === 'source' || f.inv.fileClass === 'notebook')
    .flatMap((f) => {
      const path = f.inv.path;
      const page = /\.(html?|vue|svelte)$/i.test(path) ? addressesInPage(path, f.content ?? '') : [];
      const code = /\.html?$/i.test(path) ? null : tracer.file(path);
      return code ? [...page, ...addressesInCode(ctx, tracer, code)] : page;
    });
}

function addressesInCode(ctx: BuildContext, tracer: ValueTracer, code: CodeText): HostPlace[] {
  const path = code.parsed.path;
  return code.lines.flatMap((text, i) =>
    [...text.matchAll(ADDRESS)]
      .filter((m) => insideString(text, m.index, code.parsed.language === 'python'))
      .map((m): HostPlace => {
        const sentAt = tracer.callFor(code, i + 1, m.index);
        const loads = /(^|\s)(src|srcSet)=\{?["'`]?$|\b(import|from)\s*\(?\s*["']$/.test(text.slice(0, m.index));
        return { path, line: i + 1, host: m[1].toLowerCase(), use: sentAt ? 'contacted' : loads ? 'loaded' : 'mentioned', sentAt, fromSymbolId: functionAt(ctx, path, i + 1)?.id ?? null };
      }),
  );
}

/** what the browser loads by itself when it shows the page */
const LOADING_TAG = /<(script|img|iframe|source|video|audio|embed)\b[^>]*$|<link\b(?=[^>]*\brel\s*=\s*["']?[^"'>]*(stylesheet|icon|preload|modulepreload))[^>]*$/i;

function addressesInPage(path: string, content: string): HostPlace[] {
  return content.split('\n').flatMap((text, i) =>
    [...text.matchAll(ADDRESS)].map((m): HostPlace => {
      const tag = text.slice(0, m.index).replace(/^.*(?=<\w+\b)/, '');
      // rel="stylesheet" may stand behind the address
      const whole = /^<link\b/i.test(tag) ? `${tag} ${text.slice(m.index).split('>')[0]}` : tag;
      return { path, line: i + 1, host: m[1].toLowerCase(), use: LOADING_TAG.test(whole) ? 'loaded' : 'mentioned', sentAt: null, fromSymbolId: null };
    }),
  );
}
