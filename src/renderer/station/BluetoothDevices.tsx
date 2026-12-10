import { useState } from 'react';

import type { BluetoothChoices } from '../../shared/stationBluetooth';
import { describeFailure, type RunCommand } from './StationWorkspace';

type Device = BluetoothChoices['devices'][number];
const keyOf = (device: Device) =>
  'endpoint' in device
    ? JSON.stringify([device.endpoint.provider, device.endpoint.handle])
    : device.address;
const selectDevice = (device: Device, pair: boolean) =>
  'endpoint' in device
    ? {
        kind: pair ? ('radio.pair_bluetooth' as const) : ('radio.add_bluetooth' as const),
        endpoint: device.endpoint,
      }
    : {
        kind: pair ? ('radio.pair_ble' as const) : ('radio.add_ble' as const),
        address: device.address,
      };

export function BluetoothDevices({
  discover,
  run,
  disabled,
}: {
  discover: () => Promise<BluetoothChoices>;
  run: RunCommand;
  disabled: boolean;
}) {
  const [scan, setScan] = useState<BluetoothChoices | null>(null);
  const [key, setKey] = useState('');
  const [scanning, setScanning] = useState(false);
  const [failure, setFailure] = useState('');
  const selected = scan?.devices.find((device) => keyOf(device) === key);
  const search = async () => {
    setScanning(true);
    setFailure('');
    try {
      const result = await discover();
      setScan(result);
      setKey((value) => (result.devices.some((device) => keyOf(device) === value) ? value : ''));
    } catch (cause) {
      // catch-no-log-ok show scanner and permission errors next to the bluetooth selector
      setFailure(describeFailure(cause));
    } finally {
      setScanning(false);
    }
  };
  return (
    <section className="station-device-form">
      <h2>add a bluetooth companion</h2>
      <p className="station-caption">
        power on your bluetooth companion and scan for its name. if it needs pairing, follow the
        windows prompt, then select the paired radio and add it.
      </p>
      <button
        disabled={scanning || disabled}
        onClick={() => {
          void search();
        }}
      >
        {scanning ? 'scanning…' : 'scan for companions'}
      </button>
      {failure && <p role="alert">{failure}</p>}
      {scan && !scan.devices.length && <p role="status">no bluetooth companions found</p>}
      {!!scan?.devices.length && (
        <>
          <label>
            bluetooth companion
            <select
              disabled={disabled || scanning}
              value={key}
              onChange={(event) => {
                setKey(event.target.value);
              }}
            >
              <option value="">choose a companion</option>
              {scan.devices.map((device) => (
                <option value={keyOf(device)} key={keyOf(device)}>
                  {device.name || 'unnamed companion'} ·{' '}
                  {'endpoint' in device ? device.endpoint.handle : device.address} ·{' '}
                  {device.paired ? 'paired' : 'unpaired'}
                  {device.nearby ? ' · nearby' : ''}
                </option>
              ))}
            </select>
          </label>
          {selected && !selected.paired ? (
            <button
              className="station-primary"
              disabled={scanning || disabled}
              onClick={async () => {
                if (await run(selectDevice(selected, true))) await search();
              }}
            >
              pair companion
            </button>
          ) : (
            <button
              className="station-primary"
              disabled={scanning || disabled || !selected}
              onClick={async () => {
                if (selected && (await run(selectDevice(selected, false)))) setKey('');
              }}
            >
              add bluetooth companion
            </button>
          )}
        </>
      )}
    </section>
  );
}
