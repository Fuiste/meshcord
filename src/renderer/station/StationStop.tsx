import { useState } from 'react';

import type { StationDesktopApi } from '../../shared/stationDesktop';
import type { StationDiagnostics } from '../../shared/stationPackets';
import { describeFailure } from './StationWorkspace';

export function StationStop({ api, profile }: { api: StationDesktopApi; profile: string }) {
  const [preview, setPreview] = useState<typeof StationDiagnostics.Type>();
  const [busy, setBusy] = useState(false),
    [done, setDone] = useState(false),
    [error, setError] = useState('');
  const perform = async (action: 'inspect' | 'stop') => {
    setBusy(true);
    setError('');
    try {
      if (action === 'inspect') setPreview(await api.diagnostics(profile));
      else {
        await api.stopStation(profile);
        setDone(true);
        setPreview(undefined);
      }
    } catch (cause) {
      // catch-no-log-ok the operator sees the station response and may inspect again.
      setError(describeFailure(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="station-stop">
      <h3>station process</h3>
      {done ? (
        <p role="status">shutdown requested for {profile}.</p>
      ) : preview ? (
        <>
          <p>
            stop {profile} and release its radios? closing this window leaves the station running.
          </p>
          <p>
            {preview.outstanding.length === 0
              ? 'no pending operations'
              : String(preview.outstanding.length) +
                (preview.more_outstanding ? '+' : '') +
                ' pending operations'}
          </p>
          {preview.outstanding.length > 0 && (
            <ul>
              {preview.outstanding.map((op) => (
                <li key={op.kind + op.id}>
                  {op.kind} · {op.state} · <code>{op.id}</code>
                </li>
              ))}
            </ul>
          )}
          <button disabled={busy} onClick={() => void perform('stop')}>
            confirm stop station
          </button>{' '}
          <button
            disabled={busy}
            onClick={() => {
              setPreview(undefined);
            }}
          >
            cancel
          </button>
        </>
      ) : (
        <button disabled={busy} onClick={() => void perform('inspect')}>
          stop station…
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
