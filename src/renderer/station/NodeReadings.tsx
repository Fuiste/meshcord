import './nodeReadings.css';

import { useEffect, useRef, useState } from 'react';

import type { StationDesktopApi } from '../../shared/stationDesktop';
import type { NodeDesktopApi, NodeObservations, NodeSeries } from '../../shared/stationNodes';
import { describeFailure } from './describeFailure';
import {
  formatNodeReading,
  nodeReadingLabel,
  nodeReadingSource,
  useNodeReadingUnits,
} from './nodeReadingsFormat';
import { NodeReadingHistory, readingDate } from './nodeReadingsHistory';
import { useClockFormat } from './useClockFormat';

interface Props {
  api: Pick<NodeDesktopApi, 'nodeObservations' | 'nodeHistory'> &
    Pick<StationDesktopApi, 'command'>;
  profile: string;
  radio: string;
  peer: string;
  revision?: string | number;
  initialSeries?: string;
  onPinsChange?: () => void;
}
const firstStatusMetrics = [
  'batt_milli_volts',
  'total_up_time_secs',
  'last_rssi',
  'last_snr',
  'noise_floor',
  'curr_tx_queue_len',
];
function statusOrder(series: NodeSeries) {
  const index = firstStatusMetrics.indexOf(series.metric);
  return index < 0 ? firstStatusMetrics.length : index;
}
export function NodeReadings(props: Props) {
  return (
    <ReadingsPanel
      key={JSON.stringify([props.profile, props.radio, props.peer, props.initialSeries])}
      {...props}
    />
  );
}
function ReadingsPanel({
  api,
  profile,
  radio,
  peer,
  revision,
  initialSeries,
  onPinsChange,
}: Props) {
  const [data, setData] = useState<NodeObservations>();
  const [expanded, setExpanded] = useState(initialSeries);
  const [failure, setFailure] = useState('');
  const [pinError, setPinError] = useState('');
  const [pending, setPending] = useState('');
  const locked = useRef(false);
  const mounted = useRef(false);
  const [refresh, setRefresh] = useState(0);
  const [units, setUnits] = useNodeReadingUnits(profile);
  const clock = useClockFormat();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    let current = true;
    void api.nodeObservations(profile, radio, peer).then(
      (result) => {
        if (current) {
          setData(result);
          setFailure('');
        }
      },
      (cause: unknown) => {
        if (current) setFailure(describeFailure(cause));
      },
    );
    return () => {
      current = false;
    };
  }, [api, profile, radio, peer, revision, refresh]);
  async function pin(series: NodeSeries) {
    if (locked.current) return;
    locked.current = true;
    setPending(series.series_id);
    setPinError('');
    try {
      await api.command(profile, {
        kind: 'node.pin',
        command_id: crypto.randomUUID(),
        radio_id: radio,
        peer_key: peer,
        series_id: series.series_id,
        pinned: !series.pinned,
      });
      onPinsChange?.();
      if (mounted.current) {
        setData(
          (previous) =>
            previous && {
              ...previous,
              series: previous.series.map((item) =>
                item.series_id === series.series_id ? { ...item, pinned: !series.pinned } : item,
              ),
            },
        );
        setRefresh((n) => n + 1);
      }
    } catch (cause) {
      // catch-no-log-ok Surface the station's command rejection in the inspector.
      if (mounted.current) setPinError(describeFailure(cause));
    } finally {
      locked.current = false;
      if (mounted.current) setPending('');
    }
  }
  function pinButton(series: NodeSeries) {
    const label = nodeReadingLabel(series) + ' · ' + nodeReadingSource(series);
    return (
      <button
        className="node-reading-pin"
        type="button"
        aria-pressed={series.pinned}
        aria-label={'pin ' + label + ' to watchlist'}
        title={series.pinned ? 'unpin from watchlist' : 'pin to watchlist'}
        disabled={!!pending}
        onClick={() => void pin(series)}
      >
        <svg
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill={series.pinned ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinejoin="round"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="m15 3 6 6-3 1-4 5-1 3-7-7 3-1 5-4zM8.8 15.2 3 21" />
        </svg>
      </button>
    );
  }
  const selected = data?.series.find((s) => s.series_id === expanded);
  const viewingHistory = Boolean(selected);
  const panel = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const wasViewingHistory = useRef(false);
  useEffect(() => {
    if (viewingHistory || wasViewingHistory.current)
      heading.current?.focus({ preventScroll: true });
    if (viewingHistory) panel.current?.scrollIntoView?.({ block: 'start' });
    wasViewingHistory.current = viewingHistory;
  }, [viewingHistory]);
  const groups = new Map<string, NodeSeries[]>();
  for (const s of data?.series ?? []) {
    const group = nodeReadingSource(s);
    const existing = groups.get(group);
    if (existing) existing.push(s);
    else groups.set(group, [s]);
  }
  const status = groups.get('status');
  if (status) {
    groups.delete('status');
    groups.set(
      'status',
      status.sort((a, b) => statusOrder(a) - statusOrder(b)),
    );
  }
  const showUnits = data?.series.some((s) => ['°C', 'hPa', 'm'].includes(s.unit));
  return (
    <section ref={panel} className="node-readings" aria-label="node readings">
      <div className="node-readings-head">
        <h3 ref={heading} tabIndex={-1}>
          {selected ? 'reading history' : 'readings'}
        </h3>
        {selected && (
          <button
            type="button"
            onClick={() => {
              setExpanded(undefined);
            }}
          >
            back to readings
          </button>
        )}
        {showUnits && (
          <label className="node-reading-units">
            units{' '}
            <select
              aria-label="reading units"
              value={units}
              onChange={(event) => {
                setUnits(event.target.value === 'imperial' ? 'imperial' : 'reported');
              }}
            >
              <option value="reported">metric</option>
              <option value="imperial">imperial</option>
            </select>
          </label>
        )}
      </div>
      {failure && (
        <p role="alert">
          {failure}{' '}
          <button
            type="button"
            onClick={() => {
              setRefresh((v) => v + 1);
            }}
          >
            retry readings
          </button>
        </p>
      )}
      {pinError && <p role="alert">{pinError}</p>}
      {!data && !failure && <p role="status">loading readings…</p>}
      {data?.telemetry_truncated && (
        <p className="node-reading-note">
          the last telemetry reply was partial. each reading shows its own receipt time.
        </p>
      )}
      {data && !data.series.length && (
        <p className="node-reading-note">no recorded readings for this node on this radio.</p>
      )}
      {data && selected ? (
        <>
          <div className="node-reading-picker">
            <label>
              reading{' '}
              <select
                value={selected.series_id}
                onChange={(event) => {
                  setExpanded(event.target.value);
                }}
              >
                {Array.from(groups, ([group, items]) => (
                  <optgroup key={group} label={group}>
                    {items.map((s) => (
                      <option key={s.series_id} value={s.series_id}>
                        {nodeReadingLabel(s)} · {nodeReadingSource(s)}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            {pinButton(selected)}
          </div>
          <NodeReadingHistory
            api={api}
            profile={profile}
            radio={radio}
            peer={peer}
            series={selected}
            units={units}
            revision={revision}
          />
        </>
      ) : (
        data && (
          <div className="node-reading-banks">
            {Array.from(groups, ([group, items]) => (
              <div className="node-reading-bank" key={group} data-source={items[0].source}>
                <h4>{group}</h4>
                {items.map((s) => {
                  const latest = s.source === 'status' ? data.status_at : data.telemetry_at;
                  const earlier = latest !== null && s.observed_at < latest;
                  return (
                    <div key={s.series_id} className="node-reading-row">
                      <button
                        type="button"
                        className="node-reading-open"
                        aria-label={'history for ' + nodeReadingLabel(s) + ' · ' + group}
                        onClick={() => {
                          setExpanded(s.series_id);
                        }}
                      >
                        <span>
                          {nodeReadingLabel(s)}
                          <small>
                            <time dateTime={new Date(s.observed_at).toISOString()}>
                              {readingDate(s.observed_at, clock)}
                            </time>
                            {earlier ? ' · earlier report' : ''}
                          </small>
                        </span>
                        <strong>{formatNodeReading(s, units)}</strong>
                      </button>
                      {pinButton(s)}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )
      )}
    </section>
  );
}
