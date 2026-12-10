import { createHash } from 'node:crypto';

import { Effect, type Scope } from 'effect';

import { encodeMeshcoreGroupText } from '../../shared/meshcoreGroupText';
import type { ContactPermission } from '../../shared/stationRadioAccess';
import { companionScope } from './channelScope';
import { setContactPermission } from './contactPermissions';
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
import { companionIdentity } from './meshcoreIdentity';
import { decodeRadioMedia, meshcoreMediaTransport, type RadioMediaFrame } from './meshcoreMedia';
import { remoteLease } from './meshcoreRemoteLease';
import { groupReading, meshcoreSentGroupDigest } from './meshcoreRepeat';
import { repeaterLink } from './meshcoreRepeater';
import { roomLink } from './meshcoreRooms';
import { channelRotation, nextInboxFrame, queuedSlot } from './meshcoreRotation';
import { advertImporter } from './meshcoreSaveAdvert';
import { radioAdmin, selfQuery } from './meshcoreSettings';
import { type MeshcoreRadioStats, pollMeshcoreStats } from './meshcoreStats';
import type { MeshcoreByteTransport } from './meshcoreTransport';
import type { AirReading } from './messageAir';

export interface MeshcoreStationRxLog {
  readonly radioId: string;
  readonly observedAt: number;
  readonly snr: number;
  readonly rssi: number;
  readonly raw: Uint8Array;
  readonly groupDigest?: string;
  readonly groupReading?: AirReading;
}

export interface MeshcoreHandlers {
  readonly onScopeOverride?: (radio: string, pending: boolean) => Promise<void>;
  readonly onRotationGuard?: (radio: string, slot: number, guarded: boolean) => Promise<void>;
  readonly onUnassignedData?: (event: {
    radioId: string;
    slot: number;
    observedAt: number;
    digest: string;
  }) => Promise<void>;
  readonly onMedia?: (frame: RadioMediaFrame) => void | Promise<void>;
  readonly onAck?: (event: MeshcoreAck) => void | Promise<void>;
  readonly onMessage: (message: MeshcoreStationMessage) => void | Promise<void>;
  readonly onRxLog?: (event: MeshcoreStationRxLog) => void | Promise<void>;
  readonly onReceiveGap?: (reason: 'write_failed' | 'drain_timeout', pending: number) => void;
  readonly onDisconnect: (error: Error) => void;
}

export interface MeshcoreSession extends ReturnType<typeof meshcoreMediaTransport> {
  readonly identity: ReturnType<typeof companionIdentity>;
  readonly settings: ReturnType<typeof radioAdmin>;
  readonly rooms: ReturnType<typeof roomLink>;
  readonly repeaters: ReturnType<typeof repeaterLink>;
  setContactPermission(command: ContactPermission): Promise<number>;
  saveAdvert(radio: string, peer: string, raw: Uint8Array | null): Promise<MeshcoreStationContact>;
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
  startReceiving(recover?: readonly number[]): Promise<void>;
  channelDigest(slot: number, fingerprint: string, text: string, timestampSeconds: number): string;
  sendChannel(
    slot: number,
    fingerprint: string,
    text: string,
    timestampSeconds: number,
    channelScope?: string,
  ): Promise<void>;
  restoreChannelScope(): Promise<void>;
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
  let verifiedCapacity = 0;
  for (let slot = 0; slot < (capacity ?? 256); slot++) {
    try {
      const entry = await readChannel(link, slot);
      verifiedCapacity = slot + 1;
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
  return { channels, secrets, firmwareVersion: info[1], capacity: verifiedCapacity };
}

export async function connectMeshcoreTransport(
  transport: MeshcoreByteTransport,
  handlers: MeshcoreHandlers,
  signal?: AbortSignal,
): Promise<MeshcoreSession> {
  interface InboxFrame {
    frame: Buffer;
    observedAt: number;
    transition?: boolean;
  }
  let session: MeshcoreSession | undefined;
  let changingIdentity = false;
  let terminal: MeshcoreCompanionError | undefined;
  let started = false;
  let dirty = false;
  let pulling = false;
  let closing = false;
  let abandoned = false;
  let drained: Promise<void> | undefined;
  let pendingDeliveries = 0;
  let delivered: Promise<void> = Promise.resolve();
  const early: InboxFrame[] = [];
  let decode: (event: InboxFrame) => void | Promise<void>;

  function deliver(event: InboxFrame): void {
    const slot = queuedSlot(event.frame);
    event.transition = slot !== undefined && rotation.guarded.has(slot);
    pendingDeliveries++;
    delivered = delivered
      .then(() => (abandoned ? undefined : decode(event)))
      .catch((cause: unknown) => {
        handlers.onReceiveGap?.('write_failed', pendingDeliveries);
        link.close(asMeshcoreError(cause));
      })
      .finally(() => {
        pendingDeliveries--;
      });
  }

  // The wire is closed before draining, so no later frame can extend this deadline.
  function drain() {
    if (drained) return drained;
    if (!pendingDeliveries) return Promise.resolve();
    drained = new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        abandoned = true;
        handlers.onReceiveGap?.('drain_timeout', pendingDeliveries);
        resolve();
      }, 5000);
      void delivered.then(() => {
        clearTimeout(timer);
        resolve();
      });
    });
    return drained;
  }

  function receive(frame: Buffer, observedAt: number): void {
    if (terminal || changingIdentity) return;
    if (frame[0] === 0x8a) {
      adverts.accept(frame);
      return;
    }
    if (rooms.accept(frame) || repeaters.accept(frame)) return;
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
        const result = await link.serialize(() => nextInboxFrame(link));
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
    repeaters.close();
    if (session && !closing)
      void drain().then(() => {
        if (!closing) handlers.onDisconnect(error);
      });
  });
  const exclusive = remoteLease();
  const adverts = advertImporter(link);
  const rooms = roomLink(link, exclusive);
  const mayPostToRoom = (key: string) => {
    const role = rooms.role(key);
    return role === 'readwrite' || role === 'admin';
  };
  const repeaters = repeaterLink(link, exclusive, (key) => rooms.role(key, 2), rooms.invalidate);
  let ownerId = '';
  const rotation = channelRotation(
    link,
    async () => {
      await delivered;
      if (terminal) throw terminal;
    },
    async (slot, guarded) => {
      await handlers.onRotationGuard?.(ownerId, slot, guarded);
    },
  );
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
    let self = decodeSelf(await link.request(selfQuery, (code) => code === response.self));
    const { radioId } = self;
    ownerId = radioId;
    const { channels, secrets, firmwareVersion, capacity } = await discoverChannels(link);
    const scope = companionScope(
      link,
      firmwareVersion,
      (pending) => handlers.onScopeOverride?.(radioId, pending) ?? Promise.resolve(),
    );
    const settings = radioAdmin(
      link,
      radioId,
      capacity,
      channels,
      secrets,
      (value) => {
        self = value;
      },
      rotation.change,
    );
    if (terminal) throw terminal;
    decode = ({ frame, observedAt, transition }) => {
      if (frame[0] === 27 || frame[0] === 0x84) {
        const media = decodeRadioMedia(frame, radioId, observedAt);
        if (media?.slot !== undefined && transition)
          return handlers.onUnassignedData?.({
            radioId,
            slot: media.slot,
            observedAt,
            digest: createHash('sha256').update(frame).digest('hex'),
          });
        return media ? handlers.onMedia?.(media) : undefined;
      }
      if (frame[0] === 0x82) return handlers.onAck?.(decodeMeshcoreAck(frame, radioId, observedAt));
      if (frame[0] !== response.rxLog) {
        const message = decodeMessage(frame, radioId, channels, observedAt, transition);
        if (!repeaters.text(message)) {
          if (message.kind === 'channel' && message.textType === 0) {
            const secret = secrets.get(message.slot);
            if (secret) {
              const groupDigest = createHash('sha256')
                .update(encodeMeshcoreGroupText(secret, message.timestampSeconds, message.text))
                .digest('hex');
              return handlers.onMessage({ ...message, groupDigest });
            }
          }
          return handlers.onMessage(message);
        }
        return;
      }
      if (frame.length < 4) throw new Error('Truncated MeshCore RX log');
      if (handlers.onRxLog) {
        const raw = frame.subarray(3);
        const snr = frame.readInt8(1) / 4,
          rssi = frame.readInt8(2);
        const reading = groupReading(raw, radioId, observedAt, snr, rssi);
        return handlers.onRxLog({
          radioId,
          observedAt,
          snr,
          rssi,
          raw,
          groupDigest: reading?.relay ? reading.digest : undefined,
          groupReading: reading,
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
        return makeChannelSend(slot, timestampSeconds, text, self.name);
      } catch (cause) {
        throw new MeshcoreCompanionError({
          code: 'invalid',
          message: cause instanceof Error ? cause.message : 'Invalid MeshCore message',
        });
      }
    }
    session = {
      identity: companionIdentity(link, radioId, () => {
        changingIdentity = true;
      }),
      rooms,
      repeaters,
      settings,
      radioId,
      get name() {
        return self.name;
      },
      get frequencyHz() {
        return self.frequencyHz;
      },
      get bandwidthHz() {
        return self.bandwidthHz;
      },
      ...meshcoreMediaTransport(link, firmwareVersion, radioId, mayPostToRoom),
      pollRadioStats: () => pollMeshcoreStats(link, firmwareVersion),
      setContactPermission: (command) => link.serialize(() => setContactPermission(link, command)),
      contacts: () => link.serialize(() => readMeshcoreContacts(link)),
      saveAdvert: adverts.save,
      sendDirect: (publicKey, text, timestampSeconds) =>
        sendMeshcoreDirect(link, publicKey, text, timestampSeconds, mayPostToRoom),
      get channels() {
        return Array.from(channels.values());
      },
      async startReceiving(recover = []) {
        if (started || terminal) return;
        for (const slot of recover) rotation.guarded.add(slot);
        started = true;
        for (const event of early.splice(0)) deliver(event);
        if (recover.length) await link.serialize(() => rotation.finish(recover));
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
        return meshcoreSentGroupDigest(secret, self.name, text, timestampSeconds);
      },
      restoreChannelScope: scope.restore,
      async sendChannel(slot, fingerprint, text, timestampSeconds, channelScope) {
        verify(slot, fingerprint);
        const packet = prepare(slot, text, timestampSeconds);
        await link.serialize(async () => {
          const current = await readChannel(link, slot);
          if (current?.channel.fingerprint !== fingerprint)
            throw new MeshcoreCompanionError({
              code: 'rejected',
              message: 'MeshCore channel changed before send',
            });
          await scope.sending(channelScope, async () => {
            await link.request(packet, (code) => code === response.ok, true);
          });
        });
      },
      async close() {
        closing = true;
        early.length = 0;
        link.close();
        try {
          await drain();
          await link.released;
        } finally {
          for (const key of secrets.values()) key.fill(0);
        }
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
