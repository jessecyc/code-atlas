/**
 * Safe Markdown renderer: react-markdown never renders raw HTML (no rehype-raw),
 * images from arbitrary sources are not auto-loaded (BRD section 17: do not
 * auto-load external content), and link targets are checked by resolving them
 * against the page origin (see resolveLink):
 *  - only http(s) URLs, absolute paths, "#fragment" and "?query" are allowed;
 *  - anything that resolves to ANOTHER origin — including protocol-relative
 *    "//host/..." and "/\host/..." targets, which browsers treat as external —
 *    opens in a new tab with noopener noreferrer nofollow and shows the real URL;
 *  - same-origin targets stay in the app tab.
 * With links="inert" (repository-derived text such as documented claims) links
 * are not clickable at all: the text is shown followed by the target in code.
 */
import type { ReactNode } from 'react';
import type { ElementContent } from 'hast';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

export type LinkPolicy = 'safe' | 'inert';

export interface ResolvedLink {
  /** href to render (absolute for external targets, so the real destination is visible) */
  href: string;
  /** true when the target is on another origin than the app */
  external: boolean;
}

/**
 * Classify a Markdown link target against `base` (the current page URL). Returns null for targets
 * that must not become links (javascript:, data:, mailto:, bare relative paths, malformed URLs).
 */
export function resolveLink(href: string | null | undefined, base: string): ResolvedLink | null {
  if (!href) return null;
  // The URL parser removes tabs / newlines anywhere and trims C0 controls and spaces, so normalise the
  // same way first: "/\t/evil.example" must be seen as the protocol-relative "//evil.example".
  const cleaned = href.replace(/[\t\n\r]/g, '').replace(/^[\u0000- ]+|[\u0000- ]+$/g, '');
  // eslint-disable-next-line no-control-regex
  if (!cleaned || /[\u0000-\u001f\u007f]/.test(cleaned)) return null;
  if (!/^(https?:\/\/|\/|#|\?)/i.test(cleaned)) return null;
  let url: URL;
  let baseUrl: URL;
  try {
    baseUrl = new URL(base);
    url = new URL(cleaned, baseUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.origin !== baseUrl.origin) return { href: url.href, external: true };
  return { href: cleaned, external: false };
}

function currentBase(): string {
  return typeof window !== 'undefined' && window.location ? window.location.href : 'http://127.0.0.1/';
}

/** plain text of simple link children (used to avoid repeating an autolinked URL) */
function plainText(node: ReactNode): string | null {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node) && node.every((n) => typeof n === 'string' || typeof n === 'number')) return node.join('');
  return null;
}

const isBlank = (n: ElementContent): boolean => n.type === 'text' && !n.value.trim();
/** a picture, or a link around nothing but pictures (the badges at the top of a README) */
const isPicture = (n: ElementContent): boolean =>
  n.type === 'element' && (n.tagName === 'img' || (n.tagName === 'a' && n.children.length > 0 && n.children.every((c) => isBlank(c) || isPicture(c))));
/** A paragraph of badges ("build passing", "license MIT") says nothing that can be read: it is left out. */
export function onlyPictures(children: readonly ElementContent[]): boolean {
  return children.some(isPicture) && children.every((c) => isBlank(c) || isPicture(c));
}

/**
 * Pictures are never loaded: a picture is its description (alt text) in quiet text, a link around pictures leads
 * nowhere new, and a paragraph that holds only pictures is left out.
 */
export function Markdown({ children, className, links = 'safe' }: { children: string; className?: string; links?: LinkPolicy }) {
  return (
    <div className={`markdown ${className ?? ''}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          p: ({ node, children: c }) => (node && onlyPictures(node.children) ? null : <p>{c}</p>),
          a: ({ node, href, children: c }) => {
            if (node && isPicture(node)) return <>{c}</>;
            if (links === 'inert') {
              const target = (href ?? '').trim();
              const text = plainText(c);
              return (
                <span className="md-link-inert">
                  {c}
                  {target && text !== target ? (
                    <>
                      {' '}(<code>{target}</code>)
                    </>
                  ) : null}
                </span>
              );
            }
            const link = resolveLink(href, currentBase());
            if (!link) return <span>{c}</span>;
            return link.external ? (
              <a href={link.href} target="_blank" rel="noopener noreferrer nofollow" title={link.href}>
                {c}
              </a>
            ) : (
              <a href={link.href}>{c}</a>
            );
          },
          img: ({ alt }) => (alt?.trim() ? <span className="md-picture">{alt.trim()}</span> : null),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
