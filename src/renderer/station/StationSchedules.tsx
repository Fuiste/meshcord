import './broadcasts.css';

import { useEffect, useRef, useState } from 'react';

import type { StationDesktopSnapshot } from '../../shared/stationDesktop';
import type {
  ScheduleDesktopApi,
  ScheduleHistory,
  ScheduleList,
} from '../../shared/stationSchedules';
import { BroadcastEditor } from './BroadcastEditor';
import { radioChoices } from './radioChoices';
import { describeFailure, type RunCommand } from './StationWorkspace';

export function StationSchedules({
  api,
  profile,
  snapshot,
  run,
  disabled,
}: {
  api: ScheduleDesktopApi;
  profile: string;
  snapshot: StationDesktopSnapshot;
  run: RunCommand;
  disabled: boolean;
}) {
  const [list, setList] = useState<ScheduleList | null>(null);
  const [history, setHistory] = useState<typeof ScheduleHistory.Type | null>(null);
  const [slot, setSlot] = useState(1);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const reset = useRef(false);
  useEffect(() => {
    let current = true;
    void Promise.all([api.schedules(profile), api.scheduleHistory(profile, slot)]).then(
      ([slots, runs]) => {
        if (!current) return;
        setList(slots);
        setHistory(runs);
        setError('');
        if (reset.current) {
          reset.current = false;
          setVersion((v) => v + 1);
        }
      },
      (cause: unknown) => {
        if (current) setError(describeFailure(cause));
      },
    );
    return () => {
      current = false;
    };
  }, [api, profile, slot, snapshot.cursor, refresh]);
  const row = list?.slots.find((s) => s.slot === slot);
  const fmt = (time: number) =>
    new Date(time).toLocaleString(undefined, { timeZone: list?.timezone });
  return (
    <main className="station-broadcasts">
      <header>
        <div>
          <h1>broadcasts</h1>
          <p>{list?.timezone ?? 'station local time'} · missed broadcasts are skipped</p>
        </div>
        {list && (
          <label>
            <input
              type="checkbox"
              checked={list.enabled}
              disabled={disabled}
              onChange={(e) => {
                void run({
                  kind: 'schedule.master',
                  expect: list.revision,
                  enabled: e.target.checked,
                }).then(() => {
                  setRefresh((v) => v + 1);
                });
              }}
            />{' '}
            run scheduled broadcasts
          </label>
        )}
      </header>
      {error && <p role="alert">{error}</p>}
      <div className="broadcast-layout">
        <nav aria-label="broadcast slots">
          {list?.slots.map((s) => (
            <button
              key={s.slot}
              type="button"
              aria-current={s.slot === slot ? 'page' : undefined}
              onClick={() => {
                setSlot(s.slot);
                setHistory(null);
              }}
            >
              <b>b{s.slot}</b> {s.definition?.label ?? 'empty slot'}
            </button>
          ))}
        </nav>
        {row && (
          <section>
            <BroadcastEditor
              key={[slot, version].join(':')}
              api={api}
              profile={profile}
              slot={row}
              radios={radioChoices(snapshot)}
              run={run}
              disabled={disabled}
              refresh={() => {
                reset.current = true;
                setRefresh((v) => v + 1);
              }}
            />
            <section aria-label="broadcast run history">
              <h2>run history</h2>
              <p>
                {row.next_due ? 'next scheduled run · ' + fmt(row.next_due) : 'no scheduled run'}
              </p>
              {history?.runs.length === 0 && <p>no runs recorded</p>}
              {history?.runs.map((r) => (
                <details key={r.id}>
                  <summary>
                    {fmt(r.started)} · {r.source} · {r.state}
                  </summary>
                  {r.targets.map((t) => (
                    <p key={t.ordinal}>
                      <code>
                        {t.radio.slice(0, 10)} / {t.key.slice(0, 12)}
                      </code>{' '}
                      · {t.kind} · {t.state}
                      {t.delivery ? ' · ' + t.delivery : ''}
                      {t.detail ? ' · ' + t.detail : ''}
                    </p>
                  ))}
                </details>
              ))}
            </section>
          </section>
        )}
      </div>
    </main>
  );
}
