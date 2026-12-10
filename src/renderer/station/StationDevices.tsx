import { useState } from 'react';

import type { BluetoothChoices } from '../../shared/stationBluetooth';
import type { StationDesktopSnapshot, StationSerialPorts } from '../../shared/stationDesktop';
import type { RadioSettings } from '../../shared/stationSettings';
import { BluetoothDevices } from './BluetoothDevices';
import { deviceName } from './radioChoices';
import type { ReadDeviceSetting } from './StationFirmwareSettings';
import { type IdentityActions, StationIdentity } from './StationIdentity';
import { StationRadioSettings } from './StationRadioSettings';
import { describeFailure, type RunCommand } from './StationWorkspace';

export function StationDevices({
  snapshot,
  disabled,
  run,
  listPorts,
  discover,
  readSettings,
  identities,
  readDevice,
  revealWifi,
}: {
  snapshot: StationDesktopSnapshot;
  identities: IdentityActions;
  disabled: boolean;
  run: RunCommand;
  listPorts: () => Promise<StationSerialPorts>;
  discover: () => Promise<BluetoothChoices>;
  readSettings: (radio: string) => Promise<RadioSettings>;
  readDevice: ReadDeviceSetting;
  revealWifi: (radio: string) => Promise<string>;
}) {
  const [transport, setTransport] = useState<'usb' | 'bluetooth' | 'tcp'>('usb');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('5000');
  const [ports, setPorts] = useState<StationSerialPorts['ports'] | null>(null);
  const [selectedPath, setSelectedPath] = useState('');
  const [portError, setPortError] = useState('');
  const [searching, setSearching] = useState(false);
  return (
    <main className="station-devices">
      <h1>radio settings</h1>
      {snapshot.devices.length === 0 && (
        <p>
          start with a radio running meshcore companion firmware. if another app is connected to it,
          disconnect there first. add your radio below, then choose connect beside its name to load
          its channels in chat.
        </p>
      )}
      {snapshot.devices.map((d) => {
        const radio = snapshot.radios.find((r) => r.device_id === d.device_id);
        const name = deviceName(d);
        const endpoint =
          d.transport === 'serial'
            ? 'usb serial · ' + d.path
            : d.transport === 'ble'
              ? 'bluetooth · ' + d.address
              : d.host + ' · port ' + String(d.port);
        return (
          <div key={d.device_id} className="station-device-row">
            <header className="station-device-heading">
              <div>
                <h2>{radio?.name || name}</h2>
                <p>{endpoint}</p>
              </div>
              <span className="station-device-state" data-connected={Boolean(radio)}>
                {radio ? 'connected' : 'disconnected'}
              </span>
              <button
                disabled={disabled}
                onClick={async () => {
                  await run(
                    radio
                      ? { kind: 'radio.disconnect', radio_id: radio.radio_id }
                      : { kind: 'radio.connect', device_id: d.device_id },
                  );
                }}
              >
                {radio ? 'disconnect' : 'connect'}
              </button>
            </header>
            <div className="station-device-controls">
              {radio && (
                <StationRadioSettings
                  key={radio.radio_id}
                  radio={radio.radio_id}
                  disabled={disabled}
                  read={readSettings}
                  readDevice={readDevice}
                  revealWifi={revealWifi}
                  run={run}
                />
              )}
              {d.radio_id && (
                <StationIdentity
                  device={d.device_id}
                  radio={radio?.radio_id}
                  actions={identities}
                  disabled={disabled}
                  run={run}
                />
              )}
              {radio && (
                <details className="station-device-key">
                  <summary>radio public key</summary>
                  <code>{radio.radio_id}</code>
                </details>
              )}
            </div>
          </div>
        );
      })}
      <section className="station-pairing" aria-label="add a companion">
        <h2>add a companion</h2>
        <div role="group" aria-label="connection method" className="station-radio-switch">
          {(['usb', 'bluetooth', 'tcp'] as const).map((method) => (
            <button
              key={method}
              type="button"
              aria-pressed={transport === method}
              onClick={() => {
                setTransport(method);
              }}
            >
              {method}
            </button>
          ))}
        </div>
        {transport === 'usb' && (
          <section className="station-device-form">
            <h2>add a usb companion</h2>
            <p className="station-caption">
              plug the radio into this computer with a usb data cable.
            </p>
            <button
              disabled={disabled || searching}
              onClick={async () => {
                setSearching(true);
                setPortError('');
                try {
                  const result = await listPorts();
                  setPorts(result.ports);
                  setSelectedPath((value) =>
                    result.ports.some((p) => p.path === value) ? value : '',
                  );
                } catch (cause) {
                  // catch-no-log-ok error is displayed next to the USB selector
                  setPortError(describeFailure(cause));
                } finally {
                  setSearching(false);
                }
              }}
            >
              {searching ? 'finding ports…' : 'find serial ports'}
            </button>
            {portError && <p role="alert">{portError}</p>}
            {ports?.length === 0 && (
              <p role="status">no usb serial ports found. check the cable and try again.</p>
            )}
            {!!ports?.length && (
              <>
                <label>
                  serial port
                  <select
                    value={selectedPath}
                    onChange={(e) => {
                      setSelectedPath(e.target.value);
                    }}
                  >
                    <option value="">choose a port</option>
                    {ports.map((port) => (
                      <option key={port.path} value={port.path}>
                        {[port.path, port.manufacturer, port.serialNumber]
                          .filter(Boolean)
                          .join(' · ')}
                      </option>
                    ))}
                  </select>
                </label>
                {ports.length > 1 && (
                  <small className="station-caption">
                    unsure which port is yours? search once with the radio unplugged, then plug it
                    back in and search again. choose the port that appeared.
                  </small>
                )}
                <button
                  className="station-primary"
                  disabled={disabled || !selectedPath}
                  onClick={async () => {
                    if (await run({ kind: 'radio.add_serial', path: selectedPath }))
                      setSelectedPath('');
                  }}
                >
                  add usb companion
                </button>
              </>
            )}
          </section>
        )}
        {transport === 'bluetooth' && (
          <BluetoothDevices discover={discover} disabled={disabled} run={run} />
        )}
        {transport === 'tcp' && (
          <form
            className="station-device-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await run({ kind: 'radio.add_tcp', host: host.trim(), port: Number(port) }))
                setHost('');
            }}
          >
            <h2>add a tcp companion</h2>
            <p className="station-caption">
              enter the host and port configured on your network companion.
            </p>
            <label>
              host
              <input
                required
                maxLength={253}
                placeholder="radio.local"
                spellCheck={false}
                value={host}
                onChange={(e) => {
                  setHost(e.target.value);
                }}
              />
            </label>
            <label>
              port
              <input
                required
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => {
                  setPort(e.target.value);
                }}
              />
            </label>
            <button className="station-primary" disabled={disabled || !host.trim()}>
              add companion
            </button>
          </form>
        )}
      </section>
    </main>
  );
}
