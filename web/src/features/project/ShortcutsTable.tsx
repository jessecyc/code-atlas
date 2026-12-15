import { Fragment } from 'react';
import { SHORTCUTS } from './shortcuts';

export function ShortcutsTable() {
  const scopes = Array.from(new Set(SHORTCUTS.map((s) => s.scope)));
  return (
    <div className="col" style={{ gap: 'var(--s-4)' }}>
      {scopes.map((scope) => (
        <div key={scope}>
          <h4 style={{ marginBottom: 6 }}>{scope}</h4>
          <table className="table shortcuts-table">
            <caption className="sr-only">{scope} keyboard shortcuts</caption>
            <thead>
              <tr>
                <th scope="col" style={{ width: 160 }}>
                  Keys
                </th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {SHORTCUTS.filter((s) => s.scope === scope).map((s) => (
                <tr key={s.keys.join('+') + s.description}>
                  <td>
                    {s.keys.map((k, i) => (
                      <Fragment key={k + i}>
                        {i > 0 ? <span className="xs subtle"> {s.keys[0] === 'g' ? 'then' : '+'} </span> : null}
                        <kbd>{k}</kbd>
                      </Fragment>
                    ))}
                  </td>
                  <td>{s.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
