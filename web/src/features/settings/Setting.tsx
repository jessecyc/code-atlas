/** One setting: what it is and what it does on the left, its control on the right; both one below the other on a phone. */
import { useId, type ReactNode } from 'react';

export function SettingList({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <ul className="ui-list settings" aria-label={label}>
      {children}
    </ul>
  );
}

interface SettingProps {
  title: ReactNode;
  note?: ReactNode;
  control?: ReactNode;
  /** something larger than a button: below the text, over the whole width */
  children?: ReactNode;
}

export function Setting({ title, note, control, children }: SettingProps) {
  return (
    <li className="setting">
      <div className="setting-text">
        <h3>{title}</h3>
        {note ? <div className="setting-note">{note}</div> : null}
      </div>
      {control ? <div className="setting-control">{control}</div> : null}
      {children ? <div className="setting-body">{children}</div> : null}
    </li>
  );
}

interface SwitchSettingProps {
  title: ReactNode;
  note?: ReactNode;
  on: boolean;
  busy?: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}

/** On or off. The title is the label, so it can be pressed as well. */
export function SwitchSetting({ title, note, on, busy, disabled, onChange }: SwitchSettingProps) {
  const id = useId();
  return (
    <li className="setting has-switch">
      <div className="setting-text">
        <label htmlFor={id}>{title}</label>
        {note ? (
          <div className="setting-note" id={`${id}-note`}>
            {note}
          </div>
        ) : null}
      </div>
      <span className="switch">
        <input id={id} type="checkbox" role="switch" checked={on} disabled={disabled || busy} aria-describedby={note ? `${id}-note` : undefined} onChange={(e) => onChange(e.target.checked)} />
      </span>
    </li>
  );
}
