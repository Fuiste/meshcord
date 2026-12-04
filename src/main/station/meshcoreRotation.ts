import type { MeshcoreLink } from './meshcoreByteLink';
import { MeshcoreCompanionError } from './meshcoreByteLink';
import { isCompanionMessage, response } from './meshcoreFrames';

export function queuedSlot(frame: Buffer): number | undefined {
  if (frame[0] === response.channelMessage) return frame[1];
  if (frame[0] === response.channelMessageV3 || frame[0] === 27) return frame[4];
}

export function nextInboxFrame(link: MeshcoreLink) {
  return link.request(
    Buffer.from([10]),
    (code) => code === response.empty || isCompanionMessage(code) || code === 27,
  );
}

/** Queued companion messages identify a slot, but carry no key identity. A durable
 * guard spans write, readback and queue drain, including a station crash. */
export function channelRotation(
  link: MeshcoreLink,
  settled: () => Promise<void>,
  persist?: (slot: number, guarded: boolean) => Promise<void>,
) {
  const guarded = new Set<number>();
  async function drain() {
    for (let i = 0; i < 512; i++) {
      const frame = await nextInboxFrame(link);
      if (frame[0] === response.empty) {
        await settled();
        return;
      }
    }
    throw new MeshcoreCompanionError({
      code: 'rejected',
      message: 'Companion inbox is busy; retry after it drains',
    });
  }
  async function finish(slots: readonly number[]) {
    await drain();
    for (const slot of slots) {
      await persist?.(slot, false);
      guarded.delete(slot);
    }
  }
  return {
    guarded,
    finish,
    async change(slot: number, work: () => Promise<void>, alreadyChanged = false) {
      if (!alreadyChanged) await drain();
      guarded.add(slot);
      try {
        await persist?.(slot, true);
        await work();
        await finish([slot]);
      } catch (cause) {
        // Keep the durable guard until a fresh handshake has drained the companion.
        link.close();
        throw cause;
      }
    },
  };
}
