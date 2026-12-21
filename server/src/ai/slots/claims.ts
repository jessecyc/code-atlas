/** What every slot shares: the shape of a claim in the answer, and how the server turns it into a claim it can stand behind. */
import { z } from 'zod';
import type { AiClaim, UiLanguage } from '@codeatlas/shared';
import { AiUnavailableError } from '../errors.js';
import { verifyQuote, type CheckedCite } from '../quotes.js';
import type { ProjectSource } from '../source.js';
import { isInLanguage, tidyText, type Length } from '../text.js';

const MAX_CITES = 3;

// No lengths in the schema: the API cannot enforce them, and one character too many would throw a paid answer away.
export const rawClaim = z.object({
  text: z.string(),
  cites: z.array(z.object({ path: z.string(), line: z.number().int(), quote: z.string() })),
});
export type RawClaim = z.infer<typeof rawClaim>;

/** One answer being checked: collects nothing but what could be proven, and the prose for the language check. */
export class ClaimChecker {
  private readonly prose: string[] = [];

  constructor(
    private readonly source: ProjectSource,
    private readonly language: UiLanguage,
  ) {}

  text(text: string, length: Length): string {
    const tidy = tidyText(text, length, this.language);
    if (tidy) this.prose.push(tidy);
    return tidy;
  }

  texts(texts: string[], max: number, length: Length): string[] {
    return texts.map((t) => this.text(t, length)).filter(Boolean).slice(0, max);
  }

  /** null when no quote of the claim is in the project: a claim without proof is not shown */
  claim(raw: RawClaim | null, length: Length): AiClaim | null {
    if (!raw) return null;
    const cites = this.cites(raw);
    const text = cites.length ? this.text(raw.text, length) : '';
    if (!text) return null;
    return { text, from: cites.every((c) => this.isDocument(c.ref.path)) ? 'readme' : 'code', cites };
  }

  claims(raw: RawClaim[], max: number, length: Length): AiClaim[] {
    return raw.map((c) => this.claim(c, length)).filter((c): c is AiClaim => c !== null).slice(0, max);
  }

  /** for the sentence a text cannot do without */
  required(raw: RawClaim, length: Length): AiClaim {
    const claim = this.claim(raw, length);
    if (claim) return claim;
    throw new AiUnavailableError('invalid-output', 'The AI answer could not be matched to your files.', {
      code: 'quotes_not_found',
      summary: 'The AI answer could not be matched to your files.',
      recovery: 'Try again.',
    });
  }

  /** call last: the whole answer has to be in the language the user chose */
  checkLanguage(): void {
    if (isInLanguage(this.prose, this.language)) return;
    throw new AiUnavailableError('invalid-output', 'The AI answered in the wrong language.', {
      code: 'wrong_language',
      summary: 'The AI answered in the wrong language.',
      recovery: 'Try again.',
    });
  }

  private cites(raw: RawClaim): CheckedCite[] {
    const found: CheckedCite[] = [];
    for (const cite of raw.cites) {
      const checked = found.length < MAX_CITES ? verifyQuote(this.source, cite) : null;
      if (checked && !found.some((c) => c.ref.path === checked.ref.path && c.ref.line === checked.ref.line)) found.push(checked);
    }
    return found;
  }

  private isDocument(path: string): boolean {
    return this.source.file(path)?.fileClass === 'doc';
  }
}
