/**
 * Other companies and sites, in three groups that are never mixed: services the code connects to (a library made
 * for them, a request sent to them, or the default of a setting), addresses the code fills in, and addresses that
 * are only written somewhere.
 */
import type { BeforeRunFacts, FactRef, ServiceFacts, SettingFact } from '@codeatlas/shared';
import { resourceForHost, resourceForServicePackage, type ResourceRef } from '../resources.js';
import { escapeRegExp, folderOf, groupBy, nameOf, uniqueRefs, type FactsContext } from './context.js';
import { isCalledOptional } from './settings.js';
import type { Switches } from './switches.js';

/** address a service's own library talks to, and the name of the setting that usually holds its key */
const DETAILS: Record<string, { host?: string; key?: RegExp }> = {
  'ext:anthropic': { host: 'api.anthropic.com', key: /ANTHROPIC_API_KEY$/ },
  'ext:openai': { host: 'api.openai.com', key: /OPENAI_API_KEY$/ },
  'ext:google-ai': { host: 'generativelanguage.googleapis.com', key: /(GEMINI|GOOGLE)\w*_API_KEY$/ },
  'ext:mistral': { host: 'api.mistral.ai', key: /MISTRAL_API_KEY$/ },
  'ext:cohere': { host: 'api.cohere.com', key: /(COHERE|CO)_API_KEY$/ },
  'ext:groq': { host: 'api.groq.com', key: /GROQ_API_KEY$/ },
  'ext:replicate': { host: 'api.replicate.com', key: /REPLICATE_API_TOKEN$/ },
  'ext:huggingface': { host: 'huggingface.co', key: /^(HF|HUGGINGFACE|HUGGING_FACE)\w*TOKEN$/ },
  'ext:stripe': { host: 'api.stripe.com', key: /STRIPE_(SECRET|API)_KEY$/ },
  'ext:supabase': { key: /SUPABASE\w*_KEY$/ },
  'ext:aws': { key: /^AWS_SECRET_ACCESS_KEY$/ },
  'ext:twilio': { host: 'api.twilio.com', key: /TWILIO_AUTH_TOKEN$/ },
  'ext:sendgrid': { host: 'api.sendgrid.com', key: /SENDGRID_API_KEY$/ },
  'ext:resend': { host: 'api.resend.com', key: /RESEND_API_KEY$/ },
  'ext:slack': { host: 'slack.com', key: /SLACK\w*TOKEN$/ },
  'ext:discord': { host: 'discord.com', key: /DISCORD\w*TOKEN$/ },
  'ext:github': { host: 'api.github.com', key: /(GITHUB|GH)_TOKEN$/ },
};

const PRIVATE_HOST = /^(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
const PLACEHOLDER_HOST = /(^|\.)example\.(com|org|net)$|\.(example|invalid|test|local|localhost|internal)$/;
/** names of formats that look like addresses */
const FORMAT_HOST = /^(www\.w3\.org|schemas?\.[\w.-]+|json-schema\.org|json\.schemastore\.org)$/;

/** this computer, placeholder names and the names of file formats are not services */
export const isRealSite = (host: string): boolean => host.includes('.') && !PRIVATE_HOST.test(host) && !PLACEHOLDER_HOST.test(host) && !FORMAT_HOST.test(host);

export const hostOf = (url: string): string | null => /^(?:https?|wss?):\/\/(?:[^/@]*@)?([^/:?#]+)/i.exec(url)?.[1].toLowerCase() ?? null;

/** `before`: what "Before you run it" says about downloads and pages; a site it names there is not one that is only written somewhere */
export function buildServices(ctx: FactsContext, settings: SettingFact[], switches: Switches, before: Pick<BeforeRunFacts, 'fetchedAndRun' | 'pageLoads' | 'opens'>): ServiceFacts {
  const inFiles = inSettingsFiles(ctx);
  const connects = connections(ctx, settings);
  for (const a of inFiles.filter((x) => x.isRead)) {
    const id = resourceForHost(a.host)?.id ?? a.host;
    if (!connects.has(id)) connects.set(id, { name: Object.hasOwn(DETAILS, id) ? resourceForHost(a.host)!.name : a.host, host: a.host, keySetting: null, proof: [{ how: 'settings-file', detail: `address under ${a.key} in ${a.ref.path}`, ref: a.ref }] });
  }
  const written = ctx.found('addresses').filter((a) => isRealSite(a.host) && !connects.has(resourceForHost(a.host)?.id ?? ''));
  const filledIn = groupBy(
    written.filter((a) => a.blank && a.whole),
    (a) => a.host,
  );
  // a request in any file counts, also in a check or a helper script: then it is not true that nothing contacts the site
  const requests = ctx.found('requests', (p) => ctx.isOwn(p));
  const asked = new Set(requests.flatMap((r) => ctx.values(r.url, r)).flatMap((url) => hostOf(url) ?? []));
  const askingFiles = new Set(requests.map((r) => r.path));
  const told = new Set([...asked, ...[...before.fetchedAndRun, ...before.pageLoads, ...(before.opens ?? [])].map((x) => x.host)]);
  const rest = groupBy(
    written.filter((a) => !filledIn.has(a.host) && !told.has(a.host)),
    (a) => a.host,
  );
  return {
    connects: [...connects.values()].map((c) => {
      const onlyWhen = switches.behind(c.proof.filter((p) => p.how === 'library' || p.how === 'request').map((p) => p.ref));
      const ownServer = c.host ? publishedAs(ctx, c.host) : null;
      const key = settings.find((s) => s.name === c.keySetting);
      return { ...c, ...(onlyWhen ? { onlyWhen } : {}), ...(ownServer ? { ownServer } : {}), ...(key && isCalledOptional(ctx, key) ? { keyOptional: true as const } : {}) };
    }),
    builtAddresses: [...filledIn].map(([host, uses]) => {
      const notShown = !told.has(host) && uses.every((u) => !askingFiles.has(u.path));
      return { host, refs: uniqueRefs(uses.map((u) => ctx.ref(u.path, u.line))), ...(notShown ? { notShown } : {}) };
    }),
    inSettingsFiles: inFiles.filter((a) => !a.isRead).map(({ host, key, ref }) => ({ host, key, ref })),
    otherAddresses: [...rest].map(([host, uses]) => ({ host, count: uses.length, ref: ctx.ref(uses[0].path, uses[0].line) })).sort((a, b) => b.count - a.count || a.host.localeCompare(b.host)),
  };
}

/** `name = "shop-relay"` in wrangler.toml publishes that server as shop-relay.<account>.workers.dev */
function publishedAs(ctx: FactsContext, host: string): FactRef | null {
  const name = /^([\w-]+)\.[\w-]+\.workers\.dev$/.exec(host)?.[1];
  if (!name) return null;
  const setup = ctx.ownTexts(/(^|\/)wrangler\.toml$/).find(({ text }) => new RegExp(`^\\s*name\\s*=\\s*["']${escapeRegExp(name)}["']`, 'm').test(text));
  const main = setup && /^\s*main\s*=\s*["'](?:\.\/)?([^"']+)["']/m.exec(setup.text)?.[1];
  return main ? { path: [folderOf(setup.path), main].filter(Boolean).join('/'), line: null } : null;
}

type Connection = ServiceFacts['connects'][number];
type Proof = Connection['proof'][number];

/** the address under which GitHub tells the newest version of a program */
const NEWEST_RELEASE = /^https:\/\/(api\.)?github\.com\/.+\/releases(\/latest)?$/;

/** Services by their id on the map, where they have the same names. */
function connections(ctx: FactsContext, settings: SettingFact[]): Map<string, Connection> {
  const found = new Map<string, Connection>();
  const add = ({ id, name }: ResourceRef, host: string | null, proof: Proof) => {
    const known = found.get(id) ?? { name, host: DETAILS[id]?.host ?? host, keySetting: keySetting(settings, DETAILS[id]?.key), proof: [] };
    found.set(id, known);
    if (!known.proof.some((p) => p.ref.path === proof.ref.path && p.how === proof.how)) known.proof.push(proof);
  };
  const addHost = (host: string | null, proof: Proof) => {
    const service = host && isRealSite(host) && !/[*<]/.test(host) ? resourceForHost(host) : null;
    if (service) add(service, host, proof);
  };
  for (const p of ctx.parsed.filter((x) => ctx.isApp(x.path))) {
    for (const i of p.imports) {
      const service = i.isExternal && !i.typeOnly && i.packageName ? resourceForServicePackage(i.packageName) : null;
      if (service) add(service, null, { how: 'library', detail: `uses the library ${i.packageName}`, ref: ctx.fileRef(p.path, i.line) });
    }
  }
  for (const r of ctx.found('requests')) for (const url of ctx.values(r.url, r)) addHost(hostOf(url), { how: 'request', detail: NEWEST_RELEASE.test(url) ? 'asks there for the newest release' : 'sends a request', ref: ctx.ref(r.path, r.line) });
  for (const request of requestsOnMap(ctx)) add(request.service, request.host, request.proof);
  for (const s of settings) {
    if (s.whenMissing.kind === 'value') addHost(hostOf(s.whenMissing.value), { how: 'setting-default', detail: `default address of the setting ${s.name}`, ref: s.readAt[0] });
  }
  return found;
}

/** requests and downloads the map shows, also where the address is put together in several steps */
function requestsOnMap(ctx: FactsContext): { service: ResourceRef; host: string | null; proof: Proof }[] {
  const { edges, nodes } = ctx.input.ctx;
  return [...edges.values()]
    .filter((e) => e.kind === 'http' && e.target.startsWith('ext:') && e.source.startsWith('file:') && ctx.isApp(e.source.slice('file:'.length)))
    .flatMap((e) => {
      const { id, name } = nodes.get(e.target)!;
      const downloads = e.label.includes('downloads');
      return e.evidence.refs.slice(0, 1).map((r) => ({
        service: { id, name, kind: 'external' as const },
        host: /^[\w-]+(\.[\w-]+)+$/.exec(e.label)?.[0] ?? null,
        proof: { how: 'request' as const, detail: downloads ? 'downloads from it' : 'sends a request', ref: ctx.fileRef(r.path, r.startLine ?? 1) },
      }));
    });
}

function keySetting(settings: SettingFact[], key: RegExp | undefined): string | null {
  return key ? (settings.find((s) => key.test(s.name) || s.aliases.some((a) => key.test(a)))?.name ?? null) : null;
}

/** keys that hold a link for people or for the package tool, not an address a program uses */
const LINK_KEY = /^(homepage|url|repository|bugs|license|\$schema|\$id|schema|author|funding|documentation|docs|issues|source|changelog|registry|resolved|index|download)$/i;

/** addresses in the project's own setup files, which a program may read */
function inSettingsFiles(ctx: FactsContext): (ServiceFacts['inSettingsFiles'][number] & { isRead: boolean })[] {
  const out: { host: string; key: string; ref: FactRef; isRead: boolean }[] = [];
  const known = new Map<string, boolean>();
  const isRead = (key: string): boolean => {
    if (!known.has(key)) known.set(key, isReadByName(ctx, key));
    return known.get(key)!;
  };
  for (const { path } of ctx.ownTexts(/\.(json|toml|ya?ml|ini|cfg)$/i)) {
    const kind = ctx.files.get(path)?.fileClass;
    if (kind === 'data' || kind === 'ci' || ctx.isTest(path) || /\.lock$|-lock\./.test(nameOf(path))) continue;
    ctx.lines(path).forEach((text, i) => {
      const m = /^\s*["']?([\w.$-]+)["']?\s*[:=]\s*["']?((?:https?|wss?):\/\/[^"'\s,]+)/.exec(text);
      const host = m && hostOf(m[2]);
      if (m && host && isRealSite(host) && !LINK_KEY.test(m[1]) && !out.some((o) => o.host === host && o.key === m[1])) out.push({ host, key: m[1], ref: { path, line: i + 1 }, isRead: isRead(m[1]) });
    });
  }
  return out;
}

/** names that are used for many things; finding one in the code does not show that this address is read */
const EVERYDAY_KEY = /^(\w{1,4}|address|baseurl|base_url|endpoint|origin|server|source|target|value)$/i;

/** `package.notesApp.relayUrl`, `settings["relay_url"]`: the app reads the value under this key */
function isReadByName(ctx: FactsContext, key: string): boolean {
  if (EVERYDAY_KEY.test(key)) return false;
  const name = escapeRegExp(key);
  const read = new RegExp(`\\??\\.${name}\\b|\\[["']${name}["']\\]|\\bget\\(\\s*["']${name}["']`);
  return ctx.parsed.some((p) => /\.(py|[cm]?[jt]sx?)$/.test(p.path) && ctx.isApp(p.path) && read.test(ctx.contents.get(p.path) ?? ''));
}
