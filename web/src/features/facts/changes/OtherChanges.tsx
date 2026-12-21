/** What follows from the changed facts and files: things that work differently now, and ideas to look at (again). */
import { Link } from 'react-router-dom';
import type { Door } from '@codeatlas/shared';
import { List, Row, Section } from '../../../components/ui';
import { targetUrl } from '../../../lib/nav';
import { useConceptHref, useConceptNames } from '../../concept/links';
import { useFirst } from '../FactGroups';

export function OtherSteps({ doors, projectId, rev }: { doors: Door[]; projectId: string; rev: string | null }) {
  const { shown, more } = useFirst(doors, 8);
  if (!doors.length) return null;
  return (
    <Section title="What works differently" note="The project could do these before too. At least one step of each is different now.">
      <List label="What works differently" columns={2}>
        {shown.map((d) => (
          <Row key={d.id} title={d.label} note={d.label === d.literal ? null : d.literal} to={targetUrl(projectId, { type: 'door', doorId: d.id }, rev)} />
        ))}
      </List>
      {more}
    </Section>
  );
}

export function Ideas({ title, note, ideas }: { title: string; note: string; ideas: string[] }) {
  const hrefOf = useConceptHref();
  const nameOf = useConceptNames();
  if (!ideas.length) return null;
  return (
    <Section title={title} note={note}>
      <ul className="change-ideas">
        {ideas.map((id) => (
          <li key={id}>
            <Link className="ui-link" to={hrefOf(id)}>
              {nameOf(id)}
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}
