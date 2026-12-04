import { useEffect, useState } from 'react';

import type {
  BroadcastDefinition,
  BroadcastTarget,
  ScheduleDesktopApi,
  ScheduleList,
  ScheduleTargets,
} from '../../shared/stationSchedules';
import { describeFailure, type RunCommand } from './StationWorkspace';

type Slot = ScheduleList['slots'][number];
const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const intervals: Record<BroadcastDefinition['rule']['interval'], string> = {
  hourly: 'hourly',
  every4h: 'every 4 hours',
  every8h: 'every 8 hours',
  every12h: 'every 12 hours',
  daily: 'daily',
  weekly: 'weekly',
  biweekly: 'every other week',
  monthly: 'monthly',
};
const initial: BroadcastDefinition = {
  label: '',
  text: '',
  enabled: false,
  rule: { interval: 'daily', timeOfDayMin: 540 },
  targets: [],
};
const identity = (t: Pick<BroadcastTarget, 'radio_id' | 'kind' | 'key'>) =>
  [t.radio_id, t.kind, t.key].join(':');

function TargetPicker({
  api,
  profile,
  radios,
  targets,
  onChange,
}: {
  api: ScheduleDesktopApi;
  profile: string;
  radios: Map<string, string>;
  targets: BroadcastDefinition['targets'];
  onChange: (targets: BroadcastDefinition['targets']) => void;
}) {
  const [radio, setRadio] = useState(radios.keys().next().value ?? '');
  const [cursor, setCursor] = useState('');
  const [response, setResponse] = useState<{
    key: string;
    page?: typeof ScheduleTargets.Type;
    error?: string;
  }>();
  const scope = [profile, radio, cursor].join(':');
  const listing = response?.key === scope ? response.page : undefined;
  const error = response?.key === scope ? response.error : undefined;
  useEffect(() => {
    let current = true;
    if (radio)
      void api.scheduleTargets(profile, radio, cursor || undefined).then(
        (page) => {
          if (current) setResponse({ key: scope, page });
        },
        (cause: unknown) => {
          if (current) setResponse({ key: scope, error: describeFailure(cause) });
        },
      );
    return () => {
      current = false;
    };
  }, [api, profile, radio, cursor, scope]);
  return (
    <fieldset>
      <legend>targets · {targets.length}/8</legend>
      {targets.map((t) => (
        <div className="broadcast-target" key={identity(t)}>
          <label>
            <input
              type="checkbox"
              checked={t.enabled}
              onChange={(e) => {
                onChange(
                  targets.map((x) =>
                    identity(x) === identity(t) ? { ...x, enabled: e.target.checked } : x,
                  ),
                );
              }}
            />{' '}
            {radios.get(t.radio_id) ?? t.radio_id.slice(0, 12)} ·{' '}
            {(radio === t.radio_id &&
              listing?.targets.find((x) => x.key === t.key && x.kind === t.kind)?.name) ||
              t.kind}{' '}
            <code title={t.key}>{t.key.slice(0, 12)}</code>
          </label>
          <button
            type="button"
            aria-label={'remove ' + t.key}
            onClick={() => {
              onChange(targets.filter((x) => identity(x) !== identity(t)));
            }}
          >
            remove
          </button>
        </div>
      ))}
      <label>
        target radio
        <select
          aria-label="target radio"
          value={radio}
          onChange={(e) => {
            setRadio(e.target.value);
            setCursor('');
          }}
        >
          {!radios.size && <option value="">no radios in this profile</option>}
          {Array.from(radios, ([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label>
        add a target
        <select
          aria-label="add a broadcast target"
          value=""
          disabled={!listing || targets.length >= 8}
          onChange={(e) => {
            const item = listing?.targets.find((t) => t.kind + ':' + t.key === e.target.value);
            if (item)
              onChange([
                ...targets,
                { radio_id: radio, kind: item.kind, key: item.key, enabled: true },
              ]);
          }}
        >
          <option value="">choose channel or room</option>
          {listing?.targets.map((t) => (
            <option
              key={t.kind + t.key}
              value={t.kind + ':' + t.key}
              disabled={targets.some(
                (other) => identity(other) === identity({ ...t, radio_id: radio }),
              )}
            >
              {t.name} · {t.kind} · {t.key.slice(0, 10)}
            </option>
          ))}
        </select>
      </label>
      {cursor && (
        <button
          type="button"
          onClick={() => {
            setCursor('');
          }}
        >
          first targets
        </button>
      )}
      {listing?.next && (
        <button
          type="button"
          onClick={() => {
            setCursor(listing.next!);
          }}
        >
          next targets
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}

export function BroadcastEditor({
  api,
  profile,
  slot,
  radios,
  run,
  disabled,
  refresh,
}: {
  api: ScheduleDesktopApi;
  profile: string;
  slot: Slot;
  radios: Map<string, string>;
  run: RunCommand;
  disabled: boolean;
  refresh: () => void;
}) {
  const [draft, setDraft] = useState<BroadcastDefinition>(slot.definition ?? initial);
  const [expect] = useState(slot.revision);
  const dirty = JSON.stringify(draft) !== JSON.stringify(slot.definition ?? initial);
  const stale = expect !== slot.revision;
  const { rule } = draft;
  const time = [Math.floor(rule.timeOfDayMin / 60), rule.timeOfDayMin % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
  const patch = (change: Partial<BroadcastDefinition>) => {
    setDraft((d) => ({ ...d, ...change }));
  };
  const patchRule = (change: Partial<typeof rule>) => {
    setDraft((d) => ({ ...d, rule: { ...d.rule, ...change } }));
  };
  return (
    <form
      className="broadcast-editor"
      onSubmit={(e) => {
        e.preventDefault();
        void run({ kind: 'schedule.save', expect, slot: slot.slot, definition: draft }).then(
          (ok) => {
            if (ok) refresh();
          },
        );
      }}
    >
      <h2>broadcast {slot.slot}</h2>
      {stale && (
        <p role="status">
          another client edited this slot.{' '}
          <button type="button" onClick={refresh}>
            reload saved slot
          </button>
        </p>
      )}
      <label>
        name
        <input
          required
          maxLength={48}
          value={draft.label}
          onChange={(e) => {
            patch({ label: e.target.value });
          }}
        />
      </label>
      <label>
        broadcast text
        <textarea
          required
          value={draft.text}
          maxLength={160}
          onChange={(e) => {
            patch({ text: e.target.value });
          }}
        />
      </label>
      <small>
        {new TextEncoder().encode(draft.text).length} message bytes · channel packets include your
        callsign
      </small>
      <div className="broadcast-rule">
        <label>
          repeat
          <select
            aria-label="repeat interval"
            value={rule.interval}
            onChange={(e) => {
              const interval = e.target.value as typeof rule.interval;
              patch({
                rule: {
                  interval,
                  timeOfDayMin: rule.timeOfDayMin,
                  ...(interval === 'weekly' || interval === 'biweekly'
                    ? { weekday: rule.weekday ?? 1 }
                    : {}),
                  ...(interval === 'monthly' ? { dayOfMonth: rule.dayOfMonth ?? 1 } : {}),
                  ...(interval === 'biweekly' ? { anchorYmd: rule.anchorYmd ?? '' } : {}),
                },
              });
            }}
          >
            {Object.entries(intervals).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          local time
          <input
            aria-label="local time"
            required
            type="time"
            value={time}
            onChange={(e) => {
              if (e.target.value) {
                const [h, m] = e.target.value.split(':').map(Number);
                patchRule({ timeOfDayMin: h * 60 + m });
              }
            }}
          />
        </label>
        {(rule.interval === 'weekly' || rule.interval === 'biweekly') && (
          <label>
            weekday
            <select
              aria-label="weekday"
              value={rule.weekday ?? 1}
              onChange={(e) => {
                patchRule({ weekday: Number(e.target.value) });
              }}
            >
              {weekdays.map((w, i) => (
                <option key={w} value={i}>
                  {w}
                </option>
              ))}
            </select>
          </label>
        )}
        {rule.interval === 'biweekly' && (
          <label>
            reference week
            <input
              aria-label="reference week"
              required
              type="date"
              value={rule.anchorYmd ?? ''}
              onChange={(e) => {
                patchRule({ anchorYmd: e.target.value });
              }}
            />
          </label>
        )}
        {rule.interval === 'monthly' && (
          <label>
            day of month
            <input
              required
              type="number"
              min={1}
              max={31}
              value={rule.dayOfMonth ?? 1}
              onChange={(e) => {
                patchRule({ dayOfMonth: Number(e.target.value) });
              }}
            />
          </label>
        )}
      </div>
      <TargetPicker
        api={api}
        profile={profile}
        radios={radios}
        targets={draft.targets}
        onChange={(targets) => {
          patch({ targets });
        }}
      />
      <label>
        <input
          type="checkbox"
          checked={draft.enabled}
          onChange={(e) => {
            patch({ enabled: e.target.checked });
          }}
        />{' '}
        enable this slot for scheduled runs
      </label>
      <div className="broadcast-actions">
        <button
          type="submit"
          disabled={disabled || stale || !dirty || !draft.targets.some((t) => t.enabled)}
        >
          save broadcast
        </button>
        <button
          type="button"
          disabled={disabled || stale || dirty || !slot.definition}
          onClick={() => {
            void run({ kind: 'schedule.run_now', slot: slot.slot, expect });
          }}
        >
          send now
        </button>
        <button
          type="button"
          disabled={disabled || stale || !slot.definition}
          onClick={() => {
            void run({ kind: 'schedule.clear', slot: slot.slot, expect }).then((ok) => {
              if (ok) refresh();
            });
          }}
        >
          clear slot
        </button>
      </div>
    </form>
  );
}
