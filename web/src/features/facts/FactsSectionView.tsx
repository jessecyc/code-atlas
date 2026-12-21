import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CopyButton } from './CopyButton';
import { FactGroups } from './FactGroups';
import { settingTemplates, type FactsSource } from './model';
import { libraryGroups } from './model/code';
import { envFileText } from './model/envFile';
import { settingGroups } from './model/settings';
import type { SectionModel } from './model/types';
import { BeforeSection } from './sections/BeforeSection';
import { CheckSection } from './sections/CheckSection';
import { LibrariesSection } from './sections/LibrariesSection';
import { SectionFrame } from './sections/SectionFrame';
import { SettingsSection } from './sections/SettingsSection';
import { StartSection } from './sections/StartSection';
import { ReadAgainButton, ReadingSection } from '../reading/ReadingSection';

export interface FactsSectionViewProps {
  section: SectionModel;
  source: FactsSource;
  projectName: string;
  /** the page that shows what every way in does */
  doorsAddress: string;
}

/** One section of the Facts page. Most are lists of lines; a few have a form of their own. */
export function FactsSectionView({ section, source, projectName, doorsAddress }: FactsSectionViewProps) {
  const { facts, reading } = source;
  let actions: ReactNode;
  let content: ReactNode = <FactGroups groups={section.groups} />;
  switch (section.id) {
    case 'start':
      content = <StartSection section={section} start={facts.start} />;
      break;
    case 'before':
      content = <BeforeSection section={section} />;
      break;
    case 'settings': {
      const groups = settingGroups(facts.settings.items, settingTemplates(reading));
      actions = (
        <CopyButton size="sm" text={() => envFileText(projectName, groups)}>
          Copy as a .env file
        </CopyButton>
      );
      content = <SettingsSection groups={groups} gaps={facts.settings.gaps} />;
      break;
    }
    case 'doors':
      actions = (
        <Link className="ui-link" to={doorsAddress}>
          See what each one does
        </Link>
      );
      break;
    case 'libraries':
      content = <LibrariesSection groups={libraryGroups(facts.libraries)} />;
      break;
    case 'check':
      content = <CheckSection section={section} />;
      break;
    case 'read':
      actions = <ReadAgainButton />;
      if (reading.reading) content = <ReadingSection response={reading} report={reading.reading} />;
      break;
  }
  return (
    <SectionFrame section={section} projectName={projectName} actions={actions}>
      {content}
    </SectionFrame>
  );
}
