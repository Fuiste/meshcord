import { useEffect, useRef, useState } from 'react';

import {
  maintenanceKinds,
  type RepeaterCommand,
  type RepeaterDesktopApi,
  repeaterFields,
} from '../../shared/stationRepeater';
import { describeFailure } from './describeFailure';
import { RepeaterAccess, type RepeaterLogin } from './RepeaterAccess';
import { RepeaterMaintenance } from './RepeaterMaintenance';
import { RepeaterNeighbors } from './RepeaterNeighbors';
import { requestRepeaterOperation } from './repeaterReceipt';
import type { NodePane } from './StationNodeInspector';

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
  if (result.field === 'neighbors' && typeof result.value === 'string')
    return <RepeaterNeighbors reply={result.value} />;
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
  if (result.route && !result.trace) {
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
  pane,
  onObserved,
}: {
  api: RepeaterDesktopApi;
  profile: string;
  radio: string;
  peer: string;
  connected: boolean;
  inInventory: boolean;
  pane: NodePane;
  onObserved: () => void;
}) {
  const [role, setRole] = useState<string | null>(null);
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [observations, setObservations] = useState<Observations>({});
  const [maintenance, setMaintenance] = useState<Record<string, unknown>>({});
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
  async function submit(
    kind: Kind,
    options: { trace?: boolean; field?: typeof field; login?: RepeaterLogin } = {},
  ) {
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
    } else if (kind === 'repeater.get')
      command = { ...common, kind, field: options.field ?? field };
    else command = { ...common, kind };
    async function execute(cmd: RepeaterCommand, credential?: string) {
      setPending(cmd.kind.slice('repeater.'.length));
      const result = await requestRepeaterOperation(api, profile, cmd, signal, credential);
      if (!result || signal.aborted) return;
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
        setMaintenance({});
      }
      if (maintenanceKinds.some((kind) => kind === cmd.kind)) {
        setMaintenance(reading);
        if (cmd.kind === 'repeater.reboot') {
          setSetting({});
          setRole(null);
          const grant = await api.repeaterRole(profile, radio, peer);
          if (!signal.aborted) setRole(grant);
        }
      }
    }
    busy.current = true;
    setError('');
    try {
      const login = options.login;
      if (login && login.mode !== 'once') {
        setPending('login');
        const result = await api.repeaterCredentialLogin(profile, radio, peer, login);
        if (signal.aborted) return;
        setRole(result.role);
        setSetting({});
        setMaintenance({});
        if (result.remembered === false)
          setError('logged in, but the password could not be saved on this device.');
      } else {
        await execute(command, login?.password);
      }
      if (options.trace && !signal.aborted)
        await execute({ ...common, command_id: crypto.randomUUID(), kind: 'repeater.trace' });
    } catch (cause) {
      // catch-no-log-ok The repeater's response is displayed next to the requested action.
      if (!signal.aborted) setError(describeFailure(cause));
    } finally {
      if (!signal.aborted) {
        busy.current = false;
        setPending('');
        if (Object.hasOwn(observationLabels, kind)) onObserved();
      }
    }
  }
  if (pane === 'identity') return null;
  return (
    <section className="station-repeater" aria-label="repeater management">
      <header>
        <h3>
          {pane === 'paths'
            ? 'route requests'
            : pane === 'manage'
              ? 'repeater management'
              : 'live readings'}
        </h3>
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
      <RepeaterAccess
        api={api}
        profile={profile}
        radio={radio}
        peer={peer}
        access={{
          role,
          available,
          pending: Boolean(pending),
          login: (choice) => void submit('repeater.login', { login: choice }),
          logout: () => void submit('repeater.logout'),
        }}
      />
      {pane === 'manage' && (
        <button
          disabled={Boolean(pending) || !available}
          onClick={() => void submit('repeater.regions')}
        >
          query public regions
        </button>
      )}
      {pane !== 'manage' && (
        <fieldset disabled={Boolean(pending) || !available || !role}>
          <legend className="station-net-sr">
            {pane === 'paths' ? 'route commands' : 'live diagnostics'}
          </legend>
          <div className="station-repeater-actions">
            {pane === 'overview' ? (
              <>
                <button onClick={() => void submit('repeater.status')}>request status</button>
                <button onClick={() => void submit('repeater.telemetry')}>request telemetry</button>
              </>
            ) : (
              <>
                <button onClick={() => void submit('repeater.discover')}>discover route</button>
                <button onClick={() => void submit('repeater.discover', { trace: true })}>
                  discover and trace path
                </button>
              </>
            )}
          </div>
        </fieldset>
      )}
      {pending && <p role="status">{pending} · awaiting radio response…</p>}
      {error && <p role="alert">{error}</p>}
      {Object.entries(observationLabels).map(([kind, label]) => {
        const view =
          kind === 'repeater.regions'
            ? 'manage'
            : kind === 'repeater.trace' || kind === 'repeater.discover'
              ? 'paths'
              : 'overview';
        const reading = view === pane && observations[kind as Kind];
        return (
          reading &&
          (view === 'overview' ? (
            <section className="station-repeater-receipt" key={kind} aria-label={label}>
              <details>
                <summary>
                  {label} reply{' '}
                  {typeof reading.observed_at === 'number' && (
                    <time dateTime={new Date(reading.observed_at).toISOString()}>
                      {new Date(reading.observed_at).toLocaleTimeString()}
                    </time>
                  )}
                </summary>
                <Readings result={reading} />
              </details>
            </section>
          ) : (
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
          ))
        );
      })}
      {pane === 'manage' && role !== 'admin' && available && (
        <p>administrator access is required to inspect settings and perform maintenance.</p>
      )}
      {pane === 'manage' && role !== 'admin' && typeof maintenance.message === 'string' && (
        <p role="status">{maintenance.message}</p>
      )}
      {pane === 'manage' && role === 'admin' && available && (
        <RepeaterMaintenance disabled={Boolean(pending)} run={submit} result={maintenance} />
      )}
      {pane === 'manage' && role === 'admin' && available && (
        <fieldset disabled={Boolean(pending)}>
          <legend>remote settings</legend>
          <button
            onClick={() => {
              setField('neighbors');
              setSetting({});
              void submit('repeater.get', { field: 'neighbors' });
            }}
          >
            inspect neighbors
          </button>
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
