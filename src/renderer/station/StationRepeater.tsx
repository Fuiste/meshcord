import { useEffect, useRef, useState } from 'react';

import {
  type RepeaterCommand,
  type RepeaterDesktopApi,
  repeaterFields,
} from '../../shared/stationRepeater';
import { describeFailure } from './StationWorkspace';

const writable = ['name', 'flood.max', 'loop.detect'] as const;
function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
const statsFields: Record<string, string> = {
  batt_milli_volts: 'battery (mv)',
  total_up_time_secs: 'uptime (s)',
  curr_tx_queue_len: 'tx queue',
  noise_floor: 'noise floor (dbm)',
  last_rssi: 'last rssi (dbm)',
  n_packets_recv: 'received packets',
  n_packets_sent: 'sent packets',
  total_air_time_secs: 'tx airtime (s)',
  n_flood_dups: 'duplicate floods',
  n_direct_dups: 'duplicate direct packets',
};
function Readings({ result }: { result: Record<string, unknown> }) {
  if (Array.isArray(result.regions)) {
    const names = result.regions.filter((name): name is string => typeof name === 'string');
    return names.length ? (
      <ul aria-label="observed public regions">
        {names.map((name) => (
          <li key={name}>{name}</li>
        ))}
      </ul>
    ) : (
      <p>the repeater reported no public regions</p>
    );
  }
  if (result.route) {
    const route = object(result.route);
    return (
      <dl>
        {['outbound', 'inbound'].map((dir) => {
          const hops = object(route[dir]).hops;
          return (
            <div key={dir}>
              <dt>{dir} relays</dt>
              <dd>
                {Array.isArray(hops) && hops.length
                  ? hops.filter((h) => typeof h === 'string').join(' → ')
                  : 'direct'}
              </dd>
            </div>
          );
        })}
      </dl>
    );
  }
  if (result.trace) {
    const trace = object(result.trace),
      hops = trace.hops;
    return (
      <>
        <ol>
          {Array.isArray(hops) &&
            hops.map((item: unknown, i) => {
              const hop = object(item);
              return (
                <li key={i}>
                  {typeof hop.hash === 'string' ? hop.hash : ''} ·{' '}
                  {typeof hop.snr_db === 'number' ? hop.snr_db : 'unreported'} db snr
                </li>
              );
            })}
        </ol>
        <p>
          return snr ·{' '}
          {typeof trace.return_snr_db === 'number' ? trace.return_snr_db : 'unreported'} db
        </p>
      </>
    );
  }
  if (result.stats)
    return (
      <dl>
        {Object.entries(object(result.stats))
          .filter(([key]) => Object.hasOwn(statsFields, key))
          .map(([key, value]) => (
            <div key={key}>
              <dt>{statsFields[key]}</dt>
              <dd>{typeof value === 'number' ? value : 'unreported'}</dd>
            </div>
          ))}
      </dl>
    );
  if (Array.isArray(result.readings))
    return (
      <>
        <ul>
          {result.readings.map((raw: unknown, index) => {
            const reading = object(raw);
            return (
              <li key={index}>
                {typeof reading.kind === 'string' ? reading.kind : 'reading'} ·{' '}
                {Object.entries(object(reading.values))
                  .map(([k, v]) => k + ' ' + (typeof v === 'number' ? String(v) : '?'))
                  .join(', ')}{' '}
                {typeof reading.unit === 'string' ? reading.unit : ''}
              </li>
            );
          })}
        </ul>
        {!result.readings.length && <p>no decoded readings</p>}
        {result.truncated === true && <p>remaining telemetry fields could not be decoded</p>}
      </>
    );
  if (typeof result.value === 'string')
    return (
      <p>
        {typeof result.field === 'string' ? result.field + ' · ' : ''}
        {result.value}
      </p>
    );
  return null;
}

const observationLabels = {
  'repeater.status': 'station status',
  'repeater.telemetry': 'telemetry',
  'repeater.discover': 'discovered route',
  'repeater.trace': 'path trace',
  'repeater.regions': 'public regions',
} as const;
type Kind = RepeaterCommand['kind'];
type Observations = Partial<Record<Kind, Record<string, unknown>>>;
export function StationRepeater({
  api,
  profile,
  radio,
  peer,
  connected,
  inInventory,
}: {
  api: RepeaterDesktopApi;
  profile: string;
  radio: string;
  peer: string;
  connected: boolean;
  inInventory: boolean;
}) {
  const [role, setRole] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [observations, setObservations] = useState<Observations>({});
  const [setting, setSetting] = useState<Record<string, unknown>>({});
  const [field, setField] = useState<(typeof repeaterFields)[number]>('name');
  const [value, setValue] = useState('');
  const session = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const available = connected && inInventory;
  useEffect(() => {
    const controller = new AbortController();
    session.current = controller;
    if (available)
      void api.repeaterRole(profile, radio, peer).then(
        (current) => {
          if (!controller.signal.aborted) setRole(current);
        },
        (e: unknown) => {
          if (!controller.signal.aborted) setError(describeFailure(e));
        },
      );
    return () => {
      controller.abort();
    };
  }, [api, profile, radio, peer, available]);

  const writableField = writable.find((key) => key === field);
  async function submit(kind: Kind, traceAfterDiscovery = false) {
    const controller = session.current;
    if (!controller || controller.signal.aborted || busy.current || !available) return;
    const signal = controller.signal;
    const common = { command_id: crypto.randomUUID(), radio_id: radio, peer_key: peer };
    let command: RepeaterCommand;
    if (kind === 'repeater.set') {
      if (!writableField || typeof setting.revision !== 'string' || setting.field !== field) return;
      command = {
        ...common,
        kind,
        field: writableField,
        value,
        expected_revision: setting.revision,
      };
    } else if (kind === 'repeater.get') command = { ...common, kind, field };
    else command = { ...common, kind };
    async function execute(cmd: RepeaterCommand, credential?: string) {
      setPending(cmd.kind.slice('repeater.'.length));
      await api.repeaterAction(profile, cmd, credential);
      while (!signal.aborted) {
        const result = await api.repeaterOperation(profile, cmd.command_id);
        if (signal.aborted) return;
        if (result.state === 'failed') throw new Error(result.message ?? 'repeater request failed');
        if (result.state === 'complete') {
          const reading = object(result.result);
          if (Object.hasOwn(observationLabels, cmd.kind))
            setObservations((old) => ({ ...old, [cmd.kind]: reading }));
          if (cmd.kind === 'repeater.get' || cmd.kind === 'repeater.set') {
            setSetting(reading);
            if (typeof reading.value === 'string') setValue(reading.value);
          }
          if (cmd.kind === 'repeater.login' || cmd.kind === 'repeater.logout') {
            setRole(typeof reading.role === 'string' ? reading.role : null);
            setSetting({});
          }
          return;
        }
        await new Promise<void>((done) => {
          setTimeout(done, 600);
        });
      }
    }
    busy.current = true;
    setError('');
    const credential = kind === 'repeater.login' ? password : undefined;
    setPassword('');
    try {
      await execute(command, credential);
      if (traceAfterDiscovery && !signal.aborted)
        await execute({ ...common, command_id: crypto.randomUUID(), kind: 'repeater.trace' });
    } catch (cause) {
      // catch-no-log-ok The repeater's response is displayed next to the requested action.
      if (!signal.aborted) setError(describeFailure(cause));
    } finally {
      if (!signal.aborted) {
        busy.current = false;
        setPending('');
      }
    }
  }
  return (
    <section className="station-repeater" aria-label="repeater management">
      <header>
        <h3>repeater controls</h3>
        <small>
          {role && available ? 'access · ' + role : available ? 'signed out' : 'offline'}
        </small>
      </header>
      {!available ? (
        <p>
          {connected
            ? 'saved in the directory · missing from this radio’s current inventory'
            : 'radio disconnected'}
        </p>
      ) : (
        !role && (
          <p>
            log in to request live readings. leave the password blank to try guest or existing
            access.
          </p>
        )
      )}
      <fieldset className="station-repeater-access" disabled={Boolean(pending) || !available}>
        <legend className="station-net-sr">access</legend>
        {!role ? (
          <>
            <label>
              repeater password
              <input
                type="password"
                autoComplete="off"
                maxLength={15}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                }}
              />
            </label>
            <button onClick={() => void submit('repeater.login')}>log in</button>
          </>
        ) : (
          <button onClick={() => void submit('repeater.logout')}>log out</button>
        )}
        <button onClick={() => void submit('repeater.regions')}>query public regions</button>
      </fieldset>
      <fieldset disabled={Boolean(pending) || !available || !role}>
        <legend>live diagnostics</legend>
        <div className="station-repeater-actions">
          <button onClick={() => void submit('repeater.status')}>request status</button>
          <button onClick={() => void submit('repeater.telemetry')}>request telemetry</button>
          <button onClick={() => void submit('repeater.discover')}>discover route</button>
          <button onClick={() => void submit('repeater.discover', true)}>
            discover and trace path
          </button>
        </div>
      </fieldset>
      {pending && <p role="status">{pending} · awaiting radio response…</p>}
      {error && <p role="alert">{error}</p>}
      {Object.entries(observationLabels).map(([kind, label]) => {
        const reading = observations[kind as Kind];
        return (
          reading && (
            <section className="station-repeater-observation" key={kind} aria-label={label}>
              <header>
                <h4>{label}</h4>
                {typeof reading.observed_at === 'number' && (
                  <time dateTime={new Date(reading.observed_at).toISOString()}>
                    {new Date(reading.observed_at).toLocaleTimeString()}
                  </time>
                )}
              </header>
              <Readings result={reading} />
            </section>
          )
        );
      })}
      {role === 'admin' && available && (
        <fieldset disabled={Boolean(pending)}>
          <legend>remote settings</legend>
          <label>
            repeater setting
            <select
              aria-label="repeater setting"
              value={field}
              onChange={(e) => {
                setField(e.target.value as typeof field);
                setSetting({});
                setValue('');
              }}
            >
              {repeaterFields.map((key) => (
                <option key={key}>{key}</option>
              ))}
            </select>
          </label>
          <button onClick={() => void submit('repeater.get')}>inspect setting</button>
          {setting.field === field && <Readings result={setting} />}
          {writableField && setting.field === field && typeof setting.revision === 'string' && (
            <>
              <label>
                new repeater value
                <input
                  value={value}
                  maxLength={30}
                  onChange={(e) => {
                    setValue(e.target.value);
                  }}
                />
              </label>
              <button disabled={!value} onClick={() => void submit('repeater.set')}>
                apply repeater setting
              </button>
            </>
          )}
        </fieldset>
      )}
    </section>
  );
}
