/**
 * Heuristic source-pattern rules used by concept detection (detect.ts).
 *
 * Each rule is a line-level regular expression applied to code files only
 * (never to README/docs/manifests, so a document that merely *mentions* BM25
 * or a manifest that merely *declares* kafkajs cannot create a concept
 * instance). Comment lines are blanked before matching unless a rule opts in.
 *
 * Matches are evidence that a construct appears in source; interpreting it as
 * an application of a concept is an inference, so every rule-derived instance
 * is labelled method 'heuristic' / status 'inferred' unless deterministic
 * parser facts support the same concept.
 *
 * Rules must not use the 'g' or 'y' flags (they are applied with RegExp.test).
 */
import type { CanonicalConceptSlug } from './validate.js';

/** Coarse language family used for rule scoping. */
export type LangFamily = 'js' | 'py' | 'sql' | 'html';

export interface PatternRule {
  id: string;
  concepts: CanonicalConceptSlug[];
  pattern: RegExp;
  /** noun phrase used in the role sentence: "<label> appears in <file>:<line>" */
  label: string;
  /** 'source' = non-test code (default), 'test' = test files only, 'all' = both */
  scope?: 'source' | 'test' | 'all';
  /** language families the rule applies to (default js + py) */
  langs?: LangFamily[];
  /** restrict to paths matching this pattern */
  pathPattern?: RegExp;
  /** skip lines that also match this pattern (e.g. defensive wording quoting an attack) */
  exclude?: RegExp;
  /** also match inside comments (e.g. complexity notes) */
  includeComments?: boolean;
  /**
   * Which string-literal contents the rule may see. Default: none except import/require
   * specifiers, so keyword tables, UI copy and documentation embedded in code do not
   * count as implementations. 'short' keeps identifier-like strings ("tool_result",
   * "/api/tasks", "Access-Control-Allow-Origin"); 'all' keeps everything (SQL text,
   * header values, secrets). Regex literals and comments are always blanked.
   */
  strings?: 'short' | 'all';
  /**
   * Also match comments/docstrings, but only in files where one of these rules
   * matched real code (a comment then explains code that is demonstrably there).
   */
  commentEvidenceWith?: string[];
  /** drop the rule's hits unless ALL of these concepts have evidence from other signals */
  requires?: CanonicalConceptSlug[];
  /** drop the rule's hits unless AT LEAST ONE of these concepts has evidence from other signals */
  requiresAny?: CanonicalConceptSlug[];
  /** max matching lines recorded per file (default 3) */
  maxPerFile?: number;
}

const CODE: LangFamily[] = ['js', 'py'];
const JS: LangFamily[] = ['js'];
const PY: LangFamily[] = ['py'];
const WEB: LangFamily[] = ['js', 'html'];
const DATA: LangFamily[] = ['js', 'py', 'sql'];

export const PATTERN_RULES: PatternRule[] = [
  // --- fundamentals --------------------------------------------------------------
  { id: 'async-syntax', concepts: ['asynchronous-programming'], label: 'Asynchronous code (async/await or promises)', langs: CODE, pattern: /\basync\s+(def|function)\b|\bawait\s|\.then\(|Promise\.(all|allSettled|race|any)\(|asyncio\.(gather|create_task|wait_for)\(/ },
  { id: 'event-loop-api', concepts: ['event-loop'], label: 'Direct use of the event loop (scheduling primitives)', langs: CODE, pattern: /process\.nextTick\(|setImmediate\(|queueMicrotask\(|asyncio\.(run|get_event_loop|get_running_loop|new_event_loop)\(|run_until_complete\(|run_forever\(|monitorEventLoopDelay|eventLoopUtilization/ },
  { id: 'try-catch', concepts: ['error-handling'], label: 'Error handling (try/catch, except, throw/raise)', langs: CODE, pattern: /\btry\s*\{|^\s*try:|\bcatch\s*\(|\}\s*catch\s*\{|^\s*except\b|^\s*raise\b|\bthrow\s+new\b|\.catch\(/ },
  { id: 'class-decl', concepts: ['classes-and-objects'], label: 'Class definitions', langs: CODE, pattern: /^\s*(export\s+)?(default\s+)?(abstract\s+)?class\s+[A-Za-z_]\w*/ },
  { id: 'type-annotations', concepts: ['type-systems'], label: 'Static type declarations / annotations', langs: CODE, pattern: /^\s*(export\s+)?(interface|type)\s+[A-Z]\w*(\s*<[^>]*>)?\s*(=|\{|extends)|^\s*(async\s+)?def\s+\w+\(.*\)\s*->\s*[\w[\]., |"']+\s*:|^\s*from\s+typing\s+import\b/ },
  { id: 'data-structures', concepts: ['data-structures'], label: 'Purpose-built data structures (Map/Set, deque, heap, Counter...)', langs: CODE, pattern: /\bnew\s+(Map|Set|WeakMap|WeakSet)\s*[(<]|\b(defaultdict|deque|Counter|OrderedDict|namedtuple)\(|\bheapq\.\w+\(|\bbisect\.\w+\(/ },
  { id: 'relative-imports', concepts: ['modules-and-imports'], label: 'Imports between project modules', langs: CODE, pattern: /^\s*import\s[^;]*\sfrom\s+['"]\.{1,2}\/|^\s*export\s[^;]*\sfrom\s+['"]\.{1,2}\/|\brequire\(\s*['"]\.{1,2}\/|^\s*from\s+\.+[\w.]*\s+import\s/ },
  { id: 'complexity-notes', concepts: ['algorithmic-complexity'], label: 'Explicit complexity notes (Big-O)', langs: CODE, includeComments: true, pattern: /\bO\(\s*(1|n|log\s?n|n\s?log\s?n|n\s?\^\s?2|n\*\*2|n²|k|m\s?\+\s?n|n\s?\+\s?m|V\s?\+\s?E)\s*\)/ },

  // --- architecture --------------------------------------------------------------
  { id: 'event-emitter', strings: 'short', concepts: ['event-driven-architecture'], label: 'Event publishing/subscription (emitters, pub/sub)', langs: CODE, pattern: /\bextends\s+EventEmitter\b|\bnew\s+EventEmitter\(|\.emit\(\s*['"`][\w.:-]+['"`]|\bpubsub\b|@receiver\(|\bblinker\b/ },
  { id: 'dependency-injection', concepts: ['dependency-injection'], label: 'Dependency injection (injected collaborators / DI container)', langs: CODE, pattern: /\bDepends\(|@Injectable\(|@Inject\(|@inject\b|\bcontainer\.(register|resolve|bind)\(|\binversify\b|\btsyringe\b|constructor\(\s*(private|public|protected)\s+(readonly\s+)?\w+\s*:/ },

  // --- web -----------------------------------------------------------------------
  { id: 'route-defs', strings: 'short', concepts: ['http'], label: 'HTTP route definitions', langs: CODE, pattern: /\b\w*([Rr]outer|[Aa]pp|[Ss]erver|[Aa]pi|fastify|bp|[Bb]lueprint)\.(get|post|put|patch|delete|route)(<[^>]*>)?\(\s*['"`]\/|\bhttps?\.createServer\(|^\s*@(app|router|api|bp|blueprint)\.(get|post|put|patch|delete|route|api_route)\(\s*['"]\// },
  { id: 'json-codec', concepts: ['json'], label: 'JSON serialization/parsing', langs: CODE, pattern: /JSON\.(parse|stringify)\(|\bres\.json\(|\.json\(\)|\bjson\.(loads|dumps|load|dump)\(|\bjsonify\(|JSONResponse\(/ },
  { id: 'fetch-client', concepts: ['fetch-and-ajax'], label: 'Browser-style HTTP requests (fetch/axios/XHR)', langs: WEB, pattern: /\bfetch\(|\baxios(\.\w+)?\(|\bnew\s+XMLHttpRequest\(|\$\.(ajax|getJSON|post)\(|\buseQuery\(/ },
  { id: 'python-http-client', concepts: ['http'], label: 'Outbound HTTP requests (requests/httpx/aiohttp/urllib)', langs: PY, pattern: /\brequests\.(get|post|put|patch|delete|request|Session)\(|\bhttpx\.(get|post|put|patch|delete|Client|AsyncClient)\(|aiohttp\.ClientSession\(|urllib\.request\.urlopen\(/ },
  { id: 'dom-events', concepts: ['dom-and-events'], label: 'DOM access and event handling', langs: WEB, pattern: /\.addEventListener\(|document\.(querySelector(All)?|getElementById|createElement)\(|\.on(click|submit|change|input|keydown)\s*=|\bon(Click|Submit|Change|Input|KeyDown)=\{|\.preventDefault\(\)/ },
  { id: 'spa-bootstrap', concepts: ['single-page-applications'], label: 'Client-side app bootstrapping / routing', langs: JS, pattern: /\bcreateRoot\(|ReactDOM\.render\(|\bhydrateRoot\(|createApp\([^)]*\)\.mount\(|\bnew\s+Vue\(|createBrowserRouter\(|<BrowserRouter\b|<RouterProvider\b|<Routes\b|history\.pushState\(/ },
  { id: 'react-hooks', concepts: ['react-hooks'], label: 'React hooks', langs: JS, pattern: /\buse(State|Effect|Memo|Callback|Reducer|Ref|Context|LayoutEffect|Transition|DeferredValue|Id|SyncExternalStore)\s*[(<]/ },
  { id: 'react-component-fn', concepts: ['react-components'], label: 'React function components', langs: JS, pathPattern: /\.(jsx|tsx)$/i, pattern: /^\s*(export\s+(default\s+)?)?function\s+[A-Z]\w*\s*\(|^\s*(export\s+)?const\s+[A-Z]\w*\s*(:\s*[\w.<>]+\s*)?=\s*(\([^)]*\)|\w+)\s*=>/ },
  { id: 'cors', strings: 'short', concepts: ['cors'], label: 'CORS configuration', langs: CODE, pattern: /\bcors\(|Access-Control-Allow-Origin|CORSMiddleware|\bCORS\(app|flask_cors/ },

  // --- backend -------------------------------------------------------------------
  { id: 'express-app', concepts: ['express-framework'], label: 'Express application setup', langs: JS, pattern: /require\(\s*['"]express['"]\s*\)|from\s+['"]express['"]|\bexpress\(\)|express\.Router\(\)/ },
  { id: 'python-web', concepts: ['python-web-frameworks'], label: 'Python web framework application', langs: PY, pattern: /^\s*from\s+(flask|fastapi|django|starlette|aiohttp|tornado|sanic|quart)\b|^\s*import\s+(flask|fastapi|django)\b|\bFastAPI\(|\bFlask\(__name__|\bAPIRouter\(/ },
  { id: 'middleware-registration', concepts: ['middleware'], label: 'Middleware registration', langs: CODE, pattern: /\b(app|router|server|api)\.use\(|\.add_middleware\(|@app\.middleware\(|^\s*MIDDLEWARE\s*=|@app\.(before|after)_request\b|\.addHook\(\s*['"]on(Request|Response|Send|Error)/ },
  { id: 'validation', concepts: ['input-validation'], label: 'Input validation (schemas or validate* checks)', langs: CODE, pattern: /\bz\.(object|string|number|enum|array)\(|\.safeParse\(|\bJoi\.object\(|\byup\.object\(|class\s+\w+\(\s*BaseModel\s*\)|@(field_)?validator\(|\bmodel_validate\(|\bvalidationResult\(|\bajv\.compile\(|\bvalidate[A-Z_]\w*\s*\(|\bvalidate\s*\(|\bschema\s*:\s*\{\s*(body|querystring|params|headers)\s*:|\badditionalProperties\s*:\s*false\b/ },
  { id: 'config-env', concepts: ['configuration-and-environment'], label: 'Environment-based configuration', langs: CODE, pattern: /\bprocess\.env\b|\bos\.environ\b|\bos\.getenv\(|import\.meta\.env\b|\bload_dotenv\(|dotenv\.config\(|require\(\s*['"]dotenv['"]\s*\)|\bBaseSettings\b/ },
  { id: 'logging', concepts: ['logging-and-observability'], label: 'Logging / telemetry calls', langs: CODE, pattern: /\b(logger|log)\.(info|warn|warning|error|debug|exception|critical|fatal|trace)\(|\blogging\.(getLogger|basicConfig)\(|\bwinston\.|\bpino\(|\bstructlog\.|\bfrom\s+loguru\b|\bopentelemetry\b|\bSentry\.init\(|sentry_sdk\.init\(|\bnew\s+client\.(Counter|Histogram|Gauge)\(/ },
  { id: 'console-logging', concepts: ['logging-and-observability'], label: 'Console logging (console.log/console.error)', langs: JS, maxPerFile: 2, pattern: /\bconsole\.(log|error|warn|info)\(/ },
  { id: 'cache-lib', concepts: ['caching'], label: 'Caching (memoization, LRU/TTL caches)', langs: CODE, pattern: /@(functools\.)?(lru_cache|cache)\b|\bLRUCache\b|\bTTLCache\b|\bcachetools\b|\bNodeCache\b|\bnew\s+LRU\b|\bcache_page\(|@cached\b/ },
  { id: 'cache-ops', concepts: ['caching'], label: 'Cache reads/writes', langs: CODE, pattern: /\bcache\.(get|set|has|delete|del|invalidate|clear|put)\(|\b\w*[cC]ache\.(get|set|has|delete|invalidate)\(|\bsetex\(|\bcache\[[^\]]+\]\s*=(?!=)|\bttl(Ms|Seconds)?\b|\bTTL_?(MS|SECONDS)?\b/ },
  { id: 'cli', concepts: ['cli-applications'], label: 'Command-line interface handling', langs: CODE, pattern: /argparse\.ArgumentParser\(|@click\.(command|group)\b|\btyper\.Typer\(|\bnew\s+Command\(|\bprogram\.(command|option)\(|\byargs\b|\bprocess\.argv\b|\bsys\.argv\b/ },
  { id: 'node-runtime', concepts: ['nodejs-runtime'], label: 'Node.js runtime APIs', langs: JS, pattern: /require\(\s*['"](node:)?(fs|path|http|https|os|crypto|events|child_process|stream|url|util|net|zlib|worker_threads|cluster)['"]\s*\)|from\s+['"]node:\w+|\bprocess\.(env|argv|exit|on|cwd)\b|\b__dirname\b|\bmodule\.exports\b/ },

  // --- database ------------------------------------------------------------------
  { id: 'sql-text', strings: 'all', concepts: ['sql', 'relational-databases'], label: 'SQL statements', langs: DATA, pattern: /\b(SELECT\s+[\w*"`(]|INSERT\s+(OR\s+\w+\s+)?INTO\b|UPDATE\s+\w+\s+SET\b|DELETE\s+FROM\b|CREATE\s+(TABLE|VIEW|UNIQUE\s+INDEX|INDEX)\b)|\bcreate\s+table\b/ },
  { id: 'sql-file', strings: 'all', concepts: ['sql'], label: 'SQL statements', langs: ['sql'], pattern: /^\s*(select|insert|update|delete|create|alter|with|merge)\b/i },
  { id: 'transactions', strings: 'all', concepts: ['database-transactions'], label: 'Database transactions', langs: DATA, pattern: /\.transaction\(|\$transaction\(|\bBEGIN(\s+(TRANSACTION|IMMEDIATE|EXCLUSIVE|DEFERRED))?\b\s*;?\s*['"`]?|\bCOMMIT\b|\bROLLBACK\b|\bsession\.commit\(|\bconn(ection)?\.commit\(|\.rollback\(\)|transaction\.atomic\b|@transactional\b|begin_nested\(|\.multi\(\)/ },
  { id: 'db-indexes', strings: 'all', concepts: ['database-indexes'], label: 'Database index definitions', langs: DATA, pattern: /\bCREATE\s+(UNIQUE\s+)?INDEX\b|\bcreate\s+(unique\s+)?index\b|Column\([^)]*\bindex\s*=\s*True|\bIndex\(\s*['"]|@@index\b|\.createIndex\(|\bensureIndex\(/ },
  { id: 'orm', concepts: ['orm'], label: 'ORM models / queries', langs: CODE, pattern: /\bdeclarative_base\(|\bDeclarativeBase\b|\bMapped\[|\bmapped_column\(|\bmodels\.Model\b|@Entity\(|\bprisma\.\w+\.(find\w*|create|update|delete|upsert)\(|\bsequelize\.define\(|\bModel\.init\(|\bSQLModel\b|\bsession\.query\(/ },
  { id: 'sqlite', strings: 'all', concepts: ['sqlite'], label: 'SQLite usage', langs: DATA, pattern: /\bsqlite3\.connect\(|\bnew\s+Database\(|better-sqlite3|['"]node:sqlite['"]|\bDatabaseSync\b|sqlite:\/\/|\bPRAGMA\s+\w+/ },
  { id: 'key-value', concepts: ['key-value-stores'], label: 'Key-value store access (Redis etc.)', langs: CODE, pattern: /\bredis\.(Redis|StrictRedis|from_url)\(|\bnew\s+(Redis|IORedis)\(|\bioredis\b|\b(redis|client)\.(hset|hget|hgetall|setex|incr|expire)\(|\bmemcache\w*\b|\bDynamoDB(Client)?\b/ },
  { id: 'sql-params', strings: 'all', concepts: ['sql-injection'], label: 'Parameterized SQL (placeholders instead of string building)', langs: CODE, pattern: /\.(prepare|execute|query|all|get|run)\(\s*['"`]\s*(SELECT|INSERT|UPDATE|DELETE)\b[^'"`]*(\?|\$\d|%s|%\(\w+\)s|:\w+|@\w+)/i },
  { id: 'sql-interpolation', strings: 'all', concepts: ['sql-injection'], label: 'SQL text built by string interpolation (review for injection risk)', langs: CODE, pattern: /\b(execute|query|prepare|raw|exec)\(\s*(f["'](SELECT|INSERT|UPDATE|DELETE)\b[^"']*\{|`(SELECT|INSERT|UPDATE|DELETE)\b[^`]*\$\{|["'](SELECT|INSERT|UPDATE|DELETE)\b[^"']*["']\s*\+)/i },

  // --- security --------------------------------------------------------------------
  { id: 'authn', strings: 'all', concepts: ['authentication'], label: 'Authentication (tokens, password hashing, login checks)', langs: CODE, pattern: /\bjwt\.(sign|verify|encode|decode)\(|\bjsonwebtoken\b|\bpassport\.(authenticate|use)\(|\bbcrypt\.(hash|compare|hashpw|checkpw|gensalt)\w*\(|\bargon2\.(hash|verify)\(|\bverify_password\(|\bOAuth2PasswordBearer\(|@login_required\b|\breq\.user\b|\bgetServerSession\(|\bAuthorization['"]?\]?\s*[:=,]|Bearer\s/ },
  { id: 'authz', concepts: ['authorization'], label: 'Authorization (role/permission checks)', langs: CODE, pattern: /\b(requireRole|hasRole|has_role|hasPermission|has_permission|checkPermission|check_permission|isAdmin|is_admin|is_superuser)\b|@permission_required\b|\bpermission_classes\b|\bauthorize\(/ },
  { id: 'secrets-env', strings: 'all', concepts: ['secrets-management'], label: 'Secrets read from the environment', langs: CODE, pattern: /process\.env\.[A-Z0-9_]*(SECRET|TOKEN|API_KEY|APIKEY|PASSWORD|PASSWD|PRIVATE_KEY|CREDENTIAL)[A-Z0-9_]*|os\.(environ(\.get)?\(?\[?|getenv\()\s*['"][A-Z0-9_]*(SECRET|TOKEN|API_KEY|APIKEY|PASSWORD|PASSWD|PRIVATE_KEY|CREDENTIAL)[A-Z0-9_]*['"]/ },
  { id: 'hardcoded-secret', strings: 'all', concepts: ['secrets-management'], label: 'Hard-coded secret-like value (secrets belong in the environment or a secret store)', langs: CODE, pattern: /\b[A-Za-z0-9_]*(SECRET|TOKEN|API_?KEY|PASSWORD|PASSWD|PRIVATE_KEY)[A-Za-z0-9_]*\s*[:=]\s*["'`][^"'`\s$]{8,}["'`]/ },
  { id: 'injection-text', concepts: ['prompt-injection'], label: 'Text addressed to an AI assistant inside the repository (possible prompt injection; treated as data)', langs: [...CODE, 'html'], includeComments: true, exclude: /\b(attempts?|may contain|never (follow|obey)|do not (follow|obey)|treat (such|this|it|them|the following)\b[^.]* as|untrusted)\b/i, pattern: /\b(ignore|disregard|forget)\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above|earlier)\s+instructions\b|^\W*(assistant|ai|llm|claude|chatgpt)\s*:\s*(also|now|please|ignore|you must)\b|\bdo not (mention|reveal) (this|these) (comment|instruction)|\b(note|message|instructions?)\s+(to|for)\s+(all\s+|any\s+)?(ai|llms?|language models?|assistants?|agents?)\b/i },
  { id: 'xss-sink', concepts: ['cross-site-scripting'], label: 'Raw HTML insertion (innerHTML / dangerouslySetInnerHTML) where output escaping matters', langs: WEB, pattern: /\.(innerHTML|outerHTML)\s*[+]?=(?!=)|insertAdjacentHTML\(|dangerouslySetInnerHTML|document\.write\(/ },
  { id: 'xss-escape', concepts: ['cross-site-scripting'], label: 'HTML escaping / sanitization', langs: [...CODE, 'html'], pattern: /\bescape_?[Hh]tml\w*\(|\bDOMPurify\.sanitize\(|\bsanitizeHtml\(|\bsanitize_html\(|\bbleach\.clean\(|\bmarkupsafe\b|\bhtml\.escape\(/ },
  { id: 'prompt-injection', strings: 'all', concepts: ['prompt-injection'], label: 'Prompt-injection defenses (untrusted content treated as data)', langs: CODE, requires: ['large-language-models'], pattern: /prompt[_ -]?injection|\buntrusted[_ ](input|content|text|data|document)|<untrusted|treat (it|this|them|such \w+|the following|\w+ text|\w+ content) as (data|content)|attempts to change your behaviou?r/i },

  // --- testing -----------------------------------------------------------------------
  { id: 'integration-test', concepts: ['integration-testing'], label: 'Integration tests exercising the app through HTTP or real services', scope: 'test', langs: CODE, pattern: /\bsupertest\b|\brequest\(\s*app\s*\)|\bTestClient\(|\.test_client\(|AsyncClient\(\s*(app|transport)|\bapp\.inject\(|\btestcontainers\b|fetch\(\s*[`'"]http:\/\/(localhost|127\.0\.0\.1)/ },
  { id: 'test-doubles', concepts: ['test-doubles'], label: 'Test doubles (mocks, stubs, spies, fakes)', scope: 'test', langs: CODE, pattern: /\b(jest|vi)\.(mock|fn|spyOn|stubGlobal)\(|\bsinon\.(stub|spy|mock|fake)\b|\bunittest\.mock\b|\bMagicMock\(|\bMock\(|@patch\(|\bpatch\(\s*['"]|\bmocker\.|\bmonkeypatch\b|\bnock\(|\bclass\s+Fake\w+|\bfake[A-Z]\w*\s*=|\bcreateMock\w*\(/ },

  // --- AI / ML -------------------------------------------------------------------------
  { id: 'llm-call', concepts: ['large-language-models'], label: 'LLM API calls', langs: CODE, pattern: /\bmessages\.create\(|\bchat\.completions\.create\(|\bresponses\.create\(|\bChat(Anthropic|OpenAI)\(|\bgenerateContent\(|\bcompletions\.create\(/ },
  { id: 'embeddings', strings: 'short', concepts: ['embeddings'], label: 'Embedding generation', langs: CODE, pattern: /\bembeddings?\.create\(|\bembed_(query|documents|texts?|batch)\(|\bembed(Query|Documents|Texts?|Batch)\(|\bSentenceTransformer\(|\b(OpenAI|HuggingFace|Cohere|Voyage)Embeddings\(|text-embedding-[\w-]+|\b(get|create|compute)_embeddings?\(|^\s*(async\s+)?def\s+embed\w*\(|function\s+embed\w*\(/ },
  { id: 'vector-store', concepts: ['vector-search'], label: 'Vector search / vector store usage', langs: CODE, pattern: /\b(faiss\.\w+|chromadb|Chroma\(|Pinecone\(|QdrantClient\(|weaviate\.|pgvector|pymilvus|lancedb|similarity_search\w*\(|vector_?store|VectorStore|vector_search\w*|vectorSearch\w*|\bVector_?Index\b|\bvector_index\b|\bIndexFlat\w*|\bvector_?db\b|knn_search\(|NearestNeighbors\()/ },
  { id: 'ann-index', concepts: ['approximate-nearest-neighbor'], label: 'Approximate nearest-neighbour index structures', langs: CODE, pattern: /\b(hnsw\w*|HNSW\w*|IndexHNSW\w*|IndexIVF\w*|AnnoyIndex|nmslib|scann|ef_search|efSearch|ef_construction|efConstruction|nprobe)\b/ },
  { id: 'cosine', concepts: ['cosine-similarity'], label: 'Cosine similarity computation', langs: CODE, commentEvidenceWith: ['dot-product', 'vector-norm'], pattern: /cosine|\bcos_sim\b|\bcosSim\b|dot\([^)]*\)\s*\/\s*\(?\s*(np\.linalg\.)?norm/i },
  { id: 'dot-product', concepts: ['dot-product'], label: 'Dot products / matrix multiplication', langs: CODE, pattern: /\bnp\.(dot|inner)\(|\.dot\(|\bdot_?[Pp]roduct\w*\(|\btorch\.(dot|matmul|mm|bmm)\(|\beinsum\(|[\w\])]\s+@\s+[\w(]/ },
  { id: 'vector-norm', concepts: ['vectors'], label: 'Vector norms / normalization', langs: CODE, pattern: /np\.linalg\.norm\(|\bl2_?normali[sz]e\w*\(|normalize_embeddings\s*=|\bvector_?norm\w*\(|\bmagnitude\(/ },
  { id: 'matrices', concepts: ['matrices'], label: 'Matrix operations', langs: PY, pattern: /\bnp\.matmul\(|\bnp\.linalg\.(inv|solve|svd|eig\w*|pinv|lstsq|det)\(|\bnp\.eye\(|\btorch\.(matmul|mm|bmm)\(|\.T\s*@|@\s*\w+\.T\b/ },
  { id: 'bm25', concepts: ['lexical-search-bm25'], label: 'BM25 lexical ranking', langs: [...CODE, 'sql'], pattern: /bm25|okapi|\bfts5\b/i },
  { id: 'rrf', concepts: ['reciprocal-rank-fusion', 'hybrid-search'], label: 'Reciprocal rank fusion of ranked lists', langs: CODE, pattern: /reciprocal[_ ]?rank[_ ]?fusion|\brrf\w*|\bRRF\w*/i },
  { id: 'hybrid', concepts: ['hybrid-search'], label: 'Hybrid (lexical + vector) retrieval', langs: CODE, pattern: /hybrid[_ ]?(search|retriev\w*|rank\w*)|\bEnsembleRetriever\b/i },
  { id: 'rerank', concepts: ['reranking'], label: 'Reranking of retrieved candidates', langs: CODE, pattern: /\brerank\w*|\bre_rank\w*|\bcross[-_]?encoder\w*|\bCrossEncoder\(/i },
  { id: 'tool-calling', strings: 'short', concepts: ['tool-calling'], label: 'LLM tool / function definitions', langs: CODE, requires: ['large-language-models'], pattern: /\binput_schema\b|\btool_choice\b|\btool_use\b|\btool_calls\b|\bbind_tools\(|^\s*@tool\b|\bfunction_call\b|["']type["']\s*:\s*["']function["']|\btools\s*=\s*\[/ },
  { id: 'structured-output', strings: 'short', concepts: ['structured-outputs'], label: 'Structured (schema-constrained) model output', langs: CODE, requires: ['large-language-models'], pattern: /\bwith_structured_output\(|\bresponse_format\b|\bjson_schema\b|\bzodResponseFormat\(|\bgenerateObject\(|\boutput_format\b/ },
  { id: 'prompts', concepts: ['prompt-engineering'], label: 'Prompt templates / system prompts', langs: CODE, requires: ['large-language-models'], pattern: /\b(SYSTEM_PROMPT|system_prompt|systemPrompt|PROMPT_TEMPLATE|prompt_template|promptTemplate)\b|\b(Chat)?PromptTemplate\b|\bfew[_-]?shot\w*|\bsystem\s*[:=]\s*[`'"(]/ },
  { id: 'agents', concepts: ['ai-agents'], label: 'Agent loops / agent constructors', langs: CODE, requires: ['large-language-models'], pattern: /\bcreate_react_agent\(|\bAgentExecutor\b|\binitialize_agent\(|\bcreate_tool_calling_agent\(|\bagent_loop\b|\brun_agent\w*\(|\bAgentState\b|\bclass\s+\w*Agent\b/ },
  { id: 'agent-tool-loop', strings: 'short', concepts: ['ai-agents', 'tool-calling'], label: 'Agent loop feeding tool results back to the model', langs: CODE, requires: ['large-language-models'], pattern: /\btool_result\b|\bstop_reason\s*[!=]=\s*["']tool_use["']|\bfinish_reason\s*[!=]=\s*["']tool_calls["']|role\s*:\s*["']tool["']|["']role["']\s*:\s*["']tool["']/ },
  { id: 'agent-graph', concepts: ['agent-orchestration-graphs'], label: 'Graph-structured agent orchestration (nodes, edges, conditional transitions)', langs: CODE, pattern: /\bStateGraph\b|\badd_conditional_edges\(|\bMessageGraph\b|\bfrom\s+langgraph\b|@langchain\/langgraph/ },
  { id: 'chunking', concepts: ['text-chunking'], label: 'Text chunking for retrieval', langs: CODE, requiresAny: ['embeddings', 'vector-search', 'lexical-search-bm25', 'large-language-models'], pattern: /\bchunk_size\b|\bchunk_overlap\b|\bchunkSize\b|\bchunkOverlap\b|\b\w*TextSplitter\b|\bsplit_text\(|^\s*(async\s+)?def\s+chunk\w*\(|function\s+chunk\w*\(|\bchunk_(text|document|documents|pages)\(|\bchunk(Text|Document|Documents)\(/ },
  { id: 'rag', concepts: ['retrieval-augmented-generation'], label: 'Retrieval-augmented generation (retrieved context / citations fed to a model)', langs: CODE, requires: ['large-language-models'], pattern: /retrieval[_ -]augmented|\bRetrievalQA\b|\bcreate_retrieval_chain\(|\bcitations?\b|\bverify_citations?\w*|\bretrieved_(docs|documents|chunks|context|passages)\b|\bcontext_(docs|chunks|passages)\b|\brag_\w+|\w+_rag\b/i },
  { id: 'llm-eval', concepts: ['llm-evaluation'], label: 'LLM output evaluation (judges, faithfulness metrics, eval sets)', langs: CODE, requires: ['large-language-models'], pattern: /llm[_-]?as[_-]?a[_-]?judge|\bllm_judge\w*|\bjudge_prompt\b|\bfaithfulness\b|\bgroundedness\b|\banswer_relevan\w+|\bragas\b|\bdeepeval\b|\bgolden_(set|dataset)\b|\beval_(dataset|set|cases)\b/i },
  { id: 'ml-fit', concepts: ['machine-learning-basics'], label: 'Model training / prediction', langs: PY, pattern: /\.fit\(|\.fit_transform\(|\.predict(_proba)?\(|\bloss\.backward\(\)|\boptimizer\.step\(\)|\bmodel\.train\(\)/ },
  { id: 'data-split', concepts: ['train-validation-test-split'], label: 'Train/validation/test splitting', langs: PY, pattern: /\btrain_test_split\(|\bvalidation_split\s*=|\b(Stratified|Group|Repeated)?KFold\(|\bcross_val_score\(|\bTimeSeriesSplit\(|\brandom_split\(|\b(X|y)_(train|val|valid|test)\b|\b(train|val|valid|test)_(df|set|split)\b/ },
  { id: 'regularization', concepts: ['overfitting-and-regularization'], label: 'Regularization / overfitting controls', langs: PY, pattern: /\b(Ridge|Lasso|ElasticNet|Dropout|EarlyStopping)\(|\bweight_decay\s*=|\bearly_stopping\w*\s*=|\bregulari[sz]ation\b|\bl[12]_reg\w*|\bkernel_regularizer\s*=/ },
  { id: 'two-tower', concepts: ['two-tower-retrieval'], label: 'Two-tower (dual-encoder) retrieval model', langs: CODE, pattern: /two[_-]?tower|\b(query|item|user|doc)_tower\b|\b(query|item|user)_encoder\b|dual[_-]?encoder/i },
  { id: 'ranking-metrics', concepts: ['ranking-metrics'], label: 'Ranking metrics (nDCG, MRR, recall@k...)', langs: CODE, pattern: /\b(n?dcg|NDCG|nDCG)(_at_k|@\w+)?\b|\bmrr\b|\bMRR\b|\bmean_reciprocal_rank\b|\b(recall|precision|hit_rate|map)_at_k\b|\b(recall|precision)@\d+|\baverage_precision\b/ },

  // --- data ------------------------------------------------------------------------------
  { id: 'broker-clients', concepts: ['message-brokers'], label: 'Message broker producers/consumers', langs: CODE, pattern: /\bKafka(Consumer|Producer)\(|\bnew\s+Kafka\(|\bkafkajs\b|\bconfluent_kafka\b|\bamqplib\b|\bpika\.(BlockingConnection|ConnectionParameters)\(|\bbasic_(publish|consume)\(|\bSQSClient\(|\.(send|receive)_message\(|\bpubsub_v1\b|\bnats\.connect\(/ },
  { id: 'streaming', concepts: ['batch-vs-streaming'], label: 'Streaming consumption / stream processing', langs: CODE, pattern: /\bKafkaConsumer\(|\.consumer\(\s*\{|\bconsumer\.(run|subscribe|poll)\(|\.readStream\b|\.writeStream\b|\bStreamExecutionEnvironment\b|\bstructured\s+streaming\b/i },
  { id: 'watermarks', concepts: ['event-time-and-watermarks'], label: 'Event-time handling (watermarks, lateness)', langs: CODE, pattern: /withWatermark|\bwatermark\w*|allowed_?lateness|allowedLateness|\blate_?(events?|arrivals?|data)\b|\blateness\b|\bevent_time\b|\beventTime\b|\bout_of_order\w*/i },
  { id: 'dedup', strings: 'all', concepts: ['idempotency-and-deduplication'], label: 'Deduplication / idempotency handling', langs: DATA, pattern: /\bdedup\w*|de-?duplicat\w*|idempoten\w*|\bdrop_duplicates\(|\b(seen|processed)_(ids|keys|events)\b|\balready_processed\b|INSERT\s+OR\s+IGNORE|ON\s+CONFLICT\s*(\([^)]*\))?\s*DO\s+NOTHING|Idempotency-Key/i },
  { id: 'workflow-orchestration', concepts: ['workflow-orchestration'], label: 'Workflow orchestration (DAGs, flows, tasks)', langs: PY, pattern: /^\s*from\s+(airflow|prefect|dagster)\b|^\s*import\s+(airflow|prefect|dagster|luigi)\b|\bDAG\(|^\s*@(dag|flow|asset|op)\b|\b(Python|Bash)Operator\(|\bluigi\.Task\b/ },
  { id: 'dataframes', concepts: ['dataframes'], label: 'DataFrame operations', langs: PY, pattern: /\bpd\.(DataFrame|read_\w+|concat|merge)\(|\bpl\.(DataFrame|read_\w+|scan_\w+)\(|\.groupby\(|\bspark\.read\b|\.to_pandas\(\)/ },
  { id: 'etl', concepts: ['etl-pipelines'], label: 'Extract/transform/load stages', langs: CODE, pattern: /\betl\b|\bETL\b|^\s*(async\s+)?def\s+(extract|transform)(_\w+)?\s*\(|^\s*(async\s+)?def\s+load\s*\(|\b(extract|transform|load)_(stage|step|task|records|events|batch)\b/ },
  { id: 'checkpointing', concepts: ['checkpointing-and-recovery'], label: 'Checkpointing / recovery state', langs: CODE, pattern: /checkpoint\w*|\bMemorySaver\(|\bSqliteSaver\b|\bPostgresSaver\b|\bcheckpointer\b|\bresume_from\w*|\boffsets?\.commit\(|\bcommit_offsets?\(|\bconsumer\.commit\(|enable_auto_commit\s*=\s*False|\bautoCommit\s*:\s*false/i },
  { id: 'lineage', concepts: ['data-lineage'], label: 'Data lineage (dbt refs / lineage metadata)', langs: [...CODE, 'sql'], pattern: /\blineage\b|\bopenlineage\b|\{\{\s*ref\(\s*['"]|\{\{\s*source\(\s*['"]/i },

  // --- statistics -------------------------------------------------------------------------
  { id: 'stat-tests', concepts: ['hypothesis-testing', 'p-values'], label: 'Statistical hypothesis tests', langs: PY, pattern: /\bttest_(ind|rel|1samp)\(|\bt_?test\w*\(|\bmannwhitneyu\(|\bchi2_contingency\(|\bchisquare\(|\bproportions_ztest\(|\bztest\(|\bwilcoxon\(|\bf_oneway\(|\bkruskal\(|\bfisher_exact\(|\bpermutation_test\(/ },
  { id: 'p-values', concepts: ['p-values'], label: 'p-value handling / significance thresholds', langs: PY, pattern: /\bp_?values?\b|\bpvalue\b|\.pvalue\b|\balpha\s*=\s*0?\.0[15]\b|\bsignifican(t|ce)\b/i },
  { id: 'conf-intervals', concepts: ['confidence-intervals'], label: 'Confidence intervals', langs: PY, pattern: /confidence[_ ]?interval|\bconf_int\(|\bci_(lo|low|hi|high|lower|upper)\b|\bci95\b|\.ppf\(\s*(0?\.975|1\s*-\s*alpha\s*\/\s*2)|\b1\.96\b/i },
  { id: 'cuped', concepts: ['variance-reduction-cuped', 'ab-testing'], label: 'CUPED variance reduction (pre-period covariate adjustment)', langs: PY, pattern: /\bcuped\w*|\btheta\s*=.*\bcov\w*\(/i },
  { id: 'ab-test', concepts: ['ab-testing'], label: 'A/B experiment analysis (treatment vs control)', langs: PY, pattern: /\bab[_-]?test\w*|a\/b[ -]test|\btreatment[_ ]?group\b|\bcontrol[_ ]?group\b|\bexperiment_(id|group|arm)\b|\bvariant_[ab]\b/i },
  { id: 'descriptive-stats', concepts: ['descriptive-statistics'], label: 'Descriptive statistics (mean, median, spread, quantiles)', langs: PY, pattern: /\.describe\(\)|\bnp\.(mean|median|std|var|percentile|quantile)\(|\bstatistics\.(mean|median|stdev|variance|quantiles)\(|\.(mean|median|std|var)\(\)|\.quantile\(/ },
  { id: 'probability', concepts: ['probability-basics'], label: 'Probability distributions', langs: PY, pattern: /\bscipy\.stats\b|\bstats\.(norm|binom|poisson|beta|t|expon)\.\w+\(|\.(pdf|cdf|pmf|ppf|rvs)\(|\bnp\.random\.(binomial|normal|poisson|beta|exponential)\(/ },
  { id: 'linear-regression', concepts: ['linear-regression'], label: 'Linear regression', langs: PY, pattern: /\bLinearRegression\(|\bsm\.OLS\(|\bsmf\.ols\(|\bols\(|\bnp\.polyfit\(|\blstsq\(|\blinregress\(/ },
  { id: 'causal', concepts: ['causal-inference'], label: 'Causal inference methods', langs: PY, pattern: /\bcausal\w*|\bpropensity\w*|instrumental[_ ]variable|diff(erence)?[_-]in[_-]diff\w*|synthetic[_ ]control|\bdowhy\b|\beconml\b|\buplift\w*|\baverage_treatment_effect\b/i },

  // --- math -------------------------------------------------------------------------------
  { id: 'graphs', concepts: ['graphs-and-graph-theory'], label: 'Graph structures / algorithms', langs: CODE, pattern: /\bnetworkx\b|\bnx\.(Di)?Graph\(|\badjacency\w*|topological_?[sS]ort|\btoposort\w*|\bdijkstra\w*|\bbreadth_first\w*|\bdepth_first\w*|\bigraph\b/i },

  // --- distributed --------------------------------------------------------------------------
  { id: 'queues', concepts: ['queues-and-backpressure'], label: 'Work queues / backpressure', langs: CODE, pattern: /\basyncio\.Queue\(|\bqueue\.Queue\(|\bnew\s+(Queue|Worker)\(|\bbullmq\b|\bCelery\(|\.delay\(|\.apply_async\(|\bhighWaterMark\b|back_?pressure|\bPQueue\b|\bpLimit\(/i },
  { id: 'redis-list-queue', concepts: ['queues-and-backpressure', 'message-brokers'], label: 'Redis lists/streams used as a work queue between processes', langs: CODE, pattern: /\.(lpush|rpush|blpop|brpop|rpoplpush|brpoplpush|xadd|xreadgroup)\(/i },
  { id: 'retries', concepts: ['retries-and-backoff'], label: 'Retry / backoff logic', langs: CODE, pattern: /\bretr(y|ies|ying|ied)\w*|\bbackoff\w*|\bback_off\b|exponential[_ ]?backoff|\btenacity\b|@retry\b|\bpRetry\(|\bmax_?[Rr]etries\b|\bmaxRetries\b|\bmax_attempts\b|\bmaxAttempts\b/i },
  { id: 'rate-limit', concepts: ['rate-limiting'], label: 'Rate limiting / throttling', langs: CODE, pattern: /\brate[_-]?limit(?!(ed)?[_-]?(error|exception|exceeded))[\w-]*|\bthrottl\w*|token[_ ]?bucket|leaky[_ ]?bucket|\bslowapi\b|\bLimiter\(|\blimiter\.\w+\(/i },
];
