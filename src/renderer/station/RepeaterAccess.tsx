import { useEffect, useState } from 'react';

import type {
  RepeaterCredentialLogin,
  RepeaterCredentialRole,
  RepeaterDesktopApi,
} from '../../shared/stationRepeater';
import { describeFailure } from './describeFailure';

export type RepeaterLogin =
  { readonly mode: 'once'; readonly password: string } | RepeaterCredentialLogin;

interface Props {
  api: RepeaterDesktopApi;
  profile: string;
  radio: string;
  peer: string;
  access?: {
    role: string | null;
    available: boolean;
    pending: boolean;
    login: (choice: RepeaterLogin) => void;
    logout: () => void;
  };
}

export function RepeaterAccess({ api, profile, radio, peer, access }: Props) {
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [saved, setSaved] = useState<readonly RepeaterCredentialRole[]>([]);
  const [forgetting, setForgetting] = useState<RepeaterCredentialRole | null>(null);
  const [error, setError] = useState('');
  const busy = access?.pending || forgetting !== null;
  const role = access?.role;

  useEffect(() => {
    let current = true;
    void api.repeaterSavedRoles(profile, radio, peer).then(
      (roles) => {
        if (current) setSaved(roles);
      },
      (cause: unknown) => {
        if (current) setError(describeFailure(cause));
      },
    );
    return () => {
      current = false;
    };
  }, [api, profile, radio, peer, role]);

  async function forget(slot: RepeaterCredentialRole) {
    setError('');
    setForgetting(slot);
    try {
      await api.repeaterForgetPassword(profile, radio, peer, slot);
      setSaved((roles) => roles.filter((entry) => entry !== slot));
    } catch (cause) {
      // catch-no-log-ok The desktop client reports credential store errors in place.
      setError(describeFailure(cause));
    } finally {
      setForgetting(null);
    }
  }
  function signIn(choice: RepeaterLogin) {
    setPassword('');
    setRemember(false);
    setError('');
    access?.login(choice);
  }

  return (
    <>
      {saved.length > 0 && (
        <fieldset className="repeater-saved" disabled={busy}>
          <legend>saved on this device</legend>
          {saved.map((slot) => (
            <div className="repeater-saved-row" key={slot}>
              <span>{slot}</span>
              {access && !role && (
                <button
                  type="button"
                  aria-label={'log in as saved ' + slot}
                  disabled={!access.available}
                  onClick={() => {
                    signIn({ mode: 'saved', role: slot });
                  }}
                >
                  log in
                </button>
              )}
              <button
                type="button"
                aria-label={'forget saved ' + slot + ' password'}
                onClick={() => void forget(slot)}
              >
                forget
              </button>
            </div>
          ))}
        </fieldset>
      )}
      {access?.available && (
        <fieldset className="station-repeater-access" disabled={busy}>
          <legend className="station-net-sr">access</legend>
          {role ? (
            <button type="button" onClick={access.logout}>
              log out
            </button>
          ) : (
            <form
              className="repeater-login"
              onSubmit={(event) => {
                event.preventDefault();
                signIn({ mode: remember && password ? 'remember' : 'once', password });
              }}
            >
              <div className="station-repeater-access">
                <label>
                  repeater password
                  <input
                    type="password"
                    autoComplete="off"
                    maxLength={15}
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value);
                    }}
                  />
                </label>
                <button type="submit">log in</button>
              </div>
              <label className="repeater-remember">
                <input
                  type="checkbox"
                  checked={remember && Boolean(password)}
                  disabled={!password}
                  onChange={(event) => {
                    setRemember(event.target.checked);
                  }}
                />
                remember on this device
              </label>
            </form>
          )}
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
