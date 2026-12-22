/** Routes of the app as a whole: health, demos, settings, how texts are written for the reader, usage and privacy. */
import type { FastifyInstance } from 'fastify';
import type { AiTestResponse, AppSettings, HealthResponse, LearnerProfile, PrivacyResponse, SettingsPatch, UsageResponse } from '@codeatlas/shared';
import { ANALYSIS_VERSION, APP_VERSION } from '@codeatlas/shared';
import { parserAvailability } from '../analysis/parsers/index.js';
import { REPO_ROOT, folderId } from '../config.js';
import { listDemos } from '../jobs/demos.js';
import { buildPrivacy } from '../services/privacy.js';
import type { AppContext } from '../services/types.js';
import { parse } from './errors.js';
import { profilePatch, settingsPatch } from './schemas.js';

let parserCache: { at: number; value: HealthResponse['parsers'] } | null = null;

async function parsers(): Promise<HealthResponse['parsers']> {
  if (parserCache && Date.now() - parserCache.at < 60_000) return parserCache.value;
  let value: HealthResponse['parsers'];
  try {
    value = await parserAvailability();
  } catch (err) {
    value = { unknown: { available: false, detail: `Parser availability could not be determined: ${(err as Error).message}`.slice(0, 200) } };
    return value;
  }
  parserCache = { at: Date.now(), value };
  return value;
}

export function registerMetaRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/health', async (): Promise<HealthResponse> => {
    const s = ctx.settings.get();
    return {
      ok: true,
      version: APP_VERSION,
      analysisVersion: ANALYSIS_VERSION,
      parsers: await parsers(),
      ai: { enabled: s.ai.enabled, configured: s.ai.credentialConfigured, model: s.ai.model },
      mode: 'local',
      folderId: folderId(REPO_ROOT),
    };
  });

  app.get('/api/demos', async () => ({ demos: listDemos(ctx.opts.demoDir) }));

  app.get('/api/settings', async (): Promise<AppSettings> => ctx.settings.get());

  app.put('/api/settings', async (req): Promise<AppSettings> => {
    const patch = parse(settingsPatch, req.body ?? {}) as SettingsPatch;
    return ctx.settings.update(patch);
  });

  /**
   * One tiny, billed request to the configured model with the key in effect (stored or environment), to verify
   * key, model and network. Sends a fixed one-line prompt, never repository content. Like every state-changing
   * route it is refused unless it comes from this server's exact origin (routes/security.ts). The response
   * never contains the key; provider failures come back as { ok: false, error: { code, message, recovery } }.
   */
  app.post('/api/settings/ai/test', async (): Promise<AiTestResponse> => ctx.settings.testAi());

  app.get('/api/profile', async (): Promise<LearnerProfile> => ctx.repos.learning.getProfile());

  app.put('/api/profile', async (req): Promise<LearnerProfile> => {
    const patch = parse(profilePatch, req.body ?? {});
    const next: LearnerProfile = { ...ctx.repos.learning.getProfile() };
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined) (next as unknown as Record<string, unknown>)[k] = v;
    }
    return ctx.repos.learning.saveProfile(next);
  });

  app.get('/api/usage', async (): Promise<UsageResponse> => ctx.settings.usage());

  app.get('/api/privacy', async (): Promise<PrivacyResponse> => buildPrivacy(ctx));
}
