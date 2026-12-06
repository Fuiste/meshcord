import { useState } from 'react';

import type { RepeaterMaintenanceKind } from '../../shared/stationRepeater';

interface Props {
  disabled: boolean;
  run: (kind: RepeaterMaintenanceKind) => Promise<void>;
  result: Record<string, unknown>;
}
const aclRoles = ['guest', 'read only', 'read/write', 'administrator'];
export function RepeaterMaintenance({ disabled, run, result }: Props) {
  const [confirm, setConfirm] = useState(false);
  return (
    <fieldset disabled={disabled} className="node-maintenance">
      <legend>repeater administration</legend>
      <div className="station-net-actions">
        <button type="button" onClick={() => void run('repeater.access_list')}>
          read access list
        </button>
        <button type="button" onClick={() => void run('repeater.advert')}>
          send local advert
        </button>
        <button type="button" onClick={() => void run('repeater.sync_clock')}>
          sync clock
        </button>
        <button
          type="button"
          aria-expanded={confirm}
          onClick={() => {
            setConfirm(!confirm);
          }}
        >
          reboot repeater
        </button>
      </div>
      {confirm && (
        <div role="group" aria-label="confirm repeater restart">
          <p>restarting this repeater interrupts relaying and ends your session.</p>
          <button
            type="button"
            onClick={() => {
              setConfirm(false);
            }}
          >
            cancel
          </button>
          <button
            type="button"
            onClick={() => {
              setConfirm(false);
              void run('repeater.reboot');
            }}
          >
            confirm restart
          </button>
        </div>
      )}
      {typeof result.message === 'string' && <p role="status">{result.message}</p>}
      {Array.isArray(result.entries) && (
        <div>
          <h4>reported access list</h4>
          {result.entries.length ? (
            <ul>
              {result.entries.map((item: unknown, i) => {
                if (
                  !item ||
                  typeof item !== 'object' ||
                  !('prefix' in item) ||
                  typeof item.prefix !== 'string' ||
                  !('permissions' in item) ||
                  typeof item.permissions !== 'number'
                )
                  return null;
                return (
                  <li key={i}>
                    <code>{item.prefix}…</code> · {aclRoles[item.permissions & 3]} · flags{' '}
                    {item.permissions}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p>no entries in this reply</p>
          )}
        </div>
      )}
    </fieldset>
  );
}
