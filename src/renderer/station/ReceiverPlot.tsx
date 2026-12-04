import type { ReceiverObservation } from '../../shared/stationInstruments';

export const observedTime = (item: ReceiverObservation) =>
  item.kind === 'minute' ? item.minute_start : item.observed_at;
export const clockTime = (value: number) =>
  new Date(value).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
const unit = (value: number | null | undefined, suffix: string) =>
  value == null ? 'unavailable' : String(value) + ' ' + suffix;
export function receiverValues(item: ReceiverObservation) {
  switch (item.kind) {
    case 'packet':
      return [
        unit(item.rssi_dbm, 'dBm'),
        unit(item.snr_db, 'dB'),
        unit(item.above_floor_db, 'dB') + ' above floor',
      ];
    case 'stats':
      return [unit(item.stats.noise_floor_dbm, 'dBm'), '—', 'local noise floor'];
    case 'gap':
      return ['—', '—', item.reason.replaceAll('_', ' ')];
    case 'minute':
      return [
        unit(item.floor_last_dbm, 'dBm'),
        '—',
        String(item.packet_events) +
          ' packets · ' +
          String(item.floor_samples) +
          ' floor samples · ' +
          String(item.gaps) +
          ' gaps',
      ];
  }
}
const keyOf = (item: ReceiverObservation) =>
  item.session_id + ':' + String(item.kind === 'minute' ? item.minute_start : item.seq);
export function ReceiverPlot({
  items,
  selected,
  choose,
}: {
  items: readonly ReceiverObservation[];
  selected: number;
  choose: (index: number) => void;
}) {
  const ordered = [...items].reverse();
  const first = ordered[0],
    last = ordered.at(-1);
  if (!first || !last) return <p className="station-caption">no observations in this window</p>;
  const plotValue = (item: ReceiverObservation) =>
    item.kind === 'packet'
      ? item.rssi_dbm
      : item.kind === 'stats'
        ? item.stats.noise_floor_dbm
        : item.kind === 'minute'
          ? item.floor_last_dbm
          : null;
  const values = ordered
    .flatMap((item) =>
      item.kind === 'minute' ? [item.floor_min_dbm, item.floor_max_dbm] : [plotValue(item)],
    )
    .filter((v): v is number => v != null);
  const minimum = values.length ? Math.floor(Math.min(...values) / 10) * 10 - 5 : -135;
  const maximum = values.length ? Math.ceil(Math.max(...values) / 10) * 10 + 5 : -65;
  const start = observedTime(first),
    end = observedTime(last);
  const x = (item: ReceiverObservation) =>
    44 + (end === start ? 0.5 : (observedTime(item) - start) / (end - start)) * 644;
  const y = (value: number) => 16 + ((maximum - value) / (maximum - minimum)) * 150;
  const cursor = ordered[Math.min(selected, ordered.length - 1)] ?? last;
  const nearest = (pos: number) => {
    let best = 0;
    for (let i = 1; i < ordered.length; i++) {
      if (Math.abs(x(ordered[i]) - pos) < Math.abs(x(ordered[best]) - pos)) best = i;
    }
    return best;
  };
  return (
    <>
      <div className="receiver-chart-inspector">
        <div className="receiver-chart">
          <svg
            className="receiver-plot"
            viewBox="0 0 710 200"
            preserveAspectRatio="none"
            role="img"
            aria-label="packet strength and local noise floor in dBm over time; exact readings in the observations table"
            onPointerDown={(event) => {
              const bounds = event.currentTarget.getBoundingClientRect();
              choose(nearest(((event.clientX - bounds.left) / bounds.width) * 710));
            }}
          >
            {[minimum, (maximum + minimum) / 2, maximum].map((v) => (
              <g key={v}>
                <line className="receiver-grid" x1={42} x2={690} y1={y(v)} y2={y(v)} />
                <text x={35} y={y(v) + 4} textAnchor="end">
                  {Math.round(v)}
                </text>
              </g>
            ))}
            {ordered.map((item) => {
              const at = x(item),
                value = plotValue(item);
              if (item.kind === 'gap')
                return (
                  <line
                    key={keyOf(item)}
                    className="receiver-gap"
                    x1={at}
                    x2={at}
                    y1={15}
                    y2={166}
                  />
                );
              if (value == null) return null;
              if (
                item.kind === 'minute' &&
                item.floor_min_dbm !== null &&
                item.floor_max_dbm !== null
              )
                return (
                  <g key={keyOf(item)}>
                    <line
                      className="receiver-floor-range"
                      x1={at}
                      x2={at}
                      y1={y(item.floor_min_dbm)}
                      y2={y(item.floor_max_dbm)}
                    />
                    <circle className="receiver-floor" cx={at} cy={y(value)} r={3} />
                  </g>
                );
              return item.kind === 'packet' ? (
                <rect
                  key={keyOf(item)}
                  className="receiver-packet"
                  x={at - 3}
                  y={y(value) - 3}
                  width={6}
                  height={6}
                  transform={'rotate(45 ' + String(at) + ' ' + String(y(value)) + ')'}
                />
              ) : (
                <rect
                  key={keyOf(item)}
                  className="receiver-floor"
                  x={at - 3}
                  y={y(value) - 3}
                  width={6}
                  height={6}
                />
              );
            })}
            <line className="receiver-crosshair" x1={x(cursor)} x2={x(cursor)} y1={9} y2={171} />
            <text x="44" y="190">
              {clockTime(start)}
            </text>
            <text x="688" y="190" textAnchor="end">
              {clockTime(end)}
            </text>
          </svg>
          <label className="receiver-selection">
            selected observation
            <input
              type="range"
              min="0"
              max={Math.max(0, ordered.length - 1)}
              value={Math.max(0, ordered.indexOf(cursor))}
              aria-valuetext={clockTime(observedTime(cursor)) + ' ' + cursor.kind}
              onChange={(e) => {
                choose(Number(e.target.value));
              }}
            />
          </label>
        </div>
        <output className="receiver-detail">
          <strong>selected {cursor.kind}</strong>
          <b>{receiverValues(cursor)[0]}</b>
          <span>
            observed <time>{clockTime(observedTime(cursor))}</time>
          </span>
          <span>{receiverValues(cursor).slice(1).join(' · ')}</span>
          <small>
            {cursor.kind === 'minute' ? 'station minute aggregate' : cursor.source} · session{' '}
            {cursor.session_id.slice(0, 12)}
          </small>
        </output>
      </div>
      <details className="receiver-table">
        <summary>observations table ({ordered.length})</summary>
        <div>
          <table>
            <caption>retained observations on this page</caption>
            <thead>
              <tr>
                <th>time</th>
                <th>source</th>
                <th>level</th>
                <th>snr</th>
                <th>evidence</th>
              </tr>
            </thead>
            <tbody>
              {ordered.map((item, index) => {
                const [level, snr, evidence] = receiverValues(item);
                return (
                  <tr key={keyOf(item)} aria-current={index === selected ? 'true' : undefined}>
                    <td>
                      <button
                        onClick={() => {
                          choose(index);
                        }}
                      >
                        {clockTime(observedTime(item))}
                      </button>
                    </td>
                    <td>{item.kind === 'minute' ? 'minute aggregate' : item.source}</td>
                    <td>{level}</td>
                    <td>{snr}</td>
                    <td>{evidence}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
