/** Which feature uses which file: a dot where a feature runs through a file. Full columns are files everything depends on. */
import { Link } from 'react-router-dom';
import { BLUEPRINT_LAYERS, type Feature } from '@codeatlas/shared';
import { filesOf, type Shown, type Urls } from './data';
import { LAYER_LOOK } from './layers';
import { shortNames } from './names';

export function Matrix({ features, shown, version, urls }: { features: Feature[]; shown: Shown; version: number; urls: Urls }) {
  const used = new Map<string, number>();
  for (const f of features) for (const p of filesOf(f, version)) used.set(p, (used.get(p) ?? 0) + 1);
  const order = BLUEPRINT_LAYERS.map((l) => l.id);
  const files = shown.files.filter((f) => used.has(f.path)).sort((a, b) => order.indexOf(a.layer) - order.indexOf(b.layer) || used.get(b.path)! - used.get(a.path)!);
  const names = shortNames(files.map((f) => f.path));
  return (
    <div className="bp-table-scroll">
      <table className="bp-matrix">
        <caption className="sr-only">Files each feature runs through</caption>
        <thead>
          <tr>
            <th scope="col">Feature</th>
            {files.map((f) => (
              <th key={f.path} scope="col" style={{ '--layer': LAYER_LOOK[f.layer].color } as React.CSSProperties}>
                <Link to={urls.file(f.path)} title={f.path}>
                  <span>{names.get(f.path)}</span>
                </Link>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {features.map((feature) => {
            const mine = new Map(filesOf(feature, version).map((p, i) => [p, i + 1]));
            return (
              <tr key={feature.id}>
                <th scope="row">
                  <Link to={urls.feature(feature.id)}>{feature.title}</Link>
                </th>
                {files.map((f) => (
                  <td key={f.path} style={{ '--layer': LAYER_LOOK[f.layer].color } as React.CSSProperties}>
                    {mine.has(f.path) ? <i title={`${feature.title} runs through ${f.name}`}>{mine.get(f.path)}</i> : null}
                  </td>
                ))}
              </tr>
            );
          })}
          <tr className="sum">
            <th scope="row">Features that use it</th>
            {files.map((f) => (
              <td key={f.path}>{used.get(f.path)}</td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}
