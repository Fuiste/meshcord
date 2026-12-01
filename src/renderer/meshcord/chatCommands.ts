import { Context, Data, Effect, Layer, SynchronizedRef } from 'effect';

import type { ChatMessage } from '../lib/types';

export interface ChatRadio {
  readonly identity: string;
  readonly signature: string;
}

export type ChatAddress =
  | { readonly kind: 'channel'; readonly index: number; readonly key: string | undefined }
  | { readonly kind: 'dm'; readonly peer: number };

interface Outbound {
  readonly text: string;
  readonly channelIndex: number;
  readonly destination?: number;
  readonly replyTo?: string;
  readonly retryOfStoreId?: string;
}

interface ChatPort {
  readonly currentRadio: (identity: string) => { signature: string; self: number } | undefined;
  readonly channelKey: (index: number) => string | undefined;
  readonly archived: (identity: string, view: string) => boolean;
  readonly message: (identity: string, id: string) => ChatMessage | undefined;
  /** Enqueue the SDK write and SQLite receipt updates. Return its optimistic row id immediately. */
  readonly dispatch: (
    identity: string,
    request: Outbound,
    verifyRoute: () => void,
  ) => string | undefined;
}
export class MeshcordChatPort extends Context.Service<MeshcordChatPort, ChatPort>()(
  'meshcord/chat/Port',
) {}
export class ChatCommandError extends Data.TaggedError('ChatCommandError')<{
  readonly reason: 'radio' | 'channel' | 'archived' | 'message' | 'dispatch';
  readonly message: string;
}> {}

type Receipt = Effect.Effect<string, ChatCommandError>;
export class MeshcordChatCommands extends Context.Service<
  MeshcordChatCommands,
  {
    readonly send: (
      radio: ChatRadio,
      address: ChatAddress,
      text: string,
      replyTo?: string,
    ) => Receipt;
    readonly resend: (radio: ChatRadio, address: ChatAddress, originalId: string) => Receipt;
  }
>()('meshcord/chat/Commands') {}

const policies = {
  radio: 'reconnect the original meshcore radio to send',
  channel: 'the radio channel changed. reopen the channel before sending',
  archived: 'unarchive this conversation before sending',
  message: 'the failed message is unavailable on this radio',
  dispatch: 'the radio could not queue this message',
} as const;
const failure = (reason: keyof typeof policies) =>
  new ChatCommandError({ reason, message: policies[reason] });

export const chatCommandsLayer = Layer.effect(
  MeshcordChatCommands,
  Effect.gen(function* () {
    const port = yield* MeshcordChatPort;
    // Keep only outstanding sends and source retries in the active radio's live message bucket.
    const claims = yield* SynchronizedRef.make(
      new Map<string, { identity: string; receipt: string; original?: string }>(),
    );
    const enqueue = Effect.fn('meshcord.chat.enqueue')(function* (
      radio: ChatRadio,
      address: ChatAddress,
      request: { text: string; replyTo?: string } | { originalId: string },
    ) {
      const view = address.kind === 'channel' ? `ch:${address.index}` : `dm:${address.peer}`;
      const currentSelf = () => {
        const current = port.currentRadio(radio.identity);
        if (current?.signature !== radio.signature) return failure('radio');
        if (
          address.kind === 'channel' &&
          (!address.key || port.channelKey(address.index) !== address.key)
        )
          return failure('channel');
        if (port.archived(radio.identity, view)) return failure('archived');
        return current.self;
      };
      const self = currentSelf();
      if (self instanceof ChatCommandError) return yield* self;
      // Contact lookup and TCP reopen can yield before the SDK writes. Check the same scope again there.
      const verifyRoute = () => {
        const result = currentSelf();
        if (result instanceof ChatCommandError) throw result;
      };
      let content: Pick<Outbound, 'text' | 'replyTo' | 'retryOfStoreId'>;
      if ('originalId' in request) {
        const row = port.message(radio.identity, request.originalId);
        if (
          row?.status !== 'failed' ||
          row.sender_id >>> 0 !== self >>> 0 ||
          (row.radioNodeId != null && row.radioNodeId >>> 0 !== self >>> 0)
        )
          return yield* failure('message');
        const matchesAddress =
          address.kind === 'dm'
            ? row.to === address.peer
            : row.to == null &&
              (row.channelKey ? row.channelKey === address.key : row.channel === address.index);
        if (!matchesAddress) return yield* failure('message');
        content = {
          text: row.payload,
          replyTo: row.replyId?.toString(),
          retryOfStoreId: request.originalId,
        };
      } else {
        content = request;
      }
      const outbound: Outbound = {
        ...content,
        channelIndex: address.kind === 'channel' ? address.index : -1,
        destination: address.kind === 'dm' ? address.peer : undefined,
      };
      const key = JSON.stringify([
        radio.identity,
        radio.signature,
        view,
        address.kind === 'channel' ? address.key : null,
        outbound.retryOfStoreId ?? null,
        outbound.text,
        outbound.replyTo ?? null,
      ]);
      // Hold the claim through optimistic insertion. Concurrent clicks share a receipt.
      // If the SDK rejects a retry later, its new failed row is itself retryable.
      return yield* SynchronizedRef.modifyEffect(claims, (previous) =>
        Effect.gen(function* () {
          const live = new Map(previous);
          for (const [claimKey, claim] of live) {
            const retain =
              claim.original === undefined
                ? port.message(claim.identity, claim.receipt)?.status === 'sending'
                : port.message(claim.identity, claim.original)?.status === 'failed';
            if (!retain) live.delete(claimKey);
          }
          const claimed = live.get(key);
          if (claimed) return [claimed.receipt, live] as const;
          const receipt = yield* Effect.try({
            try: () => port.dispatch(radio.identity, outbound, verifyRoute),
            catch: () => failure('dispatch'),
          });
          if (!receipt) return yield* failure('dispatch');
          live.set(key, { receipt, identity: radio.identity, original: outbound.retryOfStoreId });
          return [receipt, live] as const;
        }),
      );
    });
    return {
      send: (radio, address, text, replyTo) => enqueue(radio, address, { text, replyTo }),
      resend: (radio, address, originalId) => enqueue(radio, address, { originalId }),
    };
  }),
);
