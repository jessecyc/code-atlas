/** Lock files: which exact library versions they pin. */
import { basename } from '../parsers/common.js';

/** Number of different libraries (name and version) a lock file pins; null for formats that are not read. */
export function countLockedLibraries(path: string, text: string): number | null {
  const name = basename(path).toLowerCase();
  if (name === 'package-lock.json' || name === 'npm-shrinkwrap.json') return npmLocked(text);
  const pattern = LOCKED[name];
  if (!pattern) return null;
  const found = new Set([...text.matchAll(pattern)].map((m) => m.slice(1).join('@')));
  return found.size || null;
}

/** One match per pinned library, with its name and version in the groups. The project itself is listed too, without a download place. */
const TOML_PACKAGE = /^\[\[package\]\]\r?\nname = "([^"]+)"\r?\nversion = "([^"]+)"(?!\r?\nsource = \{ (?:virtual|editable|directory) )/gm;
const LOCKED: Record<string, RegExp> = {
  'uv.lock': TOML_PACKAGE,
  'poetry.lock': TOML_PACKAGE,
  'pdm.lock': TOML_PACKAGE,
  'cargo.lock': TOML_PACKAGE,
  'yarn.lock': /^"?(?:@[^@\s"]+\/)?[^@\s"]+@[^\n]*:\r?\n {2}version:? "?([^"\n]+)"?\r?\n {2}(?:resolved|resolution):? "?([^"\n#]+)/gm,
  'pnpm-lock.yaml': /^ {2}'?\/?((?:@[^/\s']+\/)?[^@/\s']+)[@/]([^(:'\s]+)[^\n]*:\s*\r?\n {4}resolution:/gm,
  'gemfile.lock': /^ {4}([\w.-]+) \(([^)]+)\)$/gm,
  'go.sum': /^(\S+) (v[^/\s]+) h1:/gm,
};

function npmLocked(text: string): number | null {
  let lock: { packages?: Record<string, { version?: string; link?: boolean }>; dependencies?: Record<string, { version?: string }> };
  try {
    lock = JSON.parse(text) as typeof lock;
  } catch {
    return null;
  }
  if (!lock.packages) return lock.dependencies ? Object.keys(lock.dependencies).length : null;
  const found = new Set<string>();
  for (const [path, p] of Object.entries(lock.packages)) {
    const name = path.split('node_modules/').pop();
    if (path.includes('node_modules/') && !p.link) found.add(`${name}@${p.version ?? ''}`);
  }
  return found.size;
}
