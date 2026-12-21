/**
 * Ideas proven by the packages a file imports and by the functions of those packages it calls. A word that only looks
 * like one of these names is not enough: the name has to lead to an import, or be built into the language.
 */
import { isNodeBuiltin, lookupCatalogPackage } from '../catalog.js';
import type { CanonicalConceptSlug } from '../validate.js';
import { moduleOf, type CodeFile } from './code.js';
import type { Proof, Use, Words } from './proof.js';
import { INDEXES, TRANSACTIONS } from './words.js';

interface NameRule {
  idea: CanonicalConceptSlug;
  what: Words;
  /** full names of called functions: "numpy.linalg.norm", "react.useState" */
  calls?: RegExp;
  /** full names of imported things: "sqlalchemy.orm.Mapped" */
  imports?: RegExp;
  /** methods of objects whose class cannot be seen; only in files that import the package, or anywhere in a project that uses it */
  methods?: { name: RegExp; from: RegExp; args?: RegExp; anywhere?: boolean };
  /** functions that JavaScript brings along */
  builtIn?: RegExp;
}

const DATABASE_PACKAGES = /^(sqlite3|better-sqlite3|node:sqlite|aiosqlite|pg|postgres|mysql2?|psycopg2?|asyncpg|pymysql|duckdb|sqlalchemy|sqlmodel|@prisma\/client|knex|sequelize|typeorm|drizzle-orm|django\.db)(\/|\.|$)/;
const STEP_OF_A_REQUEST: Words = ['step added to the way of a request', 'steps added to the way of a request'];
const STATISTICAL_TEST = /^scipy\.stats\.(ttest_\w+|mannwhitneyu|chi2_contingency|chisquare|wilcoxon|f_oneway|kruskal|fisher_exact|permutation_test|ks_\w+|shapiro|pearsonr|spearmanr|anderson|levene|bartlett|binomtest)$|^statsmodels\.[\w.]*(proportions_ztest|ztest|ttest_ind)$|^pingouin\.(ttest|anova|mwu|wilcoxon)$/;

const RULES: NameRule[] = [
  // the language
  {
    idea: 'event-loop',
    what: ['call that lets code run later or take turns', 'calls that let code run later or take turns'],
    builtIn: /^((window|globalThis|self)\.)?(setTimeout|setInterval|setImmediate|queueMicrotask|requestAnimationFrame|requestIdleCallback)$|^process\.nextTick$/,
    calls: /^asyncio\.(run|gather|create_task|wait|wait_for|as_completed|to_thread|sleep|get_event_loop|get_running_loop|new_event_loop|TaskGroup)$/,
  },
  { idea: 'json', what: ['place that reads or writes JSON', 'places that read or write JSON'], builtIn: /^JSON\.(parse|stringify)$/, calls: /^json\.(loads?|dumps?)$/ },
  {
    idea: 'data-structures',
    what: ['use of a map, a set, a queue or a counter', 'uses of maps, sets, queues and counters'],
    builtIn: /^(Map|Set|WeakMap|WeakSet)$/,
    calls: /^(collections\.(deque|defaultdict|Counter|OrderedDict|ChainMap|namedtuple)|heapq\.\w+|bisect\.\w+)$/,
  },
  // how code is put together
  {
    idea: 'dependency-injection',
    what: ['place where the framework hands in what the code needs', 'places where the framework hands in what the code needs'],
    calls: /^(fastapi\.(params\.)?Depends|@nestjs\/common\.Injectable|@angular\/core\.(Injectable|inject)|tsyringe\.(injectable|inject|singleton)|inversify\.(injectable|inject))$/,
  },
  { idea: 'event-driven-architecture', what: ['object that announces events to other code', 'objects that announce events to other code'], calls: /^((node:)?events(\.EventEmitter)?|eventemitter3(\.EventEmitter)?|mitt)$/ },
  // the web
  {
    idea: 'middleware',
    what: STEP_OF_A_REQUEST,
    methods: { name: /^\w+\.(use|add_middleware|middleware|before_request|after_request)$/, from: /^(express|koa|hono|connect|polka|fastapi|starlette|flask)(\.|\/|$)/ },
  },
  { idea: 'middleware', what: STEP_OF_A_REQUEST, methods: { name: /^\w+\.addHook$/, from: /^fastify$/, args: /^['"](on(Request|Send|Response|Error|Timeout)|pre(Parsing|Validation|Handler|Serialization))['"]/ } },
  {
    idea: 'single-page-applications',
    what: ['place where JavaScript draws the page or switches between its views', 'places where JavaScript draws the page or switches between its views'],
    calls: /^(react-dom\/client\.(createRoot|hydrateRoot)|react-router(-dom)?\.(createBrowserRouter|createHashRouter|useNavigate)|vue\.createApp|vue-router\.createRouter|@tanstack\/react-router\.createRouter)$/,
    builtIn: /^(window\.)?history\.pushState$/,
  },
  { idea: 'react-hooks', what: ['call of a React hook', 'calls of React hooks'], calls: /^react\.use[A-Z]\w*$/ },
  { idea: 'cors', what: ['place that says which other sites may use the answers', 'places that say which other sites may use the answers'], calls: /^(cors|@fastify\/cors|@koa\/cors|flask_cors\.CORS)$/, imports: /^(fastapi|starlette)\.middleware\.cors\.CORSMiddleware$/ },
  {
    idea: 'caching',
    what: ['function whose results are kept for the next time', 'functions whose results are kept for the next time'],
    calls: /^(functools\.(lru_cache|cache|cached_property)|streamlit\.cache_(data|resource)|cachetools\.(cached|cachedmethod|func\.\w+))$/,
  },
  {
    idea: 'authentication',
    what: ['check of who sends a request', 'checks of who sends a request'],
    calls: /^(fastapi\.security\.\w+|django\.contrib\.auth\.(authenticate|login|decorators\.login_required)|flask_login\.login_required|jsonwebtoken\.(sign|verify)|jwt\.(encode|decode))$/,
  },
  { idea: 'cross-site-scripting', what: ['place that makes text safe before it is shown on a page', 'places that make text safe before it is shown on a page'], calls: /^(dompurify\.sanitize|isomorphic-dompurify\.sanitize|sanitize-html|bleach\.clean|nh3\.clean|html\.escape|markupsafe\.escape)$/ },
  // databases
  { idea: 'orm', what: ['import of something that turns table rows into objects', 'imports of things that turn table rows into objects'], imports: /^sqlalchemy\.(ext\.)?(orm|declarative)\.(DeclarativeBase|declarative_base|Mapped|mapped_column|relationship|registry)$|^django\.db\.models$/ },
  {
    idea: 'database-transactions',
    what: TRANSACTIONS,
    methods: { name: /(^|\.)(commit|rollback|begin|begin_nested|transaction|\$transaction|atomic)$/, from: DATABASE_PACKAGES },
  },
  { idea: 'database-indexes', what: INDEXES, calls: /^sqlalchemy\.Index$/ },
  { idea: 'idempotency-and-deduplication', what: ['place that removes repeated rows', 'places that remove repeated rows'], methods: { name: /\.drop_duplicates$/, from: /^(pandas|polars|pyspark)(\.|$)/, anywhere: true } },
  // AI and learning from data
  {
    idea: 'large-language-models',
    what: ['language model that runs on this computer', 'language models that run on this computer'],
    calls: /^(transformers\.AutoModelForCausalLM\.from_pretrained|llama_cpp\.Llama|vllm\.LLM|ctransformers\.AutoModelForCausalLM\.from_pretrained|mlx_lm\.load)$/,
  },
  { idea: 'agent-orchestration-graphs', what: ['graph of AI steps', 'graphs of AI steps'], calls: /^(langgraph\.graph(\.state)?|@langchain\/langgraph)\.(StateGraph|MessageGraph|Graph)$/ },
  {
    idea: 'ai-agents',
    what: ['use of a library for AI agents', 'uses of a library for AI agents'],
    imports: /^(langgraph\.prebuilt\.create_react_agent|@langchain\/langgraph\/prebuilt\.\w+|langchain\.agents\.\w+|claude_agent_sdk\.\w+|@anthropic-ai\/claude-agent-sdk\.\w+|@openai\/agents\.\w+|(crewai|autogen|smolagents|pydantic_ai)(\.\w+)*)$/,
  },
  { idea: 'tool-calling', what: ['tool that a language model may use', 'tools that a language model may use'], calls: /^(langchain_core\.tools|langchain\.tools|langchain\.agents|@langchain\/core\/tools)\.tool$/ },
  { idea: 'structured-outputs', what: ['fixed form for the answer of a language model', 'fixed forms for the answers of a language model'], calls: /^(openai\/helpers\/zod\.zodResponseFormat|openai\/helpers\/zod\.zodTextFormat|@anthropic-ai\/sdk\/helpers\/(beta\/)?zod\.\w+)$/ },
  { idea: 'text-chunking', what: ['import of a tool that cuts text into pieces', 'imports of tools that cut text into pieces'], imports: /^(langchain_text_splitters|langchain\.text_splitter|@langchain\/textsplitters|llama_index\.core\.node_parser|semchunk|chonkie)(\.\w+)*$/ },
  { idea: 'retrieval-augmented-generation', what: ['import of a tool that looks things up for a language model', 'imports of tools that look things up for a language model'], imports: /^(langchain\.chains\.\w*(Retrieval|retrieval)\w*|langchain\.chains\.\w+\.create_retrieval_chain|llama_index\.core\.VectorStoreIndex|haystack(\.\w+)*)$/ },
  { idea: 'approximate-nearest-neighbor', what: ['index for fast, nearly exact search', 'indexes for fast, nearly exact search'], calls: /^(faiss\.Index(HNSW|IVF)\w*|hnswlib\.Index|annoy\.AnnoyIndex)$/ },
  {
    idea: 'train-validation-test-split',
    what: ['place that splits data for training and testing', 'places that split data for training and testing'],
    calls: /^(sklearn\.model_selection\.(train_test_split|\w*KFold|\w*ShuffleSplit|TimeSeriesSplit|cross_val_\w+|cross_validate|GridSearchCV|RandomizedSearchCV)|torch\.utils\.data\.random_split)$/,
  },
  {
    idea: 'overfitting-and-regularization',
    what: ['setting that keeps a model from learning the examples by heart', 'settings that keep a model from learning the examples by heart'],
    calls: /^(torch\.nn\.Dropout\w*|sklearn\.linear_model\.(Ridge|Lasso|ElasticNet)\w*|lightgbm\.early_stopping|(tensorflow\.)?keras\.(layers\.Dropout|callbacks\.EarlyStopping|regularizers\.\w+)|transformers\.EarlyStoppingCallback)$/,
  },
  { idea: 'ranking-metrics', what: ['score for a ranked list', 'scores for ranked lists'], calls: /^sklearn\.metrics\.(n?dcg_score|label_ranking_\w+|average_precision_score)$/ },
  // data
  { idea: 'event-time-and-watermarks', what: ['place that decides how long to wait for late events', 'places that decide how long to wait for late events'], methods: { name: /\.withWatermark$/, from: /^pyspark(\.|$)/ }, imports: /^pyflink\.[\w.]*WatermarkStrategy$/ },
  {
    idea: 'checkpointing-and-recovery',
    what: ['place that saves how far the work has come', 'places that save how far the work has come'],
    methods: { name: /(^|[._])consumer\.commit$/, from: /^(kafka|confluent_kafka|aiokafka)(\.|$)/ },
    imports: /^(langgraph\.checkpoint\.[\w.]+|[\w.]+\.callbacks\.ModelCheckpoint)$/,
  },
  // numbers
  {
    idea: 'descriptive-statistics',
    what: ['calculation of an average or a spread', 'calculations of an average or a spread'],
    calls: /^(numpy\.(nan)?(mean|median|std|var|percentile|quantile|average)|statistics\.(mean|fmean|geometric_mean|harmonic_mean|median\w*|mode|multimode|quantiles|p?stdev|p?variance))$/,
    // in a file that works with arrays, tables or tensors, these methods are theirs
    methods: { name: /\.(mean|median|std|var|quantile|describe)$/, from: /^(numpy|pandas|polars|torch)(\.|$)/ },
  },
  { idea: 'probability-basics', what: ['use of a probability distribution', 'uses of probability distributions'], calls: /^(scipy\.stats\.\w+\.(pdf|cdf|pmf|ppf|sf|isf|rvs|logpdf|interval)|numpy\.random\.(normal|binomial|poisson|beta|exponential|gamma|multinomial)|statistics\.NormalDist|torch\.distributions\.\w+)$/ },
  { idea: 'hypothesis-testing', what: ['statistical test', 'statistical tests'], calls: STATISTICAL_TEST },
  { idea: 'p-values', what: ['statistical test that gives a p-value', 'statistical tests that give a p-value'], calls: STATISTICAL_TEST },
  { idea: 'confidence-intervals', what: ['calculation of a confidence interval', 'calculations of confidence intervals'], calls: /^(scipy\.stats\.bootstrap|scipy\.stats\.\w+\.interval|statsmodels\.[\w.]*proportion_confint)$/, methods: { name: /\.conf_int$/, from: /^statsmodels(\.|$)/ } },
  { idea: 'linear-regression', what: ['fit of a straight line or plane through data', 'fits of straight lines or planes through data'], calls: /^(sklearn\.linear_model\.(LinearRegression|Ridge|Lasso|ElasticNet)(CV)?|statsmodels\.[\w.]*\.(OLS|ols|WLS)|numpy\.polyfit|numpy\.linalg\.lstsq|scipy\.stats\.linregress)$/ },
  { idea: 'vectors', what: ['calculation of the length of a vector', 'calculations of the length of a vector'], calls: /^(numpy\.linalg\.norm|torch\.(linalg\.)?norm|torch\.nn\.functional\.normalize|sklearn\.preprocessing\.normalize)$/ },
  { idea: 'dot-product', what: ['multiplication of vectors or matrices', 'multiplications of vectors or matrices'], calls: /^(numpy\.(dot|inner|vdot|matmul|einsum)|torch\.(dot|inner|matmul|mm|bmm|einsum))$/ },
  { idea: 'matrices', what: ['calculation with whole matrices', 'calculations with whole matrices'], calls: /^(numpy\.(matmul|linalg\.(inv|solve|svd|eigh?|eigvals|pinv|det|qr|cholesky|lstsq))|scipy\.linalg\.\w+|scipy\.sparse\.\w+|torch\.(matmul|mm|bmm|linalg\.(inv|solve|svd|eigh?|pinv|det|qr)))$/ },
  { idea: 'cosine-similarity', what: ['comparison of directions (cosine similarity)', 'comparisons of directions (cosine similarity)'], calls: /^(sklearn\.metrics\.pairwise\.cosine_(similarity|distances)|torch\.(nn\.(functional\.cosine_similarity|CosineSimilarity)|cosine_similarity)|scipy\.spatial\.distance\.cosine|sentence_transformers\.util\.(pytorch_)?cos_sim)$/ },
  { idea: 'graphs-and-graph-theory', what: ['graph or sorting by dependencies', 'graphs or sortings by dependencies'], calls: /^(networkx\.\w+|graphlib\.TopologicalSorter|igraph\.Graph|graphology)$/ },
  // many requests at once
  { idea: 'queues-and-backpressure', what: ['queue for waiting work', 'queues for waiting work'], calls: /^(asyncio\.(Queue|PriorityQueue|LifoQueue)|queue\.(Queue|PriorityQueue|LifoQueue|SimpleQueue)|multiprocessing\.Queue|bullmq\.Queue|bull|p-queue|celery\.Celery|rq\.Queue)$/ },
  { idea: 'retries-and-backoff', what: ['place that tries again after a failure', 'places that try again after a failure'], calls: /^(tenacity\.(retry|Retrying|AsyncRetrying)|backoff\.on_\w+|p-retry|async-retry|urllib3\.[\w.]*Retry)$/ },
  // tests
  {
    idea: 'integration-testing',
    what: ['place where the tests use the whole app or a real service', 'places where the tests use the whole app or a real service'],
    calls: /^(supertest|fastapi\.testclient\.TestClient|starlette\.testclient\.TestClient|testcontainers\.[\w.]+)$/,
    methods: { name: /\.(inject|test_client)$/, from: /^(fastify|flask)$/ },
  },
  {
    idea: 'test-doubles',
    what: ['place where the tests put a stand-in for a real part', 'places where the tests put a stand-in for a real part'],
    calls: /^(vitest\.vi\.(fn|mock|spyOn|stubGlobal|doMock|hoisted)|node:test\.mock\.\w+|sinon\.(stub|spy|mock|fake)|unittest\.mock\.\w+|nock)$/,
    builtIn: /^(jest\.(fn|mock|spyOn|doMock)|monkeypatch\.(setattr|setitem))$/,
  },
];

const BUILT_IN_OF_PYTEST = /^monkeypatch\./;

export function nameProofs(files: CodeFile[]): Proof[] {
  return [
    ...RULES.map((rule): Proof => ({ idea: rule.idea, what: rule.what, uses: usesOfRule(files, rule) })),
    { idea: 'nodejs-runtime', what: ['import of something built into Node.js', 'imports of things built into Node.js'], uses: files.flatMap(nodeImports) },
    { idea: 'unit-testing', what: ['file with tests in it', 'files with tests in them'], uses: files.flatMap(testFile) },
    ...packageProofs(files),
  ];
}

function usesOfRule(files: CodeFile[], rule: NameRule): Use[] {
  const { methods } = rule;
  const everywhere = methods?.anywhere === true && files.some((f) => f.importsFrom(methods.from));
  return files.flatMap((f) => usesIn(f, rule, everywhere || (methods !== undefined && f.importsFrom(methods.from))));
}

function usesIn(f: CodeFile, { calls, imports, methods, builtIn }: NameRule, hasPackage: boolean): Use[] {
  const out: Use[] = [];
  for (const c of f.facts.calls) {
    const full = f.fullName(c.callee);
    const plain = c.callee.replace(/^new /, '');
    const isBuiltIn = full === null && (f.family !== 'py' || BUILT_IN_OF_PYTEST.test(plain)) && builtIn?.test(plain);
    if ((full !== null && calls?.test(full)) || isBuiltIn || (methods && hasPackage && methods.name.test(plain) && (methods.args?.test(c.argsPreview ?? '') ?? true))) out.push({ path: f.path, line: c.line, name: plain });
  }
  if (imports) {
    for (const i of f.packages) {
      const name = i.names.find((n) => imports.test(n === '*' || n === 'default' ? moduleOf(i) : `${moduleOf(i)}.${n}`));
      if (name) out.push({ path: f.path, line: i.line, name: name === '*' || name === 'default' ? i.specifier : name });
    }
  }
  return out;
}

function nodeImports(f: CodeFile): Use[] {
  return f.family === 'js' ? f.packages.filter((i) => isNodeBuiltin(i.specifier)).map((i) => ({ path: f.path, line: i.line, name: i.specifier })) : [];
}

const TEST_CALL = /^(it|test)(\.(each|only|skip|concurrent))?(\(|$)/;

/** A test file has tests in it: functions called test_..., or calls of it() and test(). */
function testFile(f: CodeFile): Use[] {
  if (!f.isTest) return [];
  const line = f.family === 'py' ? f.facts.symbols.find((s) => s.name.startsWith('test_'))?.startLine : f.facts.calls.find((c) => TEST_CALL.test(c.callee))?.line;
  return line ? [{ path: f.path, line }] : [];
}

/** "zod is imported in 12 files": the catalog lists only ideas that using the package always means. */
function packageProofs(files: CodeFile[]): Proof[] {
  const byIdea = new Map<string, Use[]>();
  for (const f of files) {
    for (const i of f.packages) {
      const isPython = f.family === 'py';
      const entry = lookupCatalogPackage(isPython ? 'pypi' : 'npm', moduleOf(i));
      const use: Use = { path: f.path, line: i.line, name: isPython ? i.specifier.split('.')[0] : (i.packageName ?? i.specifier) };
      for (const id of entry?.conceptIds ?? []) byIdea.set(id, [...(byIdea.get(id) ?? []), use]);
    }
  }
  return [...byIdea].map(([id, uses]) => ({ idea: id.slice('concept:'.length) as CanonicalConceptSlug, what: 'imports', uses }));
}
