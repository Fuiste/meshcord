import { useEffect, useState } from 'react';

import {
  getMeshcoreCompanionSetting,
  MESHCORE_COMPANION_SETTINGS,
} from '../../shared/meshcoreDeviceDescriptors';
import type { DeviceValue } from '../../shared/stationDeviceSetting';
import { StationWifiReveal } from './StationWifiReveal';
import { describeFailure, type RunCommand } from './StationWorkspace';

export type ReadDeviceSetting = (radio: string, key: string) => Promise<DeviceValue>;
export function StationFirmwareSettings({
  radio,
  read,
  revealWifi,
  run,
  disabled,
}: {
  radio: string;
  read: ReadDeviceSetting;
  revealWifi: (radio: string) => Promise<string>;
  run: RunCommand;
  disabled: boolean;
}) {
  const [key, setKey] = useState('');
  const [state, setState] = useState<DeviceValue>();
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [confirmClear, setConfirmClear] = useState('');
  const spec = getMeshcoreCompanionSetting(key);
  useEffect(() => {
    if (!key) return;
    let active = true;
    void read(radio, key).then(
      (result) => {
        if (active) setState(result);
      },
      (e: unknown) => {
        if (active) setError(describeFailure(e));
      },
    );
    return () => {
      active = false;
    };
  }, [radio, key, read]);
  async function submit(form: HTMLFormElement) {
    if (!state?.writable || key !== state.key) return;
    const value = new FormData(form).get('value');
    if (typeof value !== 'string') return;
    const input = form.elements.namedItem('value');
    if (state.secret && input instanceof HTMLInputElement) input.value = '';
    setStatus('');
    setError('');
    if (
      await run({
        kind: 'device.configure',
        radio_id: radio,
        expected_revision: state.revision,
        change: { key, value },
      })
    ) {
      try {
        setState(await read(radio, key));
        setStatus(state.secret ? 'radio accepted the credential' : 'firmware setting verified');
      } catch (cause) {
        // catch-no-log-ok A failed readback is displayed inside this radio's management form.
        setError(describeFailure(cause));
      }
    }
  }
  async function clearWifi() {
    if (key !== 'wifi.ssid' || state?.key !== key || !state.supported) return;
    if (confirmClear !== state.revision) {
      setConfirmClear(state.revision);
      return;
    }
    setConfirmClear('');
    setStatus('');
    setError('');
    if (
      await run({ kind: 'device.wifi_clear', radio_id: radio, expected_revision: state.revision })
    ) {
      setStatus('saved wi-fi cleared · reboot required');
      try {
        setState(await read(radio, key));
      } catch (cause) {
        // catch-no-log-ok The successful receipt and any follow-up read failure are shown separately.
        setError(describeFailure(cause));
      }
    }
  }
  return (
    <form
      aria-label="firmware settings"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(e.currentTarget);
      }}
    >
      <fieldset disabled={disabled}>
        <legend>firmware settings</legend>
        <label>
          firmware control
          <select
            aria-label="firmware control"
            value={key}
            onChange={(e) => {
              setState(undefined);
              setConfirmClear('');
              setStatus('');
              setError('');
              setKey(e.target.value);
            }}
          >
            <option value="">choose a setting</option>
            {['device', 'radio', 'wifi', 'notify', 'retry'].map((group) => (
              <optgroup label={group} key={group}>
                {MESHCORE_COMPANION_SETTINGS.filter((s) => s.group === group).map((s) => (
                  <option value={s.key} key={s.key}>
                    {s.key}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        {error && <p role="alert">{error}</p>}
        {state?.key === key &&
          spec &&
          (state.supported ? (
            state.writable ? (
              <div key={state.revision}>
                <label>
                  {state.secret ? 'new credential' : 'value'}
                  {spec.kind === 'toggle' ? (
                    <select
                      name="value"
                      aria-label="setting value"
                      defaultValue={state.value ?? ''}
                      required
                    >
                      <option disabled value="">
                        choose a value
                      </option>
                      <option>on</option>
                      <option>off</option>
                    </select>
                  ) : (
                    <input
                      name="value"
                      aria-label="setting value"
                      type={state.secret ? 'password' : spec.kind === 'number' ? 'number' : 'text'}
                      autoComplete="off"
                      spellCheck={false}
                      defaultValue={state.value ?? ''}
                      min={spec.min}
                      max={spec.max}
                      step={spec.step}
                      maxLength={spec.maxLength}
                      required={key !== 'wifi.pwd'}
                    />
                  )}
                </label>
                {state.reboot_required && <p>firmware may need a restart for this change</p>}
                <button type="submit">apply firmware setting</button>
                {key === 'wifi.pwd' && <StationWifiReveal radio={radio} reveal={revealWifi} />}
                {key === 'wifi.ssid' && (
                  <>
                    <button type="button" onClick={() => void clearWifi()}>
                      {confirmClear === state.revision
                        ? 'confirm clear wi-fi'
                        : 'clear saved wi-fi'}
                    </button>
                    {confirmClear === state.revision && (
                      <p>clears the saved network name and password on this radio.</p>
                    )}
                  </>
                )}
              </div>
            ) : (
              <p>{state.value}</p>
            )
          ) : (
            <p>unavailable on this firmware</p>
          ))}
        {status && <p role="status">{status}</p>}
      </fieldset>
    </form>
  );
}
