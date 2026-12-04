import './stationRadioSettings.css';

import { useEffect, useState } from 'react';

import { isPreference } from '../../shared/stationPreferences';
import type { ChannelChange, RadioChange, RadioSettings } from '../../shared/stationSettings';
import { StationFirmwareImage } from './StationFirmwareImage';
import { type ReadDeviceSetting, StationFirmwareSettings } from './StationFirmwareSettings';
import { PreferenceFields, preferenceInput, PreferenceOptions } from './StationPreferences';
import { describeFailure, type RunCommand } from './StationWorkspace';

interface Context {
  settings: RadioSettings;
  disabled: boolean;
  run: RunCommand;
  refresh: () => Promise<void>;
}
interface Field {
  key: string;
  label: string;
  value: string | number;
  min?: number;
  max?: number;
  step?: number;
}
function fields(choice: RadioChange['type'], s: RadioSettings): Field[] {
  switch (choice) {
    case 'name':
      return [{ key: 'name', label: 'radio name', value: s.name }];
    case 'position':
      return [
        { key: 'lat', label: 'latitude', value: s.latitude, min: -90, max: 90, step: 0.000001 },
        { key: 'lon', label: 'longitude', value: s.longitude, min: -180, max: 180, step: 0.000001 },
      ];
    case 'tune':
      return [
        {
          key: 'freq',
          label: 'frequency (mhz)',
          value: s.frequency_hz === null ? '' : s.frequency_hz / 1e6,
          min: 150,
          max: 2500,
          step: 0.001,
        },
        {
          key: 'bw',
          label: 'bandwidth (khz)',
          value: s.bandwidth_hz === null ? '' : s.bandwidth_hz / 1000,
          min: 7,
          max: 500,
          step: 0.001,
        },
        { key: 'sf', label: 'spreading factor', value: s.spreading, min: 5, max: 12 },
        { key: 'cr', label: 'coding rate denominator', value: s.coding, min: 5, max: 8 },
      ];
    case 'power':
      return [
        {
          key: 'power',
          label: 'transmit power (dbm)',
          value: s.tx_power_dbm,
          min: -9,
          max: s.max_tx_power_dbm,
        },
      ];
    case 'path_hash':
      return [{ key: 'width', label: 'hash bytes', value: s.path_hash_bytes ?? 1, min: 1, max: 3 }];
    default:
      return [];
  }
}
function textField(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
}
function selfChange(type: RadioChange['type'], form: FormData): RadioChange {
  if (isPreference(type)) return preferenceInput(type, form);
  const n = (key: string) => Number(form.get(key));
  switch (type) {
    case 'name':
      return { type, name: textField(form, 'name') };
    case 'position':
      return { type, latitude: n('lat'), longitude: n('lon') };
    case 'tune':
      return {
        type,
        frequency_hz: Math.round(n('freq') * 1e6),
        bandwidth_hz: Math.round(n('bw') * 1000),
        spreading: n('sf'),
        coding: n('cr'),
      };
    case 'power':
      return { type, dbm: n('power') };
    case 'path_hash':
      return { type, bytes: n('width') };
    case 'clock_sync':
      return { type };
    case 'advertise':
      return { type, route: form.get('route') === 'flood' ? 'flood' : 'zero_hop' };
  }
}
function SelfForm({ settings, disabled, run, refresh }: Context) {
  const [action, setAction] = useState<RadioChange['type']>('name');
  const [status, setStatus] = useState('');
  const submit = async (data: FormData) => {
    setStatus('');
    if (
      await run({
        kind: 'radio.configure',
        radio_id: settings.radio_id,
        expected_revision: settings.revision,
        change: selfChange(action, data),
      })
    ) {
      await refresh();
      setStatus(action === 'advertise' ? 'radio accepted the advert' : 'radio setting verified');
    }
  };
  return (
    <form
      aria-label="configure companion"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(new FormData(e.currentTarget));
      }}
    >
      <fieldset disabled={disabled}>
        <legend>companion settings</legend>
        <label>
          setting
          <select
            aria-label="setting"
            value={action}
            onChange={(e) => {
              setAction(e.target.value as RadioChange['type']);
              setStatus('');
            }}
          >
            <option value="name">advertised name</option>
            <option value="position">advertised location</option>
            <option value="tune">radio tuning</option>
            <option value="power">transmit power</option>
            <option value="clock_sync">sync clock</option>
            <option value="advertise">send an advert</option>
            <PreferenceOptions p={settings.preferences} />
            {settings.path_hash_bytes !== null && (
              <option value="path_hash">path hash width</option>
            )}
          </select>
        </label>
        <div key={action + settings.revision}>
          {isPreference(action) && <PreferenceFields type={action} p={settings.preferences} />}
          {fields(action, settings).map((f) => (
            <label key={f.key}>
              {f.label}
              <input
                name={f.key}
                type={f.min === undefined ? 'text' : 'number'}
                defaultValue={f.value}
                min={f.min}
                max={f.max}
                step={f.step ?? 1}
                required
                maxLength={31}
              />
            </label>
          ))}
          {action === 'advertise' && (
            <label>
              advert route
              <select name="route" defaultValue="zero_hop">
                <option value="zero_hop">zero hop</option>
                <option value="flood">flood</option>
              </select>
            </label>
          )}
        </div>
        <button type="submit">
          {action === 'advertise'
            ? 'send advert'
            : action === 'clock_sync'
              ? 'sync clock'
              : 'apply radio setting'}
        </button>
        {status && <p role="status">{status}</p>}
      </fieldset>
    </form>
  );
}
function ChannelForm({ settings, disabled, run, refresh }: Context) {
  const [status, setStatus] = useState('');
  const [index, setIndex] = useState(''),
    [action, setAction] = useState<ChannelChange['type']>('hashtag');
  const slot = index === '' ? -1 : Number(index);
  const selected = settings.channels.find((c) => c.slot === slot);
  async function submit(form: HTMLFormElement) {
    if (slot <= 0) return;
    setStatus('');
    const data = new FormData(form),
      name = textField(data, 'name');
    const change: ChannelChange =
      action === 'remove'
        ? { type: action }
        : action === 'private'
          ? { type: action, name, secret: textField(data, 'key') }
          : { type: action, name };
    const key = form.elements.namedItem('key');
    if (key instanceof HTMLInputElement) key.value = '';
    if (
      await run({
        kind: 'channel.configure',
        radio_id: settings.radio_id,
        slot,
        expected_slot: selected?.revision ?? 'empty',
        change,
      })
    ) {
      await refresh();
      setStatus('channel slot verified');
    }
  }
  return (
    <form
      aria-label="manage channel slots"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(e.currentTarget);
      }}
    >
      <fieldset disabled={disabled}>
        <legend>channel slots</legend>
        <label>
          channel slot
          <select
            aria-label="channel slot"
            value={index}
            onChange={(e) => {
              setIndex(e.target.value);
              setStatus('');
              setAction('hashtag');
            }}
          >
            <option value="">choose a slot</option>
            {Array.from({ length: settings.channel_capacity }, (_, i) => (
              <option value={i} key={i}>
                {i} · {settings.channels.find((c) => c.slot === i)?.name || 'empty'}
              </option>
            ))}
          </select>
        </label>
        {selected && (
          <p>
            key fingerprint <code>{selected.fingerprint}</code>
          </p>
        )}
        {slot === 0 && <p>reserved public channel</p>}
        {slot > 0 && (
          <>
            <label>
              channel action
              <select
                value={action}
                onChange={(e) => {
                  setAction(e.target.value as ChannelChange['type']);
                  setStatus('');
                }}
              >
                <option value="hashtag">
                  {selected ? 'replace with hashtag' : 'join hashtag'}
                </option>
                <option value="private">
                  {selected ? 'replace private channel' : 'add private channel'}
                </option>
                {selected && (
                  <>
                    <option value="rename">rename and keep key</option>
                    <option value="remove">remove from radio</option>
                  </>
                )}
              </select>
            </label>
            <div key={String(slot) + action + (selected?.revision ?? 'empty')}>
              {action !== 'remove' && (
                <label>
                  {action === 'hashtag' ? 'hashtag name' : 'channel name'}
                  <input
                    name="name"
                    required
                    maxLength={31}
                    defaultValue={action === 'rename' ? selected?.name : ''}
                    placeholder={action === 'hashtag' ? '#trail' : ''}
                  />
                </label>
              )}
              {action === 'private' && (
                <label>
                  128-bit channel key
                  <input
                    name="key"
                    required
                    pattern="[a-fA-F0-9]{32}"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
              )}
            </div>
            <button type="submit">
              {action === 'remove'
                ? 'remove channel'
                : selected && action !== 'rename'
                  ? 'replace channel'
                  : 'save channel'}
            </button>
          </>
        )}
        {status && <p role="status">{status}</p>}
      </fieldset>
    </form>
  );
}
export function StationRadioSettings({
  radio,
  disabled,
  read,
  readDevice,
  revealWifi,
  run,
}: {
  radio: string;
  disabled: boolean;
  read: (radio: string) => Promise<RadioSettings>;
  readDevice: ReadDeviceSetting;
  revealWifi: (radio: string) => Promise<string>;
  run: RunCommand;
}) {
  const [section, setSection] = useState<'companion' | 'channels' | 'firmware'>('companion');
  const [open, setOpen] = useState(false),
    [settings, setSettings] = useState<RadioSettings>(),
    [error, setError] = useState(''),
    [pending, setPending] = useState(false);
  useEffect(() => {
    if (!open) return;
    let active = true;
    void read(radio).then(
      (s) => {
        if (active) {
          setSettings(s);
          setError('');
        }
      },
      (e: unknown) => {
        if (active) setError(describeFailure(e));
      },
    );
    return () => {
      active = false;
    };
  }, [open, radio, read]);
  async function refresh() {
    setPending(true);
    try {
      setSettings(await read(radio));
      setError('');
    } catch (cause) {
      // catch-no-log-ok A configuration read error is shown in this radio's settings section.
      setError(describeFailure(cause));
    } finally {
      setPending(false);
    }
  }
  const context = settings ? { settings, disabled: disabled || pending, refresh, run } : null;
  return (
    <section className="station-radio-settings" aria-label="radio configuration">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
      >
        {open ? 'close radio settings' : 'manage radio'}
      </button>
      {open && (
        <div>
          {error && <p role="alert">{error}</p>}
          {context && settings ? (
            <>
              <p>
                {settings.model ?? 'meshcore companion'} · {settings.firmware ?? 'firmware unknown'}{' '}
                · protocol {settings.protocol}
              </p>
              <div
                role="group"
                aria-label="radio settings sections"
                className="station-radio-switch"
              >
                {(['companion', 'channels', 'firmware'] as const).map((name) => (
                  <button
                    type="button"
                    key={name}
                    aria-pressed={name === section}
                    onClick={() => {
                      setSection(name);
                    }}
                  >
                    {name}
                  </button>
                ))}
              </div>
              {section === 'companion' && <SelfForm {...context} />}
              {section === 'channels' && <ChannelForm {...context} />}
              {section === 'firmware' && (
                <>
                  {settings.protocol >= 14 && (
                    <StationFirmwareSettings
                      radio={radio}
                      read={readDevice}
                      revealWifi={revealWifi}
                      run={run}
                      disabled={disabled || pending}
                    />
                  )}
                  <StationFirmwareImage model={settings.model} />
                </>
              )}
            </>
          ) : (
            !error && <p role="status">reading companion settings…</p>
          )}
          <button
            type="button"
            disabled={pending || disabled}
            onClick={() => {
              void refresh();
            }}
          >
            refresh settings
          </button>
        </div>
      )}
    </section>
  );
}
