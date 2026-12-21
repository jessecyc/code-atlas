/**
 * Defence-in-depth secret patterns shared by the export safety pass (export/safety.ts) and the AI
 * prompt/response scrubber (ai/prompts.ts). Stored content is already redacted by redact.ts; these
 * conservative patterns run again on text that leaves the app (exports) or goes to / comes from a
 * model. They are independent of redact.ts on purpose, so a regression there does not silently
 * remove this second layer. Detection is never guaranteed complete.
 *
 * Every pattern keeps surrounding text and replaces only the value; values that are already a
 * "[REDACTED" marker are skipped so counts are not doubled.
 */

export const DEFENSE_REDACTED = '[REDACTED]';

export interface DefensePattern {
  re: RegExp;
  /** replacement string (may use $1..$n) */
  replace: string;
}

/** a value that is already a redaction marker */
const NOT_REDACTED = '(?!\\[REDACTED)';

/**
 * Secret-like key names: a secret keyword optionally followed by one neutral suffix
 * ("SECRET_KEY", "api_key_value", "authToken"), so "tokenizer" or "PASSWORD_RESET_URL" do not count.
 */
const SECRET_KEY_NAME =
  '(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key|token)' +
  '(?:[_-]?(?:key|value|token|base|str|string))?';

/** "DB_" in "DB_PASSWORD" */
const ANY_PREFIX = '[A-Za-z0-9_.-]{0,60}?';

export const DEFENSE_PATTERNS: DefensePattern[] = [
  { re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, replace: DEFENSE_REDACTED },
  { re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, replace: DEFENSE_REDACTED },
  { re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, replace: DEFENSE_REDACTED },
  { re: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/g, replace: DEFENSE_REDACTED },
  { re: /\bglpat-[A-Za-z0-9_-]{20,}\b/g, replace: DEFENSE_REDACTED },
  { re: /\bsk-ant-[A-Za-z0-9_-]{10,}/g, replace: DEFENSE_REDACTED },
  { re: /\bsk-(?:proj-|svcacct-|admin-|live-|test-)?[A-Za-z0-9_-]{20,}/g, replace: DEFENSE_REDACTED },
  { re: /\b(?:sk|rk|pk)_live_[0-9A-Za-z]{16,}\b/g, replace: DEFENSE_REDACTED },
  { re: /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g, replace: DEFENSE_REDACTED },
  { re: /\bAIza[0-9A-Za-z_-]{35}\b/g, replace: DEFENSE_REDACTED },
  { re: /\bnpm_[A-Za-z0-9]{36}\b/g, replace: DEFENSE_REDACTED },
  { re: /\bhf_[A-Za-z0-9]{30,}\b/g, replace: DEFENSE_REDACTED },
  { re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, replace: DEFENSE_REDACTED },
  // credentials embedded in URLs: scheme://user:password@host
  { re: new RegExp(`\\b([a-z][a-z0-9+.-]*:\\/\\/[^\\s:/@"'\`]+:)${NOT_REDACTED}([^\\s@/"'\`]{3,})(@)`, 'gi'), replace: `$1${DEFENSE_REDACTED}$3` },
  // keyword connection strings: ...;Password=...; / Pwd=...; (the pair must touch a ";" delimiter,
  // so keyword arguments such as connect(password=pw) are left alone) / AccountKey=...; / SharedAccessKey=...;
  { re: new RegExp(`(;\\s*(?:password|pwd)=)${NOT_REDACTED}(\\{[^}\\r\\n]{1,300}\\}|[^;"'\`\\s]{4,300})`, 'gi'), replace: `$1${DEFENSE_REDACTED}` },
  { re: new RegExp(`((?:^|["'\`{\\s])(?:password|pwd)=)${NOT_REDACTED}(\\{[^}\\r\\n]{1,300}\\}|[^;"'\`\\s]{4,300})(?=;)`, 'gim'), replace: `$1${DEFENSE_REDACTED}` },
  { re: new RegExp(`\\b((?:AccountKey|SharedAccessKey)\\s*=\\s*)${NOT_REDACTED}([A-Za-z0-9+/]{16,}={0,2})`, 'gi'), replace: `$1${DEFENSE_REDACTED}` },
  // the default of a setting with a secret-looking name: os.getenv("DB_PASSWORD", "..."), config.get('api_key', default='...')
  {
    re: new RegExp(`(\\b(?:getenv|environ\\.get|environ\\.setdefault|env\\.get|env\\.str|config\\.get|settings\\.get|getEnv|get_env|env)\\s*\\(\\s*["']${ANY_PREFIX}${SECRET_KEY_NAME}["']\\s*,\\s*(?:default\\s*=\\s*)?["'\`])${NOT_REDACTED}([^"'\`\\s]{6,500})(["'\`])`, 'gi'),
    replace: `$1${DEFENSE_REDACTED}$3`,
  },
  // what is used when such a setting is missing: process.env.API_KEY || "...", password: process.env.X ?? '...'
  {
    re: new RegExp(`((?:\\b(?:getenv\\(|env(?:iron)?(?:\\.get\\(|\\.|\\[))\\s*["']?${ANY_PREFIX}${SECRET_KEY_NAME}["']?\\s*[)\\]]?|${SECRET_KEY_NAME}["']?\\s*[:=]\\s*[^\\r\\n"'\`,;{}]{1,120}?)\\s*(?:\\|\\||\\?\\?|\\bor\\b)\\s*["'\`])${NOT_REDACTED}([^"'\`\\s]{6,500})(["'\`])`, 'gi'),
    replace: `$1${DEFENSE_REDACTED}$3`,
  },
  // the value of a password field of a page, before or behind its type or name
  {
    re: new RegExp(`(<input\\b(?=[^>]{0,2000}\\b(?:type\\s*=\\s*["']?password\\b|(?:name|id)\\s*=\\s*["']?${ANY_PREFIX}${SECRET_KEY_NAME}["'\\s>]))[^>]{0,2000}?\\bvalue\\s*=\\s*["'])${NOT_REDACTED}([^"'\\r\\n]{6,500})(["'])`, 'gi'),
    replace: `$1${DEFENSE_REDACTED}$3`,
  },
  // name and password written as a pair: auth=("admin", "..."), HTTPBasicAuth('admin', '...')
  {
    re: new RegExp(`((?:\\b(?:auth|basic_auth|http_auth)\\s*=\\s*[([]|\\b(?:HTTPBasicAuth|HTTPDigestAuth|HTTPProxyAuth|BasicAuth)\\s*\\()\\s*["'][^"'\\r\\n]{0,200}["']\\s*,\\s*["'])${NOT_REDACTED}([^"'\\r\\n]{6,500})(["'])`, 'gi'),
    replace: `$1${DEFENSE_REDACTED}$3`,
  },
  // secret-looking assignments to quoted literals: SECRET_KEY = '...', "apiKey": "...", password: '...'
  {
    re: new RegExp(`(${SECRET_KEY_NAME}["']?\\s*(?:=>|:=|=|:)\\s*["'\`])${NOT_REDACTED}([^"'\`\\s]{6,})(["'\`])`, 'gi'),
    replace: `$1${DEFENSE_REDACTED}$3`,
  },
];

/** Apply every defence pattern; returns the text and the number of replacements. */
export function applyDefensePatterns(text: string): { text: string; count: number } {
  let out = text;
  let count = 0;
  for (const p of DEFENSE_PATTERNS) {
    p.re.lastIndex = 0;
    out = out.replace(p.re, (...args: unknown[]) => {
      const match = String(args[0]);
      // capture groups come before the numeric offset argument; expand "$n" from them directly
      // (re-running the pattern on the match alone would break lookaheads such as (?=;))
      const groups: string[] = [];
      for (let i = 1; i < args.length && typeof args[i] !== 'number'; i++) groups.push(typeof args[i] === 'string' ? (args[i] as string) : '');
      const replaced = p.replace.replace(/\$(\d)/g, (_m, d: string) => groups[Number(d) - 1] ?? '');
      if (replaced !== match) count++;
      return replaced;
    });
  }
  return { text: out, count };
}
