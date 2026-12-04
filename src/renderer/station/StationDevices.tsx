import { useState } from 'react';

import type { StationDesktopSnapshot, StationSerialPorts } from '../../shared/stationDesktop';
import { describeFailure, type RunCommand } from './StationWorkspace';

export function StationDevices({
  snapshot,
  disabled,
  run,
  listPorts,
}: {
  snapshot: StationDesktopSnapshot;
  disabled: boolean;
  run: RunCommand;
  listPorts: () => Promise<StationSerialPorts>;
}) {
  const [host, setHost] = useState('');
  const [port, setPort] = useState('5000');
  const [ports, setPorts] = useState<StationSerialPorts['ports'] | null>(null);
  const [selectedPath, setSelectedPath] = useState('');
  const [portError, setPortError] = useState('');
  const [searching, setSearching] = useState(false);
  return (
    <main className="station-devices">
      <h1>radios</h1>
      <p>disconnect a companion from its previous workspace before connecting it here.</p>
      {snapshot.devices.map((d) => {
        const radio = snapshot.radios.find((r) => r.device_id === d.device_id);
        return (
          <div key={d.device_id} className="station-device-row">
            <div>
              <h2>{radio?.name || deviceName(d)}</h2>
              <p>
                {d.transport === 'serial'
                  ? 'usb serial · ' + d.path
                  : d.transport === 'ble'
                    ? 'bluetooth · ' + d.address
                    : d.host + ' · port ' + String(d.port)}{' '}
                · {radio ? 'connected' : 'disconnected'}
              </p>
              {radio && <code>{radio.radio_id}</code>}
            </div>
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
          </div>
        );
      })}
      <section className="station-device-form">
        <h2>add a usb companion</h2>
        <button
          disabled={disabled || searching}
          onClick={async () => {
            setSearching(true);
            setPortError('');
            try {
              const result = await listPorts();
              setPorts(result.ports);
              setSelectedPath((value) => (result.ports.some((p) => p.path === value) ? value : ''));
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
        {ports?.length === 0 && <p role="status">no usb serial ports found</p>}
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
                    {[port.path, port.manufacturer, port.serialNumber].filter(Boolean).join(' · ')}
                  </option>
                ))}
              </select>
            </label>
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
      <form
        className="station-device-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run({ kind: 'radio.add_tcp', host: host.trim(), port: Number(port) }))
            setHost('');
        }}
      >
        <h2>add a tcp companion</h2>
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
    </main>
  );
}
import { deviceName } from './radioChoices';
