/** One line while the CodeAtlas server does not answer. It asks again until it is back; the page stays as it is. */
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { PlugZap } from 'lucide-react';
import { api, getJson, SERVER_AWAY } from '../lib/api';
import { useConnection } from '../lib/connection';

const RETRY_MS = 3000;

export function ConnectionBand() {
  const offline = useConnection((s) => s.offline);
  const qc = useQueryClient();
  useEffect(() => {
    if (!offline) return;
    const timer = setInterval(() => {
      // a successful answer clears the flag (lib/api.ts); then everything on screen is fetched again
      getJson(api.health()).then(
        () => void qc.invalidateQueries(),
        () => undefined,
      );
    }, RETRY_MS);
    return () => clearInterval(timer);
  }, [offline, qc]);
  if (!offline) return null;
  return (
    <div className="ui-band warn" role="alert">
      <PlugZap size={16} aria-hidden />
      <span>
        <strong>{SERVER_AWAY.message}</strong> {SERVER_AWAY.recovery}
      </span>
    </div>
  );
}
