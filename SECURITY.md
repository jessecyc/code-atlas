# Security policy

CodeAtlas analyzes untrusted repositories, may hold your Anthropic API key and GitHub token, and talks to
GitHub and (only when you enable AI) Anthropic. Security reports are welcome and taken seriously.

## Supported versions

CodeAtlas is pre-1.0. Security fixes are made on the default branch (`main`) only.

| Version | Supported |
|---|---|
| latest `main` (0.1.x) | yes |
| older commits, forks | no, please update first |

## Reporting a vulnerability (privately)

**Do not open a public issue, discussion or pull request for a vulnerability.**

1. Open this repository on GitHub and go to **Security** -> **Advisories** -> **Report a vulnerability**
   (GitHub *private vulnerability reporting*). Only the maintainers can see the report.
2. Include:
   - what is affected (commit SHA or version, OS, Node.js version, browser);
   - step-by-step reproduction, ideally with a small public or synthetic repository;
   - the impact you expect (what an attacker gains, and what they need: a malicious repository, a web page
     visited while CodeAtlas runs, local access, ...).
3. **Never include real secrets.** Use obviously fake values (for example, mark them `FAKE`).

What to expect: an acknowledgement within 7 days, an assessment and a fix plan as soon as practical
(best effort, this is a small project), coordinated disclosure through a GitHub Security Advisory once a fix
is available, and credit if you want it.

## Scope

CodeAtlas is a **local, single-user** application. The server binds to `127.0.0.1`, has no authentication by
design, and must not be exposed to a network. The full trust model, controls and known limitations are in
[docs/security-privacy.md](docs/security-privacy.md).

**In scope** (examples):

- Imported repository content that causes code execution, file writes outside the data folder (path traversal,
  zip-slip, symlink escape) or resource exhaustion beyond the documented limits (archive bombs).
- A secret from an analyzed repository that is stored unredacted, shown, exported, logged or sent to the AI
  provider, or a stored API key / GitHub token returned by the API or written to logs.
- Requests to hosts other than the documented ones (SSRF), or the GitHub token sent anywhere except
  `api.github.com`.
- Cross-site attacks against the local server from a web page in the same browser (CSRF, DNS rebinding,
  cross-origin reads), and XSS through repository content, Markdown or AI output.
- Prompt injection in repository content that makes AI mode leak secrets or data, or bypass the documented
  output validation.
- A real (non-fake) credential committed to this repository.

**Out of scope** (documented limitations, not vulnerabilities):

- Running the server on a non-loopback address, behind a reverse proxy, or as a multi-user service.
- An attacker who already controls your user account or can read your data folder. Locally stored keys are
  protected by your operating-system permissions; see *Data handling* in docs/security-privacy.md.
- Secrets that the best-effort pattern detector does not recognise, unless the miss is a common, well-defined
  format (please still report it as a normal issue so detection can be improved).
- The quality or correctness of AI answers, and Anthropic's own data handling.

## How this repository protects secrets

- `.gitignore` excludes `.env` files, keys, credential files, the local `data/` folder (database, uploads)
  and generated output.
- `npm run scan:secrets` (also run by CI on every push and pull request) checks every committable file with
  CodeAtlas's own redaction engine and fails if it finds a secret. It prints only `file:line` and the secret
  type, never the value.
- GitHub secret scanning and push protection cover every published file, without exceptions.
- CI uses least-privilege tokens (`contents: read`) and no repository secrets. CodeQL and Dependabot watch
  the code and dependencies; `npm audit` fails CI on high or critical advisories in runtime dependencies.

If you ever commit a real key by mistake: **revoke/rotate it first** (Anthropic Console -> API keys,
GitHub -> Settings -> Developer settings -> tokens), then remove it from the repository. Deleting the file in a
new commit does not remove it from git history.
