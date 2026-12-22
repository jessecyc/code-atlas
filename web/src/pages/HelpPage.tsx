/**
 * Help: a short guide to the app, on one page with a contents list. /help?section=keys opens it at that section; links to
 * the sections of the former guide (#shortcuts, #privacy, ...) still lead to the matching one.
 */
import { useEffect } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { PageHead, TocLayout } from '../components/ui';
import { MenusGuide, PagesGuide, StartGuide } from '../features/help/PagesGuide';
import { KeyList, ReadingGuide, WordList } from '../features/help/ReferenceGuide';
import { AiGuide, PlacesGuide, PrivacyGuide, ProblemsGuide } from '../features/help/TrustGuide';
import { useDocumentTitle } from '../features/project/hooks';
import { goToSection, useSectionInView } from '../features/settings/useSections';
import '../features/help/help.css';

const SECTIONS = [
  { id: 'start', label: 'What it does' },
  { id: 'pages', label: 'The pages' },
  { id: 'menus', label: 'The two menus' },
  { id: 'places', label: 'Where all this comes from' },
  { id: 'ai', label: 'With AI and without' },
  { id: 'reads', label: 'What it can read' },
  { id: 'words', label: 'Words used here' },
  { id: 'keys', label: 'Keyboard' },
  { id: 'privacy', label: 'Your privacy' },
  { id: 'problems', label: 'When something is not right' },
];
const FORMER: Record<string, string> = {
  shortcuts: 'keys',
  capabilities: 'reads',
  offline: 'ai',
  evidence: 'places',
  journey: 'pages',
  troubleshooting: 'problems',
  feedback: 'problems',
};

export function HelpPage() {
  useDocumentTitle('Help');
  const [sp] = useSearchParams();
  const { hash, key } = useLocation();
  const asked = sp.get('section') ?? hash.slice(1);
  const inView = useSectionInView(SECTIONS.map((s) => s.id));
  useEffect(() => {
    if (asked) goToSection(FORMER[asked] ?? asked);
    // `key`: choosing the same entry again goes back to it
  }, [asked, key]);

  return (
    <div className="ui-page">
      <PageHead title="Help" lede="How to find your way, what the words mean, and what CodeAtlas can and cannot tell you." />
      <TocLayout label="Help" entries={SECTIONS.map((s) => ({ ...s, to: `?section=${s.id}` }))} current={inView}>
        <StartGuide />
        <PagesGuide />
        <MenusGuide />
        <PlacesGuide />
        <AiGuide />
        <ReadingGuide />
        <WordList />
        <KeyList />
        <PrivacyGuide />
        <ProblemsGuide />
      </TocLayout>
    </div>
  );
}
