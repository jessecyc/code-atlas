/** The gear: AI, appearance, privacy, GitHub, help and shortcuts. The full pages are one step further. */
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { CircleHelp, GitBranch, Keyboard, Settings, ShieldCheck, Sparkles } from 'lucide-react';
import type { AppSettings, SettingsPatch } from '@codeatlas/shared';
import { Segmented, type SegmentOption } from '../components/choice';
import { aiIsOn } from '../features/ai/aiState';
import { useAiSetup } from '../features/ai/setupStore';
import { Popover } from '../features/project/Popover';
import { api, putJson } from '../lib/api';
import { useSettings } from '../lib/hooks';
import { useUi, type UiState } from '../state/ui';
import { MenuAction, MenuLink } from './ProjectMenu';

const THEMES: SegmentOption<UiState['theme']>[] = [
  { value: 'system', label: 'Like this computer' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export function SettingsMenu({ projectId, onShortcuts }: { projectId: string | null; onShortcuts: () => void }) {
  return (
    <Popover triggerClassName="btn ghost icon" triggerLabel="Settings and help" trigger={<Settings size={17} aria-hidden />} hasPopup="menu" align="end" width={320}>
      {(close) => (
        <>
          <ul className="menu-list">
            <AiItem projectId={projectId} close={close} />
          </ul>
          <div className="bar-menu-label">Appearance</div>
          <ThemeChoice />
          <ul className="menu-list" style={{ marginTop: 'var(--s-3)' }}>
            <MenuLink to="/settings?tab=privacy" Icon={ShieldCheck} label="Privacy" close={close} />
            <MenuLink to="/settings?tab=github" Icon={GitBranch} label="GitHub access" close={close} />
            <MenuLink to="/settings" Icon={Settings} label="All settings" close={close} />
            <li className="menu-sep" role="separator" />
            <MenuLink to="/help" Icon={CircleHelp} label="Help" close={close} />
            <MenuAction
              Icon={Keyboard}
              label="Keyboard shortcuts"
              note="?"
              onClick={() => {
                close();
                onShortcuts();
              }}
            />
          </ul>
        </>
      )}
    </Popover>
  );
}

function AiItem({ projectId, close }: { projectId: string | null; close: () => void }) {
  const settings = useSettings();
  const navigate = useNavigate();
  const openSetup = useAiSetup((s) => s.open);
  const on = aiIsOn(settings.data);
  return (
    <MenuAction
      Icon={Sparkles}
      label="AI"
      note={settings.data ? (on ? 'On' : 'Not set up') : undefined}
      onClick={() => {
        close();
        if (on) navigate('/settings?tab=ai');
        else openSetup({ projectId });
      }}
    />
  );
}

function ThemeChoice() {
  const theme = useUi((s) => s.theme);
  const setTheme = useUi((s) => s.setTheme);
  const qc = useQueryClient();
  const choose = (next: UiState['theme']) => {
    setTheme(next);
    // also kept by the server; this browser remembers it even when that fails
    putJson<AppSettings>(api.settings(), { theme: next } satisfies SettingsPatch).then(
      (s) => qc.setQueryData(['settings'], s),
      () => undefined,
    );
  };
  return <Segmented label="Appearance" options={THEMES} value={theme} onChange={choose} size="sm" />;
}
