/**
 * Canonical ids and names for everything outside the code itself: databases, files, caches, queues and the
 * services it contacts. Shared by the architecture builder and the flow builder so both point at the same nodes.
 *
 * Only things that exist on their own are listed here. A library is never a service: LangChain, LangGraph or
 * transformers run inside the program, so they have no entry and resolve to null.
 */

export type ResourceKind = 'datastore' | 'cache' | 'queue' | 'external' | 'ai-service';

export interface ResourceRef {
  /** node id, e.g. "store:sqlite", "ext:github", "ext:anthropic" */
  id: string;
  name: string;
  kind: ResourceKind;
}

const FILES: ResourceRef = { id: 'store:filesystem', name: 'Files on this computer', kind: 'datastore' };
const BROWSER: ResourceRef = { id: 'store:browser-storage', name: 'Browser storage', kind: 'datastore' };
const VECTORS: ResourceRef = { id: 'store:vector-index', name: 'Vector index', kind: 'datastore' };
const SQLITE: ResourceRef = { id: 'store:sqlite', name: 'SQLite database', kind: 'datastore' };
const POSTGRES: ResourceRef = { id: 'store:postgresql', name: 'PostgreSQL database', kind: 'datastore' };
const MYSQL: ResourceRef = { id: 'store:mysql', name: 'MySQL database', kind: 'datastore' };
const MONGODB: ResourceRef = { id: 'store:mongodb', name: 'MongoDB', kind: 'datastore' };
const REDIS: ResourceRef = { id: 'store:redis', name: 'Redis', kind: 'cache' };
/** reached through a library that works with several engines: the engine comes from the address, not from the library */
export const SOME_DATABASE: ResourceRef = { id: 'store:database', name: 'Database', kind: 'datastore' };

const DATA_VIA: Record<string, ResourceRef> = {
  'better-sqlite3': SQLITE,
  sqlite3: SQLITE,
  sqlite: SQLITE,
  'node:sqlite': SQLITE,
  aiosqlite: SQLITE,
  pg: POSTGRES,
  postgres: POSTGRES,
  psycopg: POSTGRES,
  psycopg2: POSTGRES,
  asyncpg: POSTGRES,
  mysql: MYSQL,
  mysql2: MYSQL,
  pymysql: MYSQL,
  prisma: SOME_DATABASE,
  drizzle: SOME_DATABASE,
  sequelize: SOME_DATABASE,
  sqlalchemy: SOME_DATABASE,
  'django-orm': SOME_DATABASE,
  supabase: { id: 'store:supabase', name: 'Supabase database', kind: 'datastore' },
  firestore: { id: 'store:firestore', name: 'Firestore', kind: 'datastore' },
  knex: SOME_DATABASE,
  mongodb: MONGODB,
  mongoose: MONGODB,
  pymongo: MONGODB,
  redis: REDIS,
  ioredis: REDIS,
  fs: FILES,
  open: FILES,
  pandas: FILES,
  numpy: FILES,
  localStorage: BROWSER,
  sessionStorage: BROWSER,
  indexedDB: BROWSER,
  chromadb: VECTORS,
  faiss: VECTORS,
};

/** Client packages whose import alone shows which store the program talks to. */
const CLIENT_PACKAGES: [RegExp, ResourceRef][] = [
  [/^(redis|ioredis|aioredis|@redis\/client)$/, REDIS],
  [/^(mongodb|mongoose|pymongo|motor)$/, MONGODB],
];

/** The store a client package connects to, or null. */
export function resourceForClientPackage(name: string): ResourceRef | null {
  return CLIENT_PACKAGES.find(([re]) => re.test(name))?.[1] ?? null;
}

const ADDRESS_ENGINES: [RegExp, ResourceRef][] = [
  [/^sqlite(\+\w+)?$/, SQLITE],
  [/^postgres(ql)?(\+\w+)?$/, POSTGRES],
  [/^(mysql|mariadb)(\+\w+)?$/, MYSQL],
  [/^mongodb(\+srv)?$/, MONGODB],
];

/** Database named by a connection address such as "postgresql+psycopg://...", or null. */
export function resourceForConnectionScheme(scheme: string): ResourceRef | null {
  return ADDRESS_ENGINES.find(([re]) => re.test(scheme.toLowerCase()))?.[1] ?? null;
}

const QUEUE_VIA: Record<string, ResourceRef> = {
  kafka: { id: 'store:kafka', name: 'Kafka', kind: 'queue' },
  kafkajs: { id: 'store:kafka', name: 'Kafka', kind: 'queue' },
  'kafka-python': { id: 'store:kafka', name: 'Kafka', kind: 'queue' },
  confluent_kafka: { id: 'store:kafka', name: 'Kafka', kind: 'queue' },
  rabbitmq: { id: 'store:rabbitmq', name: 'RabbitMQ', kind: 'queue' },
  amqplib: { id: 'store:rabbitmq', name: 'RabbitMQ', kind: 'queue' },
  pika: { id: 'store:rabbitmq', name: 'RabbitMQ', kind: 'queue' },
  redis: REDIS,
  sqs: { id: 'store:sqs', name: 'Amazon SQS', kind: 'queue' },
  pubsub: { id: 'store:pubsub', name: 'Pub/Sub', kind: 'queue' },
  celery: { id: 'store:task-queue', name: 'Task queue (Celery broker)', kind: 'queue' },
  eventemitter: { id: 'store:in-process-events', name: 'In-process event bus', kind: 'queue' },
  bullmq: { id: 'store:job-queue', name: 'Job queue (BullMQ)', kind: 'queue' },
  bull: { id: 'store:job-queue', name: 'Job queue (Bull)', kind: 'queue' },
  rq: { id: 'store:job-queue', name: 'Job queue (RQ)', kind: 'queue' },
};

interface Service extends ResourceRef {
  /** hosts of this service, matched against the end of the host name */
  hosts: string[];
  /** packages made to talk to this service */
  packages?: RegExp;
  /** names the parsers use for it */
  providers?: string[];
}

/** Services reached over the network, by the addresses and the packages that belong to them. */
const SERVICES: Service[] = [
  { id: 'ext:anthropic', name: 'Claude (Anthropic)', kind: 'ai-service', hosts: ['anthropic.com'], packages: /^(@anthropic-ai\/sdk|anthropic|@ai-sdk\/anthropic)$/, providers: ['anthropic'] },
  { id: 'ext:openai', name: 'OpenAI', kind: 'ai-service', hosts: ['openai.com'], packages: /^(openai|@ai-sdk\/openai)$/, providers: ['openai'] },
  { id: 'ext:google-ai', name: 'Google AI', kind: 'ai-service', hosts: ['generativelanguage.googleapis.com', 'aiplatform.googleapis.com'], packages: /^(@google\/generative-ai|@google\/genai|google\.generativeai|google\.genai|google-generativeai|google-genai)$/, providers: ['google', 'gemini'] },
  { id: 'ext:cohere', name: 'Cohere', kind: 'ai-service', hosts: ['cohere.com', 'cohere.ai'], packages: /^(cohere|cohere-ai)$/, providers: ['cohere'] },
  { id: 'ext:mistral', name: 'Mistral AI', kind: 'ai-service', hosts: ['mistral.ai'], packages: /^(mistralai|@mistralai\/mistralai)$/, providers: ['mistral', 'mistralai'] },
  { id: 'ext:groq', name: 'Groq', kind: 'ai-service', hosts: ['groq.com'], packages: /^(groq|groq-sdk)$/, providers: ['groq'] },
  { id: 'ext:replicate', name: 'Replicate', kind: 'ai-service', hosts: ['replicate.com'], packages: /^replicate$/, providers: ['replicate'] },
  { id: 'ext:together', name: 'Together AI', kind: 'ai-service', hosts: ['together.xyz', 'together.ai'], packages: /^(together|together-ai)$/, providers: ['together'] },
  { id: 'ext:openrouter', name: 'OpenRouter', kind: 'ai-service', hosts: ['openrouter.ai'], providers: ['openrouter'] },
  { id: 'ext:voyage', name: 'Voyage AI', kind: 'ai-service', hosts: ['voyageai.com'], packages: /^voyageai$/, providers: ['voyage', 'voyageai'] },
  { id: 'ext:huggingface', name: 'Hugging Face', kind: 'external', hosts: ['huggingface.co', 'hf.co'], packages: /^@huggingface\/(inference|hub)$/, providers: ['huggingface'] },
  { id: 'ext:github', name: 'GitHub', kind: 'external', hosts: ['github.com', 'githubusercontent.com'], packages: /^(@octokit\/.+|octokit|github|pygithub)$/i },
  { id: 'ext:gitlab', name: 'GitLab', kind: 'external', hosts: ['gitlab.com'] },
  { id: 'ext:google-fonts', name: 'Google Fonts', kind: 'external', hosts: ['fonts.googleapis.com', 'fonts.gstatic.com'] },
  { id: 'ext:google-cloud', name: 'Google Cloud', kind: 'external', hosts: ['googleapis.com'], packages: /^(@google-cloud\/.+|google-cloud-.+|google\.cloud(\..+)?)$/ },
  { id: 'ext:aws', name: 'Amazon Web Services', kind: 'external', hosts: ['amazonaws.com'], packages: /^(@aws-sdk\/.+|aws-sdk|boto3|botocore|aioboto3)$/ },
  { id: 'ext:azure', name: 'Microsoft Azure', kind: 'external', hosts: ['azure.com', 'windows.net'], packages: /^@azure\/.+$/ },
  { id: 'ext:stripe', name: 'Stripe', kind: 'external', hosts: ['stripe.com'], packages: /^stripe$/ },
  { id: 'ext:twilio', name: 'Twilio', kind: 'external', hosts: ['twilio.com'], packages: /^twilio$/ },
  { id: 'ext:sendgrid', name: 'SendGrid', kind: 'external', hosts: ['sendgrid.com'], packages: /^(@sendgrid\/.+|sendgrid)$/ },
  { id: 'ext:resend', name: 'Resend', kind: 'external', hosts: ['resend.com'], packages: /^resend$/ },
  { id: 'ext:firebase', name: 'Firebase', kind: 'external', hosts: ['firebaseio.com', 'firebaseapp.com'], packages: /^(firebase|firebase-admin|firebase_admin)$/ },
  { id: 'ext:supabase', name: 'Supabase', kind: 'external', hosts: ['supabase.co', 'supabase.com'], packages: /^(@supabase\/.+|supabase)$/ },
  { id: 'ext:sentry', name: 'Sentry', kind: 'external', hosts: ['sentry.io'], packages: /^(@sentry\/.+|sentry-sdk|sentry_sdk)$/ },
  { id: 'ext:slack', name: 'Slack', kind: 'external', hosts: ['slack.com'], packages: /^(@slack\/.+|slack-sdk|slack_sdk|slack_bolt)$/ },
  { id: 'ext:discord', name: 'Discord', kind: 'external', hosts: ['discord.com', 'discordapp.com'], packages: /^(discord\.js|discord|discord\.py)$/ },
  { id: 'ext:telegram', name: 'Telegram', kind: 'external', hosts: ['telegram.org'], packages: /^(node-telegram-bot-api|telegraf|python-telegram-bot)$/ },
  { id: 'ext:pinecone', name: 'Pinecone', kind: 'external', hosts: ['pinecone.io'], packages: /^(@pinecone-database\/pinecone|pinecone|pinecone-client)$/ },
  { id: 'ext:yahoo-finance', name: 'Yahoo Finance', kind: 'external', hosts: ['finance.yahoo.com'], packages: /^yfinance$/ },
  { id: 'ext:smtp', name: 'Email (SMTP) server', kind: 'external', hosts: [], packages: /^(nodemailer|smtplib|aiosmtplib|flask_mail|fastapi_mail)$/ },
];

const asRef = ({ id, name, kind }: Service): ResourceRef => ({ id, name, kind });

export function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'unknown'
  );
}

/** Resource for a ParsedDataAccess.via value; null when unknown */
export function resourceForDataAccess(via: string): ResourceRef | null {
  return DATA_VIA[via] ?? DATA_VIA[via.toLowerCase()] ?? null;
}

/** a library that keeps rows or documents in a database, not files, a cache or the browser */
export function isDatabaseVia(via: string): boolean {
  const store = resourceForDataAccess(via);
  return !!store && store.kind === 'datastore' && ![FILES, BROWSER, VECTORS].includes(store);
}

/** Resource for a ParsedMessaging.via value (channel kept separately) */
export function resourceForMessaging(via: string): ResourceRef {
  return QUEUE_VIA[via] ?? QUEUE_VIA[via.toLowerCase()] ?? { id: `store:${slug(via)}`, name: via, kind: 'queue' };
}

/** The service behind a ParsedAiCall.provider value; null when the name is a library or unknown. */
export function resourceForAiProvider(provider: string): ResourceRef | null {
  const s = SERVICES.find((x) => x.providers?.includes(provider.toLowerCase()));
  return s ? asRef(s) : null;
}

/** The service a package was made for ("stripe", "@aws-sdk/client-s3"); null for every other package. */
export function resourceForServicePackage(name: string): ResourceRef | null {
  const s = SERVICES.find((x) => x.packages?.test(name));
  return s ? asRef(s) : null;
}

/** Hosts that are this computer, a placeholder or the name of a standard, never a service. */
const NOT_A_SERVICE = /^(localhost|\d{1,3}(\.\d{1,3}){3}|host\.docker\.internal|.*\.(localhost|test|example|invalid|local|internal)|(.+\.)?example\.(com|org|net)|(www\.)?w3\.org|json-schema\.org|(www\.)?schema\.org|json\.schemastore\.org)$/;
/** "example.co.uk": the last two labels are not the owner's name */
const SECOND_LEVEL = /^(co|com|net|org|gov|ac|edu)\.[a-z]{2}$/;

/** The service at a host name; null for local, placeholder and standard-name hosts. */
export function resourceForHost(rawHost: string): ResourceRef | null {
  const host = rawHost.toLowerCase().replace(/\.$/, '');
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || NOT_A_SERVICE.test(host)) return null;
  const known = SERVICES.find((s) => s.hosts.some((h) => host === h || host.endsWith(`.${h}`)));
  if (known) return asRef(known);
  const labels = host.split('.');
  const owner = labels.slice(SECOND_LEVEL.test(labels.slice(-2).join('.')) ? -3 : -2).join('.');
  return { id: `ext:${slug(owner)}`, name: owner, kind: 'external' };
}

/**
 * The service an absolute URL points to; null for relative URLs (calls to the project's own backend are
 * matched against routes instead) and for hosts that are decided while running.
 */
export function resourceForUrl(url: string | null): ResourceRef | null {
  const m = /^['"`]?https?:\/\/([^/:?#'"`${}\s]+)(?=[/:?#'"`\s]|$)/i.exec(url?.trim() ?? '');
  return m ? resourceForHost(m[1]) : null;
}

/** Container image name (Compose / k8s) -> datastore, cache or queue node; null for application images. */
const IMAGE_RESOURCES: [RegExp, ResourceRef][] = [
  [/(^|\/)(postgres|postgresql|postgis|pgvector|timescaledb)(:|@|$)/, POSTGRES],
  [/(^|\/)(mysql|mariadb)(:|@|$)/, MYSQL],
  [/(^|\/)mongo(db)?(:|@|$)/, MONGODB],
  [/(^|\/)(redis|valkey|keydb)(-stack)?(:|@|$)/, REDIS],
  [/(^|\/)(cp-kafka|kafka|redpanda)(:|@|$)/, QUEUE_VIA.kafka],
  [/(^|\/)rabbitmq(:|@|$)/, QUEUE_VIA.rabbitmq],
  [/(^|\/)(elasticsearch|opensearch)(:|@|$)/, { id: 'store:elasticsearch', name: 'Elasticsearch', kind: 'datastore' }],
  [/(^|\/)memcached(:|@|$)/, { id: 'store:memcached', name: 'Memcached', kind: 'cache' }],
  [/(^|\/)minio(:|@|$)/, { id: 'store:object-storage', name: 'Object storage (MinIO)', kind: 'datastore' }],
  [/(^|\/)(qdrant|weaviate|chroma|milvus)(:|@|$)/, VECTORS],
];

export function resourceForImage(image: string): ResourceRef | null {
  const img = image.trim().toLowerCase();
  for (const [re, r] of IMAGE_RESOURCES) if (re.test(img)) return r;
  return null;
}

/** Human protocol label for a data-access library ("SQL (SQLite)", "Redis protocol", "File I/O"). */
export function protocolForDataVia(via: string): string | undefined {
  const r = resourceForDataAccess(via);
  if (!r) return undefined;
  switch (r.id) {
    case 'store:sqlite':
      return 'SQL (SQLite)';
    case 'store:postgresql':
      return 'SQL (PostgreSQL)';
    case 'store:mysql':
      return 'SQL (MySQL)';
    case 'store:database':
      return via.toLowerCase() === 'prisma' ? 'Prisma ORM' : via.toLowerCase() === 'sqlalchemy' ? 'SQLAlchemy ORM' : 'SQL';
    case 'store:mongodb':
      return 'MongoDB protocol';
    case 'store:redis':
      return 'Redis protocol';
    case 'store:filesystem':
      return 'File I/O';
    case 'store:browser-storage':
      return 'Web Storage API';
    case 'store:vector-index':
      return 'Vector index API';
    default:
      return undefined;
  }
}

/** Protocol label for a messaging library */
export function protocolForMessaging(via: string): string {
  const r = resourceForMessaging(via);
  switch (r.id) {
    case 'store:kafka':
      return 'Kafka';
    case 'store:rabbitmq':
      return 'AMQP';
    case 'store:redis':
      return 'Redis pub/sub';
    case 'store:in-process-events':
      return 'in-process events';
    default:
      return r.name;
  }
}
