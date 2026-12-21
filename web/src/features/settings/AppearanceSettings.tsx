/** Light or dark, less motion, and how explanations are written. */
import { LevelSwitch, Section, Segmented, type SegmentOption } from '../../components/ui';
import { useUi, type UiState } from '../../state/ui';
import { useSaveSettings } from './saveSettings';
import { Setting, SettingList, SwitchSetting } from './Setting';

const THEMES: SegmentOption<UiState['theme']>[] = [
  { value: 'system', label: 'Like this computer' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export function AppearanceSettings() {
  const { theme, setTheme, reducedMotion, setReducedMotion } = useUi();
  // this browser remembers the choice even when the server does not answer
  const save = useSaveSettings();
  const chooseTheme = (next: UiState['theme']) => {
    setTheme(next);
    save.mutate({ theme: next });
  };
  const chooseMotion = (next: boolean) => {
    setReducedMotion(next);
    save.mutate({ reducedMotion: next });
  };
  return (
    <Section id="appearance" title="Appearance">
      <SettingList label="Appearance">
        <Setting title="Colours" control={<Segmented label="Colours" options={THEMES} value={theme} onChange={chooseTheme} size="sm" />} />
        <Setting title="How explanations are written" note="The same choice is beside every text where it makes a difference." control={<LevelSwitch />} />
        <SwitchSetting title="Less motion" note="Things appear at once instead of moving. If this computer asks for it, it is always so." on={reducedMotion} onChange={chooseMotion} />
      </SettingList>
    </Section>
  );
}
