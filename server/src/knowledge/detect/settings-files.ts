/** Ideas proven by files that set something up: Docker, automatic checks, lists of packages, several packages in one project. */
import { parse as parseYaml } from 'yaml';
import type { Proof, Use } from './proof.js';

const DOCKERFILE = /(^|\/)(Dockerfile(\.[\w.-]+)?|[\w.-]+\.Dockerfile|Containerfile)$/i;
const COMPOSE_FILE = /(^|\/)(docker-)?compose(\.[\w-]+)*\.ya?ml$/i;
const WORKFLOW = /(^|\/)(\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.ya?ml|Jenkinsfile|\.circleci\/config\.ya?ml|azure-pipelines\.ya?ml|bitbucket-pipelines\.ya?ml|\.travis\.ya?ml)$/i;
const KUBERNETES_KIND = /^\s*kind\s*:\s*(Deployment|StatefulSet|DaemonSet|Service|Pod|Job|CronJob|Ingress|ReplicaSet)\b/;

export function settingsFileProofs(contents: ReadonlyMap<string, string>): Proof[] {
  const files = [...contents].map(([path, text]) => ({ path, lines: text.split(/\r?\n/), text }));
  const usesIn = (wanted: RegExp, find: (f: (typeof files)[number]) => Omit<Use, 'path'>[]): Use[] => files.filter((f) => wanted.test(f.path)).flatMap((f) => find(f).map((u) => ({ path: f.path, ...u })));
  const firstLine = (f: (typeof files)[number], pattern: RegExp): { line: number }[] => {
    const i = f.lines.findIndex((l) => pattern.test(l));
    return i < 0 ? [] : [{ line: i + 1 }];
  };
  const services = usesIn(COMPOSE_FILE, (f) => servicesOf(f.text).flatMap((name) => firstLine(f, new RegExp(`^\\s+["']?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']?\\s*:`)).map((u) => ({ ...u, name }))));
  const kubernetes = usesIn(/\.ya?ml$/i, (f) => (/^\s*apiVersion\s*:/m.test(f.text) ? f.lines.flatMap((l, i) => { const kind = KUBERNETES_KIND.exec(l)?.[1]; return kind ? [{ line: i + 1, name: kind }] : []; }) : []));
  return [
    { idea: 'containers', what: ['recipe for a container', 'recipes for containers'], uses: usesIn(DOCKERFILE, (f) => firstLine(f, /^\s*FROM\s+\S/i)), kind: 'infra' },
    { idea: 'containers', what: ['container that is started with Docker Compose', 'containers that are started with Docker Compose'], uses: services, kind: 'infra' },
    { idea: 'container-orchestration', what: ['Kubernetes object', 'Kubernetes objects'], uses: kubernetes, kind: 'infra' },
    { idea: 'container-orchestration', what: ['container that is started with Docker Compose', 'containers that are started together with Docker Compose'], uses: services, kind: 'infra' },
    { idea: 'ci-cd', what: ['file with automatic checks', 'files with automatic checks'], uses: usesIn(WORKFLOW, (f) => firstLine(f, /^(jobs|stages|pipelines?|workflows|script|steps)\s*:|^\s*pipeline\s*\{/)), kind: 'ci' },
    { idea: 'package-management', what: ['file that lists the packages it needs', 'files that list the packages they need'], uses: files.flatMap(packageList), kind: 'manifest' },
    { idea: 'monorepos', what: ['setting that joins several packages in one project', 'settings that join several packages in one project'], uses: files.flatMap(joinedPackages), kind: 'manifest' },
  ];
}

type SettingsFile = { path: string; lines: string[]; text: string };

function servicesOf(text: string): string[] {
  const services = (read(() => parseYaml(text, { maxAliasCount: 50 })) as { services?: unknown } | null)?.services;
  return services && typeof services === 'object' ? Object.keys(services) : [];
}

function read(parse: () => unknown): unknown {
  try {
    return parse();
  } catch {
    return null;
  }
}

const PACKAGE_LISTS: [file: RegExp, list: RegExp][] = [
  [/(^|\/)package\.json$/, /"(dev)?[dD]ependencies"\s*:\s*\{/],
  [/(^|\/)pyproject\.toml$/, /^\s*(dependencies\s*=|\[tool\.poetry\.dependencies\])/],
  [/(^|\/)requirements[\w.-]*\.txt$/i, /^\s*[A-Za-z][\w.-]*/],
  [/(^|\/)Pipfile$/, /^\s*\[packages\]/],
  [/(^|\/)setup\.(py|cfg)$/, /install_requires/],
  [/(^|\/)environment\.ya?ml$/, /^\s*dependencies\s*:/],
  [/(^|\/)(go\.mod)$/, /^\s*require\b/],
  [/(^|\/)(Cargo\.toml)$/, /^\s*\[dependencies\]/],
];

function packageList({ path, lines }: SettingsFile): Use[] {
  const list = PACKAGE_LISTS.find(([file]) => file.test(path))?.[1];
  const i = list ? lines.findIndex((l) => list.test(l)) : -1;
  return i < 0 ? [] : [{ path, line: i + 1 }];
}

const JOINED: [file: RegExp, setting: RegExp][] = [
  [/(^|\/)package\.json$/, /^\s*"workspaces"\s*:\s*[[{]/],
  [/(^|\/)pnpm-workspace\.yaml$/, /^packages\s*:/],
  [/(^|\/)lerna\.json$/, /"packages"\s*:/],
  [/(^|\/)pyproject\.toml$/, /^\s*\[tool\.uv\.workspace\]/],
  [/(^|\/)Cargo\.toml$/, /^\s*\[workspace\]/],
];

function joinedPackages({ path, lines }: SettingsFile): Use[] {
  const setting = JOINED.find(([file]) => file.test(path))?.[1];
  const i = setting ? lines.findIndex((l) => setting.test(l)) : -1;
  return i < 0 ? [] : [{ path, line: i + 1 }];
}
