import type { ReactNode } from 'react';
import { NOTHING_FOUND } from '@codeatlas/shared';
import { Section } from '../../../components/ui';
import { FACTS_SECTIONS } from '../../../lib/words';
import { CopyButton } from '../CopyButton';
import { sectionText } from '../model/text';
import type { SectionModel } from '../model/types';

export function nothingFoundText({ id }: Pick<SectionModel, 'id'>): string {
  if (id === 'read') return 'No files were found in this project.';
  if (id === 'before') return 'This version was read before CodeAtlas looked for these facts. Read the project again to see them.';
  const lookedFor = FACTS_SECTIONS.find((s) => s.id === id)?.lookedFor;
  // "Nothing here needs a look" is an answer, not a search without a result
  return id === 'check' || !lookedFor ? NOTHING_FOUND[id] : `${NOTHING_FOUND[id]} CodeAtlas looked for ${lookedFor}.`;
}

/** "24 settings" -> "24 settings." */
const sentence = (text: string): string => `${text}.`;

/** Heading, what the section is about, and "Copy as text", the same for every section. */
export function SectionFrame({ section, projectName, actions, children }: { section: SectionModel; projectName: string; actions?: ReactNode; children?: ReactNode }) {
  const empty = section.groups.length === 0;
  return (
    <Section
      id={`facts-${section.id}`}
      title={section.label}
      note={section.count && section.countText ? `${section.about} ${sentence(section.countText)}` : section.about}
      actions={
        empty ? null : (
          <div className="ui-actions">
            {actions}
            <CopyButton size="sm" text={() => sectionText(projectName, section, nothingFoundText(section))}>
              Copy as text
            </CopyButton>
          </div>
        )
      }
    >
      {empty ? <p className="fact-nothing">{nothingFoundText(section)}</p> : children}
    </Section>
  );
}
