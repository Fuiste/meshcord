import { useState } from 'react';

import type { StationDesktopApi } from '../../shared/stationDesktop';
import { type NotificationPolicy, notificationPolicy, policyKey } from './notificationPolicy';
import { describeFailure } from './StationWorkspace';

export function NotificationPreferences({
  api,
  profile,
}: {
  api: StationDesktopApi;
  profile: string;
}) {
  const [policy, setPolicy] = useState(() => notificationPolicy(profile)),
    [error, setError] = useState('');
  const save = (value: NotificationPolicy) => {
    localStorage.setItem(
      policyKey(profile),
      value.enabled ? (value.contents ? 'preview' : 'hidden') : 'off',
    );
    setPolicy(value);
    void api.clearNotifications(profile).catch((cause: unknown) => {
      setError(describeFailure(cause));
    });
  };
  return (
    <section className="station-notification-settings">
      <h2>desktop notifications</h2>
      <label>
        <input
          type="checkbox"
          checked={policy.enabled}
          onChange={(event) => {
            save({ ...policy, enabled: event.target.checked });
          }}
        />
        notify for unread conversations
      </label>
      <label>
        <input
          type="checkbox"
          checked={policy.contents}
          disabled={!policy.enabled}
          onChange={(event) => {
            save({ ...policy, contents: event.target.checked });
          }}
        />
        include conversation name and message preview
      </label>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
