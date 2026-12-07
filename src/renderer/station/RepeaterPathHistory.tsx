import './stationPaths.css';

import { useEffect, useState } from 'react';

import type { NodePaths } from '../../shared/stationPaths';
import type { RepeaterDesktopApi } from '../../shared/stationRepeater';
import { describeFailure } from './describeFailure';

type Attempt = NodePaths[number];
const time = (at: number | null) =>
  at === null ? 'time unavailable' : new Date(at).toLocaleString();
function Leg({
  title,
  hops,
  endpoint,
}: {
  title: string;
  hops: readonly { label: string; snr?: number }[];
  endpoint?: { label: string; snr?: number };
}) {
  return (
    <div className="node-path-leg">
      <h4>{title}</h4>
      <ol>
        {[...hops, ...(endpoint ? [endpoint] : [])].map((hop, index) => (
          <li key={index}>
            <span>{hop.label}</span>
            {hop.snr !== undefined && <small>{hop.snr} dB snr</small>}
          </li>
        ))}
      </ol>
    </div>
  );
}
function PathReading({ entry }: { entry: Attempt }) {
  const { route, trace } = entry;
  if (!route && trace)
    return (
      <Leg
        title="recorded round trip"
        hops={trace.hops.map((h) => ({ label: h.hash, snr: h.snr_db }))}
        endpoint={{ label: 'your radio', snr: trace.return_snr_db }}
      />
    );
  if (!route) return null;
  const turn = route.outbound.hops.length;
  const relay = (hash: string, i: number) => ({ label: '0x' + hash, snr: trace?.hops[i]?.snr_db });
  return (
    <>
      <Leg
        title={turn ? 'outbound' : 'outbound · direct'}
        hops={route.outbound.hops.map(relay)}
        endpoint={{ label: 'repeater', snr: trace?.hops[turn]?.snr_db }}
      />
      <Leg
        title={route.inbound.hops.length ? 'return' : 'return · direct'}
        hops={route.inbound.hops.map((h, i) => relay(h, turn + 1 + i))}
        endpoint={{ label: 'your radio', snr: trace?.return_snr_db }}
      />
    </>
  );
}
export function RepeaterPathHistory({
  api,
  profile,
  radio,
  peer,
  revision,
}: {
  api: RepeaterDesktopApi;
  profile: string;
  radio: string;
  peer: string;
  revision?: number | string | null;
}) {
  const [rows, setRows] = useState<NodePaths>([]),
    [choice, setChoice] = useState(''),
    [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    void api.nodePaths(profile, radio, peer).then(
      (list) => {
        if (live) {
          setRows(list);
          setError('');
        }
      },
      (cause: unknown) => {
        if (live) setError(describeFailure(cause));
      },
    );
    return () => {
      live = false;
    };
  }, [api, profile, radio, peer, revision]);
  const entry = rows.find((row) => row.id === choice) ?? rows[0];
  // Only show evidence from this attempt or an earlier one of the same kind.
  const observed =
    entry &&
    rows
      .slice(rows.indexOf(entry))
      .find(
        (row) => row.kind === entry.kind && row.state === 'complete' && (row.trace || row.route),
      );
  return (
    <section className="node-path-records" aria-label="recorded paths">
      <h3>recorded paths</h3>
      {error && <p role="alert">{error}</p>}
      {entry ? (
        <>
          <label>
            attempt{' '}
            <select
              value={entry.id}
              onChange={(e) => {
                setChoice(e.target.value);
              }}
            >
              {rows.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.kind} · {time(row.observed_at ?? row.requested_at)} · {row.state}
                </option>
              ))}
            </select>
          </label>
          {entry.state !== 'complete' && (
            <p role="status">{entry.message ?? 'waiting for the station to record an outcome'}</p>
          )}
          {observed && (
            <>
              <small>
                {observed !== entry ? 'previous completed ' + observed.kind + ' · ' : ''}
                {time(observed.observed_at)}
              </small>
              <PathReading entry={observed} />
            </>
          )}
        </>
      ) : (
        !error && <p>no recorded paths for this node.</p>
      )}
    </section>
  );
}
