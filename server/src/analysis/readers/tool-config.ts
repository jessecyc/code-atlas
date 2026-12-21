/** Setup files of well-known tools: which tool reads them, and for a few of them the one fact that matters. */
import { parse as parseToml } from 'smol-toml';
import { basename } from '../parsers/common.js';

/** file name -> tool; the longest match at the start wins, so "docker-compose.dev.yml" is found by "docker-compose" */
const TOOLS: [RegExp, string][] = [
  [/^tsconfig/, 'TypeScript'],
  [/^jsconfig/, 'JavaScript editors'],
  [/eslint|^tslint/, 'ESLint, which checks the code style'],
  [/prettier/, 'Prettier, which formats the code'],
  [/^\.?stylelint/, 'Stylelint, which checks the styling'],
  [/^biome\./, 'Biome, which formats and checks the code'],
  [/^vite\.config/, 'Vite, which builds the web page'],
  [/^vitest\./, 'Vitest, which runs the tests'],
  [/^jest\./, 'Jest, which runs the tests'],
  [/^playwright\./, 'Playwright, which tests the app in a browser'],
  [/^cypress\./, 'Cypress, which tests the app in a browser'],
  [/^webpack/, 'webpack, which builds the web page'],
  [/^rollup/, 'Rollup, which builds the code'],
  [/^(?:\.babelrc|babel\.)/, 'Babel, which translates JavaScript'],
  [/^tailwind\./, 'Tailwind CSS'],
  [/^(?:\.postcssrc|postcss\.)/, 'PostCSS'],
  [/^next\.config/, 'Next.js'],
  [/^nuxt\.config/, 'Nuxt'],
  [/^svelte\.config/, 'Svelte'],
  [/^astro\.config/, 'Astro'],
  [/^angular\.json/, 'Angular'],
  [/^wrangler\./, 'Cloudflare Workers'],
  [/^(?:vercel|now)\.json/, 'Vercel'],
  [/^netlify\.toml/, 'Netlify'],
  [/^fly\.toml/, 'Fly.io'],
  [/^render\.ya?ml/, 'Render'],
  [/^railway\./, 'Railway'],
  [/^firebase\.json|^\.firebaserc/, 'Firebase'],
  [/^(?:tox\.ini|noxfile)/, 'tox, which runs the tests'],
  [/^pytest\.ini/, 'pytest, which runs the tests'],
  [/^\.?mypy\.ini/, 'mypy, which checks Python types'],
  [/^\.?ruff\.toml/, 'Ruff, which checks Python code'],
  [/^\.pre-commit-config/, 'pre-commit, which checks files before they are saved to git'],
  [/^\.nvmrc|^\.node-version/, 'Node.js version managers'],
  [/^\.python-version/, 'Python version managers'],
  [/^mkdocs\./, 'MkDocs, which builds the documentation'],
  [/^components\.json/, 'shadcn/ui'],
  [/^turbo\.json/, 'Turborepo'],
  [/^nx\.json/, 'Nx'],
  [/^lerna\.json/, 'Lerna'],
  [/^pnpm-workspace/, 'pnpm'],
  [/^nodemon\.json/, 'nodemon, which restarts the app when a file changes'],
  [/^dependabot\./, 'Dependabot, which suggests library updates'],
  [/^renovate\./, 'Renovate, which suggests library updates'],
  [/^nginx\.conf/, 'nginx, a web server'],
  [/^procfile/, 'the host that runs the app'],
];

export function toolOf(path: string): string | null {
  const name = basename(path).toLowerCase();
  return TOOLS.find(([re]) => re.test(name))?.[1] ?? null;
}

/** "wrangler.toml" names the file that is published; null when it does not say. */
export function publishedFile(path: string, text: string): string | null {
  if (!/^wrangler\.toml$/i.test(basename(path))) return null;
  try {
    const { main } = parseToml(text) as { main?: unknown };
    return typeof main === 'string' ? main : null;
  } catch {
    return null;
  }
}
