/**
 * Canonical ids for datastores, queues, caches and external systems, shared by the
 * architecture builder and the flow builder so both point at the same nodes.
 * Owned by the architecture-build agent (may be extended, keep existing outputs stable).
 */

export type ResourceKind = 'datastore' | 'cache' | 'queue' | 'external' | 'ai-service';

export interface ResourceRef {
  /** node id, e.g. "store:sqlite", "ext:api-github-com", "ext:anthropic" */
  id: string;
  name: string;
  kind: ResourceKind;
}

const DATA_VIA: Record<string, ResourceRef> = {
  'better-sqlite3': { id: 'store:sqlite', name: 'SQLite database', kind: 'datastore' },
  sqlite3: { id: 'store:sqlite', name: 'SQLite database', kind: 'datastore' },
  sqlite: { id: 'store:sqlite', name: 'SQLite database', kind: 'datastore' },
  'node:sqlite': { id: 'store:sqlite', name: 'SQLite database', kind: 'datastore' },
  pg: { id: 'store:postgresql', name: 'PostgreSQL database', kind: 'datastore' },
  postgres: { id: 'store:postgresql', name: 'PostgreSQL database', kind: 'datastore' },
  psycopg: { id: 'store:postgresql', name: 'PostgreSQL database', kind: 'datastore' },
  psycopg2: { id: 'store:postgresql', name: 'PostgreSQL database', kind: 'datastore' },
  mysql: { id: 'store:mysql', name: 'MySQL database', kind: 'datastore' },
  mysql2: { id: 'store:mysql', name: 'MySQL database', kind: 'datastore' },
  prisma: { id: 'store:database', name: 'Database (via Prisma)', kind: 'datastore' },
  sqlalchemy: { id: 'store:database', name: 'Database (via SQLAlchemy)', kind: 'datastore' },
  knex: { id: 'store:database', name: 'Database (via Knex)', kind: 'datastore' },
  mongodb: { id: 'store:mongodb', name: 'MongoDB', kind: 'datastore' },
  mongoose: { id: 'store:mongodb', name: 'MongoDB', kind: 'datastore' },
  pymongo: { id: 'store:mongodb', name: 'MongoDB', kind: 'datastore' },
  redis: { id: 'store:redis', name: 'Redis', kind: 'cache' },
  ioredis: { id: 'store:redis', name: 'Redis', kind: 'cache' },
  fs: { id: 'store:filesystem', name: 'Local filesystem', kind: 'datastore' },
  pandas: { id: 'store:data-files', name: 'Data files', kind: 'datastore' },
  open: { id: 'store:filesystem', name: 'Local filesystem', kind: 'datastore' },
  localStorage: { id: 'store:browser-storage', name: 'Browser storage', kind: 'datastore' },
  chromadb: { id: 'store:vector-index', name: 'Vector index', kind: 'datastore' },
  faiss: { id: 'store:vector-index', name: 'Vector index', kind: 'datastore' },
  numpy: { id: 'store:data-files', name: 'Data files', kind: 'datastore' },
};

const QUEUE_VIA: Record<string, ResourceRef> = {
  kafka: { id: 'store:kafka', name: 'Kafka', kind: 'queue' },
  kafkajs: { id: 'store:kafka', name: 'Kafka', kind: 'queue' },
  'kafka-python': { id: 'store:kafka', name: 'Kafka', kind: 'queue' },
  confluent_kafka: { id: 'store:kafka', name: 'Kafka', kind: 'queue' },
  rabbitmq: { id: 'store:rabbitmq', name: 'RabbitMQ', kind: 'queue' },
  amqplib: { id: 'store:rabbitmq', name: 'RabbitMQ', kind: 'queue' },
  pika: { id: 'store:rabbitmq', name: 'RabbitMQ', kind: 'queue' },
  redis: { id: 'store:redis', name: 'Redis', kind: 'cache' },
  sqs: { id: 'store:sqs', name: 'Amazon SQS', kind: 'queue' },
  pubsub: { id: 'store:pubsub', name: 'Pub/Sub', kind: 'queue' },
  celery: { id: 'store:task-queue', name: 'Task queue (Celery broker)', kind: 'queue' },
  eventemitter: { id: 'store:in-process-events', name: 'In-process event bus', kind: 'queue' },
  bullmq: { id: 'store:job-queue', name: 'Job queue (BullMQ)', kind: 'queue' },
  bull: { id: 'store:job-queue', name: 'Job queue (Bull)', kind: 'queue' },
  rq: { id: 'store:job-queue', name: 'Job queue (RQ)', kind: 'queue' },
};

const AI_PROVIDER: Record<string, ResourceRef> = {
  anthropic: { id: 'ext:anthropic', name: 'Anthropic API (Claude)', kind: 'ai-service' },
  openai: { id: 'ext:openai', name: 'OpenAI API', kind: 'ai-service' },
  huggingface: { id: 'ext:huggingface', name: 'Hugging Face models', kind: 'ai-service' },
  'sentence-transformers': { id: 'ext:embedding-model', name: 'Embedding model', kind: 'ai-service' },
  cohere: { id: 'ext:cohere', name: 'Cohere API', kind: 'ai-service' },
  google: { id: 'ext:google-ai', name: 'Google AI API', kind: 'ai-service' },
};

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

/** Resource for a ParsedMessaging.via value (channel kept separately) */
export function resourceForMessaging(via: string): ResourceRef {
  return QUEUE_VIA[via] ?? QUEUE_VIA[via.toLowerCase()] ?? { id: `store:${slug(via)}`, name: via, kind: 'queue' };
}

/** Resource for a ParsedAiCall.provider value */
export function resourceForAiProvider(provider: string): ResourceRef {
  return AI_PROVIDER[provider] ?? AI_PROVIDER[provider.toLowerCase()] ?? { id: `ext:${slug(provider)}`, name: provider, kind: 'ai-service' };
}

/**
 * External HTTP host for an absolute URL; null for relative URLs (same-origin calls to the
 * project's own backend are matched against routes instead).
 */
export function resourceForUrl(url: string | null): ResourceRef | null {
  if (!url) return null;
  const m = /^https?:\/\/([^/:?#'"`$]+)/i.exec(url.trim());
  if (!m) return null;
  const host = m[1].toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1') return null;
  return { id: `ext:${slug(host)}`, name: host, kind: 'external' };
}

// ---------------------------------------------------------------------------
// Extensions (architecture builder). Existing outputs above are unchanged.
// ---------------------------------------------------------------------------

/** Container image name (Compose / k8s) -> datastore, cache or queue node; null for application images. */
const IMAGE_RESOURCES: [RegExp, ResourceRef][] = [
  [/(^|\/)(postgres|postgis|timescaledb)(:|@|$)/, DATA_VIA.pg],
  [/(^|\/)(mysql|mariadb)(:|@|$)/, DATA_VIA.mysql],
  [/(^|\/)mongo(db)?(:|@|$)/, DATA_VIA.mongodb],
  [/(^|\/)(redis|valkey|keydb)(-stack)?(:|@|$)/, DATA_VIA.redis],
  [/(^|\/)(cp-kafka|kafka|redpanda)(:|@|$)/, QUEUE_VIA.kafka],
  [/(^|\/)rabbitmq(:|@|$)/, QUEUE_VIA.rabbitmq],
  [/(^|\/)(elasticsearch|opensearch)(:|@|$)/, { id: 'store:elasticsearch', name: 'Elasticsearch', kind: 'datastore' }],
  [/(^|\/)memcached(:|@|$)/, { id: 'store:memcached', name: 'Memcached', kind: 'cache' }],
  [/(^|\/)minio(:|@|$)/, { id: 'store:object-storage', name: 'Object storage (MinIO)', kind: 'datastore' }],
  [/(^|\/)(qdrant|weaviate|chroma|milvus)(:|@|$)/, { id: 'store:vector-index', name: 'Vector index', kind: 'datastore' }],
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
    case 'store:data-files':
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
