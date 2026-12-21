/** Settings of the whole app on one page. /settings?tab=github opens it at that section. */
import { useEffect } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { ErrorState, PageHead, Section, Skeleton, TocLayout } from '../components/ui';
import { useDocumentTitle } from '../features/project/hooks';
import { AiSettings } from '../features/settings/AiSettings';
import { AppearanceSettings } from '../features/settings/AppearanceSettings';
import { GitHubSettings } from '../features/settings/GitHubSettings';
import { PrivacySettings } from '../features/settings/PrivacySettings';
import { goToSection, useSectionInView } from '../features/settings/useSections';
import { errorMessage } from '../lib/api';
import { useSettings } from '../lib/hooks';
import '../features/settings/settings.css';

const SECTIONS = [
  { id: 'ai', label: 'AI' },
  { id: 'github', label: 'GitHub access' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'privacy', label: 'Privacy and data' },
];
/** sections of the former settings page, in links that were saved */
const FORMER: Record<string, string> = { usage: 'ai', profile: 'appearance' };

export function SettingsPage() {
  useDocumentTitle('Settings');
  const settings = useSettings();
  const [sp] = useSearchParams();
  const { key } = useLocation();
  const asked = sp.get('tab');
  const inView = useSectionInView(SECTIONS.map((s) => s.id));
  const ready = !settings.isPending;
  useEffect(() => {
    if (ready && asked) goToSection(FORMER[asked] ?? asked);
    // `key`: choosing the same entry again goes back to it
  }, [ready, asked, key]);

  return (
    <div className="ui-page">
      <PageHead title="Settings" lede="For all projects. The settings of one project are in the menu behind its name." />
      <TocLayout label="Settings" entries={SECTIONS.map((s) => ({ ...s, to: `?tab=${s.id}` }))} current={inView}>
        {settings.data ? (
          <AiSettings settings={settings.data} />
        ) : (
          <Section id="ai" title="AI">
            {settings.error ? <ErrorState title="The settings could not be loaded" {...errorMessage(settings.error)} onRetry={() => void settings.refetch()} /> : <Skeleton lines={5} label="Loading the settings" />}
          </Section>
        )}
        <GitHubSettings />
        <AppearanceSettings />
        <PrivacySettings />
      </TocLayout>
    </div>
  );
}
