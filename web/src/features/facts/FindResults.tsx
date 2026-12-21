import { Link, type To } from 'react-router-dom';
import type { FactsSection } from '@codeatlas/shared';
import { Section } from '../../components/ui';
import { count } from '../../lib/words';
import { FactLines } from './FactGroups';
import { FoundWords } from './FactSentence';
import { findFacts, searchWords } from './model/find';
import type { SectionModel } from './model/types';

/** Every line of the Facts page that holds the words, by section. */
export function FindResults({ sections, query, addressOf }: { sections: SectionModel[]; query: string; addressOf: (section: FactsSection) => To }) {
  const found = findFacts(sections, query);
  const total = found.reduce((sum, f) => sum + f.items.length, 0);
  return (
    <FoundWords.Provider value={searchWords(query)}>
      <p className="fact-found" role="status">
        {total ? `${count(total, 'line')} with “${query.trim()}”.` : `No line here holds “${query.trim()}”. Find anything, at the top, also searches the text of all files.`}
      </p>
      {found.map(({ section, items }) => (
        <Section
          key={section.id}
          title={section.label}
          actions={
            <Link className="ui-link" to={addressOf(section.id)}>
              Show the section
            </Link>
          }
        >
          <FactLines items={items} label={section.label} />
        </Section>
      ))}
    </FoundWords.Provider>
  );
}
