/**
 * npm run check: everything that should pass before a push - types, tests, build, secret scan, and a start that reads
 * the practice projects.
 *
 * The tests are not part of the public repository (see docs/decisions.md, D-019). They run when they are
 * present on this computer and are skipped, with a note, in a copy downloaded from GitHub.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hasTests = fs.existsSync(path.join(ROOT, 'vitest.config.ts'));

// fixed command strings, no user input; the shell is needed to run npm.cmd / npx.cmd on Windows
const steps = [['Types', 'npm run typecheck'], hasTests && ['Tests', 'npx vitest run'], ['Build', 'npm run build'], ['Secret scan', 'npm run scan:secrets'], ['Start and read', 'npm run smoke']];
for (const [name, command] of steps.filter(Boolean)) {
  console.log(`\n=== ${name}: ${command}`);
  const { status } = spawnSync(command, { cwd: ROOT, shell: true, stdio: 'inherit' });
  if (status !== 0) {
    console.error(`\n${name} failed. Fix this before you push.`);
    process.exit(status || 1);
  }
}
console.log(hasTests ? '\nAll checks passed.' : '\nAll checks passed. (This copy has no tests, so none were run.)');
