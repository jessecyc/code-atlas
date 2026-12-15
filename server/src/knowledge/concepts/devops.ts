/**
 * Curated concept cards: delivery and operations (BRD FR-10 depth hierarchy, FR-11 concept cards).
 *
 * General knowledge only (source: 'curated'); project-specific roles come from ConceptInstances.
 * Authoring conventions are documented at the top of web.ts: escaped backticks inside template
 * literals, no `${` inside content, canonical ids only, prerequisites point to more basic concepts.
 */
import type { Concept } from '@codeatlas/shared';

export const devopsConcepts: Concept[] = [
  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:containers',
    name: 'Containers',
    aliases: ['Docker', 'Dockerfile', 'container image', 'OCI', 'Podman', 'docker compose', 'containerization'],
    category: 'devops',
    summary: 'Packaging an application with its dependencies into an image that runs as an isolated process sharing the host kernel.',
    depths: {
      0: `A container packages a program together with everything it needs to run (its libraries, settings and tools) into a sealed box that runs the same way on any machine, like a shipping container that fits any ship, train or truck. It is the usual cure for "it works on my machine".`,
      1: `Containers package and run services consistently across development, CI and production. Recognise them by:

- \`Dockerfile\` or \`Containerfile\`, \`.dockerignore\`.
- \`docker-compose.yml\` / \`compose.yaml\` describing app, database and cache services.
- Base images such as \`node:lts-slim\` or \`python:3-slim\`, registry names (Docker Hub, \`ghcr.io\`), and \`docker build\`/\`docker run\` in scripts or CI.
- Dev containers (\`.devcontainer/\`).`,
      2: `Illustrative example: multi-stage Dockerfile for a Node service.

\`\`\`dockerfile
# Build stage: has dev dependencies and build tools
FROM node:lts-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Runtime stage: only what is needed to run
FROM node:lts-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
# Run as the unprivileged user provided by the official Node image
USER node
EXPOSE 3000
# Exec form: node itself receives SIGTERM from the runtime
CMD ["node", "dist/server.js"]
\`\`\`

Copy dependency manifests before the source so the dependency layer stays cached when only code changes, and keep \`node_modules\`, \`.git\` and \`.env\` out of the build context with \`.dockerignore\`.`,
      3: `A container is an ordinary Linux process isolated by kernel features:

- **Namespaces** give it its own view of process ids, network interfaces, mount points, hostname, IPC and user ids.
- **cgroups** limit and account CPU, memory and I/O.
- **Capabilities, seccomp filters and security modules** (AppArmor, SELinux) restrict privileges and system calls.

Its filesystem comes from an **image**: a stack of read-only layers (each filesystem-changing build step adds one) combined with a thin writable layer through a union filesystem such as overlayfs. Images and layers are **content-addressed** by digest and described by the OCI specifications; tags are mutable pointers to digests. Build caching reuses a layer until its instruction or inputs change. On macOS and Windows, Docker Desktop runs Linux containers inside a lightweight virtual machine.`,
      4: `- **Processes and the operating-system kernel**: containers are processes, not machines.
- **Isolation vs virtualisation**: virtual machines emulate hardware and run their own kernel; containers share the host kernel, which makes them lighter but less strongly isolated.
- **Copy-on-write filesystems** and **content-addressable storage** (hash-identified, immutable blobs).
- **Package management and configuration**: an image freezes dependencies; configuration is injected at runtime.`,
      5: `- **Isolation strength**: lighter and faster than VMs, but a kernel vulnerability can allow escape. For untrusted multi-tenant code use sandboxed runtimes or micro-VMs.
- **Privilege**: running as root, privileged mode, or mounting the Docker socket is close to giving host root.
- **Image size**: full OS bases slow pulls and add vulnerable packages; slim or distroless images shrink the surface but make debugging harder.
- **Secrets in layers**: files copied in, or values passed as build args or ENV, persist in image layers and history even if deleted in a later step. Use build secrets and runtime injection.
- **PID 1**: a process running as PID 1 gets no default signal handling, so SIGTERM may be ignored unless handled; shell-form \`CMD\` wraps the app in a shell that may not forward signals. Use exec form, handle SIGTERM, or add a minimal init (\`--init\`).
- **Ephemerality**: anything written inside the container is lost when it is replaced; use volumes or external storage for state.
- **Reproducibility**: mutable tags such as \`latest\` change underneath you; pin image digests for deployments.
- **When not to use**: a single static binary or simple script where a container adds little, desktop GUI apps, or workloads needing a different kernel.`,
    },
    prerequisites: ['concept:package-management', 'concept:configuration-and-environment'],
    related: ['concept:container-orchestration', 'concept:ci-cd', 'concept:secrets-management', 'concept:integration-testing'],
    alternatives: [],
    misconceptions: [
      'Containers are lightweight virtual machines: they are isolated processes sharing the host kernel.',
      'Deleting a secret in a later Dockerfile step removes it from the image: earlier layers still contain it and can be extracted.',
      'Containers are secure by default and root inside a container is harmless: misconfiguration or kernel bugs can expose the host.',
      'Docker is the only container technology: images and runtimes follow open OCI standards implemented by containerd, runc, Podman and others.',
    ],
    tradeoffs: [
      'Reproducible, portable environments versus an extra build step and image management.',
      'Fast startup and high density versus weaker isolation than virtual machines.',
      'Minimal images reduce attack surface but remove debugging tools.',
    ],
    failureModes: [
      'Credentials baked into image layers and pushed to a registry.',
      'Slow or failed shutdowns because the app as PID 1 never receives or handles SIGTERM.',
      'Data lost when a container writing to its own filesystem is replaced.',
      'Huge images slowing deployments and scaling.',
      'Cache-busting COPY instructions placed early, making every build reinstall dependencies.',
    ],
    references: [
      { title: 'Docker: What is a container?', url: 'https://docs.docker.com/get-started/docker-overview/', kind: 'official' },
      { title: 'Dockerfile reference', url: 'https://docs.docker.com/reference/dockerfile/', kind: 'official' },
      { title: 'Docker: Building best practices', url: 'https://docs.docker.com/build/building/best-practices/', kind: 'official' },
      { title: 'Docker: Build secrets', url: 'https://docs.docker.com/build/building/secrets/', kind: 'official' },
      { title: 'OWASP Docker Security Cheat Sheet', url: 'https://cheatsheetseries.owasp.org/cheatsheets/Docker_Security_Cheat_Sheet.html', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:containers:1',
        prompt: 'What isolates a container\'s processes from other processes on the same host?',
        options: [
          'A full guest operating-system kernel per container',
          'Linux kernel namespaces and cgroups on the shared host kernel',
          'A hypervisor, always',
          'The Dockerfile syntax itself',
        ],
        answerIndex: 1,
        explanation: 'Containers are processes with restricted views (namespaces) and resource limits (cgroups) enforced by the host kernel. A guest kernel and hypervisor describe virtual machines (or special sandboxed runtimes), not ordinary containers.',
        depth: 3,
      },
      {
        id: 'check:containers:2',
        prompt: 'A Dockerfile runs `COPY .env .` and a few steps later `RUN rm .env`. Is the secret gone from the pushed image?',
        options: [
          'Yes, the final filesystem no longer contains it',
          'Yes, as long as the image is pushed to a private registry',
          'Only on Linux hosts',
          'No: the file still exists in an earlier layer and anyone with the image can extract it',
        ],
        answerIndex: 3,
        explanation: 'Each layer is an immutable snapshot of changes; a later deletion only hides the file in the merged view. Rotate the leaked secret, and use build secrets or runtime injection instead.',
        depth: 5,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:container-orchestration',
    name: 'Container orchestration',
    aliases: ['Kubernetes', 'K8s', 'Helm', 'Docker Swarm', 'Nomad', 'ECS', 'pods', 'deployments', 'service discovery'],
    category: 'devops',
    summary: 'Systems that schedule, scale, network and heal containers across a cluster according to a declared desired state.',
    depths: {
      0: `Container orchestration is an automatic manager for many containers across many machines, like an air-traffic controller deciding where each plane lands, rerouting when a runway closes and adding flights when it gets busy. You describe what you want running, and it keeps making reality match that description.`,
      1: `Orchestrators deploy, scale, heal and connect containerised services in production. Recognise them by:

- Kubernetes manifests (\`apiVersion:\`, \`kind: Deployment\`, \`Service\`, \`Ingress\`, \`ConfigMap\`, \`Secret\`) in folders such as \`k8s/\`, \`deploy/\`, \`manifests/\`.
- Helm charts (\`Chart.yaml\`, \`values.yaml\`, \`templates/\`), Kustomize (\`kustomization.yaml\`), \`kubectl apply\` in scripts.
- Health probes (\`livenessProbe\`, \`readinessProbe\`), resource \`requests\`/\`limits\`.
- Other platforms: Nomad job files, AWS ECS task definitions; Docker Compose for single-host setups.`,
      2: `Illustrative example: Kubernetes Deployment and Service.

\`\`\`yaml
apiVersion: apps/v1
kind: Deployment
metadata: { name: api }
spec:
  replicas: 3
  selector: { matchLabels: { app: api } }
  template:
    metadata: { labels: { app: api } }
    spec:
      containers:
        - name: api
          image: registry.example.com/api@sha256:<digest>   # pin by digest
          ports: [{ containerPort: 3000 }]
          envFrom: [{ configMapRef: { name: api-config } }]
          resources:
            requests: { cpu: 250m, memory: 256Mi }
            limits: { memory: 512Mi }
          readinessProbe: { httpGet: { path: /ready, port: 3000 } }
          livenessProbe: { httpGet: { path: /health, port: 3000 } }
---
apiVersion: v1
kind: Service
metadata: { name: api }
spec:
  selector: { app: api }
  ports: [{ port: 80, targetPort: 3000 }]
\`\`\``,
      3: `- **Desired state** is stored in a consistent key-value store (etcd) behind the API server.
- **Controllers** run reconciliation loops: observe actual state, compare with desired state, act. The Deployment controller manages ReplicaSets, which create or delete Pods to match the replica count; a rolling update creates new Pods and removes old ones as the new ones become ready.
- The **scheduler** assigns pending Pods to nodes using resource requests, affinity rules, and taints/tolerations.
- The **kubelet** on each node starts containers through a container runtime, runs probes and reports status. A failing liveness probe restarts the container; a failing readiness probe removes the Pod from load balancing.
- A **Service** provides a stable virtual IP and DNS name that load-balances across ready Pod endpoints.`,
      4: `- **Containers**: the unit being scheduled.
- **Reconciliation and control loops**: level-triggered systems repeatedly converge towards a goal instead of reacting once to events.
- **Distributed consensus** (Raft in etcd) keeps cluster state consistent.
- **Scheduling as bin packing**, **service discovery** and **load balancing**.
- **Declarative configuration**: describe the goal, not the steps.`,
      5: `- **Complexity**: a powerful platform with a steep learning curve and real operational overhead; managed offerings reduce but do not remove it. For one or a few services, a PaaS, a managed container service or Compose on one host may be the better choice.
- **Resources**: memory limits set too low cause OOM kills; CPU limits cause throttling and latency; missing requests lead to noisy neighbours and poor placement.
- **Probes**: liveness checks that depend on a database turn a brief database outage into a restart storm. Keep liveness local to the process; express dependency health through readiness.
- **Graceful shutdown**: Pods receive SIGTERM, then SIGKILL after a grace period, while endpoint removal happens concurrently. Drain in-flight requests on SIGTERM, possibly after a short pre-stop delay.
- **Secrets**: Kubernetes Secrets are base64-encoded, not encrypted, unless encryption at rest is configured; restrict access with RBAC.
- **Configuration sprawl** and cluster drift; GitOps tools help keep clusters matching version control.
- **Stateful workloads** such as databases are harder (persistent volumes, ordered identities) and often better left to managed services.`,
    },
    prerequisites: ['concept:containers'],
    related: ['concept:ci-cd', 'concept:logging-and-observability', 'concept:configuration-and-environment', 'concept:secrets-management', 'concept:queues-and-backpressure'],
    alternatives: [],
    misconceptions: [
      'Kubernetes makes any application scalable and resilient: the app must be stateless (or manage state carefully), expose probes and shut down gracefully.',
      'Kubernetes Secrets are encrypted: by default they are only base64-encoded unless encryption at rest is enabled.',
      'Liveness and readiness probes are interchangeable: liveness triggers restarts; readiness only controls whether traffic is routed.',
      'More replicas always mean higher availability: replicas sharing a failing dependency, node or zone fail together.',
    ],
    tradeoffs: [
      'Self-healing, scaling and standardised deployment versus significant operational complexity.',
      'Fine-grained resource control versus the risk of throttling and OOM kills when tuned badly.',
      'A portable abstraction across clouds versus a large configuration surface to secure and maintain.',
    ],
    failureModes: [
      'Crash loops from misconfiguration (repeated restarts with back-off).',
      'Containers OOM-killed by memory limits below real usage.',
      'Cascading restarts caused by liveness probes that check dependencies.',
      'Dropped requests during rollouts due to missing graceful shutdown.',
      'A Service with no endpoints because its selector does not match Pod labels.',
    ],
    references: [
      { title: 'Kubernetes: Overview', url: 'https://kubernetes.io/docs/concepts/overview/', kind: 'official' },
      { title: 'Kubernetes: Pods', url: 'https://kubernetes.io/docs/concepts/workloads/pods/', kind: 'official' },
      { title: 'Kubernetes: Configure Liveness, Readiness and Startup Probes', url: 'https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/', kind: 'official' },
      { title: 'Kubernetes: Secrets', url: 'https://kubernetes.io/docs/concepts/configuration/secret/', kind: 'official' },
      { title: 'Docker Compose', url: 'https://docs.docker.com/compose/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:container-orchestration:1',
        prompt: 'What does a Kubernetes controller do?',
        options: [
          'Compiles application source code into images',
          'Stores container images for the cluster',
          'Continuously compares desired state with actual state and acts to reconcile them',
          'Replaces the operating system on each node',
        ],
        answerIndex: 2,
        explanation: 'Controllers are reconciliation loops: for example, if a Deployment asks for 3 replicas and only 2 Pods exist, the controller creates another. Building and storing images happen outside the cluster (CI and registries).',
        depth: 3,
      },
      {
        id: 'check:container-orchestration:2',
        prompt: 'A service\'s liveness probe queries the database. During a short database outage, what is the main risk?',
        options: [
          'None; liveness probes ignore dependency failures',
          'Every Pod fails liveness and is restarted repeatedly, turning a brief dependency blip into a full outage',
          'The database is restarted by Kubernetes',
          'Readiness probes are automatically disabled',
        ],
        answerIndex: 1,
        explanation: 'Liveness failures trigger restarts, and restarting cannot fix an external dependency. Keep liveness about the process itself, and use readiness (which only stops routing traffic) for dependency health.',
        depth: 5,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:ci-cd',
    name: 'CI/CD (continuous integration and delivery)',
    aliases: ['CI', 'CD', 'continuous integration', 'continuous delivery', 'continuous deployment', 'pipelines', 'GitHub Actions', 'GitLab CI', 'Jenkins'],
    category: 'devops',
    summary: 'Automatically building and testing every change (CI) and keeping software releasable or deploying it automatically (CD).',
    depths: {
      0: `CI/CD is an automatic assembly line for software: every time someone changes the code, robots build it, run the tests and, if everything passes, package and deliver it. Problems are caught minutes after they are introduced instead of weeks later, like having a quality inspector at every station.`,
      1: `CI runs builds, tests, linters and security checks on each push or pull request; CD releases or deploys the result. Recognise it by:

- Pipeline files: \`.github/workflows/*.yml\`, \`.gitlab-ci.yml\`, \`Jenkinsfile\`, \`.circleci/config.yml\`, \`azure-pipelines.yml\`, \`bitbucket-pipelines.yml\`.
- Steps such as \`npm ci\`, \`npm test\`, \`pytest\`, \`docker build\`, and deployment commands.
- Status badges in the README and required status checks on protected branches.`,
      2: `Illustrative example: GitHub Actions.

\`\`\`yaml
name: ci
on:
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read                 # least privilege for the job token
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      # Hardened setups pin third-party actions to a full commit SHA instead of a tag
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: lts/*
          cache: npm
      - run: npm ci              # exact install from the lockfile
      - run: npm run lint
      - run: npm test
\`\`\``,
      3: `1. A version-control event (push, pull request, tag, schedule) triggers the CI service, which evaluates the pipeline definition into a graph of jobs (with dependencies and matrices).
2. Jobs are dispatched to **runners**, often fresh VMs or containers. Each checks out the exact commit, restores caches (typically keyed by a lockfile hash) and runs steps; a non-zero exit code fails the step.
3. **Artifacts** (build outputs, test reports) are uploaded for later stages. **Secrets** are injected at runtime as masked variables, and are commonly withheld from pull requests from forks.
4. Results are reported back to the commit or pull request; branch protection can require them before merging.
5. **CD stages** promote the same built artifact through environments (staging, then production), possibly with manual approvals and strategies such as canary or blue-green releases. Alternatively, GitOps controllers pull the desired version from a repository.`,
      4: `- **Version control and branching**: CI originally means integrating into the mainline frequently, with automated verification of every integration.
- **Automated testing** at several levels (unit, integration).
- **Reproducible builds**: lockfiles, pinned toolchains and hermetic environments make the same commit produce the same artifact.
- **The deployment pipeline** (from the Continuous Delivery practice): every change flows through the same automated stages, building confidence step by step.
- **Fast feedback loops**: the cost of fixing a defect grows with the time it stays undetected.`,
      5: `- **Speed vs thoroughness**: slow pipelines discourage small changes. Parallelise, cache, run fast checks first, and move expensive suites to merge-time or nightly runs.
- **Flaky tests** erode trust ("just re-run it") and hide real failures; quarantine and fix them.
- **Delivery vs deployment**: continuous deployment (every passing change goes live) needs strong tests, monitoring, feature flags and fast rollback; continuous delivery keeps a human release decision.
- **Supply-chain security**: CI holds secrets and publishes artifacts, making it a prime target. Pin third-party actions to commit SHAs, grant minimal token permissions, never run untrusted pull-request code in a context that has secrets, prefer short-lived OIDC-federated cloud credentials over stored keys, and sign artifacts or provenance.
- **Build once, deploy many**: rebuilding per environment means production runs something that was never tested.
- **Monorepos** need affected-only builds to stay fast.`,
    },
    prerequisites: ['concept:unit-testing', 'concept:package-management'],
    related: ['concept:containers', 'concept:integration-testing', 'concept:secrets-management', 'concept:monorepos', 'concept:container-orchestration'],
    alternatives: [],
    misconceptions: [
      'Having a CI server means you practise CI: continuous integration means merging small changes to the mainline frequently; running tests on long-lived branches is not the same.',
      'Continuous delivery and continuous deployment are the same: delivery keeps every change releasable; deployment releases every passing change automatically.',
      'A green pipeline means the software works: it means the checks you wrote passed; coverage of real behaviour may be thin.',
      'Secrets in CI are safe because logs mask them: masking is best-effort; any code running in the job can read and exfiltrate them.',
    ],
    tradeoffs: [
      'Fast pipelines encourage small, frequent changes, but may skip slower, deeper checks.',
      'Automatic deployment shortens lead time but requires mature monitoring and rollback.',
      'Hosted CI is convenient but runs your code and secrets on third-party infrastructure; self-hosted runners add maintenance and their own security risks.',
    ],
    failureModes: [
      'Flaky pipelines that teams learn to ignore.',
      'A compromised third-party action or dependency exfiltrating CI secrets.',
      'Deploying an artifact rebuilt after testing, so production runs untested bits.',
      'No rollback path when a bad release passes the checks.',
      'Long-lived cloud credentials stored in CI and leaked.',
    ],
    references: [
      { title: 'GitHub Actions documentation', url: 'https://docs.github.com/en/actions', kind: 'official' },
      { title: 'Martin Fowler: Continuous Integration', url: 'https://martinfowler.com/articles/continuousIntegration.html', kind: 'reference' },
      { title: 'Martin Fowler: Continuous Delivery', url: 'https://martinfowler.com/bliki/ContinuousDelivery.html', kind: 'reference' },
      { title: 'OWASP Top 10 CI/CD Security Risks', url: 'https://owasp.org/www-project-top-10-ci-cd-security-risks/', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:ci-cd:1',
        prompt: 'Where would you look to see what runs automatically when a pull request is opened on a GitHub repository?',
        options: ['package-lock.json', '.gitignore', 'The .github/workflows/*.yml files', 'The README badges only'],
        answerIndex: 2,
        explanation: 'GitHub Actions workflows live in .github/workflows and declare their triggers (on: pull_request). Badges only display the status of some workflow; lockfiles and .gitignore do not define automation.',
        depth: 1,
      },
      {
        id: 'check:ci-cd:2',
        prompt: 'Why pin third-party CI actions to a full commit SHA rather than a tag such as @v1?',
        options: [
          'Tags are mutable and can be moved to malicious code, while a commit SHA identifies immutable content',
          'SHAs make the workflow run faster',
          'GitHub requires SHAs for all actions',
          'Tags do not work in private repositories',
        ],
        answerIndex: 0,
        explanation: 'If an action\'s repository is compromised, an attacker can re-point a tag to new code that runs with your workflow\'s secrets. A full commit SHA cannot be changed to different content; update pins deliberately (e.g. with an update bot).',
        depth: 5,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:package-management',
    name: 'Package management',
    aliases: ['npm', 'pnpm', 'yarn', 'pip', 'uv', 'poetry', 'dependencies', 'lockfile', 'semantic versioning', 'node_modules', 'requirements.txt', 'pyproject.toml'],
    category: 'devops',
    summary: 'Declaring, resolving, installing and locking third-party dependencies so builds are repeatable.',
    depths: {
      0: `A package manager is an app store for code libraries: it downloads the building blocks your project depends on, in the right versions, and keeps a list so everyone on the team gets the same ones. Instead of copying code from the internet by hand, you say "I need library X", and the tool fetches it and everything X itself needs.`,
      1: `Package managers declare, install, update and lock dependencies, run project scripts and publish packages. Recognise them by:

- **Node**: \`package.json\`, \`package-lock.json\`, \`yarn.lock\`, \`pnpm-lock.yaml\`, \`node_modules/\`, workspaces.
- **Python**: \`requirements.txt\`, \`pyproject.toml\`, \`poetry.lock\`, \`uv.lock\`, \`Pipfile.lock\`, \`setup.py\`, virtual environments (\`.venv/\`).
- **Others**: \`Cargo.toml\`/\`Cargo.lock\`, \`go.mod\`/\`go.sum\`, \`pom.xml\`, \`Gemfile.lock\`.

A dependency being **declared** in a manifest does not prove it is **used**; only imports in source code show that.`,
      2: `Semantic version ranges in npm: \`^4.2.0\` allows \`>=4.2.0 <5.0.0\`; \`~4.2.0\` allows \`>=4.2.0 <4.3.0\`; \`4.2.0\` is exact. For \`0.x\` versions the caret is stricter: \`^0.2.3\` allows only \`>=0.2.3 <0.3.0\`.

Illustrative example: package.json.

\`\`\`json
{
  "name": "taskboard-api",
  "version": "1.2.0",
  "type": "module",
  "scripts": { "start": "node dist/server.js", "test": "vitest run" },
  "dependencies": { "express": "^5.0.0", "zod": "~4.0.0" },
  "devDependencies": { "vitest": "^3.0.0" },
  "engines": { "node": ">=20" }
}
\`\`\`

Useful commands: \`npm install <pkg>\` (add and update the lockfile), \`npm ci\` (clean install exactly from the lockfile; fails if it is out of sync), \`npm audit\`. In Python: \`python -m venv .venv\`, \`pip install -r requirements.txt\`, \`pip install -e .\`, or \`uv sync\`.`,
      3: `- **Resolution**: the manager reads manifests, fetches package metadata from a registry (npm registry, PyPI) and solves the version constraints of the whole dependency graph.
  - npm builds a \`node_modules\` tree, hoisting compatible versions to the top and nesting conflicting ones, so several versions of one package can coexist.
  - pnpm keeps a content-addressed store and links packages into place.
  - pip installs one version of each package per environment and backtracks when constraints conflict.
- **Locking**: the lockfile records exact resolved versions, sources and integrity hashes, so later installs reproduce the same tree.
- **Installation**: download tarballs or wheels, verify hashes, extract, and possibly run **lifecycle scripts** (npm preinstall/install/postinstall) or build steps (Python source distributions run a build backend). This is arbitrary code execution at install time.
- **Import resolution**: Node walks up \`node_modules\` directories from the importing file; Python searches \`sys.path\` (the active environment's site-packages).`,
      4: `- **Modules and imports**: what a package ultimately provides.
- **Semantic versioning**: MAJOR.MINOR.PATCH, signalling breaking changes, features and fixes; a social contract, not an enforced guarantee.
- **Dependency graphs and constraint solving**: choosing versions under range constraints is NP-complete in general, which is why resolvers use heuristics and backtracking.
- **Content hashing and integrity**: a hash pins exact bytes, not just a version label.
- **Reproducible builds**: same inputs, same outputs.`,
      5: `- **Reuse vs risk**: each dependency is code running with your privileges, and transitive trees are large. Supply-chain attacks include typosquatting, compromised maintainer accounts publishing malicious versions, dependency confusion (a public package with an internal package's name) and malicious install scripts. Mitigate with lockfiles, \`npm ci\`, disabling install scripts where feasible (\`--ignore-scripts\`), scoped or private registries, provenance checks and fewer dependencies.
- **Ranges vs pins**: ranges pick up fixes automatically but also surprise breakages; exact pins are reproducible but need active updating (automated update bots).
- **Lockfile hygiene**: mixing package managers or hand-editing lockfiles causes drift and merge conflicts.
- **Duplicates**: multiple copies of a library bloat bundles and break singletons (two copies of React in one app cause hook errors).
- **Python environments**: installing into the system interpreter pollutes it; use virtual environments. Wheels are platform-specific; source builds need compilers.
- **Audit noise**: vulnerability reports match advisories by version, not by whether the vulnerable code is reachable; triage instead of blindly upgrading.`,
    },
    prerequisites: ['concept:modules-and-imports'],
    related: ['concept:monorepos', 'concept:ci-cd', 'concept:containers', 'concept:nodejs-runtime', 'concept:secrets-management'],
    alternatives: [],
    misconceptions: [
      'Version ranges in package.json guarantee everyone installs the same versions: only the lockfile pins the exact tree.',
      'npm install and npm ci are the same: npm ci installs exactly what the lockfile says, removes existing node_modules and fails if manifest and lockfile disagree.',
      'Installing a package is safe as long as you never import it: install scripts can run arbitrary code during installation.',
      'Every dependency listed in a manifest is actually used: declared-but-unused dependencies are common.',
    ],
    tradeoffs: [
      'Reusing packages saves effort but imports security, licensing and maintenance risk.',
      'Loose version ranges get fixes automatically; exact pins are reproducible but go stale without updates.',
      'Hoisted node_modules saves space but lets code import packages it never declared; strict layouts catch that but break some tools.',
    ],
    failureModes: [
      'A typosquatted or hijacked package executing malicious install scripts.',
      'Dependency confusion pulling a public package instead of an internal one.',
      '"Works on my machine" builds because the lockfile was not committed or not used.',
      'Duplicate framework copies causing runtime errors.',
      'A vulnerable transitive dependency nobody knew was installed.',
    ],
    references: [
      { title: 'npm Docs', url: 'https://docs.npmjs.com/', kind: 'official' },
      { title: 'npm: About semantic versioning', url: 'https://docs.npmjs.com/about-semantic-versioning', kind: 'official' },
      { title: 'Semantic Versioning', url: 'https://semver.org/', kind: 'reference' },
      { title: 'Python Packaging User Guide', url: 'https://packaging.python.org/', kind: 'official' },
      { title: 'pip documentation', url: 'https://pip.pypa.io/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:package-management:1',
        prompt: 'Which versions does the npm range "^4.2.0" allow?',
        options: [
          'Exactly 4.2.0',
          'Any version at or above 4.2.0',
          '>=4.2.0 and <4.3.0',
          '>=4.2.0 and <5.0.0',
        ],
        answerIndex: 3,
        explanation: 'The caret allows changes that do not modify the left-most non-zero component, so minor and patch updates within major version 4 are allowed. The tilde (~4.2.0) would restrict updates to patches within 4.2.',
        depth: 2,
      },
      {
        id: 'check:package-management:2',
        prompt: 'Why can merely running `npm install` on an untrusted project be dangerous?',
        options: [
          'It cannot; installation never executes code',
          'Packages can declare lifecycle scripts (such as postinstall) that run arbitrary code during installation',
          'npm uploads your source code to the registry',
          'It deletes the project\'s git history',
        ],
        answerIndex: 1,
        explanation: 'Install-time scripts run with your user\'s permissions before you ever import anything. Use --ignore-scripts or a sandbox for untrusted code, and review dependencies before installing.',
        depth: 5,
      },
    ],
    source: 'curated',
  },
];
