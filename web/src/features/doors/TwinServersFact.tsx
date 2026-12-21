/** Two programs that answer the same addresses: said once, above the list, with the project's own words about it. */
import type { TwinServers } from '@codeatlas/shared';
import { Place, Quote } from '../../components/ui';
import { count } from '../../lib/words';
import { Breakable } from '../flow/Breakable';

export function TwinServersFact({ twins }: { twins: TwinServers }) {
  const { a, b, shared, onlyA, onlyB, quote } = twins;
  return (
    <div className="doors-twins">
      <h3>Two servers answer the same {count(shared, 'address', 'addresses')}</h3>
      <p>Each address is listed once. Open one to switch between the two.</p>
      <ul className="doors-twin-servers">
        <TwinServer server={a} only={onlyA} />
        <TwinServer server={b} only={onlyB} />
      </ul>
      {quote ? <Quote small quote={quote} from="The project says" /> : null}
    </div>
  );
}

function TwinServer({ server: { title, ref }, only }: { server: TwinServers['a']; only: string[] }) {
  // "server/index.js (JavaScript, Express)": the file is shown as its place
  const made = /\(([^()]+)\)$/.exec(title)?.[1] ?? title;
  return (
    <li>
      <strong>{made}</strong> <Place place={ref} />
      {only.length ? (
        <details>
          <summary>{count(only.length, 'address', 'addresses')} only here</summary>
          <ul className="doors-only">
            {only.map((address) => (
              <li key={address}>
                <Breakable text={address} />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </li>
  );
}
