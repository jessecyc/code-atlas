/**
 * Documentation-vs-source contradictions (BRD FR-03 "detect architectural contradictions
 * between README, comments, configuration and code").
 *
 * A README/docs line that names a technology (PostgreSQL, Redis, React, Django, Kafka, ...)
 * which is neither declared in a manifest/config nor used in analyzed source becomes a
 * Contradiction, with the claim's line as claimRef and the evidence of what IS used
 * (e.g. the actual datastore) as findingRefs. Hedged lines ("planned", "instead of",
 * "optional", "unlike" ...) are reported with severity 'info' instead of 'warning'.
 */
import type { Contradiction, SourceRef, TechnologyInstance } from '@codeatlas/shared';
import type { BuildContext } from './context.js';
import type { DeploymentScan } from './deployment.js';
import { cleanMarkdown, docLines } from './readme.js';
import { listText, truncate } from './util.js';

type ClaimGroup = 'database' | 'framework' | 'frontend' | 'queue' | 'infra' | 'ai' | 'language' | 'data';

interface ClaimDef {
  key: string;
  name: string;
  pattern: RegExp;
  group: ClaimGroup;
  /** package / technology names whose presence satisfies the claim */
  packages: string[];
  stores?: string[];
  /** extra presence predicate (files, languages) */
  present?: (facts: Facts) => boolean;
}

interface Facts {
  techKeys: Set<string>;
  storeIds: Set<string>;
  scan: DeploymentScan;
  languages: Set<string>;
  paths: string[];
}

const CLAIMS: ClaimDef[] = [
  { key: 'postgresql', name: 'PostgreSQL', pattern: /\b(postgres(ql)?|psql)\b/i, group: 'database', packages: ['pg', 'postgres', 'postgresql', 'psycopg', 'psycopg2', 'psycopg2-binary', 'asyncpg', 'pg8000', 'pg-promise', '@neondatabase/serverless'], stores: ['store:postgresql'] },
  { key: 'mysql', name: 'MySQL', pattern: /\b(mysql|mariadb)\b/i, group: 'database', packages: ['mysql', 'mysql2', 'pymysql', 'mysqlclient', 'mariadb', 'aiomysql'], stores: ['store:mysql'] },
  { key: 'sqlite', name: 'SQLite', pattern: /\bsqlite3?\b/i, group: 'database', packages: ['sqlite', 'sqlite3', 'better-sqlite3', 'node:sqlite', 'aiosqlite', 'sql.js', 'libsql', '@libsql/client'], stores: ['store:sqlite'] },
  { key: 'mongodb', name: 'MongoDB', pattern: /\bmongo(db)?\b/i, group: 'database', packages: ['mongodb', 'mongoose', 'pymongo', 'motor', 'mongoengine'], stores: ['store:mongodb'] },
  { key: 'redis', name: 'Redis', pattern: /\bredis\b/i, group: 'database', packages: ['redis', 'ioredis', 'aioredis', '@upstash/redis'], stores: ['store:redis'] },
  { key: 'elasticsearch', name: 'Elasticsearch', pattern: /\belastic ?search\b/i, group: 'database', packages: ['elasticsearch', '@elastic/elasticsearch'], stores: ['store:elasticsearch'] },
  { key: 'kafka', name: 'Kafka', pattern: /\bkafka\b/i, group: 'queue', packages: ['kafkajs', 'kafka-python', 'confluent-kafka', 'aiokafka', 'kafka-node'], stores: ['store:kafka'] },
  { key: 'rabbitmq', name: 'RabbitMQ', pattern: /\brabbit ?mq\b/i, group: 'queue', packages: ['amqplib', 'pika', 'aio-pika', 'amqp-connection-manager'], stores: ['store:rabbitmq'] },
  { key: 'celery', name: 'Celery', pattern: /\bcelery\b/i, group: 'queue', packages: ['celery'] },
  { key: 'react', name: 'React', pattern: /\bReact(\.js|JS)?\b(?! Native)/, group: 'frontend', packages: ['react', 'react-dom', 'next', 'preact'] },
  { key: 'vue', name: 'Vue', pattern: /\bVue(\.js|JS)?\b/, group: 'frontend', packages: ['vue', 'nuxt'] },
  { key: 'angular', name: 'Angular', pattern: /\bAngular(JS)?\b/, group: 'frontend', packages: ['@angular/core', 'angular'] },
  { key: 'svelte', name: 'Svelte', pattern: /\bSvelte(Kit)?\b/, group: 'frontend', packages: ['svelte', '@sveltejs/kit'] },
  { key: 'nextjs', name: 'Next.js', pattern: /\bNext\.?js\b/i, group: 'frontend', packages: ['next'] },
  { key: 'django', name: 'Django', pattern: /\bDjango\b/, group: 'framework', packages: ['django', 'djangorestframework'] },
  { key: 'flask', name: 'Flask', pattern: /\bFlask\b/, group: 'framework', packages: ['flask'] },
  { key: 'fastapi', name: 'FastAPI', pattern: /\bFast ?API\b/i, group: 'framework', packages: ['fastapi'] },
  { key: 'express', name: 'Express', pattern: /\bExpress(\.js|JS)?\b/, group: 'framework', packages: ['express'] },
  { key: 'fastify', name: 'Fastify', pattern: /\bFastify\b/i, group: 'framework', packages: ['fastify'] },
  { key: 'nestjs', name: 'NestJS', pattern: /\bNest ?(JS|\.js)\b/i, group: 'framework', packages: ['@nestjs/core'] },
  { key: 'graphql', name: 'GraphQL', pattern: /\bGraphQL\b/i, group: 'framework', packages: ['graphql', 'apollo-server', '@apollo/server', 'graphene', 'strawberry-graphql', 'ariadne', 'type-graphql'] },
  { key: 'docker', name: 'Docker', pattern: /\bdocker(-compose| compose)?\b/i, group: 'infra', packages: [], present: (f) => f.scan.dockerfiles.length > 0 || f.scan.composeFiles.length > 0 },
  { key: 'kubernetes', name: 'Kubernetes', pattern: /\b(kubernetes|k8s|kubectl|helm chart)\b/i, group: 'infra', packages: [], present: (f) => f.paths.some((p) => /(^|\/)(k8s|kubernetes|helm|charts)\//i.test(p)) },
  { key: 'airflow', name: 'Airflow', pattern: /\bAirflow\b/i, group: 'data', packages: ['apache-airflow', 'airflow'] },
  { key: 'spark', name: 'Spark', pattern: /\b(Apache Spark|PySpark|Spark)\b/, group: 'data', packages: ['pyspark', 'spark'] },
  { key: 'langchain', name: 'LangChain', pattern: /\bLangChain\b/i, group: 'ai', packages: ['langchain', 'langchain-core', 'langchain-community', 'langchain-openai', 'langchain-anthropic', '@langchain/core', '@langchain/openai', 'langchain_core', 'langchain_community', 'langchain_openai'] },
  { key: 'langgraph', name: 'LangGraph', pattern: /\bLangGraph\b/i, group: 'ai', packages: ['langgraph', '@langchain/langgraph'] },
  { key: 'openai', name: 'OpenAI', pattern: /\bOpenAI\b/, group: 'ai', packages: ['openai', 'langchain-openai', '@langchain/openai', 'langchain_openai'] },
  { key: 'anthropic', name: 'Anthropic', pattern: /\bAnthropic\b/, group: 'ai', packages: ['anthropic', '@anthropic-ai/sdk', 'langchain-anthropic', 'langchain_anthropic'] },
  { key: 'typescript', name: 'TypeScript', pattern: /\bTypeScript\b/i, group: 'language', packages: ['typescript'], present: (f) => f.languages.has('typescript') || f.languages.has('tsx') },
];

const HEDGE_RE = /\b(not|no|without|instead of|unlike|rather than|todo|future|planned|plan to|roadmap|could|might|optional(ly)?|alternative(s|ly)?|vs\.?|versus|migrat\w*|consider\w*|eventually|someday|later|replace[sd]?|swap|e\.g\.|for example|such as|compared)\b/i;
/** project history: what the project used before ("version 1 stored notes in MongoDB; version 2 switched to SQLite") */
const HISTORY_RE = /\b(switched|previously|formerly|originally|used to|no longer|earlier versions?|legacy|deprecated|dropped|moved (away )?from|in the past|(v|version )\d+(\.\d+)* (stored|used|ran|was|were|had|kept|relied|shipped))\b/i;
/** deployment / usage options offered to the reader ("deploy it anywhere Node runs (Heroku, a VPS, or a Kubernetes cluster you already have)") */
const OPTION_RE = /\b(anywhere|any (other|of)|you already have|your own|if you (want|prefer|need|use)|you (can|could|may) (also )?(use|deploy|run|host|plug)|works with|compatible with)\b/i;
/** other repositories or systems around the project ("the React frontend lives in a separate repository") */
const RELATED_RE = /\b(separate (repo|repository|project)|another (repo|repository|project)|other (repos|repositories|projects)|companion|sibling (repo|repository|project)|maintained (separately|elsewhere)|related (projects?|repos?|repositories)|see also)\b/i;
/** README sections whose statements are about history, options or other projects, not this code */
const CONTEXT_HEADING_RE = /\b(history|changelog|changes|migrat\w*|deploy\w*|hosting|related|see also|alternatives?|comparison|roadmap|faq|acknowledg\w*|credits|prior art|inspiration|similar projects)\b/i;

/** Heading (markdown '#' line) each doc line falls under, per file. */
function headingsOf(lines: { path: string; line: number; text: string }[]): Map<string, string> {
  const out = new Map<string, string>();
  const current = new Map<string, string>();
  for (const l of lines) {
    const h = /^\s{0,3}#{1,6}\s+(.*)$/.exec(l.text);
    if (h) current.set(l.path, h[1]);
    out.set(`${l.path}:${l.line}`, current.get(l.path) ?? '');
  }
  return out;
}

function techKeys(techs: TechnologyInstance[]): Set<string> {
  const keys = new Set<string>();
  for (const t of techs) {
    if (!t.declared && !t.used) continue;
    keys.add(t.name.toLowerCase());
    keys.add(t.id.replace(/^tech:/, '').toLowerCase());
    for (const r of t.declaredIn) if (r.configKey) keys.add(r.configKey.split('.').slice(1).join('.').toLowerCase());
  }
  return keys;
}

function packageKey(p: string): string {
  return p.toLowerCase();
}

export function detectContradictions(ctx: BuildContext, techs: TechnologyInstance[], scan: DeploymentScan): Contradiction[] {
  const lines = docLines(ctx);
  if (lines.length === 0) return [];
  const facts: Facts = {
    techKeys: techKeys(techs),
    storeIds: new Set([...ctx.nodes.values()].filter((n) => n.id.startsWith('store:')).map((n) => n.id)),
    scan,
    languages: new Set(ctx.eligibleFiles().map((f) => f.inv.language ?? '').filter(Boolean)),
    paths: [...ctx.files.keys()],
  };
  // import names actually used (catalog-independent)
  for (const p of ctx.parsedFiles()) for (const i of p.imports) if (i.isExternal && i.packageName) facts.techKeys.add(packageKey(i.packageName));
  for (const m of ctx.src.manifests) for (const d of m.dependencies) facts.techKeys.add(packageKey(d.name));

  const isPresent = (c: ClaimDef): boolean =>
    c.packages.some((p) => facts.techKeys.has(packageKey(p))) ||
    (c.stores ?? []).some((s) => facts.storeIds.has(s)) ||
    facts.techKeys.has(c.key) ||
    facts.techKeys.has(c.name.toLowerCase()) ||
    Boolean(c.present?.(facts));

  const headings = headingsOf(lines);
  // A firm claim is a statement about this project's code: not hedged, not project history, not an
  // option offered to the reader, not about another repository, not under a history/deployment/
  // related-projects heading. Everything else is reported as 'info' only.
  const firm = (l: { path: string; line: number; text: string }): boolean =>
    !HEDGE_RE.test(l.text) && !HISTORY_RE.test(l.text) && !OPTION_RE.test(l.text) && !RELATED_RE.test(l.text) && !CONTEXT_HEADING_RE.test(headings.get(`${l.path}:${l.line}`) ?? '');
  const out: Contradiction[] = [];
  for (const c of CLAIMS) {
    if (isPresent(c)) continue;
    const hits = lines.filter((l) => c.pattern.test(l.text));
    if (hits.length === 0) continue;
    // READMEs describe this project; other docs may discuss alternatives or other systems,
    // so only a firm README statement is a warning
    const isReadme = (p: string) => /(^|\/)readme(\.[a-z]+)?$/i.test(p);
    const firstFirm = hits.find((h) => firm(h) && isReadme(h.path)) ?? hits.find((h) => firm(h));
    const claimLine = firstFirm ?? hits[0];
    const severity: Contradiction['severity'] = firstFirm && isReadme(firstFirm.path) ? 'warning' : 'info';
    const findingRefs: SourceRef[] = [];
    let finding: string;
    const nothing = `No declaration, configuration or usage of ${c.name} was found in the analyzed snapshot`;
    if (c.group === 'database' || c.group === 'queue') {
      const stores = [...ctx.nodes.values()].filter((n) => n.id.startsWith('store:') && (c.group === 'queue' ? n.kind === 'queue' || n.kind === 'cache' : n.kind === 'datastore' || n.kind === 'cache'));
      for (const s of stores) findingRefs.push(...s.evidence.refs.slice(0, 2));
      finding = stores.length ? `${nothing}; the ${c.group === 'queue' ? 'queues/stores' : 'datastores'} found in code are: ${listText(stores.map((s) => s.name))}.` : `${nothing}.`;
    } else if (c.group === 'framework' || c.group === 'frontend' || c.group === 'ai' || c.group === 'data') {
      const cat = c.group === 'ai' ? 'ai' : 'framework';
      const used = techs.filter((t) => t.used && t.category === cat && t.usageSites.length > 0);
      for (const t of used.slice(0, 3)) findingRefs.push(...t.usageSites.slice(0, 1));
      finding = used.length ? `${nothing}; detected ${cat === 'ai' ? 'AI libraries' : 'frameworks'}: ${listText(used.map((t) => t.name))}.` : `${nothing}.`;
    } else if (c.group === 'language') {
      finding = `${nothing}; no ${c.name} source files are present.`;
    } else {
      finding = `${nothing} (no matching configuration files).`;
    }
    const more = hits.length > 1 ? ` (${hits.length} mentions)` : '';
    out.push({
      id: `contradiction:${c.key}`,
      claim: `Documentation mentions ${c.name}${more}: "${truncate(cleanMarkdown(claimLine.text.replace(/^[#>*\-\s]+/, '')), 160)}"`,
      claimRef: ctx.ref(claimLine.path, claimLine.line, undefined, { kind: 'doc' }),
      finding,
      findingRefs: findingRefs.slice(0, 6),
      severity,
    });
  }
  return out;
}
