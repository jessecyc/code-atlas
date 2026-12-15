/**
 * Outbound HTTP for GitHub import with SSRF defenses (BRD §17):
 *  - https only, allowlisted hosts only (api.github.com, codeload.github.com, github.com, and
 *    raw.githubusercontent.com for the files of a public repository's sub-folder)
 *  - redirects handled manually (at most 3), each target re-validated
 *  - DNS resolved before each request; private / loopback / link-local /
 *    CGNAT / ULA / multicast / reserved addresses are refused
 *  - the same check runs again at connect time via a custom `lookup`, so a
 *    DNS answer cannot change between the check and the connection (rebinding)
 *  - byte caps on every response body
 *
 * Credentials (GitHub token) are only ever sent to api.github.com and are
 * never included in errors or logs (callers build headers per URL; raw.githubusercontent.com
 * and codeload.github.com never receive them).
 */
import dns from 'node:dns';
import net from 'node:net';
import https from 'node:https';
import { createWriteStream } from 'node:fs';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { IncomingHttpHeaders } from 'node:http';
import type { Readable } from 'node:stream';
import { ImportError } from './errors.js';
import { formatBytes } from './collector.js';

export const ALLOWED_HOSTS: ReadonlySet<string> = new Set(['api.github.com', 'codeload.github.com', 'github.com', 'raw.githubusercontent.com']);
export const MAX_REDIRECTS = 3;

// ---------------------------------------------------------------------------
// Address classification
// ---------------------------------------------------------------------------

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    value = value * 256 + n;
  }
  return value >>> 0;
}

/** [network, prefixLength] pairs of IPv4 ranges that must never be fetched. */
const BLOCKED_V4: Array<[string, number]> = [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // CGNAT shared address space
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local (incl. cloud metadata 169.254.169.254)
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // TEST-NET-1
  ['192.88.99.0', 24], // 6to4 relay anycast
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24], // TEST-NET-3
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved + broadcast
];

function isBlockedV4(ip: string): boolean {
  const value = ipv4ToInt(ip);
  if (value === null) return true; // fail closed
  for (const [network, prefix] of BLOCKED_V4) {
    const base = ipv4ToInt(network)!;
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    if ((value & mask) >>> 0 === (base & mask) >>> 0) return true;
  }
  return false;
}

/** Parse an IPv6 address into 8 16-bit groups (handles "::" and an embedded dotted quad). */
function parseIPv6(ip: string): number[] | null {
  let text = ip;
  if (text.includes('%')) return null; // zone ids are never acceptable here
  let tailV4: number[] = [];
  const lastColon = text.lastIndexOf(':');
  if (text.slice(lastColon + 1).includes('.')) {
    const v4 = ipv4ToInt(text.slice(lastColon + 1));
    if (v4 === null) return null;
    tailV4 = [(v4 >>> 16) & 0xffff, v4 & 0xffff];
    text = `${text.slice(0, lastColon + 1)}0:0`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const parseGroups = (s: string) => (s === '' ? [] : s.split(':'));
  const head = parseGroups(halves[0]);
  const tail = halves.length === 2 ? parseGroups(halves[1]) : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  const out: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
    out.push(parseInt(g, 16));
  }
  if (tailV4.length) {
    out[6] = tailV4[0];
    out[7] = tailV4[1];
  }
  return out.length === 8 ? out : null;
}

function v4FromGroups(hi: number, lo: number): string {
  return `${hi >>> 8}.${hi & 0xff}.${lo >>> 8}.${lo & 0xff}`;
}

function isBlockedV6(ip: string): boolean {
  const g = parseIPv6(ip);
  if (!g) return true; // fail closed
  const allZeroUpTo = (n: number) => g.slice(0, n).every((x) => x === 0);
  if (g.every((x) => x === 0)) return true; // :: unspecified
  if (allZeroUpTo(7) && g[7] === 1) return true; // ::1 loopback
  if (allZeroUpTo(5) && g[5] === 0xffff) return isBlockedV4(v4FromGroups(g[6], g[7])); // ::ffff:a.b.c.d
  if (allZeroUpTo(6)) return isBlockedV4(v4FromGroups(g[6], g[7])); // ::a.b.c.d (deprecated)
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) {
    return isBlockedV4(v4FromGroups(g[6], g[7])); // NAT64 64:ff9b::/96
  }
  if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0x0001) return true; // local-use NAT64 64:ff9b:1::/48
  if (g[0] === 0x2002) return isBlockedV4(v4FromGroups(g[1], g[2])); // 6to4
  if (g[0] === 0x2001 && g[1] === 0x0000) return true; // Teredo (embeds obfuscated IPv4)
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation
  if (g[0] === 0x0100 && g.slice(1, 4).every((x) => x === 0)) return true; // discard-only 100::/64
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local (ULA)
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local (deprecated)
  if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  return false;
}

/**
 * True when the address must not be contacted: private, loopback, link-local,
 * CGNAT, ULA, multicast, reserved, documentation ranges, or not an IP at all
 * (fails closed).
 */
export function isPrivateAddress(address: string): boolean {
  const ip = address.trim().replace(/^\[|\]$/g, '');
  const family = net.isIP(ip);
  if (family === 4) return isBlockedV4(ip);
  if (family === 6) return isBlockedV6(ip);
  return true;
}

// ---------------------------------------------------------------------------
// URL and host validation
// ---------------------------------------------------------------------------

/** Throws unless the URL is https, on an allowlisted host, without credentials or custom port. */
export function assertAllowedUrl(url: URL): void {
  if (url.protocol !== 'https:') {
    throw new ImportError('blocked-url', 'Only https:// requests to GitHub are allowed.', 'Use a https://github.com/<owner>/<repo> URL.');
  }
  if (url.username || url.password) {
    throw new ImportError('blocked-url', 'URLs with embedded credentials are not allowed.', 'Remove the user:password@ part from the URL.');
  }
  if (url.port && url.port !== '443') {
    throw new ImportError('blocked-url', 'Custom ports are not allowed for GitHub requests.', 'Use the standard GitHub URL.');
  }
  if (!ALLOWED_HOSTS.has(url.hostname.toLowerCase())) {
    throw new ImportError(
      'blocked-host',
      'The request was redirected to a host that is not allowed (only GitHub hosts are contacted).',
      'Import from github.com, or download the repository as a ZIP and upload it.',
    );
  }
}

function blockedAddressError(): ImportError {
  return new ImportError(
    'blocked-address',
    'GitHub resolved to a private or reserved network address, so the request was refused.',
    'Check your DNS / proxy configuration, or download the repository ZIP and upload it instead.',
  );
}

/** Resolve all addresses for a host and refuse if any of them is non-public. */
export async function assertPublicHost(hostname: string): Promise<void> {
  if (net.isIP(hostname)) {
    if (isPrivateAddress(hostname)) throw blockedAddressError();
    return;
  }
  let addresses: dns.LookupAddress[];
  try {
    addresses = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  } catch (e) {
    throw networkError(e);
  }
  if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) throw blockedAddressError();
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;

/**
 * `lookup` hook for https.request: resolves, refuses non-public answers, and
 * hands the *validated* addresses to the socket so no second resolution happens.
 */
export function guardedLookup(hostname: string, options: dns.LookupOptions, callback: LookupCallback): void {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, []);
    const list = addresses as unknown as dns.LookupAddress[];
    if (list.length === 0 || list.some((a) => isPrivateAddress(a.address))) {
      const blocked = Object.assign(new Error(`refused non-public address for ${hostname}`), {
        code: 'EBLOCKEDADDRESS',
      }) as NodeJS.ErrnoException;
      return callback(blocked, []);
    }
    if (options.all) callback(null, list);
    else callback(null, list[0].address, list[0].family);
  });
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

export interface HttpResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: Readable;
}

/** Minimal GET transport; injectable so the GitHub flow can be tested offline. */
export type HttpTransport = (url: URL, headers: Record<string, string>, signal: AbortSignal) => Promise<HttpResponse>;

export function networkError(e: unknown): ImportError {
  const code = (e as NodeJS.ErrnoException | undefined)?.code;
  if (code === 'EBLOCKEDADDRESS') return blockedAddressError();
  return new ImportError(
    'network-error',
    `Could not reach GitHub${code ? ` (${code})` : ''}.`,
    'Check your internet connection or proxy settings and retry. If GitHub is unreachable from this computer, download the repository ZIP and upload it instead.',
    502,
  );
}

function httpsGet(agent: https.Agent | false): HttpTransport {
  return async (url, headers, signal) => {
    await assertPublicHost(url.hostname);
    return new Promise<HttpResponse>((resolve, reject) => {
      const req = https.request(
        url,
        {
          method: 'GET',
          headers,
          signal,
          agent,
          // validated again at connect time (also for every new socket of a keep-alive agent)
          lookup: guardedLookup as unknown as https.RequestOptions['lookup'],
        },
        (res) => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: res }),
      );
      req.on('error', reject);
      req.end();
    });
  };
}

/** Real HTTPS transport with DNS pre-check and connect-time address validation (one connection per request). */
export const httpsTransport: HttpTransport = httpsGet(false);

let pooledAgent: https.Agent | null = null;

/**
 * The same transport over a small keep-alive connection pool, for the many small requests of a sub-folder
 * import (one TLS handshake per host instead of one per file). Every new socket still goes through the
 * guarded DNS lookup; idle sockets do not keep the process alive.
 */
export const pooledHttpsTransport: HttpTransport = (url, headers, signal) => {
  pooledAgent ??= new https.Agent({ keepAlive: true, maxSockets: 8, maxFreeSockets: 8 });
  return httpsGet(pooledAgent)(url, headers, signal);
};

export interface SafeGetOptions {
  /** headers per URL (lets the caller send credentials only to api.github.com) */
  headersFor: (url: URL) => Record<string, string>;
  signal: AbortSignal;
  transport?: HttpTransport;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * GET with manual redirect handling: every hop is validated against the
 * allowlist before any connection is made; at most MAX_REDIRECTS hops.
 */
export async function safeGet(url: string | URL, opts: SafeGetOptions): Promise<HttpResponse & { finalUrl: URL }> {
  const transport = opts.transport ?? httpsTransport;
  let current = new URL(url.toString());
  for (let hop = 0; ; hop++) {
    assertAllowedUrl(current);
    const res = await transport(current, opts.headersFor(current), opts.signal);
    if (!REDIRECT_STATUSES.has(res.status)) return { ...res, finalUrl: current };
    res.body.resume(); // discard redirect body
    if (hop >= MAX_REDIRECTS) {
      throw new ImportError('too-many-redirects', 'GitHub redirected too many times.', 'Retry later or upload a ZIP instead.', 502);
    }
    const location = res.headers.location;
    if (!location) throw new ImportError('bad-redirect', 'GitHub sent a redirect without a target.', 'Retry later.', 502);
    try {
      current = new URL(location, current);
    } catch {
      throw new ImportError('bad-redirect', 'GitHub sent an invalid redirect target.', 'Retry later.', 502);
    }
  }
}

// ---------------------------------------------------------------------------
// Bounded body readers
// ---------------------------------------------------------------------------

/** Read a (small) response body as text, refusing more than maxBytes. */
export async function readBodyText(body: Readable, maxBytes: number): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of body) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    total += buf.length;
    if (total > maxBytes) {
      body.destroy();
      throw new ImportError('response-too-large', 'GitHub returned an unexpectedly large response.', 'Retry later.', 502);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks, total).toString('utf8');
}

/**
 * Read a response body into a Buffer, refusing more than maxBytes (`tooLarge` builds the error; the default
 * is a generic "unexpectedly large response").
 */
export async function readBodyBuffer(body: Readable, maxBytes: number, tooLarge?: () => Error): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of body) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    total += buf.length;
    if (total > maxBytes) {
      body.destroy();
      throw tooLarge ? tooLarge() : new ImportError('response-too-large', 'GitHub returned an unexpectedly large response.', 'Retry later.', 502);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks, total);
}

/** Stream a response body to a file, aborting once more than maxBytes arrive. */
export async function streamBodyToFile(body: Readable, filePath: string, maxBytes: number, signal: AbortSignal): Promise<number> {
  let total = 0;
  const limiter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      total += chunk.length;
      if (total > maxBytes) {
        cb(
          new ImportError(
            'download-too-large',
            `The repository archive is larger than the ${formatBytes(maxBytes)} download limit.`,
            'Import a smaller repository, upload a ZIP of the relevant folders, or raise CODEATLAS_MAX_UPLOAD_BYTES.',
            413,
          ),
        );
        return;
      }
      cb(null, chunk);
    },
  });
  await pipeline(body, limiter, createWriteStream(filePath, { flags: 'wx' }), { signal });
  return total;
}
