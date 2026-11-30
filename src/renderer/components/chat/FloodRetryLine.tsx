import { Effect } from 'effect';
import { useEffect, useMemo, useRef, useState } from 'react';

import { meshcordPublicKey, observeFloodChanges } from '@/renderer/lib/meshcore/floodAttempts';
import { resendQuietChannel } from '@/renderer/lib/meshcore/resendQuietChannel';
import { useIdentityStore } from '@/renderer/stores/identityStore';
import type { FloodAttempt } from '@/shared/meshcordFlood';

const evidence = {
  listening: 'listening for repeats',
  quiet: 'no repeats heard',
  heard: 'repeat heard',
  incomplete: 'observation incomplete',
};

export function FloodRetryLine({
  identity,
  channel,
  timestamp,
  messageId,
  connected,
  radioScope,
  currentChannelFingerprint,
}: {
  identity: string;
  channel: number;
  timestamp: number;
  messageId: string;
  connected: boolean;
  radioScope: string;
  currentChannelFingerprint: string | undefined;
}) {
  const radio = useIdentityStore((state) => state.identities[identity]?.signature);
  const key = useMemo(() => {
    const fullKey = meshcordPublicKey(radio);
    return fullKey ? { radio: fullKey, channel, timestamp } : null;
  }, [radio, channel, timestamp]);
  const [snapshot, setSnapshot] = useState<{ key: typeof key; history: FloodAttempt[] }>();
  const history = snapshot?.key === key ? snapshot.history : [];
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const claimed = useRef(false);

  useEffect(() => {
    let generation = 0;
    const journal = window.meshcord?.flood;
    if (!key || !journal) return;
    const refresh = () => {
      const current = ++generation;
      void journal.read(key).then(
        (rows) => {
          if (current === generation) setSnapshot({ key, history: rows });
        },
        () => {
          if (current === generation) setSnapshot({ key, history: [] });
        },
      );
    };
    const unsubscribe = observeFloodChanges(key, refresh);
    refresh();
    return () => {
      generation++;
      unsubscribe();
    };
  }, [key]);

  const last = history.at(-1);
  if (!key || !last) return null;
  const retry = async () => {
    if (claimed.current || !connected) return;
    claimed.current = true;
    setWorking(true);
    setError('');
    try {
      await Effect.runPromise(resendQuietChannel(key, identity, messageId, radioScope));
    } catch (cause) {
      // catch-no-log-ok The retry control displays the failure in this message row.
      setError(cause instanceof Error ? cause.message : 're-send unavailable');
    } finally {
      claimed.current = false;
      setWorking(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span aria-live="polite">{evidence[last.outcome]}</span>
      {last.outcome === 'quiet' && !history.some((row) => row.outcome === 'heard') && (
        <button
          type="button"
          disabled={!connected || working || currentChannelFingerprint !== last.channelFingerprint}
          className="rounded border border-amber-500/60 px-2 py-1 text-amber-300 disabled:opacity-50"
          onClick={(event) => {
            event.stopPropagation();
            void retry();
          }}
        >
          re-send message
        </button>
      )}
      <details>
        <summary className="cursor-pointer">attempt {last.sequence}</summary>
        <ol>
          {history.map((attempt) => (
            <li key={attempt.sequence}>
              attempt {attempt.sequence} · {evidence[attempt.outcome]}
            </li>
          ))}
        </ol>
        <span>recipient delivery unknown</span>
      </details>
      {error && (
        <span role="alert" className="text-orange-400">
          {error}
        </span>
      )}
    </div>
  );
}
