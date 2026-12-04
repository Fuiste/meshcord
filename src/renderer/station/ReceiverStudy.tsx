import './receiver.css';

import { useEffect, useRef, useState } from 'react';

import type { StationDesktopApi, StationDesktopSnapshot } from '../../shared/stationDesktop';
import type { ReceiverStudy as Study, WindowSpan } from '../../shared/stationInstruments';
import { clockTime, ReceiverPlot } from './ReceiverPlot';
import { describeFailure } from './StationWorkspace';

const quantity = (value: number | null, digits = 1) =>
  value === null
    ? 'unavailable'
    : value.toLocaleString(undefined, { maximumFractionDigits: digits });
const metrics = [
  ['packet_rssi', 'packet strength'],
  ['noise_floor', 'noise floor'],
  ['packet_snr', 'packet snr'],
] as const;
export function ReceiverStudy({
  api,
  profile,
  snapshot,
}: {
  api: StationDesktopApi;
  profile: string;
  snapshot: StationDesktopSnapshot;
}) {
  const candidates = new Map<string, string>();
  for (const c of snapshot.conversations) candidates.set(c.radio_id, c.radio_id.slice(0, 12));
  for (const d of snapshot.devices) if (d.radio_id) candidates.set(d.radio_id, deviceName(d));
  for (const r of snapshot.radios) candidates.set(r.radio_id, r.name);
  const [selectedRadio, setRadio] = useState('');
  const radio = candidates.has(selectedRadio) ? selectedRadio : [...candidates.keys()][0];
  const [span, setSpan] = useState<WindowSpan>('15m');
  const [before, setBefore] = useState<string | undefined>();
  const [paused, setPaused] = useState(false);
  const [result, setResult] = useState<Study | null>(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const retained = useRef('');
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cursor: string | undefined;
    let previousRead = 0;
    const key = JSON.stringify([profile, radio, span, before, refresh]);
    if (paused && retained.current === key) return;
    const read = async () => {
      if (!radio || !active) return;
      try {
        const changed =
          !cursor ||
          (!document.hidden &&
            (Date.now() - previousRead >= 15000 ||
              (await api.receiverChanged(profile, radio, cursor))));
        if (changed && active) {
          const next = await api.study(profile, radio, span, before);
          if (!active) return;
          retained.current = key;
          cursor = next.status.cursor;
          previousRead = Date.now();
          setResult(next);
          setSelected(next.history.items.length ? next.history.items.length - 1 : 0);
        }
        if (active) setError('');
      } catch (cause) {
        // catch-no-log-ok the receiver view displays the stale state and cause
        if (active) setError(describeFailure(cause));
      }
      if (active && !before && !paused)
        timer = setTimeout(() => {
          void read();
        }, 5000);
    };
    void read();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api, profile, radio, span, before, paused, refresh]);
  const study =
    result?.status.radio_id === radio && result?.history.window === span ? result : null;
  const coverage = study?.history.coverage;
  const reset = () => {
    setBefore(undefined);
    setResult(null);
    setPaused(false);
  };
  return (
    <main className="receiver-study">
      <header className="receiver-head">
        <div>
          <p>receiver instruments</p>
          <h1>channel activity</h1>
        </div>
        <div className="receiver-controls">
          <label>
            receiver
            <select
              value={radio ?? ''}
              onChange={(e) => {
                setRadio(e.target.value);
                reset();
              }}
            >
              {!candidates.size && <option value="">no receiver</option>}
              {[...candidates].map(([key, name]) => (
                <option key={key} value={key}>
                  {name} · {key.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
          <label>
            window
            <select
              value={span}
              onChange={(e) => {
                setSpan(e.target.value as WindowSpan);
                reset();
              }}
            >
              <option value="15m">15 minutes</option>
              <option value="1h">1 hour</option>
              <option value="24h">24 hours</option>
            </select>
          </label>
        </div>
      </header>
      {!radio && <p>connect a companion to collect receiver observations.</p>}
      {error && (
        <p role="alert" className="station-error">
          {error}
          {study ? ' · showing retained readings' : ''}
        </p>
      )}
      {radio && !study && !error && <p role="status">reading receiver history…</p>}
      {study && coverage && (
        <>
          <div className="receiver-tuning">
            <strong>
              {study.status.frequency_hz === null
                ? 'frequency unavailable'
                : quantity(study.status.frequency_hz / 1e6, 4) + ' MHz'}
            </strong>
            <span>
              {study.status.bandwidth_hz === null
                ? 'bandwidth unavailable'
                : quantity(study.status.bandwidth_hz / 1000) + ' kHz bandwidth'}
            </span>
            <span>{study.status.connected ? 'receiver connected' : 'receiver disconnected'}</span>
          </div>
          <div className="receiver-metrics">
            {metrics.map(([key, label]) => {
              const metric = study.status.measurements[key];
              return (
                <div key={key}>
                  <h2>{label}</h2>
                  <strong>
                    {quantity(metric?.value ?? null)}{' '}
                    {metric?.value != null && <small>{metric.unit}</small>}
                  </strong>
                  <p>
                    {metric?.state ?? 'unobserved'}
                    {metric?.observed_at != null ? ' · ' + clockTime(metric.observed_at) : ''}
                  </p>
                </div>
              );
            })}
          </div>
          <section className="receiver-figure">
            <div className="receiver-figure-head">
              <div>
                <h2>
                  {study.history.resolution === 'one_minute'
                    ? 'minute floor history'
                    : 'receiver history'}
                </h2>
                <p>
                  {study.history.resolution === 'one_minute'
                    ? 'floor range per retained minute'
                    : '● packet strength · ■ local floor'}{' '}
                  · dBm · dashed markers show gaps
                </p>
              </div>
              <button
                onClick={() => {
                  setPaused((p) => !p);
                  if (paused) setBefore(undefined);
                }}
              >
                {paused ? 'resume live' : 'pause live'}
              </button>
            </div>
            <ReceiverPlot
              items={study.history.items}
              selected={selected}
              choose={(index) => {
                setSelected(index);
                setPaused(true);
              }}
            />
            <div className="receiver-controls">
              {study.history.next && (
                <button
                  onClick={() => {
                    setBefore(study.history.next ?? undefined);
                    setPaused(true);
                  }}
                >
                  older observations
                </button>
              )}
              {(before || paused) && (
                <button
                  onClick={() => {
                    setBefore(undefined);
                    setPaused(false);
                    setRefresh((n) => n + 1);
                  }}
                >
                  latest observations
                </button>
              )}
            </div>
          </section>
          <div className="receiver-support">
            <section>
              <h2>packet strength distribution</h2>
              <p>
                {study.histogram.sample_count} captured packets · {study.histogram.gap_count} gap
                markers · {span}
              </p>
              <table className="receiver-histogram">
                <thead>
                  <tr>
                    <th>rssi (dBm)</th>
                    <th>packets</th>
                  </tr>
                </thead>
                <tbody>
                  {study.histogram.bins.map((bin, i) => (
                    <tr key={i}>
                      <td>
                        {bin.lower_inclusive === null
                          ? 'below ' + String(bin.upper_exclusive)
                          : bin.upper_exclusive === null
                            ? '≥ ' + String(bin.lower_inclusive)
                            : String(bin.lower_inclusive) + ' to < ' + String(bin.upper_exclusive)}
                      </td>
                      <td>
                        <span>{bin.count}</span>
                        <meter
                          aria-label="packets in band"
                          min={0}
                          max={Math.max(1, ...study.histogram.bins.map((b) => b.count))}
                          value={bin.count}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section>
              <h2>observed coverage</h2>
              <p>
                for the displayed page · {coverage.packet_events} packets · {coverage.stats_samples}{' '}
                stats · {coverage.gap_markers} gaps
              </p>
              <dl>
                {[
                  [
                    'receive rate',
                    coverage.rx_packets_per_minute,
                    'packets/min',
                    coverage.rx_packets_coverage_ms,
                  ],
                  ['rx airtime', coverage.rx_airtime_percent, '%', coverage.rx_airtime_coverage_ms],
                  ['tx airtime', coverage.tx_airtime_percent, '%', coverage.tx_airtime_coverage_ms],
                ].map(([name, value, units, ms]) => (
                  <div key={String(name)}>
                    <dt>{name}</dt>
                    <dd>
                      {quantity(value as number | null)}
                      {value === null ? '' : ' ' + String(units)} · {quantity(Number(ms) / 1000)} s
                      covered
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          </div>
        </>
      )}
    </main>
  );
}
import { deviceName } from './radioChoices';
