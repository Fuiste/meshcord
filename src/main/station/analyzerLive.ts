import { WebSocket } from 'undici';

import { analyzerAgent } from './analyzerHttp';

/** WebSocket messages are wake-ups only. The same bounded REST read handles loss and reconnect. */
export function analyzerWakeups(baseUrl: string) {
  let socket: WebSocket | undefined;
  let opening = false,
    disposed = false,
    dirty = false,
    lastConnect = 0;
  let notify: (() => void) | undefined;
  let release: (() => Promise<void>) | undefined;
  async function connect() {
    if (opening || socket || disposed || Date.now() - lastConnect < 60_000) return;
    opening = true;
    lastConnect = Date.now();
    try {
      const url = new URL(baseUrl + '/ws');
      const agent = await analyzerAgent(url);
      if (disposed) {
        await agent.destroy();
        return;
      }
      release = () => agent.destroy();
      url.protocol = 'wss:';
      const ws = new WebSocket(url, { dispatcher: agent });
      socket = ws;
      ws.onmessage = (evt) => {
        if (typeof evt.data !== 'string' || evt.data.length > 65_536) return;
        try {
          const envelope: unknown = JSON.parse(evt.data);
          if (
            envelope &&
            typeof envelope === 'object' &&
            'type' in envelope &&
            envelope.type === 'message'
          ) {
            dirty = true;
            notify?.();
          }
        } catch {
          /* catch-no-log-ok Non-JSON extensions cannot advance a channel. */
        }
      };
      ws.onerror = () => {
        ws.close();
      };
      ws.onclose = () => {
        socket = undefined;
        release = undefined;
        void agent.destroy().catch(() => undefined);
      };
    } catch {
      // catch-no-log-ok Deployments without a live endpoint continue on the REST poll.
      if (release) await release().catch(() => undefined);
      release = undefined;
    } finally {
      opening = false;
    }
  }
  return {
    async wait(signal: AbortSignal) {
      signal.throwIfAborted();
      void connect();
      if (!dirty)
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            notify = undefined;
            signal.removeEventListener('abort', done);
            resolve();
          };
          const timer = setTimeout(done, 30_000);
          notify = done;
          signal.addEventListener('abort', done, { once: true });
        });
      dirty = false;
    },
    async close() {
      disposed = true;
      notify?.();
      socket?.close();
      await release?.().catch(() => undefined);
    },
  };
}
