import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import type { StationDesktopApi } from '../../shared/stationDesktop';
import type { NodeHistory, NodeSeries } from '../../shared/stationNodes';
import { MS_PER_DAY } from '../../shared/timeConstants';
import { describeFailure } from './describeFailure';
import {
  formatReadingValue,
  nodeReadingLabel,
  type NodeReadingUnits,
  readingQuantity,
} from './nodeReadingsFormat';
import { useClockFormat } from './useClockFormat';

const periods = ['1w', '1m', '3m', 'all'] as const;
type Period = (typeof periods)[number];
function numberedSamples(records: NodeHistory['samples']) {
  const samples: { observed_at: number; value: number | null; id: string }[] = [];
  let occurrence = 0;
  for (const [i, row] of records.entries()) {
    occurrence = i > 0 && records[i - 1].observed_at === row.observed_at ? occurrence + 1 : 0;
    samples.push({ ...row, id: String(row.observed_at) + '/' + String(occurrence) });
  }
  return samples;
}
const date = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
export function readingDate(at: number, clock: Intl.DateTimeFormat) {
  return date.format(at) + ' · ' + clock.format(at);
}
export function historySince(period: Period, until: number) {
  if (period === 'all') return undefined;
  if (period === '1w') return until - 7 * MS_PER_DAY;
  const from = new Date(until);
  const requestedDay = from.getDate();
  from.setDate(1);
  from.setMonth(from.getMonth() - (period === '1m' ? 1 : 3));
  const endOfMonth = new Date(from);
  endOfMonth.setMonth(endOfMonth.getMonth() + 1, 0);
  from.setDate(Math.min(requestedDay, endOfMonth.getDate()));
  return from.getTime();
}
interface HistoryProps {
  api: Pick<StationDesktopApi, 'nodeHistory'>;
  profile: string;
  radio: string;
  peer: string;
  series: NodeSeries;
  units: NodeReadingUnits;
  revision?: string | number;
}
export function NodeReadingHistory(props: HistoryProps) {
  const [period, setPeriod] = useState<Period>('1w');
  return (
    <>
      <div className="node-reading-period" role="group" aria-label="history period">
        {periods.map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={period === p}
            onClick={() => {
              setPeriod(p);
            }}
          >
            {p}
          </button>
        ))}
      </div>
      <HistoryWindow
        key={JSON.stringify([
          props.profile,
          props.radio,
          props.peer,
          props.series.series_id,
          period,
        ])}
        {...props}
        period={period}
      />
    </>
  );
}
function HistoryWindow({
  api,
  profile,
  radio,
  peer,
  series,
  units,
  revision,
  period,
}: HistoryProps & { period: Period }) {
  const seriesId = series.series_id;
  const [window, setWindow] = useState<{ history: NodeHistory; since?: number; until: number }>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    const until = Date.now(),
      since = historySince(period, until);
    void api.nodeHistory(profile, radio, peer, seriesId, since, until).then(
      (history) => {
        if (current) {
          setWindow({ history, since, until });
          setError('');
        }
      },
      (cause: unknown) => {
        if (current) setError(describeFailure(cause));
      },
    );
    return () => {
      current = false;
    };
  }, [api, profile, radio, peer, seriesId, period, revision, retry]);
  return (
    <>
      {error && (
        <p role="alert">
          {error}{' '}
          <button
            type="button"
            onClick={() => {
              setRetry((v) => v + 1);
            }}
          >
            retry history
          </button>
        </p>
      )}
      {window ? (
        <HistoryChart
          history={window.history}
          since={window.since}
          until={window.until}
          units={units}
        />
      ) : (
        !error && <p role="status">loading history…</p>
      )}
    </>
  );
}
function HistoryChart({
  history,
  since,
  until,
  units,
}: {
  history: NodeHistory;
  since?: number;
  until: number;
  units: NodeReadingUnits;
}) {
  const [selectedId, select] = useState<string>();
  const figure = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    // The chart arrives asynchronously, after the inspector's command controls.
    // Align the actual plot once it has dimensions, including a watchlist deep link.
    figure.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  const clock = useClockFormat();
  const gradient = useId();
  const series = history.series;
  const samples = numberedSamples(history.samples);
  const measured = samples.filter((s): s is typeof s & { value: number } => s.value !== null);
  const first = samples[0],
    last = samples.at(-1);
  const latest = series.observed_at;
  const selected = samples.find((s) => s.id === selectedId) ?? last;
  const minimum = measured.reduce((v, s) => Math.min(v, s.value), Infinity);
  const maximum = measured.reduce((v, s) => Math.max(v, s.value), -Infinity);
  const start = since ?? first?.observed_at ?? until;
  const x = (at: number) => (until === start ? 50 : 2 + (96 * (at - start)) / (until - start));
  const y = (value: number) =>
    minimum === maximum ? 50 : 90 - (80 * (value - minimum)) / (maximum - minimum);
  // Isolated and intermittent reports keep their timestamps. Only join adjacent
  // observations when their interval is typical of this series in this window.
  const intervals = samples
    .slice(1)
    .map((s, i) => s.observed_at - samples[i].observed_at)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  const lineGap = Math.min(
    (until - start) / 3,
    3 * (intervals[Math.floor((intervals.length - 1) / 2)] ?? 0),
  );
  const segments: { id: string; x: number; y: number }[][] = [];
  let line: { id: string; x: number; y: number }[] = [];
  for (const [i, sample] of samples.entries()) {
    if (
      sample.value === null ||
      (i > 0 && sample.observed_at - samples[i - 1].observed_at > lineGap)
    )
      line = [];
    if (sample.value !== null) {
      if (!line.length) segments.push(line);
      line.push({ id: sample.id, x: x(sample.observed_at), y: y(sample.value) });
    }
  }
  const values = measured.length ? (minimum === maximum ? [minimum] : [maximum, minimum]) : [];
  const axisLabel = (at: number) =>
    until - start < MS_PER_DAY ? clock.format(at) : date.format(at);
  return (
    <figure className="node-reading-history" ref={figure}>
      <header>
        <div>
          <small>last measured</small>
          <strong>{formatReadingValue(series.value, series, units)}</strong>
          <time dateTime={new Date(latest).toISOString()}>{readingDate(latest, clock)}</time>
        </div>
        {measured.length > 0 && (
          <div>
            <small>range in view</small>
            <b>
              {minimum === maximum
                ? formatReadingValue(minimum, series, units)
                : String(readingQuantity(minimum, series.unit, units).value) +
                  ' – ' +
                  formatReadingValue(maximum, series, units)}
            </b>
          </div>
        )}
      </header>
      {measured.length > 0 ? (
        <div className="node-reading-graph">
          <div className="node-reading-y" aria-hidden="true">
            {values.map((v) => (
              <span key={v}>{readingQuantity(v, series.unit, units).value}</span>
            ))}
          </div>
          <svg
            role="img"
            aria-label={
              nodeReadingLabel(series) +
              ' over time. ' +
              String(measured.length) +
              ' readings. select an observation for its exact value.'
            }
            onPointerDown={(event) => {
              const bounds = event.currentTarget.getBoundingClientRect();
              if (!bounds.width || !first) return;
              const percent = (100 * (event.clientX - bounds.left)) / bounds.width;
              const nearest = samples.reduce(
                (best, s) =>
                  Math.abs(x(s.observed_at) - percent) < Math.abs(x(best.observed_at) - percent)
                    ? s
                    : best,
                first,
              );
              select(nearest.id);
            }}
          >
            <defs>
              <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="var(--accent)" stopOpacity=".19" />
                <stop offset="100%" stopColor="var(--accent)" stopOpacity=".015" />
              </linearGradient>
            </defs>
            {[10, 50, 90].map((level) => (
              <line
                key={level}
                x1="0"
                x2="100%"
                y1={String(level) + '%'}
                y2={String(level) + '%'}
                className="node-reading-grid"
              />
            ))}
            <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
              {segments
                .filter((s) => s.length > 1)
                .map((group) => {
                  const path = group
                    .map((p, i) => (i ? 'L' : 'M') + String(p.x) + ' ' + String(p.y))
                    .join(' ');
                  return (
                    <g key={group[0].id}>
                      <path
                        d={
                          path +
                          ' L' +
                          String(group[group.length - 1].x) +
                          ' 100 L' +
                          String(group[0].x) +
                          ' 100 Z'
                        }
                        fill={'url(#' + gradient + ')'}
                      />
                      <path
                        d={path}
                        fill="none"
                        stroke="var(--accent)"
                        strokeWidth="2"
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                  );
                })}
            </svg>
            {selected && (
              <line
                x1={String(x(selected.observed_at)) + '%'}
                x2={String(x(selected.observed_at)) + '%'}
                y1={0}
                y2="100%"
                className="node-reading-guide"
              />
            )}
            {measured.map((s) => (
              <circle
                key={s.id}
                cx={String(x(s.observed_at)) + '%'}
                cy={String(y(s.value)) + '%'}
                r={s === selected ? 4 : 2.5}
                className={s === selected ? 'node-reading-point active' : 'node-reading-point'}
              >
                <title>
                  {readingDate(s.observed_at, clock) +
                    ' · ' +
                    formatReadingValue(s.value, series, units)}
                </title>
              </circle>
            ))}
          </svg>
          <div className="node-reading-x" aria-hidden="true">
            <span>{axisLabel(start)}</span>
            <span>{axisLabel(until)}</span>
          </div>
        </div>
      ) : (
        <p className="node-reading-no-samples">
          {samples.length
            ? 'reports in this period contain no value for this reading'
            : 'no recorded observations in this period'}
        </p>
      )}
      {selected && (
        <div className="node-reading-sample">
          <label>
            inspect observation{' '}
            <select
              value={selected.id}
              onChange={(event) => {
                select(event.target.value);
              }}
            >
              {samples.toReversed().map((s) => (
                <option key={s.id} value={s.id}>
                  {readingDate(s.observed_at, clock)} ·{' '}
                  {s.value === null ? 'unreported' : formatReadingValue(s.value, series, units)}
                </option>
              ))}
            </select>
          </label>
          <output>
            {selected.value === null
              ? 'unreported'
              : formatReadingValue(selected.value, series, units)}
          </output>
        </div>
      )}
      <figcaption>
        {String(measured.length)} {measured.length === 1 ? 'reading' : 'readings'}
        {history.truncated ? ' · showing the latest retained page' : ''}
      </figcaption>
    </figure>
  );
}
