import { createHash } from 'node:crypto';
import { createServer, type Socket } from 'node:net';

import { Effect } from 'effect';
import { describe, expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import { encodeMeshcoreGroupText } from '../../shared/meshcoreGroupText';
import { MeshcoreLink } from './meshcoreLink';
import { connectMeshcoreTcp, type MeshcoreTcpSession, openMeshcoreTcp } from './meshcoreTcp';

describe('standalone companion over TCP', () => {
  it('discovers real fixture identity and channels, buffers chat until ready and proves a repeat on the wire', async () => {
    const radio = await startMeshcoreRadio();
    const handlers = { onMessage: vi.fn(), onRxLog: vi.fn(), onDisconnect: vi.fn() };
    let session: MeshcoreTcpSession | undefined;
    try {
      session = await connectMeshcoreTcp({ host: '127.0.0.1', port: radio.port }, handlers);
      const fingerprint = createHash('sha256').update(Buffer.alloc(16, 2)).digest('hex');
      expect(session.radioId).toBe('ab' + '00'.repeat(31));
      expect(session.name).toBe('Test Radio');
      expect(session.channels.map((ch) => ch.name)).toEqual(['Zulu', 'Alpha', 'Beta']);
      expect(session.channels[1]).toEqual({ name: 'Alpha', slot: 1, fingerprint });
      const before = Date.now();
      radio.receiveChannel(1, 'Neighbor: hi', 123);
      radio.receiveDirect(51, 'room text', 75);
      const digest = session.channelDigest(1, fingerprint, 'hello', 456);
      // The read-before-send round trip proves earlier server bytes reached the socket.
      await session.sendChannel(1, fingerprint, 'hello', 456);
      expect(handlers.onMessage).not.toHaveBeenCalled();
      expect(radio.channelSends).toEqual([{ channel: 1, text: 'hello', timestamp: 456 }]);
      const raw = Buffer.concat([
        Buffer.from([0x15, 1, 0x34]),
        encodeMeshcoreGroupText(Buffer.alloc(16, 2), 456, 'Test Radio: hello'),
      ]);
      radio.pushRxLog(raw, -2.25, -92);
      session.startReceiving();
      session.startReceiving();
      await vi.waitFor(() => {
        expect(handlers.onRxLog).toHaveBeenCalledOnce();
      });
      expect(handlers.onMessage.mock.calls.map(([event]) => event)).toMatchObject([
        {
          radioId: session.radioId,
          kind: 'channel',
          slot: 1,
          fingerprint,
          text: 'Neighbor: hi',
          timestampSeconds: 123,
        },
        {
          radioId: session.radioId,
          kind: 'direct',
          peerPrefix: '330000000000',
          senderPrefix: '4b000000',
          text: 'room text',
        },
      ]);
      expect(handlers.onRxLog.mock.calls[0][0]).toMatchObject({
        radioId: session.radioId,
        snr: -2.25,
        rssi: -92,
        raw,
        groupDigest: digest,
      });
      expect(handlers.onRxLog.mock.calls[0][0].observedAt).toBeGreaterThanOrEqual(before);
      expect(radio.commands.filter((command) => command === 10)).toHaveLength(1);
      radio.setChats(['Zulu'], []);
      await expect(session.sendChannel(1, fingerprint, 'stale', 457)).rejects.toMatchObject({
        code: 'rejected',
      });
      expect(radio.channelSends).toHaveLength(1);
      session.close();
      expect(handlers.onDisconnect).not.toHaveBeenCalled();
    } finally {
      session?.close();
      await radio.close();
    }
  });

  it('cleans up scoped connections and rejects a cancelled acquisition', async () => {
    const radio = await startMeshcoreRadio();
    const target = { host: '127.0.0.1', port: radio.port };
    const handlers = { onDisconnect: vi.fn(), onMessage: vi.fn() };
    try {
      await expect(connectMeshcoreTcp(target, handlers, AbortSignal.abort())).rejects.toMatchObject(
        { code: 'disconnected' },
      );
      const session = await Effect.runPromise(Effect.scoped(openMeshcoreTcp(target, handlers)));
      await expect(
        session.sendChannel(0, session.channels[0].fingerprint, 'closed', 99),
      ).rejects.toMatchObject({ code: 'disconnected' });
      expect(radio.channelSends).toHaveLength(0);
      expect(handlers.onDisconnect).not.toHaveBeenCalled();
    } finally {
      await radio.close();
    }
  });

  it('handles a waiting push next to the empty reply and persists each pulled message before pulling again', async () => {
    const packet = (values: number[]) => Buffer.from([0x3e, values.length, 0, ...values]);
    const messages: string[] = [];
    let pulls = 0;
    let serverSocket: Socket | undefined;
    const server = createServer((socket) => {
      serverSocket = socket;
      let wire = Buffer.alloc(0);
      socket.on('data', (data) => {
        wire = Buffer.concat([wire, Buffer.from(data)]);
        while (wire.length >= 3 && wire.length >= 3 + wire.readUInt16LE(1)) {
          const count = wire.readUInt16LE(1);
          const cmd = wire[3];
          wire = wire.subarray(3 + count);
          if (cmd === 1) {
            const self = Array.from(Buffer.alloc(58));
            self[0] = 5;
            self[4] = 5;
            socket.write(packet(self));
          } else if (cmd === 22) socket.write(packet([13, 14, 50, 1]));
          else if (cmd === 31)
            socket.write(packet([18, 0, 65, ...Buffer.alloc(31), ...Buffer.alloc(16, 3)]));
          else if (cmd === 10) {
            pulls++;
            if (pulls === 1) socket.write(Buffer.concat([packet([0x83]), packet([10])]));
            else if (pulls < 4) socket.write(packet([8, 0, 255, 0, 1, 0, 0, 0, 64 + pulls]));
            else socket.write(packet([10]));
          }
        }
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP port');
    let allowPersist: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      allowPersist = resolve;
    });
    let session: MeshcoreTcpSession | undefined;
    const onDisconnect = vi.fn();
    try {
      session = await connectMeshcoreTcp(
        { host: '127.0.0.1', port: address.port },
        {
          onMessage: async (message) => {
            messages.push(message.text);
            await gate;
          },
          onDisconnect,
        },
      );
      session.startReceiving();
      await vi.waitFor(() => {
        expect(messages).toEqual(['B']);
      });
      expect(pulls).toBe(2);
      allowPersist();
      await vi.waitFor(() => {
        expect(pulls).toBe(4);
      });
      expect(messages).toEqual(['B', 'C']);
      serverSocket?.end();
      await vi.waitFor(() => {
        expect(onDisconnect).toHaveBeenCalledOnce();
      });
    } finally {
      allowPersist();
      session?.close();
      serverSocket?.destroy();
      await new Promise<void>((resolve) =>
        server.close(() => {
          resolve();
        }),
      );
    }
  });

  it('reports a dropped socket while a send awaits confirmation as unknown', async () => {
    const sockets = new Set<Socket>();
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.once('data', () => socket.end());
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a TCP listener');
    const ended = vi.fn();
    const link = new MeshcoreLink(() => {}, ended);
    try {
      await link.connect({ host: '127.0.0.1', port: address.port });
      const sent = link.serialize(() =>
        link.request(Buffer.from([3, 0, 0]), (code) => code === 0, true),
      );
      const queued = link.serialize(() =>
        link.request(Buffer.from([31, 0]), (code) => code === 18),
      );
      await expect(Promise.allSettled([sent, queued])).resolves.toMatchObject([
        { status: 'rejected', reason: { code: 'unknown' } },
        { status: 'rejected', reason: { code: 'disconnected' } },
      ]);
      expect(ended).toHaveBeenCalledOnce();
    } finally {
      link.close();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) =>
        server.close(() => {
          resolve();
        }),
      );
    }
  });
});
