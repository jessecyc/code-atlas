/** Where the code asks an AI model, which models it names, and where the instructions for the AI are. */
import type { AiUseFacts, FactRef, SettingFact } from '@codeatlas/shared';
import { groupBy, uniqueRefs, type FactsContext } from './context.js';
import { MODEL_NAME, type Expr } from './extract/ir.js';
import type { Switches } from './switches.js';

/** package -> who answers; frameworks that only pass calls on (LangChain, LangGraph) are not providers */
const PROVIDER_OF_LIBRARY: Record<string, string> = {
  '@anthropic-ai/sdk': 'Anthropic',
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  '@google/generative-ai': 'Google',
  '@google/genai': 'Google',
  google: 'Google',
  mistralai: 'Mistral',
  '@mistralai/mistralai': 'Mistral',
  cohere: 'Cohere',
  'cohere-ai': 'Cohere',
  groq: 'Groq',
  'groq-sdk': 'Groq',
  ollama: 'Ollama',
  litellm: 'LiteLLM',
  ai: 'AI SDK',
};

type Model = AiUseFacts['models'][number];
/** a model with the lines that ask it or load it */
type Named = Model & { usedAt: FactRef[] };

/** who answers under a name like "claude-..."; null for models that are loaded on the computer */
const providerOf = (model: string): string | null => (/^claude-/.test(model) ? 'Anthropic' : /^(gpt-|o\d|text-embedding-)/.test(model) ? 'OpenAI' : /^gemini-/.test(model) ? 'Google' : null);

export function buildAiUse(ctx: FactsContext, settings: SettingFact[], switches: Switches): AiUseFacts {
  const providers = providersByFile(ctx);
  const everywhere = new Set(providers.values());
  const calls = ctx.found('aiCalls').flatMap((c) => {
    // `messages.create` also sends text messages, so a call only counts where an AI library is used
    const provider = providers.get(c.path) ?? (everywhere.size === 1 && !importsTwilio(ctx, c.path) ? [...everywhere][0] : null);
    return provider ? [{ ...c, provider }] : [];
  });
  const loaded = ctx.found('loadedModels');
  const usesAi = calls.length > 0 || loaded.length > 0 || everywhere.size > 0;
  const literals = ctx.found('modelNames');
  const asked = [...calls, ...handedOn(ctx, new Set(calls.map((c) => c.path)))];
  const named = (values: string[], ref: FactRef): Named[] => {
    const setting = /^<(\w+)>$/.exec(values.find((v) => v.startsWith('<')) ?? '')?.[1] ?? null;
    const names = values.filter((v) => MODEL_NAME.test(v) || isPublishedModel(ctx, v));
    const known = settings.find((s) => s.name === setting || s.aliases.includes(setting ?? ''))?.whenMissing;
    // among several names, the setting replaces the one that is its own default; the others are chosen by the code
    const changes = (name: string) => names.length === 1 || (known?.kind === 'value' && known.value === name);
    return names.map((name) => ({ name, changeWith: changes(name) ? setting : null, ref, usedAt: [ref] }));
  };
  const byName = [
    ...asked.flatMap((c) => named(ctx.values(c.model, c), ctx.ref(c.path, c.line))),
    ...loaded.flatMap((l) => named(ctx.values(l.model, l), ctx.ref(l.path, l.line)).map((m) => ({ ...m, downloads: true as const }))),
  ];
  const usesOf = (name: string): FactRef[] => calls.filter((c) => c.provider === providerOf(name)).map((c) => ctx.ref(c.path, c.line));
  const models = uniqueModels([
    ...settings.flatMap((s): Named[] => (usesAi && isModelSetting(s) && s.whenMissing.kind === 'value' ? [{ name: s.whenMissing.value, changeWith: s.name, ref: s.readAt[0], usedAt: [] }] : [])),
    ...byName,
  ]).map(({ usedAt, ...m }): Model => {
    // when the calls do not show the name, every call to its company can be the one
    const onlyWhen = switches.behind(usedAt.length ? usedAt : usesOf(m.name));
    return { ...m, ...(onlyWhen ? { onlyWhen } : {}) };
  });
  // the line where the name itself is written says more than the line that uses it, when it is clear which one that is
  for (const m of models) {
    const written = literals.filter((l) => l.name === m.name);
    const at = m.changeWith ? undefined : (written.find((l) => l.path === m.ref.path) ?? (written.length === 1 ? written[0] : undefined));
    if (at) m.ref = ctx.ref(at.path, at.line);
  }
  const others = groupBy(
    literals.filter((m) => !models.some((x) => x.name === m.name)),
    (m) => m.name,
  );
  return {
    calls: calls.map((c) => ({ provider: c.provider, ref: ctx.ref(c.path, c.line) })),
    models,
    otherModelNames: [...others].map(([name, uses]) => ({ name, ref: ctx.ref(uses[0].path, uses[0].line) })),
    promptPlaces: usesAi ? promptPlaces(ctx) : [],
  };
}

function providersByFile(ctx: FactsContext): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of ctx.parsed.filter((x) => ctx.isApp(x.path))) {
    for (const i of p.imports) {
      const library = i.isExternal ? i.packageName : null;
      if (library === 'google' && !/^google\.(generativeai|genai)/.test(i.specifier)) continue;
      if (library && Object.hasOwn(PROVIDER_OF_LIBRARY, library) && !out.has(p.path)) out.set(p.path, PROVIDER_OF_LIBRARY[library]);
    }
  }
  return out;
}

const importsTwilio = (ctx: FactsContext, path: string): boolean => ctx.input.ctx.parsedByPath.get(path)?.imports.some((i) => i.packageName === 'twilio') ?? false;

const isModelSetting = (s: SettingFact): boolean => /(^|_)MODEL(_NAME|_ID)?$/.test(s.name) && !s.looksSecret;

/** `structured_call(..., model=DIRECTOR_MODEL)`: a model handed to a function of a file that asks an AI */
function handedOn(ctx: FactsContext, asking: ReadonlySet<string>): { path: string; line: number; scope: number | null; model: Expr }[] {
  if (!asking.size) return [];
  return [...ctx.modules.values()].filter((m) => ctx.isApp(m.path)).flatMap((m) =>
    m.calls.flatMap((c) => {
      const model = c.kw?.model ?? c.a.flatMap((a) => (a.k === 'object' && Object.hasOwn(a.of, 'model') ? [a.of.model] : []))[0];
      const target = model && ctx.calledFunction(m, c);
      return target && asking.has(target.path) ? [{ path: m.path, line: c.line, scope: c.scope, model }] : [];
    }),
  );
}

/** "owner/model", unless the project has a folder by the owner's name: then it is a path */
function isPublishedModel(ctx: FactsContext, value: string): boolean {
  const owner = /^([\w.-]+)\/[\w.-]+$/.exec(value)?.[1];
  return owner !== undefined && !/^\.{1,2}$/.test(owner) && !ctx.paths.some((p) => p.startsWith(`${owner}/`));
}

function uniqueModels(models: Named[]): Named[] {
  return [...groupBy(models, (m) => m.name).values()].map((same) => ({ ...(same.find((m) => m.changeWith) ?? same[0]), ...(same.some((m) => m.downloads) ? { downloads: true as const } : {}), usedAt: same.flatMap((m) => m.usedAt) }));
}

const PROMPT_FILE = /(^|[/_.-])prompts?([/_.-]|$)/i;
const MIN_PROMPT_LINES = 4;

/** files named after prompts, and constants that hold instructions (PLANNER_PROMPT, SYSTEM) */
function promptPlaces(ctx: FactsContext): FactRef[] {
  const files = ctx.paths.filter(
    (p) => PROMPT_FILE.test(p) && /\.(py|[cm]?[jt]sx?|txt|md|ya?ml|json|j2|jinja2?)$/i.test(p) && ctx.isApp(p) && ctx.contents.has(p) && ctx.codeLines(p) >= MIN_PROMPT_LINES,
  );
  const inCode = ctx.found('prompts').filter((p) => !files.includes(p.path));
  return [...files.map((path) => ({ path, line: null })), ...uniqueRefs(inCode.map((p) => ctx.ref(p.path, p.line)))];
}
