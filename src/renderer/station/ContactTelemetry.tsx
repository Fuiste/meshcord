import { useEffect, useRef, useState } from 'react';

import type { RepeaterDesktopApi } from '../../shared/stationRepeater';
import { describeFailure } from './describeFailure';
import { requestRepeaterOperation } from './repeaterReceipt';

export function ContactTelemetry({
  api,
  profile,
  radio,
  peer,
  onObserved,
}: {
  api: RepeaterDesktopApi;
  profile: string;
  radio: string;
  peer: string;
  onObserved: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('');
  const running = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      running.current?.abort();
      running.current = null;
    },
    [profile, radio, peer],
  );
  async function request() {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    setNotice('');
    try {
      const receipt = await requestRepeaterOperation(
        api,
        profile,
        {
          kind: 'node.telemetry',
          radio_id: radio,
          peer_key: peer,
          command_id: crypto.randomUUID(),
        },
        controller.signal,
      );
      if (receipt) {
        onObserved();
        setNotice('sensor reply received');
      }
    } catch (error) {
      // catch-no-log-ok the operator can inspect the request outcome inline.
      if (!controller.signal.aborted) setNotice(describeFailure(error));
    } finally {
      if (!controller.signal.aborted) {
        running.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <div>
      <button type="button" disabled={busy} onClick={() => void request()}>
        {busy ? 'waiting for sensors…' : 'request sensor readings'}
      </button>
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
