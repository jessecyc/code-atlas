/** Which databases the app keeps data in, and where. */
import type { DataFacts, FactRef, SettingFact } from '@codeatlas/shared';
import { composeEnvironment, isSecretName } from './settings.js';
import type { FactsContext } from './context.js';
import { placesOf } from './places.js';
import type { Switches } from './switches.js';

const NAME_OF_SCHEME: Record<string, string> = {
  sqlite: 'SQLite', file: 'SQLite', postgres: 'PostgreSQL', postgresql: 'PostgreSQL', mysql: 'MySQL', mariadb: 'MariaDB', mongodb: 'MongoDB', redis: 'Redis', rediss: 'Redis', mssql: 'SQL Server', cockroachdb: 'CockroachDB', clickhouse: 'ClickHouse', duckdb: 'DuckDB',
};
const ADDRESS = /^(sqlite|postgres|postgresql|mysql|mariadb|mongodb|redis|rediss|mssql|cockroachdb|clickhouse|duckdb)(?:\+[\w.]+)?:\/\/(.*)$/i;

/** libraries that only exist to talk to one kind of database */
const DRIVER: Record<string, string> = {
  pg: 'PostgreSQL', postgres: 'PostgreSQL', psycopg: 'PostgreSQL', psycopg2: 'PostgreSQL', asyncpg: 'PostgreSQL', mysql: 'MySQL', mysql2: 'MySQL', pymysql: 'MySQL', aiomysql: 'MySQL',
  mongodb: 'MongoDB', mongoose: 'MongoDB', pymongo: 'MongoDB', motor: 'MongoDB', redis: 'Redis', ioredis: 'Redis', tedious: 'SQL Server', '@neondatabase/serverless': 'PostgreSQL',
};

type Place = DataFacts['databases'][number]['places'][number];

export function buildDatabases(ctx: FactsContext, settings: SettingFact[], switches: Switches): DataFacts['databases'] {
  const found = new Map<string, Place[]>();
  /** where the code opens it */
  const opened = new Map<string, FactRef[]>();
  const opens = (name: string, ref: FactRef) => opened.set(name, [...(opened.get(name) ?? []), ref]);
  const add = (name: string, place: string, orSetting: string | null, ref: FactRef) => {
    const places = found.get(name) ?? found.set(name, []).get(name)!;
    const same = places.find((p) => p.place === place);
    if (same) same.orSetting ??= orSetting;
    else places.push({ place, orSetting, ref });
  };
  for (const s of settings) {
    const address = s.whenMissing.kind === 'value' ? splitAddress(s.whenMissing.value) : null;
    if (address) add(address.name, address.place, s.name, s.readAt[0]);
  }
  for (const d of ctx.found('databases')) {
    const values = ctx.values(d.place, d);
    const addresses = values.map(splitAddress).filter((a) => a !== null);
    for (const name of new Set([...addresses.map((a) => a.name), ...(d.engine ? [d.engine] : [])])) opens(name, ctx.ref(d.path, d.line));
    for (const a of addresses) add(a.name, a.place, settingIn(values), ctx.ref(d.path, d.line));
    if (d.engine) for (const p of placesOf(values.filter((v) => v !== ':memory:'))) if (p.place) add(d.engine, p.place, p.setting, ctx.ref(d.path, d.line));
  }
  addWrittenAddresses(ctx, settings, add);
  for (const p of ctx.parsed) {
    if (!ctx.isApp(p.path)) continue;
    for (const i of p.imports) {
      const name = i.isExternal && i.packageName ? DRIVER[i.packageName] : undefined;
      if (!name) continue;
      opens(name, ctx.fileRef(p.path, i.line));
      if (!found.has(name)) add(name, '', addressSetting(settings, name), ctx.fileRef(p.path, i.line));
    }
  }
  const compose = new Set(ctx.manifests.filter((m) => m.ecosystem === 'compose').map((m) => m.path));
  return [...found].map(([name, places]) => {
    const onlyWhen = switches.behind(opened.get(name) ?? []);
    const withDocker = !onlyWhen && found.size > 1 && places.every((p) => compose.has(p.ref.path));
    return { name, places, ...(onlyWhen ? { onlyWhen } : {}), ...(withDocker ? { withDocker } : {}) };
  });
}

/** addresses in compose files and settings templates, for settings the app reads */
function addWrittenAddresses(ctx: FactsContext, settings: SettingFact[], add: (name: string, place: string, orSetting: string | null, ref: FactRef) => void): void {
  for (const m of ctx.manifests.filter((x) => x.ecosystem === 'compose')) {
    for (const e of composeEnvironment(ctx.contents.get(m.path) ?? '')) {
      const address = e.value ? splitAddress(e.value) : null;
      if (address && isRead(settings, e.name)) add(address.name, address.place, e.name, { path: m.path, line: e.line });
    }
  }
  for (const s of settings) {
    const at = s.documentedAt;
    if (!at?.line || s.whenMissing.kind === 'value') continue;
    // a key that is commented out is only an example
    const value = /^\s*(?:export\s+)?\w+\s*=\s*["']?([^"'\s#]+)/.exec(ctx.lines(at.path)[at.line - 1] ?? '')?.[1];
    const address = value ? splitAddress(value) : null;
    if (address) add(address.name, address.place, s.name, at);
  }
}

const isRead = (settings: SettingFact[], name: string): boolean => settings.some((s) => s.name === name || s.aliases.includes(name));

/** "postgresql+psycopg://user:secret@db:5432/app" -> PostgreSQL at db:5432/app (the sign-in part is never kept) */
function splitAddress(value: string): { name: string; place: string } | null {
  const m = ADDRESS.exec(value);
  if (!m) return null;
  const scheme = m[1].toLowerCase();
  const rest = m[2].replace(/^[^@/]*@/, '').replace(/\?.*$/, '');
  const place = scheme === 'sqlite' || scheme === 'duckdb' ? rest.replace(/^\/(?!\/)/, '') : rest;
  return /[*<\0{$]|REDACTED|:memory:/.test(place) || !place ? null : { name: NAME_OF_SCHEME[scheme], place };
}

const settingIn = (values: string[]): string | null => /^<(\w+)>$/.exec(values.find((v) => v.startsWith('<')) ?? '')?.[1] ?? null;

/** the setting that holds the address when the code has no default for it */
function addressSetting(settings: SettingFact[], database: string): string | null {
  const own = database === 'Redis' ? /REDIS/ : database === 'MongoDB' ? /MONGO/ : /(DATABASE|DB|POSTGRES|PG|MYSQL)_?UR[IL]$|^PG(HOST|DATABASE)$/;
  return settings.find((s) => own.test(s.name) && /UR[IL]|HOST|DSN|^PG/.test(s.name) && !isSecretName(s.name))?.name ?? null;
}
