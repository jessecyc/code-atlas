/** The first page while there is no project: what CodeAtlas gives in three lines, and the way to add a project right here. */
import { PageHead } from '../../../components/ui';
import { AddProject } from '../../import/AddProject';

const GIVES: { what: string; more: string }[] = [
  { what: 'What it is', more: 'What you can do with it and what it needs, in the author’s words and in facts.' },
  { what: 'How it fits together', more: 'A map of what you see, what does the work, what it stores and what it contacts.' },
  { what: 'What really happens', more: 'Every step after a button is pressed, each with the line of code it comes from.' },
];

export function FirstVisit() {
  return (
    <>
      <PageHead title="See how an app works, without reading its code" lede="Give CodeAtlas a project, yours or somebody else’s, and it shows you:" />
      <dl className="pj-gives">
        {GIVES.map(({ what, more }) => (
          <div key={what}>
            <dt>{what}</dt>
            <dd>{more}</dd>
          </div>
        ))}
      </dl>
      <section className="ui-section" aria-label="Add your first project">
        <AddProject />
      </section>
    </>
  );
}
