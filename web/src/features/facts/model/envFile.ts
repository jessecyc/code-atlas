import { plainText, SECRET_SETTING_TEXT, settingText, type SettingFact } from '@codeatlas/shared';
import type { SettingGroup } from './settings';

/** values with spaces or a # have to stand in quotes in a .env file */
const quoted = (value: string): string => (/[\s#"']/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value);

const comment = (text: string): string[] => text.split(/\r?\n/).map((line) => `# ${line}`.trimEnd());

/** what happens without the setting; the name itself stands in the line below */
function whenLeftOut(s: SettingFact): string {
  const text = plainText(settingText(s)).slice(s.name.length + 2);
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

function settingLines(s: SettingFact): string[] {
  const value = s.whenMissing.kind === 'value' && !s.looksSecret ? quoted(s.whenMissing.value) : '';
  return [...(s.authorNote ? comment(s.authorNote) : []), ...comment(`${whenLeftOut(s)}${s.looksSecret ? ` ${SECRET_SETTING_TEXT}` : ''}`), `# ${s.name}=${value}`, ''];
}

/**
 * All settings as the text of a .env file. Every line is a comment, so saving the file changes nothing until the
 * reader removes the # in front of a setting.
 */
export function envFileText(projectName: string, groups: SettingGroup[]): string {
  return [
    `# Settings of ${projectName.replace(/\s+/g, ' ')}, found in its code by CodeAtlas.`,
    '# To set a value, remove the # in front of its line.',
    '',
    ...groups.flatMap((g) => [`# ---- ${g.title} ----`, '', ...g.settings.flatMap(settingLines)]),
  ].join('\n');
}
