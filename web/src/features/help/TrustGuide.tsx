/** Help: where every sentence comes from, what AI adds, what stays on this computer, and what to do when something is not right. */
import { Link } from 'react-router-dom';
import { Button, Fact, Index, Section } from '../../components/ui';
import { useSettings } from '../../lib/hooks';
import { BASIS_WORDS } from '../../lib/words';
import { AiMark } from '../ai/AiSlot';
import { aiIsOn } from '../ai/aiState';
import { useAiSetup } from '../ai/setupStore';

const BASIS_MEANING: { label: string; meaning: string }[] = [
  { label: BASIS_WORDS.code, meaning: 'Read from the code itself. The place is the line that shows it.' },
  { label: BASIS_WORDS.quote, meaning: 'Copied exactly from the project, such as its README or the help text of a command.' },
  { label: BASIS_WORDS.library, meaning: 'The texts that explain ideas in Learn. They say what an idea is; the places say where this project uses it.' },
  { label: BASIS_WORDS.ai, meaning: 'Only when you use AI. It names the places it is based on, and quotes that do not match the code are taken out.' },
];

export function PlacesGuide() {
  return (
    <Section id="places" title="Where every fact comes from">
      <div className="help-text">
        <p>A fact is one line. Its end is the file and line it was found in; press it to see the code.</p>
      </div>
      <div className="help-example" aria-label="An example of a fact">
        <Index>
          <Fact what="It saves the tasks in data/tasks.json." end={<span className="ui-place">server/store.js:42</span>} />
        </Index>
      </div>
      <dl className="help-terms">
        {BASIS_MEANING.map((b) => (
          <div key={b.label}>
            <dt>{b.label}</dt>
            <dd>{b.meaning}</dd>
          </div>
        ))}
      </dl>
      <div className="help-text">
        <p>
          A count is always the true count. “Not found” is only said after every file that was read was searched. What the code decides only while it runs is marked
          “could not be followed”, next to the thing it concerns.
        </p>
      </div>
    </Section>
  );
}

export function AiGuide() {
  return (
    <Section id="ai" title="With AI and without">
      <div className="help-two">
        <div>
          <h3>Without AI</h3>
          <p>Everything above, and it costs nothing. All facts, the author’s words, the map, the steps, the ideas in Learn and the usual questions in Ask.</p>
        </div>
        <div>
          <h3>
            <AiMark size={15} /> With your own Anthropic key
          </h3>
          <ul>
            <li>A plain summary of the project on its Overview</li>
            <li>What a part on the Map is for, and what one thing on What it can do is for</li>
            <li>Explanations of lines of code, of a step, and of a part or a connection in the detailed diagram</li>
            <li>Answers to your own questions in Ask</li>
            <li>Feedback when you explain an idea in your own words in Learn</li>
          </ul>
        </div>
      </div>
      <div className="help-text">
        <p>
          AI is used only for the projects you allow, each one on its own. Parts of their code and your questions then go to Anthropic, and Anthropic charges your
          key. A text is written once and kept, so opening it again costs nothing. Settings shows what this month cost and lets you set a limit.
        </p>
      </div>
      <AiNextStep />
    </Section>
  );
}

function AiNextStep() {
  const settings = useSettings();
  const setUp = useAiSetup((s) => s.open);
  if (!settings.data) return null;
  return aiIsOn(settings.data) ? (
    <Link className="btn" to="/settings?tab=ai">
      AI settings
    </Link>
  ) : (
    <Button onClick={() => setUp({ projectId: null })}>Set up AI</Button>
  );
}

export function PrivacyGuide() {
  return (
    <Section id="privacy" title="Your files and your privacy">
      <ul className="help-list">
        <li>CodeAtlas keeps a copy of what it read in its own folder on this computer. Your project folder is never changed, and nothing in it is run.</li>
        <li>Values in the form of a password or key are taken out before anything is stored. They are never shown or sent.</li>
        <li>Without AI, nothing leaves this computer, except the download when you add a project from GitHub.</li>
        <li>Your notes, saved places and progress stay on this computer as well.</li>
      </ul>
      <Link to="/settings?tab=privacy">What is kept, and how to delete it</Link>
    </Section>
  );
}

const PROBLEMS: { problem: string; answer: string }[] = [
  {
    problem: 'A project could not be read',
    answer: 'Its card on your projects says why. When its folder moved, choose the folder again in Read again. A private GitHub project needs an access key in Settings.',
  },
  {
    problem: 'A file is missing',
    answer: 'What was read, the last section of Facts, lists every file, and says why a file was left closed. Files you want left out go into Files to skip in Project settings.',
  },
  {
    problem: 'Python files show little',
    answer: 'They are read best when Python 3.8 or newer is installed on this computer. Without it, only the names, imports and addresses in them are found.',
  },
  {
    problem: 'AI does not answer',
    answer: 'The AI part of Settings says why in one sentence, such as a key that was not accepted or a monthly limit that is used up, with the button that fixes it.',
  },
  {
    problem: 'Something on a page is wrong',
    answer: 'Choose Note a mistake in the menu behind the name of the project. The note stays on this computer, in Saved places and notes; nobody else is told.',
  },
];

export function ProblemsGuide() {
  return (
    <Section id="problems" title="When something is not right">
      <dl className="help-terms">
        {PROBLEMS.map((p) => (
          <div key={p.problem}>
            <dt>{p.problem}</dt>
            <dd>{p.answer}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}
