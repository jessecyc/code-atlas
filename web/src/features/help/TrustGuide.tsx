/** Help: where every sentence comes from, what AI adds, what stays on this computer, and what to do when something is not right. */
import { Link } from 'react-router-dom';
import { Button, Fact, Index, Section } from '../../components/ui';
import { useSettings } from '../../lib/hooks';
import { BASIS_WORDS } from '../../lib/words';
import { AiMark } from '../ai/AiSlot';
import { aiIsOn } from '../ai/aiState';
import { useAiSetup } from '../ai/setupStore';

const BASIS_MEANING: { label: string; meaning: string }[] = [
  { label: 'A line between two files', meaning: 'One of them calls a function of the other, or sends it a request that it answers. Point at the line of a table to see which functions.' },
  { label: 'What a file does', meaning: 'In quotation marks when it is the first sentence its author, or your AI, wrote at the top of the file. Otherwise it is put together from what was found in the file.' },
  { label: 'The layer of a file', meaning: 'From what is in it: something to see, an address, a call to an AI, a saved table. Where that leaves it open, its name or folder decides. Open a file to read the reason.' },
  { label: BASIS_WORDS.ai, meaning: 'Only when you use AI. It names the places it is based on, and quotes that do not match the code are taken out.' },
];

export function PlacesGuide() {
  return (
    <Section id="places" title="Where all this comes from" note="From the code itself. Without AI nothing here is guessed or written by a machine.">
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
          “No code was found” means that every file that was read was searched. A connection the code decides only while it runs, for example a file name put together
          from pieces, can be missing.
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
          <p>All drawings and tables, and it costs nothing.</p>
        </div>
        <div>
          <h3>
            <AiMark size={15} /> With your own Anthropic key
          </h3>
          <ul>
            <li>Explanations of a file or of lines you select, in plain words or in detail</li>
            <li>Answers to your own questions in Ask</li>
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
    answer: 'The last part of Files lists everything that is not program code, and what was not opened. The Code page has every single file. Files you want left out go into Files to skip in Project settings.',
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
    problem: 'The drawing shows an old state',
    answer: 'CodeAtlas shows the project as it was when it was read. After your AI has changed something, choose Read again in the menu behind the name of the project.',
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
