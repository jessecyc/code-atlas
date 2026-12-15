/**
 * Standard-library / built-in module lists used to keep the technology ledger honest:
 * a Python `import json` or a Node `import fs from 'node:fs'` is not an
 * "imported but not declared" dependency.
 *
 * Also contains the well-known mapping from Python import names to PyPI
 * distribution names (e.g. `import yaml` is provided by `pyyaml`).
 */

/** Node.js built-in modules (the `node:` prefix is stripped before lookup). */
export const NODE_BUILTINS: ReadonlySet<string> = new Set([
  'assert', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console', 'constants', 'crypto', 'dgram',
  'diagnostics_channel', 'dns', 'domain', 'events', 'fs', 'fs/promises', 'http', 'http2', 'https', 'inspector',
  'module', 'net', 'os', 'path', 'path/posix', 'path/win32', 'perf_hooks', 'process', 'punycode', 'querystring',
  'readline', 'readline/promises', 'repl', 'sea', 'sqlite', 'stream', 'stream/promises', 'stream/web',
  'string_decoder', 'sys', 'test', 'timers', 'timers/promises', 'tls', 'trace_events', 'tty', 'url', 'util',
  'util/types', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib',
]);

/** Python standard library top-level modules (3.x). */
export const PYTHON_STDLIB: ReadonlySet<string> = new Set([
  '__future__', '_thread', 'abc', 'aifc', 'argparse', 'array', 'ast', 'asynchat', 'asyncio', 'asyncore', 'atexit',
  'audioop', 'base64', 'bdb', 'binascii', 'bisect', 'builtins', 'bz2', 'calendar', 'cgi', 'cgitb', 'chunk', 'cmath',
  'cmd', 'code', 'codecs', 'codeop', 'collections', 'colorsys', 'compileall', 'concurrent', 'configparser',
  'contextlib', 'contextvars', 'copy', 'copyreg', 'cProfile', 'crypt', 'csv', 'ctypes', 'curses', 'dataclasses',
  'datetime', 'dbm', 'decimal', 'difflib', 'dis', 'doctest', 'email', 'encodings', 'ensurepip', 'enum', 'errno',
  'faulthandler', 'fcntl', 'filecmp', 'fileinput', 'fnmatch', 'fractions', 'ftplib', 'functools', 'gc', 'getopt',
  'getpass', 'gettext', 'glob', 'graphlib', 'grp', 'gzip', 'hashlib', 'heapq', 'hmac', 'html', 'http', 'idlelib',
  'imaplib', 'imghdr', 'importlib', 'inspect', 'io', 'ipaddress', 'itertools', 'json', 'keyword', 'lib2to3',
  'linecache', 'locale', 'logging', 'lzma', 'mailbox', 'mailcap', 'marshal', 'math', 'mimetypes', 'mmap',
  'modulefinder', 'msvcrt', 'multiprocessing', 'netrc', 'nntplib', 'numbers', 'operator', 'optparse', 'os',
  'ossaudiodev', 'pathlib', 'pdb', 'pickle', 'pickletools', 'pipes', 'pkgutil', 'platform', 'plistlib', 'poplib',
  'posix', 'posixpath', 'ntpath', 'pprint', 'profile', 'pstats', 'pty', 'pwd', 'py_compile', 'pyclbr', 'pydoc',
  'queue', 'quopri', 'random', 're', 'readline', 'reprlib', 'resource', 'rlcompleter', 'runpy', 'sched', 'secrets',
  'select', 'selectors', 'shelve', 'shlex', 'shutil', 'signal', 'site', 'smtpd', 'smtplib', 'sndhdr', 'socket',
  'socketserver', 'spwd', 'sqlite3', 'ssl', 'stat', 'statistics', 'string', 'stringprep', 'struct', 'subprocess',
  'sunau', 'symtable', 'sys', 'sysconfig', 'syslog', 'tabnanny', 'tarfile', 'telnetlib', 'tempfile', 'termios',
  'textwrap', 'threading', 'time', 'timeit', 'tkinter', 'token', 'tokenize', 'tomllib', 'trace', 'traceback',
  'tracemalloc', 'tty', 'turtle', 'types', 'typing', 'unicodedata',
  'unittest', 'urllib', 'uu', 'uuid', 'venv', 'warnings', 'wave', 'weakref', 'webbrowser', 'winreg', 'winsound',
  'wsgiref', 'xdrlib', 'xml', 'xmlrpc', 'zipapp', 'zipfile', 'zipimport', 'zlib', 'zoneinfo',
]);

export function isNodeBuiltin(name: string): boolean {
  const n = name.startsWith('node:') ? name.slice(5) : name;
  return NODE_BUILTINS.has(n) || NODE_BUILTINS.has(n.split('/')[0]);
}

export function isPythonStdlib(name: string): boolean {
  return PYTHON_STDLIB.has(name.split('.')[0]);
}

/** Python import name -> PyPI distribution names that provide it (lower-case, normalized). */
export const PY_IMPORT_TO_DIST: Readonly<Record<string, string[]>> = {
  yaml: ['pyyaml'],
  sklearn: ['scikit-learn'],
  skimage: ['scikit-image'],
  bs4: ['beautifulsoup4'],
  pil: ['pillow'],
  dotenv: ['python-dotenv'],
  cv2: ['opencv-python', 'opencv-python-headless', 'opencv-contrib-python'],
  dateutil: ['python-dateutil'],
  jwt: ['pyjwt'],
  attr: ['attrs'],
  crypto: ['pycryptodome', 'pycryptodomex'],
  psycopg2: ['psycopg2', 'psycopg2-binary'],
  psycopg: ['psycopg', 'psycopg-binary'],
  magic: ['python-magic'],
  docx: ['python-docx'],
  pptx: ['python-pptx'],
  fitz: ['pymupdf'],
  mysqldb: ['mysqlclient'],
  openssl: ['pyopenssl'],
  serial: ['pyserial'],
  telegram: ['python-telegram-bot'],
  git: ['gitpython'],
  zmq: ['pyzmq'],
  multipart: ['python-multipart'],
  jose: ['python-jose'],
  slugify: ['python-slugify'],
  faiss: ['faiss-cpu', 'faiss-gpu'],
  google: ['google-cloud-storage', 'google-generativeai', 'google-api-python-client', 'protobuf'],
  sentence_transformers: ['sentence-transformers'],
  langchain_openai: ['langchain-openai'],
  langchain_community: ['langchain-community'],
  langchain_core: ['langchain-core'],
  langchain_anthropic: ['langchain-anthropic'],
  kafka: ['kafka-python'],
  airflow: ['apache-airflow'],
  langgraph: ['langgraph'],
  rank_bm25: ['rank-bm25'],
  confluent_kafka: ['confluent-kafka'],
  pydantic_settings: ['pydantic-settings'],
  tiktoken: ['tiktoken'],
  win32api: ['pywin32'],
  pkg_resources: ['setuptools'],
  setuptools: ['setuptools'],
  ruamel: ['ruamel.yaml'],
  jinja2: ['jinja2'],
  markupsafe: ['markupsafe'],
  pytest: ['pytest'],
  typing_extensions: ['typing-extensions'],
};

/** PEP 503 normalization of a distribution name */
export function normalizePyName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, '-');
}

/** npm package name from a specifier: "@scope/pkg/sub" -> "@scope/pkg", "lodash/fp" -> "lodash" */
export function npmPackageName(spec: string): string {
  if (spec.startsWith('@')) return spec.split('/').slice(0, 2).join('/');
  return spec.split('/')[0];
}
