import { useState } from 'react';

import type { IdentityArchives } from '../../shared/stationIdentity';
import { describeFailure, type RunCommand } from './StationWorkspace';

export interface IdentityActions {
  list: () => Promise<IdentityArchives>;
  inspect: (device: string) => Promise<{ radio_id: string; device_id: string }>;
}
export function StationIdentity({
  device,
  radio,
  actions,
  disabled,
  run,
}: {
  device: string;
  radio?: string;
  actions: IdentityActions;
  disabled: boolean;
  run: RunCommand;
}) {
  const [opened, open] = useState(false),
    [busy, working] = useState(false),
    [message, report] = useState(''),
    [archives, setArchives] = useState<IdentityArchives['archives']>([]),
    [desired, choose] = useState(''),
    [actual, inspected] = useState('');
  const act = async (work: () => Promise<void>) => {
    if (disabled || busy) return;
    working(true);
    report('');
    try {
      await work();
    } catch (cause) {
      // catch-no-log-ok The user sees the station's bounded operation error.
      report(describeFailure(cause));
    } finally {
      working(false);
    }
  };
  return (
    <section aria-label="radio identity">
      <button
        aria-expanded={opened}
        onClick={() => {
          open(!opened);
          choose('');
          inspected('');
          if (!opened)
            void act(async () => {
              setArchives((await actions.list()).archives);
            });
        }}
      >
        identity backups
      </button>
      {opened && (
        <div>
          <p>backups use this windows account’s encryption and stay in this station profile.</p>
          {radio && (
            <button
              disabled={disabled || busy}
              onClick={() =>
                void act(async () => {
                  if (await run({ kind: 'identity.backup', radio_id: radio })) {
                    setArchives((await actions.list()).archives);
                    report('identity backed up');
                  }
                })
              }
            >
              back up this identity
            </button>
          )}
          {archives.length > 0 && (
            <>
              <label>
                saved identity
                <select
                  value={desired}
                  onChange={(e) => {
                    choose(e.target.value);
                    inspected('');
                    report('');
                  }}
                >
                  <option value="">select a backup</option>
                  {archives.map((a) => (
                    <option key={a.radio_id} value={a.radio_id}>
                      {a.radio_id} · {new Date(a.saved_at).toLocaleDateString()}
                    </option>
                  ))}
                </select>
              </label>
              <button
                disabled={disabled || busy || !desired}
                onClick={() =>
                  void act(async () => {
                    inspected((await actions.inspect(device)).radio_id);
                  })
                }
              >
                inspect restore target
              </button>
              {actual && desired && (
                <div>
                  <p>
                    current identity <code>{actual}</code>
                  </p>
                  <p>
                    restore identity <code>{desired}</code>
                  </p>
                  <p>
                    restoring writes the saved identity to this device and closes its radio
                    connection.
                  </p>
                  <button
                    disabled={disabled || busy}
                    onClick={() =>
                      void act(async () => {
                        if (
                          await run({
                            kind: 'identity.restore',
                            radio_id: actual,
                            device_id: device,
                            backup_radio_id: desired,
                          })
                        ) {
                          inspected('');
                          choose('');
                          report('identity verified · reconnect this device');
                        }
                      })
                    }
                  >
                    restore selected identity
                  </button>
                </div>
              )}
            </>
          )}
          {message && <p role="status">{message}</p>}
        </div>
      )}
    </section>
  );
}
