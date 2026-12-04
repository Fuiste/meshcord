import { useEffect, useState } from 'react';

import {
  type RepeaterCommand,
  type RepeaterDesktopApi,
  repeaterFields,
  type RepeaterOperation,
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
export function StationRepeater({
  api,
  profile,
  radio,
  peer,
  connected,
}: {
  api: RepeaterDesktopApi;
  profile: string;
  radio: string;
  peer: string;
  connected: boolean;
}) {
  const [role, setRole] = useState<string | null>(null),
    [password, setPassword] = useState('');
  const [id, setId] = useState(''),
    [operation, setOperation] = useState<RepeaterOperation | null>(null);
  const [sending, setSending] = useState(false),
    [error, setError] = useState(''),
    [reload, setReload] = useState(0);
  const [field, setField] = useState<(typeof repeaterFields)[number]>('name'),
    [value, setValue] = useState('');
  useEffect(() => {
    let active = true;
    if (connected)
      void api.repeaterRole(profile, radio, peer).then(
        (r) => {
          if (active) setRole(r);
        },
        (e: unknown) => {
          if (active) setError(describeFailure(e));
        },
      );
    return () => {
      active = false;
    };
  }, [api, profile, radio, peer, connected, reload]);
  useEffect(() => {
    if (!id) return;
    let active = true,
      timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const next = await api.repeaterOperation(profile, id);
        if (!active) return;
        setOperation(next);
        if (next.state === 'pending')
          timer = setTimeout(() => {
            void poll();
          }, 600);
        else {
          setReload((n) => n + 1);
          const out = object(next.result);
          if (typeof out.value === 'string') setValue(out.value);
        }
      } catch (cause) {
        // catch-no-log-ok A station read failure is displayed alongside the durable operation id.
        if (active) setError(describeFailure(cause));
      }
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api, profile, id]);
  const result = object(operation?.result);
  const writableField = writable.find((k) => k === field);
  const pending = sending || Boolean(id && (!operation || operation.state === 'pending'));
  async function submit(kind: RepeaterCommand['kind']) {
    const command_id = crypto.randomUUID(),
      common = { command_id, radio_id: radio, peer_key: peer };
    let cmd: RepeaterCommand;
    if (kind === 'repeater.set') {
      if (!writableField || typeof result.revision !== 'string' || result.field !== field) return;
      cmd = { ...common, kind, field: writableField, value, expected_revision: result.revision };
    } else if (kind === 'repeater.get') cmd = { ...common, kind, field };
    else cmd = { ...common, kind };
    setSending(true);
    setError('');
    setOperation(null);
    setId('');
    const secret = password;
    setPassword('');
    try {
      await api.repeaterAction(profile, cmd, kind === 'repeater.login' ? secret : undefined);
      setId(command_id);
    } catch (cause) {
      // catch-no-log-ok Display the remote request error inside the inspector.
      setError(describeFailure(cause));
    } finally {
      setSending(false);
    }
  }
  return (
    <section aria-label="repeater management">
      <h3>repeater management</h3>
      {connected && role ? (
        <p>access · {role}</p>
      ) : (
        <p>{connected ? 'log in to request live readings' : 'radio disconnected'}</p>
      )}
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={pending || !connected}>
        <legend>access</legend>
        <button onClick={() => void submit('repeater.regions')}>query public regions</button>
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
        {role && <button onClick={() => void submit('repeater.logout')}>log out</button>}
      </fieldset>
      {role && connected && (
        <fieldset disabled={pending}>
          <legend>diagnostics and settings</legend>
          <button onClick={() => void submit('repeater.status')}>request status</button>
          <button onClick={() => void submit('repeater.telemetry')}>request telemetry</button>
          <button onClick={() => void submit('repeater.discover')}>discover route</button>
          <button onClick={() => void submit('repeater.trace')}>trace discovered route</button>
          {role === 'admin' && (
            <>
              <label>
                repeater setting
                <select
                  aria-label="repeater setting"
                  value={field}
                  onChange={(e) => {
                    setField(e.target.value as typeof field);
                  }}
                >
                  {repeaterFields.map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              <button onClick={() => void submit('repeater.get')}>inspect setting</button>
            </>
          )}
          {role === 'admin' &&
            writableField &&
            result.field === field &&
            typeof result.revision === 'string' && (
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
      {id && (
        <p role="status">
          operation {id} · {operation?.message ?? operation?.state ?? 'pending'}
        </p>
      )}
      {operation?.state === 'complete' && <Readings result={result} />}
    </section>
  );
}
