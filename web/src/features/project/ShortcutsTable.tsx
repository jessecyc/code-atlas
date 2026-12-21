import { Fragment } from 'react';
import { SHORTCUTS } from './shortcuts';

/** All keyboard shortcuts, grouped by where they work. */
export function ShortcutsTable() {
  const scopes = [...new Set(SHORTCUTS.map((s) => s.scope))];
  return (
    <div className="col" style={{ gap: 'var(--s-5)' }}>
      {scopes.map((scope) => (
        <table key={scope} className="table shortcuts-table">
          <caption>{scope}</caption>
          <tbody>
            {SHORTCUTS.filter((s) => s.scope === scope).map((s) => (
              <tr key={s.keys.join(s.joined)}>
                <td>{s.description}</td>
                <td>
                  {s.keys.map((k, i) => (
                    <Fragment key={k}>
                      {i > 0 ? <span className="xs muted"> {s.joined} </span> : null}
                      <kbd>{k}</kbd>
                    </Fragment>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </div>
  );
}
