/**
 * Secret-bearing file detection (BRD §17, FR-02: "safe defaults for .env,
 * credentials, private keys"). Name rules decide the default; content rules
 * catch private keys and credential config regardless of the file name.
 * Detection is best-effort and never guaranteed complete.
 */
import type { PathParts } from './classify.js';

/**
 * - 'exclude'      never store or analyze the file
 * - 'check-auth'   credential config (.npmrc, .pypirc, ...): excluded when it contains auth entries, otherwise kept + redacted
 * - null           not a secret file by name (content redaction still applies)
 */
export type SecretFileRule = 'exclude' | 'check-auth' | null;

const TEMPLATE_SUFFIX = /(^|[._-])(example|sample|template|dist|defaults?|tpl|schema)$/;

const SECRET_NAMES = new Set([
  'credentials.json', 'credentials', 'client_secret.json', 'token.json', 'token.pickle', '.git-credentials',
  '.htpasswd', '.pgpass', '.netrc', '_netrc', 'secrets', '.secrets', 'terraform.tfstate', 'terraform.tfstate.backup',
  'keyfile.json', 'service_account.json', 'serviceaccount.json', 'firebase-adminsdk.json', '.boto', '.s3cfg',
]);
const SECRET_EXT = new Set(['pem', 'key', 'p12', 'pfx', 'keystore', 'jks', 'p8', 'ppk', 'kdbx', 'tfstate', 'ovpn', 'mobileprovision']);
const AUTH_CONFIG_NAMES = new Set(['.npmrc', '.pypirc', '.yarnrc.yml', '.yarnrc', 'pip.conf', '.gemrc', 'settings.xml', '.dockercfg']);
const SECRET_DIRS = new Set(['.ssh', '.aws', '.gnupg', '.kube', '.docker']);

export function secretFileRule(p: PathParts): SecretFileRule {
  const n = p.lower;
  // .env, .env.local, .env.production, production.env ... but keep .env.example / .env.sample / .env.template / .env.dist
  if (n === '.env' || n === '.envrc' || n.startsWith('.env.') || n.endsWith('.env')) {
    const stem = n === '.env' ? '' : n.startsWith('.env.') ? n.slice(5) : n.slice(0, -4);
    return stem && TEMPLATE_SUFFIX.test(stem) ? null : 'exclude';
  }
  if (p.dirs.some((d) => SECRET_DIRS.has(d))) {
    // ~/.docker/config.json and ~/.kube/config hold credentials; anything under .ssh/.aws/.gnupg too.
    return 'exclude';
  }
  if (SECRET_NAMES.has(n)) return 'exclude';
  if (SECRET_EXT.has(p.ext)) return 'exclude';
  if (/^id_(rsa|dsa|ecdsa|ed25519)(\.|$)/.test(n)) return 'exclude';
  if (p.ext === 'json' && (/credentials/.test(n) || /^service[-_]?account/.test(n) || /^client_secret/.test(n))) {
    return TEMPLATE_SUFFIX.test(n.replace(/\.json$/, '')) ? null : 'exclude';
  }
  if (/^secrets?\.(json|ya?ml|toml|ini|env|txt|cfg|conf|properties|xml)$/.test(n)) return 'exclude';
  if (AUTH_CONFIG_NAMES.has(n)) return 'check-auth';
  return null;
}

/** Credential keys in package-manager / tool config files (.npmrc, .pypirc, .yarnrc.yml, settings.xml, ...). */
const AUTH_KEY_LINE = /(?:^|[\s:/])(_authToken|_auth|_password|npmAuthToken|npmAuthIdent|password|passwd|token|auth|secret)\s*[=:]\s*(.*)$/i;
const XML_PASSWORD = /<(password|privateKey|passphrase)>([^<]*)<\/\1>/i;

/** Value forms that reference the environment instead of containing a credential. */
function isEnvReference(value: string): boolean {
  const v = value.trim().replace(/^["']|["']$/g, '');
  return v === '' || /^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$/.test(v) || /^%\{?[A-Za-z_]/.test(v) || /^\$\{env\./.test(v);
}

/**
 * True when an auth-config file (e.g. .npmrc) contains a literal credential
 * (entries that only reference environment variables, like
 * `_authToken=${NPM_TOKEN}`, do not count).
 */
export function containsAuthEntries(text: string): boolean {
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*[#;]/.test(line)) continue;
    const m = AUTH_KEY_LINE.exec(line);
    if (m && !isEnvReference(m[2])) return true;
    const x = XML_PASSWORD.exec(line);
    if (x && !isEnvReference(x[2])) return true;
  }
  return false;
}

const PRIVATE_KEY_BEGIN = /-----BEGIN ((?:[A-Z0-9]+ )*)PRIVATE KEY( BLOCK)?-----/g;

/**
 * True when the text contains an actual private key block (a BEGIN marker
 * followed by base64 key material), including JSON-escaped blocks such as
 * service-account files. A lone marker string in parsing code does not count.
 */
export function containsPrivateKeyBlock(text: string): boolean {
  PRIVATE_KEY_BEGIN.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PRIVATE_KEY_BEGIN.exec(text)) !== null) {
    const tail = text
      .slice(m.index + m[0].length, m.index + m[0].length + 600)
      .replace(/\\r|\\n/g, '\n');
    const lines = tail.split(/\r?\n/);
    let checked = 0;
    for (const raw of lines) {
      const line = raw.replace(/^[\s"'`+,]+/, '');
      if (line === '') continue;
      if (/^[A-Za-z-]+:\s/.test(line)) continue; // PEM headers (Proc-Type, DEK-Info)
      // the whole line must be base64 (identifiers like "createPrivateKeyFromPem(" do not count)
      if (/^[A-Za-z0-9+/]{40,}={0,2}["'`,;+\s]*$/.test(line)) return true;
      if (++checked >= 2) break;
    }
  }
  return false;
}
