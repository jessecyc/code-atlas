/**
 * Secret value redaction (BRD §17: "Detect and exclude/redact likely
 * credentials ... before indexing/transmission"). Replaces secret VALUES with
 * "[REDACTED:<type>]" and never changes the number of lines, so every
 * SourceRef line number computed later still points at the same code.
 *
 * Best-effort only: detection is never guaranteed complete, and the UI must
 * say so. Performance: all patterns are anchored on literal prefixes or run
 * per line with bounded quantifiers (no catastrophic backtracking).
 */

export interface RedactionResult {
  text: string;
  count: number;
}

const PLACEHOLDER = (type: string) => `[REDACTED:${type}]`;

/** Generic "assignment" rules are skipped on lines longer than this (minified bundles). */
const MAX_GENERIC_LINE = 4096;

// ---------------------------------------------------------------------------
// Whole-text rules (multi-line private keys)
// ---------------------------------------------------------------------------

/**
 * BEGIN ... END private key block (lazy body; "\\n" escapes cover JSON-embedded
 * keys such as service-account files). Whether the body really holds key
 * material is checked in code (KEY_MATERIAL) so PEM-parsing source that only
 * mentions the markers stays intact, and so the regex cannot backtrack
 * quadratically on long base64 runs.
 */
const PRIVATE_KEY_BLOCK = /-----BEGIN ((?:[A-Z0-9]+ )*)PRIVATE KEY( BLOCK)?-----[\s\S]{0,20000}?-----END \1PRIVATE KEY\2-----/g;
/** a line (possibly JSON-escaped) that consists only of 20+ base64 characters */
const KEY_MATERIAL = /(?:^|\n|\\n)[ \t"'`]*[A-Za-z0-9+/]{20,}={0,2}[ \t"'`,;+]*(?:\r?\n|\\r|\\n|$)/;
/** A BEGIN marker followed by key material but no END marker (truncated key). */
const PRIVATE_KEY_UNTERMINATED =
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----(?:\s|\\[rn])*[A-Za-z0-9+/=]{20,}(?:[A-Za-z0-9+/=\s]|\\[rn])*/g;

/** Replace a multi-line match with a placeholder followed by the same number of line breaks. */
function keepLines(match: string, type: string): string {
  const breaks = match.match(/\n/g)?.length ?? 0;
  return PLACEHOLDER(type) + '\n'.repeat(breaks);
}

// ---------------------------------------------------------------------------
// Token rules (single line, literal prefixes)
// ---------------------------------------------------------------------------

interface TokenRule {
  type: string;
  re: RegExp;
  /** optional extra validation of the matched value */
  accept?: (value: string) => boolean;
  /** index of the capture group holding the secret (0 = whole match) */
  group?: number;
}

const hasDigitAndLetter = (v: string) => /\d/.test(v) && /[A-Za-z]/.test(v);

const TOKEN_RULES: TokenRule[] = [
  { type: 'anthropic-key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { type: 'openai-key', re: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g, accept: (v) => hasDigitAndLetter(v.slice(3)) },
  { type: 'stripe-key', re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g },
  { type: 'github-token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,255}\b/g },
  { type: 'github-token', re: /\bgithub_pat_[A-Za-z0-9_]{22,255}\b/g },
  { type: 'gitlab-token', re: /\bglpat-[A-Za-z0-9_-]{20,}\b/g },
  { type: 'slack-token', re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g },
  { type: 'slack-webhook', re: /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9_/-]{20,}/g },
  { type: 'aws-access-key-id', re: /\b(?:AKIA|ASIA|ABIA|ACCA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA|APKA)[A-Z0-9]{16}\b/g },
  { type: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { type: 'npm-token', re: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { type: 'huggingface-token', re: /\bhf_[A-Za-z0-9]{30,}\b/g },
  { type: 'sendgrid-key', re: /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g },
  { type: 'jwt', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*/g },
  {
    type: 'bearer-token',
    re: /\b(Bearer[ \t]+)([A-Za-z0-9._~+/-]{20,}=*)/g,
    group: 2,
    accept: hasDigitAndLetter,
  },
  { type: 'basic-auth', re: /\b(Basic[ \t]+)([A-Za-z0-9+/]{16,}={0,2})(?![A-Za-z0-9+/=])/g, group: 2, accept: hasDigitAndLetter },
  {
    type: 'aws-secret-key',
    re: /(aws_?secret_?(?:access_?)?key["']?\s*[:=]\s*["']?)([A-Za-z0-9/+]{40})(?![A-Za-z0-9/+])/gi,
    group: 2,
  },
];

/** scheme://user:password@host -> scheme://user:[REDACTED]@host */
const CONNECTION_STRING = /\b([a-zA-Z][a-zA-Z0-9+.-]{1,30}:\/\/)([^\s:@/"'`]{1,200}):([^\s@/"'`]{1,300})@/g;

/**
 * Keyword connection strings (ADO.NET / ODBC / Azure):
 *   "Server=db;User Id=sa;Password=Hunter2Hunter2;"   "Driver={...};Uid=app;Pwd={s3cret};"   (fake; scan-secrets:allow)
 * `Password=` / `Pwd=` (no spaces around "=") only counts when the pair is delimited by ";" and the
 * same line has another connection-string keyword, so code such as `password = value;` or
 * `connect(user=u, password=p)` is not touched (the generic assignment rules handle literals there).
 */
const CONN_CONTEXT =
  /(?:^|[;"'`{\s])(?:server|data source|host|hostname|address|addr|network address|user id|userid|uid|user|username|database|initial catalog|dsn|driver|provider|accountname|endpoint|defaultendpointsprotocol|integrated security|trusted_connection)=/i;
const CONN_PASSWORD = /(^|[;"'`{\s])((?:password|pwd)=)(\{[^}\r\n]{1,300}\}|[^;"'`\s]{1,300})/gi;
/** Azure storage / Service Bus keys: AccountKey=<base64>; SharedAccessKey=<base64>; */
const ACCOUNT_KEY = /\b((?:AccountKey|SharedAccessKey)\s*=\s*)([A-Za-z0-9+/]{16,}={0,2})(?![A-Za-z0-9+/=])/gi;
/** Azure SAS token signature in a URL or connection string: ...&sig=<base64/percent-encoded> */
const SAS_SIGNATURE = /([?&;]sig=)([A-Za-z0-9%+/]{20,}={0,2})(?![A-Za-z0-9%+/=])/g;

/** Values that are clearly not a connection-string password (templates, placeholder words, masks). */
function isPlaceholderPassword(value: string): boolean {
  const v = value.replace(/^\{|\}$/g, '').trim();
  if (v.length < 4) return true;
  if (v.includes('[REDACTED')) return true;
  if (isTemplateReference(value.trim()) || isTemplateReference(v) || isCallExpression(v)) return true;
  if (PLACEHOLDER_WORDS.has(v.toLowerCase())) return true;
  if (/^your[-_ ]?/i.test(v) || /^(.)\1+$/.test(v) || /^(x{3,}|\*{3,}|\.{3,})/i.test(v)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Generic key = value rules
// ---------------------------------------------------------------------------

const KEYWORD = /(password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret)/i;
const KEYWORD_G = /(password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret)/gi;

/** key (optionally quoted) + separator + quoted value */
const ASSIGN_QUOTED =
  /(["']?)([A-Za-z0-9_.-]{0,60}?(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret)[A-Za-z0-9_.-]{0,60})\1(\s{0,10}(?:=>|:=|=|:)\s{0,10})(["'`])([^\s"'`]{6,500})\4/gi;
/** key + separator + bare value (only in config-like files where bare values are literals) */
const ASSIGN_BARE =
  /(["']?)([A-Za-z0-9_.-]{0,60}?(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret)[A-Za-z0-9_.-]{0,60})\1(\s{0,10}(?:=|:)\s{0,10})([^\s"'`,;#]{6,500})(?=$|[\s,;#])/gi;

const PLACEHOLDER_WORDS = new Set([
  'changeme', 'change_me', 'change-me', 'placeholder', 'example', 'examples', 'sample', 'dummy', 'redacted', 'null',
  'none', 'nil', 'undefined', 'true', 'false', 'required', 'optional', 'string', 'secret', 'secrets', 'password',
  'passwd', 'token', 'tokens', 'bearer', 'basic', 'default', 'notset', 'not_set', 'unset', 'empty', 'todo', 'fixme',
  'xxxxxx', 'unknown', 'invalid', 'missing', 'hidden', 'masked',
]);

/**
 * Words that may follow the secret keyword in a key name without changing its
 * meaning. Anything else turns the key into metadata about a secret
 * (PASSWORD_FILE, token_url, api_key_header, password_min_length, ...).
 */
const ALLOWED_TRAILING_WORDS = new Set([
  'key', 'keys', 'value', 'val', 'base', 'str', 'string', 'hash', 'b64', 'base64', 'enc', 'encrypted', 'plain', 'raw',
  'text', 'prod', 'production', 'dev', 'development', 'test', 'staging', 'live', 'local', 'default', 'override',
]);

/** Split an identifier into lower-case words: "apiKeySecret" -> ["api", "key", "secret"], "DB_PASSWORD" -> ["db", "password"]. */
export function identifierWords(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Decide whether a key name refers to a secret value. The LAST secret keyword
 * must be a whole word (so "tokenizer", "secretary" do not count) and may only
 * be followed by neutral words ("secret_key_base" yes; "SecretFileRule",
 * "PASSWORD_RESET_URL", "DB_PASSWORD_FILE" no).
 */
export function keyLooksSecret(key: string): boolean {
  const bare = key.replace(/^["']|["']$/g, '');
  const normalized = identifierWords(bare).join('_');
  KEYWORD_G.lastIndex = 0;
  let last: { start: number; end: number } | null = null;
  let m: RegExpExecArray | null;
  while ((m = KEYWORD_G.exec(normalized)) !== null) {
    const start = m.index;
    let end = start + m[0].length;
    if (normalized[end] === 's' && (end + 1 === normalized.length || normalized[end + 1] === '_')) end++; // plural
    if (end < normalized.length && normalized[end] !== '_') continue; // keyword is a prefix of a longer word
    last = { start, end };
  }
  if (!last) return false;
  const trailing = normalized.slice(last.end).split('_').filter(Boolean);
  return trailing.every((w) => ALLOWED_TRAILING_WORDS.has(w) || /^\d+$/.test(w));
}

/**
 * True when the WHOLE value is a template / variable reference rather than a literal
 * (`${VAR}`, `{{ tpl }}`, `<your-key>`, `%(name)s`, `%VAR%`, `$VAR`, `$(VAR)`, `$env:VAR`, `#{var}`,
 * `{0}`, `{name}`, YAML tags such as `!vault` / `!Ref`).
 *
 * Deliberately shape-based: a literal secret may legitimately START with `!`, `%`, `<` or `$`
 * (Django's generated SECRET_KEY alphabet is `a-z0-9!@#$%^&*(-_=+)`), so a leading symbol alone
 * never makes a value a placeholder.
 */
export function isTemplateReference(value: string): boolean {
  const v = value.trim();
  return (
    /^\$\{/.test(v) || // ${VAR}, ${VAR:-${OTHER}}, ${{ secrets.X }} ("${" never starts a literal secret)
    /^\{\{/.test(v) || // {{ tpl }} (possibly cut at whitespace)
    /^#\{/.test(v) || // #{var} (Ruby / Octopus)
    /^<[^<>]{1,200}>$/.test(v) || // <your-api-key>
    /^%\([A-Za-z_][\w.-]*\)[sdr]$/.test(v) || // %(name)s (Python / ini interpolation)
    /^%[A-Za-z_][\w.-]*%$/.test(v) || // %VAR% (Windows)
    /^\$[A-Za-z_][\w]*$/.test(v) || // $VAR
    /^\$\([A-Za-z_][\w.:-]*\)$/.test(v) || // $(VAR) (Make / MSBuild)
    /^\$\(/.test(v) || // $(command ... (shell substitution cut at whitespace)
    /^\$env:[A-Za-z_][\w]*$/i.test(v) || // $env:VAR (PowerShell)
    /^\{[A-Za-z_\d][\w.]*\}$/.test(v) || // {0}, {password} (format strings / C# interpolation)
    /^![A-Za-z][A-Za-z_-]*$/.test(v) // !vault, !Ref, !GetAtt (YAML tags; letters only)
  );
}

/** A call expression such as `env(DB_PASSWORD)` or `secrets.get(name)` (identifier chain + plain arguments). */
function isCallExpression(v: string): boolean {
  return /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\([\w$.,:/[\] -]*\)$/.test(v);
}

/** True when the value is clearly not a real secret (template, reference, path, URL, ...). */
export function isPlaceholderValue(value: string, key: string): boolean {
  const v = value.trim();
  const lower = v.toLowerCase();
  if (v.length < 6) return true;
  if (v.includes('[REDACTED')) return true;
  if (isTemplateReference(v)) return true;
  if (PLACEHOLDER_WORDS.has(lower)) return true;
  if (/^your[-_ ]?/i.test(v) || /^(replace|insert|enter|put|add)[-_ ]?(your|me|here)/i.test(v)) return true;
  if (/^(.)\1+$/.test(v)) return true; // xxxxxx, ******, ......
  if (/^(x{3,}|\*{3,}|\.{3,})/i.test(v)) return true;
  if (/(process\.env|os\.environ|getenv|import\.meta\.env|env\(|settings\.|config\.)/i.test(v)) return true;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) return true; // URLs (credentials in URLs are handled separately)
  if (/^(\.{1,2}\/|\/|~\/)/.test(v)) return true; // file paths
  if (/\.(json|ya?ml|txt|pem|key|crt|cert|p12|pfx|env|ini|cfg|conf|toml|js|ts|py|sh)$/i.test(v)) return true;
  if (/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(v)) return true; // ENV_VAR_NAME references
  if (/^[A-Za-z_][\w]*(\.[A-Za-z_][\w]*)+$/.test(v) && !/\d/.test(v)) return true; // dotted identifiers (obj.prop)
  // Only whole call expressions count; a parenthesis inside a random string (Django keys) does not.
  if (isCallExpression(v)) return true;
  if (/^\d+(\.\d+)?$/.test(v) && /tokens|^(max|min|num|n)[_-]?/i.test(key)) return true; // token counts
  if (/^[\^~>=<v]*\d+(\.[0-9x*]+)+([-+][\w.]+)?$/i.test(v)) return true; // version specs ("^2.0.0") in manifests/lockfiles
  if (/^[a-z]+([_.-][a-z]+)+$/.test(v)) return true; // identifier-like names ("anthropic_api_key", "bert-base-uncased")
  return false;
}

function secretTypeForKey(key: string): string {
  const k = key.toLowerCase();
  if (/pass(word|wd)?/.test(k)) return 'password';
  if (/private[_-]?key/.test(k)) return 'private-key';
  if (/api[_-]?key|access[_-]?key/.test(k)) return 'api-key';
  if (/token/.test(k)) return 'token';
  return 'secret';
}

/**
 * File types where unquoted `KEY=value` / `key: value` are literal values
 * (env, ini, yaml, toml, properties, shell, Dockerfile, credential configs).
 * In program source, bare right-hand sides are expressions and are left alone.
 */
export function allowsBareValues(path: string): boolean {
  const name = path.split('/').pop()?.toLowerCase() ?? '';
  if (name === '.env' || name.startsWith('.env.') || name.endsWith('.env') || name === '.envrc') return true;
  if (name === 'dockerfile' || name.startsWith('dockerfile.') || name.endsWith('.dockerfile') || name === 'containerfile') return true;
  if (/^\.(npmrc|pypirc|yarnrc|gemrc|netrc|pgpass|boto|s3cfg)$/.test(name) || name === '.yarnrc.yml' || name === 'pip.conf') return true;
  if (name === 'procfile') return true;
  return /\.(ya?ml|toml|ini|cfg|conf|properties|env|sh|bash|zsh|tfvars|hcl|tf)$/.test(name);
}

// ---------------------------------------------------------------------------
// Values beside a secret's name without "key = value": defaults of settings, fallbacks, password fields, login pairs
// ---------------------------------------------------------------------------

/** os.getenv("DB_PASSWORD", "..."), os.environ.get('API_KEY', default='...'), config.get("token", "..."), env('SECRET', '...') */
const LOOKUP_DEFAULT =
  /(\b(?:getenv|environ\.get|environ\.setdefault|env\.get|env\.str|config\.get|settings\.get|getEnv|get_env|env)\s*\(\s*(["'])([^"'\r\n]{1,100})\2\s*,\s*(?:default\s*=\s*)?)(["'`])([^"'`\r\n]{1,500})\4/g;
/** a literal after ||, ?? or "or": the value used when the setting is missing */
const FALLBACK = /((?:\|\||\?\?|\bor\b)\s*)(["'`])([^"'`\r\n]{1,500})\2/g;
/** process.env.API_KEY, process.env["API_KEY"], import.meta.env.X, os.environ["X"], os.environ.get("X"), os.getenv("X") */
const ENV_REF =
  /(?:process\.env|import\.meta\.env|os\.environ)(?:\.([A-Za-z_]\w*)\b(?!\s*\()|\[\s*["']([^"'\r\n]+)["']\s*\]|\.get\(\s*["']([^"'\r\n]+)["'])|\b(?:getenv|Deno\.env\.get)\(\s*["']([^"'\r\n]+)["']/g;
/** "password: ", "const apiKey = ", "DB_PASSWORD =" at the start of what the fallback belongs to */
const LEADING_KEY = /^\s*(?:(?:export\s+)?(?:const|let|var)\s+)?(["']?)([A-Za-z_$][\w$.-]{0,120})\1\s*(?::(?!:)|=(?![=>]))/;
/** an <input> tag, possibly over several lines */
const INPUT_TAG = /<input\b[^>]{0,2000}>/gi;
const INPUT_PASSWORD_TYPE = /\btype\s*=\s*["']?password\b/i;
const INPUT_NAME = /\b(?:name|id)\s*=\s*["']?([^"'\s>]{1,200})/gi;
const INPUT_VALUE = /(\b(?:value|defaultValue)\s*=\s*)(["'])([^"'\r\n]{1,500})\2/i;
/** auth=("user", "password"), auth=['user', 'password'], HTTPBasicAuth("user", "password") */
const AUTH_PAIR =
  /(\b(?:auth|basic_auth|http_auth)\s*=\s*[([]\s*(["'])[^"'\r\n]{0,200}\2\s*,\s*|\b(?:HTTPBasicAuth|HTTPDigestAuth|HTTPProxyAuth|BasicAuth)\s*\(\s*(["'])[^"'\r\n]{0,200}\3\s*,\s*)(["'])([^"'\r\n]{1,500})\4/g;

/** the secret-looking name a fallback on this line belongs to: the setting it falls back from, or the key it is assigned to */
function fallbackOwner(before: string): string | null {
  const statement = before.slice(Math.max(before.lastIndexOf(','), before.lastIndexOf(';'), before.lastIndexOf('{')) + 1);
  ENV_REF.lastIndex = 0;
  let last: string | null = null;
  for (let m = ENV_REF.exec(statement); m; m = ENV_REF.exec(statement)) last = m[1] ?? m[2] ?? m[3] ?? m[4] ?? null;
  if (last && keyLooksSecret(last)) return last;
  const key = LEADING_KEY.exec(statement)?.[2];
  return key && keyLooksSecret(key) ? key : null;
}

/** Defaults and fallbacks of secret settings, and login pairs, on one line. */
function redactBesideNames(line: string, hide: (value: string, key: string) => boolean): string {
  let out = line.replace(LOOKUP_DEFAULT, (match, head: string, _q: string, name: string, q: string, value: string) => {
    if (!keyLooksSecret(name) || !hide(value, name)) return match;
    return `${head}${q}${PLACEHOLDER(secretTypeForKey(name))}${q}`;
  });
  out = out.replace(FALLBACK, (match, op: string, q: string, value: string, offset: number, whole: string) => {
    const owner = fallbackOwner(whole.slice(0, offset));
    if (!owner || !hide(value, owner)) return match;
    return `${op}${q}${PLACEHOLDER(secretTypeForKey(owner))}${q}`;
  });
  return out.replace(AUTH_PAIR, (match, head: string, _q1: string, _q2: string, q: string, value: string) => {
    if (!hide(value, 'password')) return match;
    return `${head}${q}${PLACEHOLDER('password')}${q}`;
  });
}

/** <input type="password" value="..."> and <input name="password" value="...">: the value is a password */
function redactPasswordFields(text: string, hide: (value: string, key: string) => boolean): string {
  return text.replace(INPUT_TAG, (tag) => {
    const names = [...tag.matchAll(INPUT_NAME)].map((m) => m[1]);
    if (!INPUT_PASSWORD_TYPE.test(tag) && !names.some(keyLooksSecret)) return tag;
    return tag.replace(INPUT_VALUE, (match, head: string, q: string, value: string) => (hide(value, 'password') ? `${head}${q}${PLACEHOLDER('password')}${q}` : match));
  });
}

// ---------------------------------------------------------------------------
// Main entry
// ---------------------------------------------------------------------------

/** Redact likely secrets in text content. Never guaranteed complete. Line count is preserved. */
export function redactSecretsInText(text: string, path: string): RedactionResult {
  let count = 0;
  let out = text;

  // 1) multi-line private key blocks (also JSON-escaped single-line blocks)
  if (out.includes('PRIVATE KEY')) {
    out = out.replace(PRIVATE_KEY_BLOCK, (m) => {
      if (!KEY_MATERIAL.test(m)) return m; // markers only (e.g. PEM parsing code)
      count++;
      return keepLines(m, 'private-key');
    });
    out = out.replace(PRIVATE_KEY_UNTERMINATED, (m) => {
      count++;
      return keepLines(m, 'private-key');
    });
  }

  // 2) well-known token formats (single-line, literal prefixes)
  for (const rule of TOKEN_RULES) {
    rule.re.lastIndex = 0;
    out = out.replace(rule.re, (...args: unknown[]) => {
      const match = args[0] as string;
      const group = rule.group ?? 0;
      const value = group === 0 ? match : (args[group] as string);
      if (value.includes('[REDACTED') || (rule.accept && !rule.accept(value))) return match;
      count++;
      if (group === 0) return PLACEHOLDER(rule.type);
      const prefix = args[1] as string;
      return prefix + PLACEHOLDER(rule.type);
    });
  }

  // 3) credentials embedded in connection strings / URLs
  out = out.replace(CONNECTION_STRING, (match, scheme: string, user: string, pass: string) => {
    // Keep templates such as postgres://user:${DB_PASS}@host or postgres://user:password@host
    // (a password that merely starts with "%" or "$" is percent-encoded / literal and still redacted)
    if (isTemplateReference(pass) || PLACEHOLDER_WORDS.has(pass.toLowerCase()) || pass.includes('[REDACTED')) return match;
    count++;
    return `${scheme}${user}:${PLACEHOLDER('connection-password')}@`;
  });

  // 3b) keyword connection strings: Password=...; Pwd=...; AccountKey=...; SAS signatures
  if (/(?:password|pwd)=|accountkey|sharedaccesskey|sig=/i.test(out)) {
    const lines = out.split('\n');
    for (let i = 0; i < lines.length; i++) {
      let line = lines[i];
      if (line.length > MAX_GENERIC_LINE) continue;
      if (CONN_CONTEXT.test(line)) {
        line = line.replace(CONN_PASSWORD, (match, lead: string, key: string, value: string, offset: number, whole: string) => {
          const end = offset + match.length;
          const delimited = lead === ';' || /;\s*$/.test(whole.slice(0, offset + lead.length)) || whole[end] === ';';
          if (!delimited || isPlaceholderPassword(value)) return match;
          count++;
          return `${lead}${key}${PLACEHOLDER('connection-password')}`;
        });
      }
      line = line.replace(ACCOUNT_KEY, (match, key: string, value: string) => {
        if (value.includes('[REDACTED') || !hasDigitAndLetter(value)) return match;
        count++;
        return `${key}${PLACEHOLDER('account-key')}`;
      });
      line = line.replace(SAS_SIGNATURE, (match, key: string, value: string) => {
        if (!/\d/.test(value) || !/[A-Za-z]/.test(value)) return match;
        count++;
        return `${key}${PLACEHOLDER('sas-signature')}`;
      });
      lines[i] = line;
    }
    out = lines.join('\n');
  }

  // 4) generic key/value assignments, line by line
  if (KEYWORD.test(out)) {
    const bareAllowed = allowsBareValues(path);
    const lines = out.split('\n');
    for (let i = 0; i < lines.length; i++) {
      let line = lines[i];
      if (line.length > MAX_GENERIC_LINE || !KEYWORD.test(line)) continue;
      line = line.replace(ASSIGN_QUOTED, (match, kq: string, key: string, sep: string, q: string, value: string) => {
        if (!keyLooksSecret(key) || isPlaceholderValue(value, key)) return match;
        count++;
        return `${kq}${key}${kq}${sep}${q}${PLACEHOLDER(secretTypeForKey(key))}${q}`;
      });
      if (bareAllowed) {
        line = line.replace(ASSIGN_BARE, (match, kq: string, key: string, sep: string, value: string) => {
          if (!keyLooksSecret(key) || isPlaceholderValue(value, key)) return match;
          count++;
          return `${kq}${key}${kq}${sep}${PLACEHOLDER(secretTypeForKey(key))}`;
        });
      }
      lines[i] = line;
    }
    out = lines.join('\n');
  }

  // 5) defaults and fallbacks of secret settings, login pairs and password fields
  const hide = (value: string, key: string): boolean => {
    if (isPlaceholderValue(value, key)) return false;
    count++;
    return true;
  };
  if (/getenv|environ|env|config|settings|\|\||\?\?|\bor\b|auth/i.test(out)) {
    const lines = out.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].length <= MAX_GENERIC_LINE) lines[i] = redactBesideNames(lines[i], hide);
    }
    out = lines.join('\n');
  }
  if (/<input\b/i.test(out)) out = redactPasswordFields(out, hide);

  return { text: out, count };
}
