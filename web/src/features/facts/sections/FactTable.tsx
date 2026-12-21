/**
 * A table of facts with one heading per group. On a phone every row becomes a short list, and the name of the column
 * stands in front of its value. The roles are written out because changing `display` takes them away in some browsers.
 */
import { Fragment, type ReactNode } from 'react';

export interface FactTableGroup {
  id: string;
  title: string;
  rows: { id: string; cells: ReactNode[] }[];
}

export function FactTable({ caption, columns, groups, className }: { caption: string; columns: string[]; groups: FactTableGroup[]; className: string }) {
  return (
    <table className={`fact-table ${className}`} role="table">
      <caption className="sr-only">{caption}</caption>
      <thead role="rowgroup">
        <tr role="row">
          {columns.map((c) => (
            <th key={c} scope="col" role="columnheader">
              {c}
            </th>
          ))}
        </tr>
      </thead>
      {groups.map((g) => (
        <tbody key={g.id} role="rowgroup">
          <tr role="row" className="fact-table-group">
            <th role="rowheader" scope="rowgroup" colSpan={columns.length}>
              {g.title} <span className="fact-group-count">{g.rows.length}</span>
            </th>
          </tr>
          {g.rows.map((row) => (
            <tr key={row.id} role="row">
              {row.cells.map((cell, i) =>
                i === 0 ? (
                  <th key={columns[i]} scope="row" role="rowheader">
                    {cell}
                  </th>
                ) : (
                  <td key={columns[i]} role="cell">
                    {cell ? (
                      <Fragment>
                        <span className="fact-table-label" aria-hidden>
                          {columns[i]}
                        </span>
                        {cell}
                      </Fragment>
                    ) : null}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}
