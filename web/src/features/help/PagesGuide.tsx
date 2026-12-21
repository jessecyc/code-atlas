/** Help: what CodeAtlas does, the pages of a project, and what is in the two menus. */
import { Link } from 'react-router-dom';
import { Section } from '../../components/ui';
import { PAGE_GUIDE } from './guide';

export function StartGuide() {
  return (
    <Section id="start" title="What CodeAtlas does">
      <div className="help-text">
        <p>
          CodeAtlas reads the files of a software project and shows what it is, what it can do and how it works, in plain words. It reads the files and never runs
          them.
        </p>
        <p>Every fact ends in the place it comes from, so you can check it. When something cannot be told from the files, it says so instead of guessing.</p>
        <ol className="help-steps">
          <li>
            <Link to="/import">Add a project</Link>: a folder, a GitHub link or a ZIP file. Or open one of the practice projects on <Link to="/">your projects</Link>.
          </li>
          <li>Start on its Overview, then go where your question leads.</li>
          <li>Press Ask at the top for a question of your own.</li>
        </ol>
      </div>
    </Section>
  );
}

export function PagesGuide() {
  return (
    <Section id="pages" title="The pages of a project" note="The bar at the top has six pages and Ask. Each one answers one question.">
      <dl className="help-terms">
        {PAGE_GUIDE.map((p) => (
          <div key={p.label}>
            <dt>
              {p.label}
              <span>{p.question}</span>
            </dt>
            <dd>{p.what}</dd>
          </div>
        ))}
        <div>
          <dt>
            Ask
            <span>My own question</span>
          </dt>
          <dd>
            Answers to the questions most people have, such as “How do I start it?” and “Is it safe to run?”, taken from the files, and a search in all of them. With
            AI, any question in your own words, answered with the places it comes from.
          </dd>
        </div>
      </dl>
    </Section>
  );
}

export function MenusGuide() {
  return (
    <Section id="menus" title="The two menus">
      <div className="help-text">
        <p>
          <strong>Behind the name of the project</strong>, at the top left: where it came from and Read again, What changed, Save this place, Saved places and notes,
          Brief and report, Note a mistake and Project settings. When it was read more than once, its versions. Then your other projects, All projects and Add a project.
        </p>
        <p>
          <strong>Behind the gear</strong>, at the top right: AI, Appearance, Privacy, GitHub access, All settings, this Help and Keyboard shortcuts.
        </p>
      </div>
    </Section>
  );
}
