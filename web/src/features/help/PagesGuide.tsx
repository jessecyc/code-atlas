/** Help: what CodeAtlas does, the pages of a project, and what is in the two menus. */
import { Link } from 'react-router-dom';
import { Section } from '../../components/ui';
import { PAGE_GUIDE } from './guide';

export function StartGuide() {
  return (
    <Section id="start" title="What CodeAtlas does">
      <div className="help-text">
        <p>
          You asked an AI to build something and it works. CodeAtlas shows how it was built: which files there are, what each one does, and how they work together. It
          reads the files and never runs them.
        </p>
        <p>Every line in a drawing and every sentence comes from the code, and a press leads to the lines. What cannot be told from the files is said, not guessed.</p>
        <ol className="help-steps">
          <li>
            <Link to="/import">Add a project</Link>: a folder, a GitHub link or a ZIP file. Or open one of the practice projects on <Link to="/">your projects</Link>.
          </li>
          <li>Start on Architecture and follow one feature you know well through the drawing.</li>
          <li>Before you ask your AI for a change, open the feature or the file and press “Copy for your coding AI”. It gives your AI the right files to begin with.</li>
        </ol>
      </div>
    </Section>
  );
}

export function PagesGuide() {
  return (
    <Section id="pages" title="The pages of a project" note="The bar at the top has four pages and Ask. Each one answers one question.">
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
          <dd>Any question in your own words, about the whole project, one file or the lines you selected. It needs AI, and every answer names the places it comes from.</dd>
        </div>
        <div>
          <dt>
            Code
            <span>Where is it written?</span>
          </dt>
          <dd>Every file as it was read, with an explanation on request. Any name or line on the other pages leads here; it is also in the menu behind the name of the project.</dd>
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
          <strong>Behind the name of the project</strong>, at the top left: where it came from and Read again, which you use after your AI changed something, Code and Project settings. When it was read more than once, its versions. Then your other projects, All projects and Add a project.
        </p>
        <p>
          <strong>Behind the gear</strong>, at the top right: AI, Appearance, Privacy, GitHub access, All settings, this Help and Keyboard shortcuts.
        </p>
      </div>
    </Section>
  );
}
