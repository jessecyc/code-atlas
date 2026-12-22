/** The first page while there is no project: what CodeAtlas gives in three lines, and the way to add a project right here. */
import { PageHead } from '../../../components/ui';
import { AddProject } from '../../import/AddProject';

const GIVES: { what: string; more: string }[] = [
  { what: 'How it is built', more: 'A drawing of every file in its layer, what each one does, and which files use it.' },
  { what: 'What runs when you press something', more: 'The files behind each feature, in the order they run, and which one to open to change it.' },
  { what: 'What a change can break', more: 'For every file: who depends on it, which features go through it, and which data it writes.' },
];

export function FirstVisit() {
  return (
    <>
      <PageHead title="Understand what your AI built" lede="You know what your app does. CodeAtlas reads the code and shows how it is put together:" />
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
