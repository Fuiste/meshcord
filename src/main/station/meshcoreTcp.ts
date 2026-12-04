import { Effect, type Scope } from 'effect';

import {
  decodeChannel,
  decodeMessage,
  decodeSelf,
  isCompanionMessage,
  makeChannelSend,
  type MeshcoreStationChannel,
  type MeshcoreStationMessage,
  response,
} from './meshcoreFrames';
import {
  asMeshcoreError,
  MeshcoreLink,
  MeshcoreTcpError,
  type MeshcoreTcpTarget,
} from './meshcoreLink';
import { meshcoreRxGroupDigest, meshcoreSentGroupDigest } from './meshcoreRepeat';

export type { MeshcoreStationChannel, MeshcoreStationMessage } from './meshcoreFrames';
export {
  MeshcoreTcpError,
  type MeshcoreTcpTarget,
  validateMeshcoreTcpTarget,
} from './meshcoreLink';
export { meshcoreRxGroupDigest } from './meshcoreRepeat';

export interface MeshcoreStationRxLog {
  readonly radioId: string;
  readonly observedAt: number;
  readonly snr: number;
  readonly rssi: number;
  readonly raw: Uint8Array;
  readonly groupDigest?: string;
}

export interface MeshcoreTcpHandlers {
  readonly onMessage: (message: MeshcoreStationMessage) => void | Promise<void>;
  readonly onRxLog?: (event: MeshcoreStationRxLog) => void | Promise<void>;
  readonly onDisconnect: (error: Error) => void;
}

export interface MeshcoreTcpSession {
  readonly radioId: string;
  readonly name: string;
  readonly channels: readonly MeshcoreStationChannel[];
  startReceiving(): void;
  channelDigest(slot: number, fingerprint: string, text: string, timestampSeconds: number): string;
  sendChannel(
    slot: number,
    fingerprint: string,
    text: string,
    timestampSeconds: number,
  ): Promise<void>;
  close(): void;
}

async function readChannel(link: MeshcoreLink, slot: number) {
  const packet = await link.request(Buffer.from([31, slot]), (code) => code === response.channel);
  const channel = decodeChannel(packet, slot);
  return channel && { channel, secret: Buffer.from(packet.subarray(34, 50)) };
}

async function discoverChannels(link: MeshcoreLink) {
  const channels = new Map<number, MeshcoreStationChannel>();
  const secrets = new Map<number, Buffer>();
  const info = await link.request(Buffer.from([22, 3]), (code) => code === response.device);
  if (info.length < 2) throw new Error('Truncated MeshCore device information');
  const capacity = info[1] >= 3 && info[3] > 0 ? info[3] : undefined;
  for (let slot = 0; slot < (capacity ?? 256); slot++) {
    try {
      const entry = await readChannel(link, slot);
      if (entry) {
        channels.set(slot, entry.channel);
        secrets.set(slot, entry.secret);
      }
    } catch (cause) {
      if (capacity === undefined && cause instanceof MeshcoreTcpError && cause.radioError === 2)
        break;
      throw cause;
    }
  }
  return { channels, secrets };
}

export async function connectMeshcoreTcp(
  target: MeshcoreTcpTarget,
  handlers: MeshcoreTcpHandlers,
  signal?: AbortSignal,
): Promise<MeshcoreTcpSession> {
  interface InboxFrame {
    frame: Buffer;
    observedAt: number;
  }
  let session: MeshcoreTcpSession | undefined;
  let terminal: MeshcoreTcpError | undefined;
  let started = false;
  let dirty = false;
  let pulling = false;
  let closing = false;
  let pendingDeliveries = 0;
  let delivered: Promise<void> = Promise.resolve();
  const early: InboxFrame[] = [];
  let decode: (event: InboxFrame) => void | Promise<void>;

  function deliver(event: InboxFrame): void {
    pendingDeliveries++;
    delivered = delivered
      .then(() => (closing ? undefined : decode(event)))
      .catch((cause: unknown) => {
        link.close(asMeshcoreError(cause));
      })
      .finally(() => {
        pendingDeliveries--;
      });
  }

  function receive(frame: Buffer, observedAt: number): void {
    if (terminal) return;
    if (frame[0] === response.waiting) {
      requestInbox();
    } else if (isCompanionMessage(frame[0]) || frame[0] === response.rxLog) {
      if (early.length + pendingDeliveries >= 512)
        throw new Error('MeshCore receive backlog exceeded');
      const event = { frame, observedAt };
      if (started) deliver(event);
      else early.push(event);
    }
  }

  function requestInbox(): void {
    dirty = true;
    if (!started || pulling || terminal) return;
    pulling = true;
    void (async () => {
      // A waiting push received while requesting the final slot must trigger another pull.
      while (dirty && !terminal) {
        dirty = false;
        const result = await link.serialize(() =>
          link.request(
            Buffer.from([10]),
            (code) => code === response.empty || isCompanionMessage(code),
          ),
        );
        if (result[0] !== response.empty) dirty = true;
        await delivered;
      }
    })()
      .catch((cause: unknown) => {
        link.close(asMeshcoreError(cause));
      })
      .finally(() => {
        pulling = false;
        if (dirty && !terminal) requestInbox();
      });
  }

  const link = new MeshcoreLink(receive, (error) => {
    terminal = error;
    if (session && !closing) handlers.onDisconnect(error);
  });
  const cancel = () => {
    link.close(
      new MeshcoreTcpError({ code: 'disconnected', message: 'MeshCore connection cancelled' }),
    );
  };
  try {
    await link.connect(target, signal);
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    const request = Buffer.concat([Buffer.from([1, 1, 0, 0, 0, 0, 0, 0]), Buffer.from('Meshcord')]);
    const { radioId, name } = decodeSelf(
      await link.request(request, (code) => code === response.self),
    );
    const { channels, secrets } = await discoverChannels(link);
    if (terminal) throw terminal;
    decode = ({ frame, observedAt }) => {
      if (frame[0] !== response.rxLog)
        return handlers.onMessage(decodeMessage(frame, radioId, channels, observedAt));
      if (frame.length < 4) throw new Error('Truncated MeshCore RX log');
      if (handlers.onRxLog) {
        const raw = frame.subarray(3);
        return handlers.onRxLog({
          radioId,
          observedAt,
          snr: frame.readInt8(1) / 4,
          rssi: frame.readInt8(2),
          raw,
          groupDigest: meshcoreRxGroupDigest(raw, radioId),
        });
      }
    };
    function verify(slot: number, fingerprint: string) {
      const known = channels.get(slot);
      if (known?.fingerprint !== fingerprint)
        throw new MeshcoreTcpError({
          code: 'rejected',
          message: 'MeshCore channel identity changed',
        });
    }
    function prepare(slot: number, text: string, timestampSeconds: number) {
      try {
        return makeChannelSend(slot, timestampSeconds, text, name);
      } catch (cause) {
        throw new MeshcoreTcpError({
          code: 'invalid',
          message: cause instanceof Error ? cause.message : 'Invalid MeshCore message',
        });
      }
    }
    session = {
      radioId,
      name,
      channels: Array.from(channels.values()),
      startReceiving() {
        if (started || terminal) return;
        started = true;
        for (const event of early.splice(0)) deliver(event);
        requestInbox();
      },
      channelDigest(slot, fingerprint, text, timestampSeconds) {
        if (terminal) throw terminal;
        verify(slot, fingerprint);
        prepare(slot, text, timestampSeconds);
        const secret = secrets.get(slot);
        if (!secret)
          throw new MeshcoreTcpError({ code: 'rejected', message: 'Missing MeshCore channel key' });
        return meshcoreSentGroupDigest(secret, name, text, timestampSeconds);
      },
      async sendChannel(slot, fingerprint, text, timestampSeconds) {
        verify(slot, fingerprint);
        const packet = prepare(slot, text, timestampSeconds);
        await link.serialize(async () => {
          const current = await readChannel(link, slot);
          if (current?.channel.fingerprint !== fingerprint)
            throw new MeshcoreTcpError({
              code: 'rejected',
              message: 'MeshCore channel changed before send',
            });
          await link.request(packet, (code) => code === response.ok, true);
        });
      },
      close() {
        closing = true;
        early.length = 0;
        for (const key of secrets.values()) key.fill(0);
        link.close();
      },
    };
    return session;
  } catch (cause) {
    closing = true;
    const error = asMeshcoreError(cause);
    link.close(error);
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

/** The station owns the radio socket for the lifetime of its connection scope. */
export function openMeshcoreTcp(
  target: MeshcoreTcpTarget,
  handlers: MeshcoreTcpHandlers,
): Effect.Effect<MeshcoreTcpSession, MeshcoreTcpError, Scope.Scope> {
  return Effect.acquireRelease(
    Effect.tryPromise({
      try: (signal) => connectMeshcoreTcp(target, handlers, signal),
      catch: asMeshcoreError,
    }),
    (session) =>
      Effect.sync(() => {
        session.close();
      }),
    { interruptible: true },
  );
}
