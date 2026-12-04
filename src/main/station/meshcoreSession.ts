import { Effect, type Scope } from 'effect';

import { asMeshcoreError, MeshcoreCompanionError, MeshcoreLink } from './meshcoreByteLink';
import {
  decodeMeshcoreAck,
  type MeshcoreAck,
  type MeshcoreSendReceipt,
  type MeshcoreStationContact,
  readMeshcoreContacts,
  sendMeshcoreDirect,
} from './meshcoreContacts';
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
import { decodeRadioMedia, meshcoreMediaTransport, type RadioMediaFrame } from './meshcoreMedia';
import { remoteLease } from './meshcoreRemoteLease';
import { meshcoreRxGroupDigest, meshcoreSentGroupDigest } from './meshcoreRepeat';
import { roomLink } from './meshcoreRooms';
import { type MeshcoreRadioStats, pollMeshcoreStats } from './meshcoreStats';
import type { MeshcoreByteTransport } from './meshcoreTransport';

export interface MeshcoreStationRxLog {
  readonly radioId: string;
  readonly observedAt: number;
  readonly snr: number;
  readonly rssi: number;
  readonly raw: Uint8Array;
  readonly groupDigest?: string;
}

export interface MeshcoreHandlers {
  readonly onMedia?: (frame: RadioMediaFrame) => void | Promise<void>;
  readonly onAck?: (event: MeshcoreAck) => void | Promise<void>;
  readonly onMessage: (message: MeshcoreStationMessage) => void | Promise<void>;
  readonly onRxLog?: (event: MeshcoreStationRxLog) => void | Promise<void>;
  readonly onDisconnect: (error: Error) => void;
}

export interface MeshcoreSession extends ReturnType<typeof meshcoreMediaTransport> {
  readonly rooms: ReturnType<typeof roomLink>;
  contacts(): Promise<readonly MeshcoreStationContact[]>;
  sendDirect(
    publicKey: string,
    text: string,
    timestampSeconds: number,
  ): Promise<MeshcoreSendReceipt>;
  readonly frequencyHz?: number;
  readonly bandwidthHz?: number;
  pollRadioStats(): Promise<MeshcoreRadioStats>;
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
  close(): Promise<void>;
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
      if (
        capacity === undefined &&
        cause instanceof MeshcoreCompanionError &&
        cause.radioError === 2
      )
        break;
      throw cause;
    }
  }
  return { channels, secrets, firmwareVersion: info[1] };
}

export async function connectMeshcoreTransport(
  transport: MeshcoreByteTransport,
  handlers: MeshcoreHandlers,
  signal?: AbortSignal,
): Promise<MeshcoreSession> {
  interface InboxFrame {
    frame: Buffer;
    observedAt: number;
  }
  let session: MeshcoreSession | undefined;
  let terminal: MeshcoreCompanionError | undefined;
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
    if (rooms.accept(frame)) return;
    if (frame[0] === response.waiting) {
      requestInbox();
    } else if (
      isCompanionMessage(frame[0]) ||
      frame[0] === response.rxLog ||
      frame[0] === 0x82 ||
      frame[0] === 27 ||
      frame[0] === 0x84
    ) {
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
            (code) => code === response.empty || isCompanionMessage(code) || code === 27,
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

  const link = new MeshcoreLink(transport, receive, (error) => {
    terminal = error;
    rooms.close();
    if (session && !closing)
      void delivered.then(() => {
        if (!closing) handlers.onDisconnect(error);
      });
  });
  const rooms = roomLink(link, remoteLease());
  const cancel = () => {
    link.close(
      new MeshcoreCompanionError({
        code: 'disconnected',
        message: 'MeshCore connection cancelled',
      }),
    );
  };
  try {
    await link.connect(signal);
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    const request = Buffer.concat([Buffer.from([1, 1, 0, 0, 0, 0, 0, 0]), Buffer.from('Meshcord')]);
    const self = decodeSelf(await link.request(request, (code) => code === response.self));
    const { radioId, name } = self;
    const { channels, secrets, firmwareVersion } = await discoverChannels(link);
    if (terminal) throw terminal;
    decode = ({ frame, observedAt }) => {
      if (frame[0] === 27 || frame[0] === 0x84) {
        const media = decodeRadioMedia(frame, radioId, observedAt);
        return media ? handlers.onMedia?.(media) : undefined;
      }
      if (frame[0] === 0x82) return handlers.onAck?.(decodeMeshcoreAck(frame, radioId, observedAt));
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
        throw new MeshcoreCompanionError({
          code: 'rejected',
          message: 'MeshCore channel identity changed',
        });
    }
    function prepare(slot: number, text: string, timestampSeconds: number) {
      try {
        return makeChannelSend(slot, timestampSeconds, text, name);
      } catch (cause) {
        throw new MeshcoreCompanionError({
          code: 'invalid',
          message: cause instanceof Error ? cause.message : 'Invalid MeshCore message',
        });
      }
    }
    session = {
      rooms,
      ...self,
      ...meshcoreMediaTransport(link, firmwareVersion, radioId),
      pollRadioStats: () => pollMeshcoreStats(link, firmwareVersion),
      contacts: () => link.serialize(() => readMeshcoreContacts(link)),
      sendDirect: (publicKey, text, timestampSeconds) =>
        sendMeshcoreDirect(link, publicKey, text, timestampSeconds, (key) => {
          const role = rooms.role(key);
          return role === 'readwrite' || role === 'admin';
        }),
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
          throw new MeshcoreCompanionError({
            code: 'rejected',
            message: 'Missing MeshCore channel key',
          });
        return meshcoreSentGroupDigest(secret, name, text, timestampSeconds);
      },
      async sendChannel(slot, fingerprint, text, timestampSeconds) {
        verify(slot, fingerprint);
        const packet = prepare(slot, text, timestampSeconds);
        await link.serialize(async () => {
          const current = await readChannel(link, slot);
          if (current?.channel.fingerprint !== fingerprint)
            throw new MeshcoreCompanionError({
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
        return link.released;
      },
    };
    return session;
  } catch (cause) {
    closing = true;
    const error = asMeshcoreError(cause);
    link.close(error);
    await link.released;
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

/** A scope waits until the underlying port is unlocked before releasing its station. */
export function scopedMeshcoreSession(
  acquire: (signal: AbortSignal) => Promise<MeshcoreSession>,
): Effect.Effect<MeshcoreSession, MeshcoreCompanionError, Scope.Scope> {
  return Effect.acquireRelease(
    Effect.tryPromise({ try: acquire, catch: asMeshcoreError }),
    (session) => Effect.promise(() => session.close()),
    { interruptible: true },
  );
}
