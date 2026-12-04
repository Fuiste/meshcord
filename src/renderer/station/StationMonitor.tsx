import './monitor.css';

import { useEffect, useState } from 'react';

import type { ActivityPage } from '../../shared/stationActivity';
import type { StationDesktopApi, StationDesktopSnapshot } from '../../shared/stationDesktop';
import type {
  PacketDetail,
  PacketPage,
  PathGraph,
  StationDiagnostics,
} from '../../shared/stationPackets';
import { radioChoices } from './radioChoices';
import { StationStop } from './StationStop';
import { describeFailure } from './StationWorkspace';

interface Props {
  api: StationDesktopApi;
  profile: string;
  snapshot: StationDesktopSnapshot;
  initialView?: Reading['view'];
}
type Reading =
  | { view: 'packets'; data: PacketPage }
  | { view: 'paths'; data: PathGraph }
  | { view: 'station'; data: typeof StationDiagnostics.Type }
  | { view: 'activity'; data: ActivityPage };
const time = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});
export function StationMonitor({ api, profile, snapshot, initialView }: Props) {
  const choices = radioChoices(snapshot);
  const [chosen, setChosen] = useState(snapshot.radios[0]?.radio_id ?? '');
  const radio = choices.has(chosen) ? chosen : (choices.keys().next().value ?? '');
  const [view, setView] = useState<Reading['view']>(initialView ?? (radio ? 'packets' : 'station'));
  const [refresh, setRefresh] = useState(0);
  const [trail, setTrail] = useState<number[]>([]);
  const [sequence, setSequence] = useState<number | null>(null);
  const [packetResult, setPacketResult] = useState<{
    key: string;
    detail?: PacketDetail;
    error?: string;
  }>();
  const [result, setResult] = useState<{ key: string; reading?: Reading; error?: string }>();
  const before = trail.at(-1);
  const key = [profile, view, radio, before, refresh].join('/'),
    packetKey = [profile, radio, sequence].join('/');
  const reading = result?.key === key ? result.reading : undefined,
    error = result?.key === key ? result.error : undefined;
  const detail = packetResult?.key === packetKey ? packetResult.detail : undefined,
    detailError = packetResult?.key === packetKey ? packetResult.error : undefined;
  useEffect(() => {
    let current = true;
    async function read(): Promise<Reading> {
      if (view === 'station') return { view, data: await api.diagnostics(profile) };
      if (view === 'activity') return { view, data: await api.activity(profile, before) };
      if (view === 'paths') return { view, data: await api.paths(profile, radio) };
      return { view, data: await api.packets(profile, radio, before) };
    }
    if (view === 'station' || view === 'activity' || radio)
      void read().then(
        (reading) => {
          if (current) setResult({ key, reading });
        },
        (cause: unknown) => {
          if (current) setResult({ key, error: describeFailure(cause) });
        },
      );
    return () => {
      current = false;
    };
  }, [api, profile, radio, before, view, key]);
  useEffect(() => {
    let current = true;
    if (sequence !== null && radio)
      void api.packet(profile, radio, sequence).then(
        (detail) => {
          if (current) setPacketResult({ key: packetKey, detail });
        },
        (cause: unknown) => {
          if (current) setPacketResult({ key: packetKey, error: describeFailure(cause) });
        },
      );
    return () => {
      current = false;
    };
  }, [api, profile, radio, sequence, packetKey]);
  const reset = () => {
    setTrail([]);
    setSequence(null);
  };
  return (
    <main className="station-monitor">
      <header>
        <h1>monitor</h1>
        <button
          onClick={() => {
            setRefresh((v) => v + 1);
          }}
        >
          refresh
        </button>
      </header>
      <div className="monitor-controls">
        <nav aria-label="monitor views">
          {(['packets', 'paths', 'activity', 'station'] as const).map((tab) => (
            <button
              key={tab}
              aria-pressed={view === tab}
              onClick={() => {
                reset();
                setView(tab);
              }}
            >
              {tab}
            </button>
          ))}
        </nav>
        {(view === 'packets' || view === 'paths') && choices.size > 0 && (
          <label>
            receiver{' '}
            <select
              value={radio}
              onChange={(event) => {
                reset();
                setChosen(event.target.value);
              }}
            >
              {Array.from(choices, ([key, name]) => (
                <option value={key} key={key}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {(view === 'packets' || view === 'paths') && !radio && (
        <p>connect a companion to record received packets.</p>
      )}
      {view === 'packets' && reading?.view === 'packets' && (
        <>
          <h2>received packets</h2>
          <p className="monitor-caption">local receiver log · up to one hour of retained frames</p>
          {reading.data.packets.length === 0 ? (
            <p>no packet captures in this interval.</p>
          ) : (
            <div className="monitor-table">
              <table>
                <thead>
                  <tr>
                    <th>received</th>
                    <th>payload</th>
                    <th>route</th>
                    <th>signal</th>
                    <th>bytes</th>
                  </tr>
                </thead>
                <tbody>
                  {reading.data.packets.map((p) => (
                    <tr key={p.seq} aria-current={p.seq === sequence ? 'true' : undefined}>
                      <td>
                        <button
                          aria-label={'inspect packet ' + String(p.seq)}
                          onClick={() => {
                            setSequence(p.seq);
                          }}
                        >
                          {time.format(p.observed_at)}
                        </button>
                      </td>
                      <td
                        className="monitor-kind"
                        data-payload={p.payload?.toLowerCase() ?? 'unparsed'}
                      >
                        {p.payload?.toLowerCase() ?? 'unparsed'}
                      </td>
                      <td>{p.route?.toLowerCase() ?? 'unknown'}</td>
                      <td className="monitor-signal">{p.rssi_dbm} dBm</td>
                      <td>{p.bytes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="monitor-pages">
            {trail.length > 0 && (
              <button
                onClick={() => {
                  setSequence(null);
                  setTrail(trail.slice(0, -1));
                }}
              >
                newer packets
              </button>
            )}
            {reading.data.next !== null && (
              <button
                onClick={() => {
                  setSequence(null);
                  setTrail([...trail, reading.data.next!]);
                }}
              >
                older packets
              </button>
            )}
          </div>
          {detailError && <p role="alert">{detailError}</p>}
          {detail && (
            <section>
              <h2>packet {detail.seq}</h2>
              <p>
                {detail.rssi_dbm} dbm · snr {detail.snr_db} db · {detail.bytes} bytes
              </p>
              <p>path hashes · {detail.hops.join(' → ') || 'no recorded hops'}</p>
              {detail.issue && <p>{detail.issue}</p>}
              <pre aria-label="received bytes">{detail.raw_hex.match(/.{1,2}/g)?.join(' ')}</pre>
            </section>
          )}
        </>
      )}
      {view === 'paths' && reading?.view === 'paths' && (
        <>
          <h2>observed paths</h2>
          <p className="monitor-caption">
            {reading.data.packets_with_paths} of {reading.data.packets_examined} sampled packets
            carried path hashes. short hashes can identify more than one station.
          </p>
          {reading.data.edges.length === 0 ? (
            <p>no adjacent path hashes observed yet.</p>
          ) : (
            <ol className="monitor-edges">
              {reading.data.edges.map((edge) => (
                <li key={edge.from + '/' + edge.to}>
                  <code>
                    {edge.from} → {edge.to}
                  </code>
                  <meter
                    min={0}
                    max={reading.data.edges[0].observations}
                    value={edge.observations}
                  />
                  <span>{edge.observations} observations</span>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
      {view === 'station' && reading?.view === 'station' && (
        <>
          <h2>station diagnostics</h2>
          <p className="monitor-caption">
            uptime {Math.floor(reading.data.uptime_seconds / 60)} min · database version{' '}
            {reading.data.schema_version}
          </p>
          <dl>
            {Object.entries(reading.data.counts).map(([label, value]) => (
              <div key={label}>
                <dt>{label.replaceAll('_', ' ')}</dt>
                <dd>{value.toLocaleString()}</dd>
              </div>
            ))}
          </dl>
          <StationStop api={api} profile={profile} />
        </>
      )}
      {view === 'activity' && reading?.view === 'activity' && (
        <>
          <h2>activity log</h2>
          <p>recent changes in station commit order</p>
          {!reading.data.events.length ? (
            <p>no changes recorded</p>
          ) : (
            <div className="monitor-table">
              <table>
                <thead>
                  <tr>
                    <th>sequence</th>
                    <th>change</th>
                    <th>receiver</th>
                    <th>record</th>
                  </tr>
                </thead>
                <tbody>
                  {reading.data.events.map((e) => (
                    <tr key={e.seq}>
                      <td>{e.seq}</td>
                      <td className="monitor-kind">{e.kind}</td>
                      <td title={e.radio_id ?? undefined}>
                        {e.radio_id?.slice(0, 12) ?? 'station'}
                      </td>
                      <td>
                        <code>{e.entity_id}</code>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {trail.length > 0 && (
            <button
              onClick={() => {
                setTrail(trail.slice(0, -1));
              }}
            >
              newer changes
            </button>
          )}
          {reading.data.next !== null && (
            <button
              onClick={() => {
                setTrail([...trail, reading.data.next!]);
              }}
            >
              older changes
            </button>
          )}
        </>
      )}
    </main>
  );
}
