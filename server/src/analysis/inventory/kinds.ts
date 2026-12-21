/**
 * What a file is for, in the words of the "What was read" page. The kind comes from the path and the file class
 * only; what is inside a file is the job of ../readers.
 */
import type { FileKind, InventoryFile } from '@codeatlas/shared';
import { CODE_LANGUAGES, classifyName, pathParts } from './classify.js';
import type { PathParts } from './classify.js';

/** In reading order: the program, how it is set up, what it contains. */
export const KIND_TEXT: Record<FileKind, { title: string; what: string }> = {
  code: { title: 'Program code', what: 'Read line by line: functions, web addresses, buttons, and what calls what.' },
  test: { title: 'Tests', what: 'Code that checks the other code. Kept apart from the program.' },
  notebook: { title: 'Notebooks', what: 'Pages that mix text and code. Their code was read line by line.' },
  starter: { title: 'Start files', what: 'What you double-click or run to start something.' },
  setup: { title: 'Setup files', what: 'Libraries, commands, and settings for the tools around the code.' },
  'settings-template': { title: 'Settings template', what: 'The settings you can fill in, with examples.' },
  lockfile: { title: 'Exact library versions', what: 'Written by a tool, so that every computer installs the same versions.' },
  housekeeping: { title: 'Housekeeping', what: 'Tells tools which files to skip and how to store them.' },
  database: { title: 'Database layout', what: 'Tables and the fields they hold.' },
  data: { title: 'Data', what: 'Lists, tables and records.' },
  'app-text': { title: 'Texts the app uses', what: 'Text kept apart from the code, for the app to show or send.' },
  document: { title: 'Documents', what: 'Text written for people, such as guides and notes.' },
  styling: { title: 'Styling', what: 'How things look: colours, sizes and spacing.' },
  picture: { title: 'Drawings', what: 'Pictures that are stored as text.' },
  generated: { title: 'Made by a tool', what: 'Not written by hand. You can search and open them.' },
  'copied-in': { title: 'Copied from another project', what: 'Not written for this project. You can search and open them.' },
  other: { title: 'Other text files', what: 'You can search and open them.' },
};
export const KIND_ORDER = Object.keys(KIND_TEXT) as FileKind[];

const SETTINGS_TEMPLATE = /(?:^|[._-])(?:env|dev\.vars)(?:\.[\w-]+)*[._-](?:example|sample|template|dist|defaults?|tpl|schema)$|(?:^|[._-])(?:example|sample|template)\.env$/;
const HOUSEKEEPING = /^(?:\.(?:git|docker|npm|prettier|eslint|stylelint|vercel|gcloud|helm|cursor|codeatlas)ignore|\.gitattributes|\.gitmodules|\.git-blame-ignore-revs|\.gitkeep|\.keep|\.editorconfig|\.mailmap|codeowners)$/;
const START_LANGUAGES: ReadonlySet<string> = new Set(['shell', 'batch', 'powershell']);
const STYLE_LANGUAGES: ReadonlySet<string> = new Set(['css', 'scss', 'less']);
const TEXT_LANGUAGES: ReadonlySet<string> = new Set(['markdown', 'restructuredtext', 'asciidoc', 'text']);
/** folders whose texts are part of the app, not about it */
const APP_TEXT_DIRS: ReadonlySet<string> = new Set(['data', 'content', 'contents', 'prompts', 'prompt', 'public', 'static', 'posts', 'articles', 'templates']);
const TRANSLATION_DIRS: ReadonlySet<string> = new Set(['locales', 'locale', 'i18n', 'l10n', 'lang', 'langs', 'translations', 'messages']);
const ABOUT_PROJECT = /^(?:readme|license|licence|copying|changelog|changes|history|news|notice|authors|contributors|contributing|security|code_of_conduct|support|governance|maintainers)(?:[._-].*)?$/;

const inDir = (p: PathParts, names: ReadonlySet<string>) => p.dirs.some((d) => names.has(d));

/** A text the app itself shows or sends, for example an article or a prompt (not a document about the project). */
function isAppText(p: PathParts): boolean {
  return inDir(p, APP_TEXT_DIRS) && !ABOUT_PROJECT.test(p.lower);
}

export function fileKind(f: Pick<InventoryFile, 'path' | 'language' | 'fileClass'>): FileKind {
  if (f.fileClass === 'vendored') return 'copied-in';
  if (f.fileClass === 'generated') return 'generated';
  const p = pathParts(f.path);
  if (SETTINGS_TEMPLATE.test(p.lower)) return 'settings-template';
  if (HOUSEKEEPING.test(p.lower)) return 'housekeeping';
  if (f.fileClass === 'test') return p.ext === 'ipynb' ? 'notebook' : 'test';
  // an example has the kind it would have anywhere else
  const fileClass = f.fileClass === 'example' ? classifyName(p, f.language) : f.fileClass;
  switch (fileClass) {
    case 'lockfile':
    case 'notebook':
    case 'test':
    case 'generated':
      return fileClass;
    case 'manifest':
    case 'ci':
    case 'infra':
    case 'config':
      return 'setup';
    case 'schema':
      return schemaKind(p);
    case 'data':
      return inDir(p, TRANSLATION_DIRS) ? 'app-text' : 'data';
    case 'asset':
      return 'picture';
    case 'doc':
      return isAppText(p) ? 'app-text' : 'document';
    default:
      return sourceKind(p, f.language);
  }
}

/** Table layouts describe a database; GraphQL and Protobuf are code; an OpenAPI file describes addresses. */
function schemaKind(p: PathParts): FileKind {
  if (['sql', 'psql', 'pgsql', 'prisma', 'dbml'].includes(p.ext)) return 'database';
  return ['graphql', 'gql', 'proto', 'thrift'].includes(p.ext) ? 'code' : 'setup';
}

function sourceKind(p: PathParts, language: string | null): FileKind {
  if (language && START_LANGUAGES.has(language)) return 'starter';
  if (language && STYLE_LANGUAGES.has(language)) return 'styling';
  if (language && CODE_LANGUAGES.has(language)) return 'code';
  if (language && TEXT_LANGUAGES.has(language)) return isAppText(p) ? 'app-text' : 'document';
  return 'other';
}

const LANGUAGE_NAMES: Record<string, string> = {
  typescript: 'TypeScript', javascript: 'JavaScript', python: 'Python', sql: 'SQL', json: 'JSON', yaml: 'YAML', toml: 'TOML',
  markdown: 'Markdown', restructuredtext: 'reStructuredText', asciidoc: 'AsciiDoc', text: 'plain text', dockerfile: 'Dockerfile',
  shell: 'shell script', powershell: 'PowerShell', batch: 'Windows batch', html: 'HTML', css: 'CSS', scss: 'SCSS', less: 'Less',
  vue: 'Vue', svelte: 'Svelte', astro: 'Astro', go: 'Go', java: 'Java', kotlin: 'Kotlin', rust: 'Rust', ruby: 'Ruby', php: 'PHP',
  csharp: 'C#', fsharp: 'F#', vbnet: 'Visual Basic', c: 'C', cpp: 'C++', 'objective-c': 'Objective-C', swift: 'Swift', r: 'R',
  scala: 'Scala', lua: 'Lua', dart: 'Dart', elixir: 'Elixir', erlang: 'Erlang', haskell: 'Haskell', clojure: 'Clojure', groovy: 'Groovy',
  perl: 'Perl', julia: 'Julia', zig: 'Zig', nim: 'Nim', ocaml: 'OCaml', elm: 'Elm', solidity: 'Solidity', xml: 'XML', ini: 'INI',
  dotenv: 'settings file', graphql: 'GraphQL', prisma: 'Prisma', protobuf: 'Protocol Buffers', thrift: 'Thrift', hcl: 'Terraform',
  csv: 'CSV', tsv: 'TSV', makefile: 'Makefile', cmake: 'CMake',
};

/** "Python", or null for a file whose language is not known (shown as "other files"). */
export function languageName(language: string | null): string | null {
  return language ? (LANGUAGE_NAMES[language] ?? language) : null;
}
