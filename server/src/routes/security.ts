/**
 * Local trust boundary hardening (BRD section 17):
 *  - security headers on every response (CSP for the SPA, nosniff, no-referrer, frame denial);
 *  - when bound to loopback, requests must carry a loopback Host header (blocks DNS-rebinding);
 *  - state-changing requests must come from this server's own origin: the Origin header (when sent)
 *    must equal scheme + host + port of the request exactly, and Sec-Fetch-Site (when sent) must be
 *    "same-origin" or "none". Any other origin is refused, including other loopback ports and
 *    *.localhost hosts (blocks CSRF from other local web apps / dev servers, e.g. a page silently
 *    resetting the profile or uploading an archive). The Vite dev proxy keeps the browser's Host header
 *    (changeOrigin: false), so dev requests from http://127.0.0.1:5173 match exactly as well.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ServerOptions } from '../services/types.js';
import { errorBody } from './errors.js';

export const CONTENT_SECURITY_POLICY =
  "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; " +
  "font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

export function isLoopbackHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '::1' || /^127(?:\.\d{1,3}){3}$/.test(h) || h.endsWith('.localhost');
}

/** hostname part of a Host header value ("127.0.0.1:4317", "[::1]:4317", "localhost") */
export function hostnameOf(hostHeader: string): string {
  const h = hostHeader.trim();
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    return end > 0 ? h.slice(0, end + 1) : h;
  }
  const i = h.lastIndexOf(':');
  return i > 0 && h.indexOf(':') === i ? h.slice(0, i) : h;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Sec-Fetch-Site values a state-changing request may carry ("none" = user-initiated navigation). */
const ALLOWED_FETCH_SITES = new Set(['same-origin', 'none']);

/**
 * Canonical "scheme://host[:port]" of an origin (default ports dropped, host lower-cased), or null
 * when it is not a valid http(s) origin.
 */
export function canonicalOrigin(origin: string): string | null {
  try {
    const u = new URL(origin);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username || u.password || (u.pathname !== '/' && u.pathname !== '') || u.search || u.hash) return null;
    return `${u.protocol}//${u.host.toLowerCase()}`;
  } catch {
    return null;
  }
}

/** The origin a same-origin browser request to this server carries: request scheme + Host header. */
export function expectedOrigin(protocol: string, hostHeader: string): string | null {
  const host = hostHeader.trim();
  if (!host || /[\s/@?#]/.test(host)) return null;
  return canonicalOrigin(`${protocol === 'https' ? 'https' : 'http'}://${host}`);
}

/**
 * True when a state-changing request may proceed: no Origin header (non-browser clients such as curl
 * or tests), or an Origin that is exactly this request's own origin.
 */
export function isSameOriginRequest(originHeader: string | undefined, protocol: string, hostHeader: string): boolean {
  if (originHeader === undefined) return true;
  if (originHeader === 'null') return false;
  const actual = canonicalOrigin(originHeader);
  const expected = expectedOrigin(protocol, hostHeader);
  return actual !== null && expected !== null && actual === expected;
}

export function registerSecurity(app: FastifyInstance, opts: Pick<ServerOptions, 'loopback'>): void {
  app.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply) => {
    const host = req.headers.host ?? '';
    if (opts.loopback && host && !isLoopbackHostname(hostnameOf(host))) {
      return reply
        .status(403)
        .send(errorBody('forbidden_host', 'Requests must address this server as localhost / 127.0.0.1.', 'Open CodeAtlas at http://127.0.0.1 (or localhost) with the configured port.'));
    }
    if (!SAFE_METHODS.has(req.method)) {
      const site = req.headers['sec-fetch-site'];
      if (typeof site === 'string' && !ALLOWED_FETCH_SITES.has(site.toLowerCase())) {
        return reply
          .status(403)
          .send(errorBody('forbidden_origin', 'Requests from other sites or origins are not allowed.', 'Use the CodeAtlas web interface at the address this server runs on.'));
      }
      const origin = req.headers.origin;
      if (!isSameOriginRequest(origin, req.protocol, host)) {
        return reply
          .status(403)
          .send(
            errorBody(
              'forbidden_origin',
              'Requests from other origins are not allowed.',
              'Use the CodeAtlas web interface at the address this server runs on (other local ports and *.localhost pages are refused).',
            ),
          );
      }
    }
  });

  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    reply.header('Cross-Origin-Resource-Policy', 'same-origin');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    return payload;
  });
}
