import { useState } from 'react';

import type { BluetoothScan } from '../../shared/stationBluetooth';
import { describeFailure, type RunCommand } from './StationWorkspace';

export function BluetoothDevices({
  discover,
  run,
  disabled,
}: {
  discover: () => Promise<BluetoothScan>;
  run: RunCommand;
  disabled: boolean;
}) {
  const [scan, setScan] = useState<BluetoothScan | null>(null);
  const [address, setAddress] = useState('');
  const [scanning, setScanning] = useState(false);
  const [failure, setFailure] = useState('');
  const selected = scan?.devices.find((device) => device.address === address);
  const search = async () => {
    setScanning(true);
    setFailure('');
    try {
      const result = await discover();
      setScan(result);
      setAddress((value) =>
        result.devices.some((device) => device.address === value) ? value : '',
      );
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
              value={address}
              onChange={(event) => {
                setAddress(event.target.value);
              }}
            >
              <option value="">choose a companion</option>
              {scan.devices.map((device) => (
                <option value={device.address} key={device.address}>
                  {device.name || 'unnamed companion'} · {device.address} ·{' '}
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
                if (await run({ kind: 'radio.pair_ble', address: selected.address }))
                  await search();
              }}
            >
              pair with windows
            </button>
          ) : (
            <button
              className="station-primary"
              disabled={scanning || disabled || !selected}
              onClick={async () => {
                if (selected && (await run({ kind: 'radio.add_ble', address: selected.address })))
                  setAddress('');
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
