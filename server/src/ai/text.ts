/**
 * Text written by the model is shown as plain text. Here it is cleaned, kept to a readable length (cut only where a
 * sentence ends) and checked for the language the user chose.
 */
import type { UiLanguage } from '@codeatlas/shared';
import { scrubSecrets } from './prompts.js';
import { clip } from './source.js';

/** characters asked for in the prompt; Chinese needs fewer */
export interface Length {
  en: number;
  zh: number;
}

/** a text a little over the wanted length is better kept whole than cut */
const TOLERANCE = 1.5;
const SENTENCE_END = /[.!?](?=\s|$)|[。！？]/g;
const CJK_CHARS = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
const LATIN_LETTERS = /[A-Za-zÀ-ÿ]/g;
const QUOTED = /"[^"]*"|“[^”]*”|「[^」]*」|『[^』]*』/g;

export function wantedLength(length: Length, language: UiLanguage): number {
  return language === 'zh-Hant' ? length.zh : length.en;
}

/**
 * One line of plain text: no tags, no Markdown links, no web addresses that a viewer could turn into a link (text in a
 * README can try to plant one), no secrets.
 */
export function plainText(text: string): string {
  return scrubSecrets(
    text
      .replace(/<\/?[a-z][^>]*>/gi, '')
      .replace(/!?\[([^\]\n]*)\]\([^)]*\)/g, '$1')
      .replace(/\bhttps?:\/\/(?:www\.)?|\bwww\./gi, '')
      .replace(/\*\*/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

export function trimAtSentence(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  let end = 0;
  for (const m of text.matchAll(SENTENCE_END)) {
    if (m.index + 1 > maxChars) break;
    end = m.index + 1;
  }
  if (end > 0) return text.slice(0, end);
  return clip(text, maxChars);
}

export function tidyText(text: string, length: Length, language: UiLanguage): string {
  return trimAtSentence(plainText(text), Math.round(wantedLength(length, language) * TOLERANCE));
}

/** Names and quoted words stay in their own language, so a fifth of other letters is normal. */
export function isInLanguage(texts: string[], language: UiLanguage): boolean {
  const prose = texts.join(' ').replace(QUOTED, '');
  const chinese = prose.match(CJK_CHARS)?.length ?? 0;
  const latin = prose.match(LATIN_LETTERS)?.length ?? 0;
  if (chinese + latin === 0) return true;
  const share = chinese / (chinese + latin);
  return language === 'zh-Hant' ? share >= 0.2 : share <= 0.2;
}

export function languageRule(language: UiLanguage): string {
  return language === 'zh-Hant'
    ? 'Write every text in Traditional Chinese as used in Taiwan, whatever language the material is in. Quotes in "cites" stay in their original language.'
    : 'Write every text in English, whatever language the material is in. Quotes in "cites" stay in their original language.';
}
