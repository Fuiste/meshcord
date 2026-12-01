import { Effect, Exit, Layer, ManagedRuntime, Result } from 'effect';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ChatMessage } from '../lib/types';
import {
  type ChatAddress,
  chatCommandsLayer,
  MeshcordChatCommands,
  MeshcordChatPort,
} from './chatCommands';

const radio = { identity: 'desk', signature: 'station-a' };
const channel: Extract<ChatAddress, { kind: 'channel' }> = {
  kind: 'channel',
  index: 0,
  key: 'field-key',
};
const dm: ChatAddress = { kind: 'dm', peer: 87 };
function setup() {
  const rows = new Map<string, ChatMessage>();
  const archived = new Set<string>();
  const currentRadio = vi.fn(() => ({ signature: radio.signature, self: 31 }));
  const channelKey = vi.fn(() => channel.key);
  const dispatch = vi.fn<typeof MeshcordChatPort.Service.dispatch>((identity, request) => {
    const id = 'out:' + String(rows.size + 1);
    rows.set(id, {
      storeId: id,
      sender_id: 31,
      sender_name: 'Desk',
      to: request.destination,
      payload: request.text,
      channel: request.channelIndex,
      timestamp: Date.now(),
      status: 'sending',
    });
    return id;
  });
  const port = Layer.succeed(MeshcordChatPort, {
    currentRadio,
    channelKey,
    dispatch,
    archived: (_identity, view) => archived.has(view),
    message: (_identity, id) => rows.get(id),
  });
  const runtime = ManagedRuntime.make(chatCommandsLayer.pipe(Layer.provide(port)));
  const commands = runtime.runSync(MeshcordChatCommands);
  onTestFinished(() => runtime.dispose());
  return { runtime, commands, rows, archived, currentRadio, channelKey, dispatch };
}
describe('identity-scoped meshcord chat commands', () => {
  it('returns the optimistic id synchronously and coalesces identical pending submissions', () => {
    const s = setup(),
      outgoing = s.commands.send(radio, channel, 'field status', '105');
    const first = s.runtime.runSync(outgoing);
    expect(s.runtime.runSync(outgoing)).toBe(first);
    expect(s.dispatch).toHaveBeenCalledExactlyOnceWith(
      'desk',
      {
        text: 'field status',
        replyTo: '105',
        channelIndex: 0,
        destination: undefined,
      },
      expect.any(Function),
    );
    s.rows.set(first, { ...s.rows.get(first)!, status: 'acked' });
    expect(s.runtime.runSync(outgoing)).not.toBe(first);
  });
  it('rejects stale radio, changed channel, and archived DM destinations before any radio write', () => {
    const s = setup();
    for (const [outgoing, reason] of [
      [s.commands.send({ ...radio, signature: 'station-b' }, channel, 'wrong radio'), 'radio'],
      [s.commands.send(radio, { ...channel, key: 'changed' }, 'wrong slot'), 'channel'],
      [s.commands.send(radio, dm, 'archived peer'), 'archived'],
    ] as const) {
      s.archived.add('dm:87');
      const result = s.runtime.runSync(Effect.result(outgoing));
      expect(Result.isFailure(result) && result.failure.reason).toBe(reason);
    }
    expect(s.dispatch).not.toHaveBeenCalled();
  });
  it('uses the canonical failed row and claims a resend once across competing fibers', async () => {
    const s = setup();
    s.rows.set('failed', {
      sender_id: 31,
      sender_name: 'Desk',
      to: 87,
      channel: -1,
      payload: 'hello',
      replyId: 42,
      timestamp: 1234560,
      status: 'failed',
      radioNodeId: 31,
    });
    const resend = s.commands.resend(radio, dm, 'failed');
    const receipts = await s.runtime.runPromise(
      Effect.all([resend, resend], { concurrency: 'unbounded' }),
    );
    expect(receipts[0]).toBe(receipts[1]);
    expect(s.dispatch).toHaveBeenCalledExactlyOnceWith(
      'desk',
      {
        text: 'hello',
        channelIndex: -1,
        destination: 87,
        replyTo: '42',
        retryOfStoreId: 'failed',
      },
      expect.any(Function),
    );
    expect(Exit.isFailure(s.runtime.runSyncExit(s.commands.resend(radio, channel, 'failed')))).toBe(
      true,
    );
    expect(
      Exit.isFailure(s.runtime.runSyncExit(s.commands.resend(radio, dm, 'other-radio-row'))),
    ).toBe(true);
    expect(s.dispatch).toHaveBeenCalledTimes(1);
  });
  it('revalidates the captured scope if the port had to await contact lookup or TCP reopen', () => {
    const s = setup();
    s.runtime.runSync(s.commands.send(radio, dm, 'ready'));
    const verify = s.dispatch.mock.calls[0][2];
    s.archived.add('dm:87');
    expect(verify).toThrow('unarchive');
    s.archived.clear();
    s.currentRadio.mockReturnValue({ signature: 'station-b', self: 40 });
    expect(verify).toThrow('original meshcore radio');
  });

  it('releases the claim if enqueue fails, so the operator can retry', () => {
    const s = setup();
    s.dispatch.mockImplementationOnce(() => {
      throw Error('queue was closed');
    });
    const outgoing = s.commands.send(radio, dm, 'again');
    const result = s.runtime.runSync(Effect.result(outgoing));
    expect(Result.isFailure(result) && result.failure.reason).toBe('dispatch');
    expect(s.runtime.runSync(outgoing)).toBe('out:1');
  });
});
