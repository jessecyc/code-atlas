/**
 * Questions sent to an AI model. The parsers collect every call that is written like one; it counts only when the
 * object it is called on was created from a provider's package, however many functions and files lie in between.
 */
import { aiPackage, type AiPackage } from './aiProviders.js';
import type { PackageOrigin, Project } from './callers.js';
import type { AiSite, FileLink } from './linkTypes.js';
import { openPlace } from './values.js';

export function settleAiCalls(project: Project): void {
  for (const { pf, link } of project.files) {
    for (const site of link.aiSites) {
      const origin = project.packageOf(link, site.receiver, site.scope);
      const known = origin ? packageFor(origin) : null;
      const { operation } = site;
      if (!origin || !known || !known.operations.test(operation)) continue;
      const model = readModel(project, link, site);
      pf.aiCalls.push({
        line: site.line,
        fromSymbolId: site.scope?.id ?? null,
        provider: known.provider === 'other' ? providerOfModel(model) : known.provider,
        operation: origin.direct && site.receiver !== operation ? `${site.receiver}.${operation}` : operation.replace(/^beta\./, ''),
        ...(model ? { model } : {}),
        ...(known.local ? { runsLocally: true } : {}),
      });
      for (const c of link.calls) if (c.call.line === site.line && c.call.callee === site.callee) c.external = true;
    }
    pf.aiCalls.sort((a, b) => a.line - b.line);
  }
}

/** The provider's package behind an import: "google" + "genai" is google.genai, "openai.lib" is openai. */
function packageFor(origin: PackageOrigin): AiPackage | null {
  const full = /^[*=]$/.test(origin.imported) ? origin.module : `${origin.module}.${origin.imported}`;
  const direct = aiPackage(origin.module);
  if (direct) return direct;
  const segments = full.split('.');
  for (let n = segments.length; n > 0; n--) {
    const found = aiPackage(segments.slice(0, n).join('.'));
    if (found) return found;
  }
  return null;
}

function readModel(project: Project, link: FileLink, site: AiSite): string | null {
  const at = openPlace(link, site.scope);
  const given = project.values.resolve(site.model, at);
  const model = given.val.k === 'object' ? project.values.property(given.val, 'model', given.at) : given;
  return project.values.text(model.val, model.at);
}

/** Libraries that reach several providers (the AI SDK, LiteLLM) name the provider in the model. */
function providerOfModel(model: string | null): string {
  if (!model) return 'other';
  if (/claude/i.test(model)) return 'anthropic';
  if (/(^|\/)(gpt|o\d|text-embedding|chatgpt)/i.test(model)) return 'openai';
  if (/gemini/i.test(model)) return 'google';
  return 'other';
}
