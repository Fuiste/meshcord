import { useEffect, useState } from 'react';

import type { StationDesktopApi } from '../../shared/stationDesktop';
import type { HeardRelays } from '../../shared/stationHeardRelays';
import type { ChatRow } from './stationMessageWire';
import { describeFailure } from './StationWorkspace';

export function HeardRepeaterList({
  api,
  profile,
  message,
  count,
  attempt,
}: {
  api: Pick<StationDesktopApi, 'heardRelays'>;
  profile: string;
  message: string;
  count?: number;
  attempt: ChatRow['latest_attempt'];
}) {
  const [result, setResult] = useState<HeardRelays | string>();
  useEffect(() => {
    let current = true;
    void api.heardRelays(profile, message).then(
      (value) => {
        if (current) setResult(value);
      },
      (error: unknown) => {
        if (current) setResult(describeFailure(error));
      },
    );
    return () => {
      current = false;
    };
  }, [api, profile, message, count, attempt?.attempt, attempt?.state]);

  return (
    <section aria-label="repeaters heard" className="station-heard-relays">
      <h3>repeaters heard</h3>
      {result === undefined ? (
        <p role="status">loading…</p>
      ) : typeof result === 'string' ? (
        <p role="status">{result}</p>
      ) : result.groups.length === 0 ? (
        <p>
          {attempt?.state === 'heard'
            ? 'repeater details were not retained.'
            : 'no matching captures recorded.'}
        </p>
      ) : (
        <>
          <p>last hop of each captured repeat. names are local contact matches.</p>
          {result.groups.map((group) => (
            <div key={group.attempt ?? 'shared'}>
              <h4>
                {group.attempt === null
                  ? 'shared by multiple attempts'
                  : 'attempt ' + String(group.attempt)}
              </h4>
              <ul>
                {group.relays.map((relay) => (
                  <li key={relay.prefix ?? 'missing'}>
                    <span>
                      <strong>
                        {relay.prefix === null
                          ? 'path unavailable'
                          : relay.resolution === 'ambiguous'
                            ? 'ambiguous repeater'
                            : (relay.name ?? 'unknown repeater')}
                      </strong>
                      {relay.prefix && <code>{relay.prefix}</code>}
                    </span>
                    <span
                      aria-label={
                        String(relay.captures) + (relay.captures === 1 ? ' capture' : ' captures')
                      }
                    >
                      {relay.captures}×
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
