/** Help: what can be read in which files, the words of the app, and the keyboard. */
import { Fragment } from 'react';
import { Section } from '../../components/ui';
import { SHORTCUTS, type Shortcut } from '../project/shortcuts';
import { CANNOT_TELL, WHAT_IS_READ, WORDS } from './guide';

export function ReadingGuide() {
  return (
    <Section id="reads" title="What it can read" note="What is found depends on the language a file is written in.">
      <dl className="help-terms help-reads">
        {WHAT_IS_READ.map((r) => (
          <div key={r.files}>
            <dt>{r.files}</dt>
            <dd>{r.found}</dd>
          </div>
        ))}
      </dl>
      <h3 className="help-sub">What reading cannot tell you</h3>
      <ul className="help-list">
        {CANNOT_TELL.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </Section>
  );
}

export function WordList() {
  return (
    <Section id="words" title="Words used here">
      <dl className="help-terms help-words">
        {WORDS.map((w) => (
          <div key={w.word}>
            <dt>{w.word}</dt>
            <dd>{w.meaning}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

export function KeyList() {
  const scopes = [...new Set(SHORTCUTS.map((s) => s.scope))];
  return (
    <Section id="keys" title="Keyboard" note="A few keys that save a trip with the mouse.">
      {scopes.map((scope) => (
        <div key={scope} className="help-keys">
          <h3 className="help-sub">{scope}</h3>
          <ul>
            {SHORTCUTS.filter((s) => s.scope === scope).map((s) => (
              <li key={s.keys.join(s.joined)}>
                <span>{s.description}</span>
                <Keys shortcut={s} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </Section>
  );
}

function Keys({ shortcut }: { shortcut: Shortcut }) {
  return (
    <span className="help-key-group">
      {shortcut.keys.map((k, i) => (
        <Fragment key={k}>
          {i > 0 ? <span className="help-key-join">{shortcut.joined === '+' ? '+' : shortcut.joined}</span> : null}
          <kbd>{k}</kbd>
        </Fragment>
      ))}
    </span>
  );
}
