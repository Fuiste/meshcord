import { useState } from 'react';

import type { DesktopContact } from '../../shared/stationContacts';
import type { StationDesktopApi } from '../../shared/stationDesktop';
import { permissionMask } from '../../shared/stationRadioAccess';
import { describeFailure } from './StationWorkspace';

const labels = {
  telemetry: 'basic telemetry',
  location: 'location telemetry',
  environment: 'environment telemetry',
  remote_cli: 'remote cli access',
} satisfies Record<keyof typeof permissionMask, string>;

export function StationContactPermissions({
  api,
  profile,
  radio,
  peer,
  connected,
  refresh,
}: {
  api: StationDesktopApi;
  profile: string;
  radio: string;
  peer: DesktopContact;
  connected: boolean;
  refresh: () => void;
}) {
  const [permission, setPermission] = useState<keyof typeof permissionMask>('telemetry');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const allowed = Boolean(peer.flags & permissionMask[permission]);
  async function toggle() {
    setError('');
    setBusy(true);
    try {
      await api.command(profile, {
        kind: 'contact.permission',
        command_id: crypto.randomUUID(),
        radio_id: radio,
        peer_key: peer.public_key,
        expected_flags: peer.flags,
        permission,
        allowed: !allowed,
      });
      refresh();
    } catch (cause) {
      // catch-no-log-ok Show the operator the station's conflict or handoff uncertainty.
      setError(describeFailure(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details>
      <summary>contact permissions</summary>
      <label>
        permission{' '}
        <select
          aria-label="permission"
          value={permission}
          disabled={busy}
          onChange={(e) => {
            setError('');
            setPermission(e.target.value as keyof typeof permissionMask);
          }}
        >
          {Object.entries(labels).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <p>{allowed ? 'allowed' : 'denied'} for this contact</p>
      <button
        type="button"
        disabled={busy || !connected || !peer.active}
        onClick={() => void toggle()}
      >
        {allowed ? 'deny' : 'allow'} {labels[permission]}
      </button>
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
