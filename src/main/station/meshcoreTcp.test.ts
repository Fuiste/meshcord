import { createHash } from 'node:crypto';
import { createServer, type Socket } from 'node:net';

import { Effect } from 'effect';
import { describe, expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import { computeChannelIdentityKey } from '../../shared/channelIdentityKey';
import { encodeMeshcoreGroupText } from '../../shared/meshcoreGroupText';
import { MeshcoreLink } from './meshcoreByteLink';
import { connectMeshcoreTcp, type MeshcoreTcpSession, openMeshcoreTcp } from './meshcoreTcp';
import { meshcoreSocketTransport } from './meshcoreTransport';

describe('standalone companion over TCP', () => {
  it('marks an incomplete drain and retires queued handlers after the deadline', async () => {
    const radio = await startMeshcoreRadio();
    let release!: () => void;
    const gate = new Promise<void>((done) => {
      release = done;
    });
    const onMessage = vi.fn(() => gate);
    const onReceiveGap = vi.fn();
    let session: MeshcoreTcpSession | undefined;
    try {
      session = await connectMeshcoreTcp(
        { host: '127.0.0.1', port: radio.port },
        {
          onMessage,
          onReceiveGap,
          onDisconnect: vi.fn(),
        },
      );
      await session.startReceiving();
      radio.receiveDirect(51, 'in flight');
      radio.receiveDirect(51, 'queued');
      await session.contacts();
      expect(onMessage).toHaveBeenCalledOnce();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const closed = session.close();
      await vi.advanceTimersByTimeAsync(5000);
      await closed;
      expect(onReceiveGap).toHaveBeenCalledExactlyOnceWith('drain_timeout', 2);
      release();
      await new Promise<void>((done) => setImmediate(done));
      expect(onMessage).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
      release();
      await session?.close();
      await radio.close();
    }
  });
  it('decodes signed radio measurements, counters, and skips polling while a command owns the lane', async () => {
    const fixture = await startMeshcoreRadio();
    const stats = Buffer.alloc(14);
    stats[0] = 24;
    stats[1] = 1;
    stats.writeInt16LE(-114, 2);
    stats.writeInt8(-93, 4);
    stats.writeInt8(-11, 5);
    stats.writeUInt32LE(17, 6);
    stats.writeUInt32LE(104, 10);
    fixture.setStatsReply(1, stats);
    const core = Buffer.alloc(11);
    core[0] = 24;
    core.writeUInt32LE(233, 4);
    fixture.setStatsReply(0, core);
    const packets = Buffer.alloc(26);
    packets[0] = 24;
    packets[1] = 2;
    packets.writeUInt32LE(911, 2);
    fixture.setStatsReply(2, packets);
    let session: MeshcoreTcpSession | undefined;
    try {
      session = await connectMeshcoreTcp(
        { host: '127.0.0.1', port: fixture.port },
        { onMessage: vi.fn(), onDisconnect: vi.fn() },
      );
      const contacts = session.contacts();
      await expect(session.pollRadioStats()).resolves.toEqual({ kind: 'busy' });
      await contacts;
      await expect(session.pollRadioStats()).resolves.toEqual({
        kind: 'sample',
        noiseFloorDbm: -114,
        lastRssiDbm: -93,
        lastSnrDb: -2.75,
        txAirtimeSeconds: 17,
        rxAirtimeSeconds: 104,
        uptimeSeconds: 233,
        rxPackets: 911,
      });
      fixture.setStatsReply(1, Buffer.from([1]));
      await expect(session.pollRadioStats()).rejects.toMatchObject({ code: 'rejected' });
      fixture.setStatsReply(1, Buffer.from([15]));
      await expect(session.pollRadioStats()).resolves.toEqual({ kind: 'unsupported' });
      fixture.setStatsReply(1, Buffer.from([1, 1]));
      await expect(session.pollRadioStats()).resolves.toEqual({ kind: 'unsupported' });
      expect((await session.contacts()).length).toBeGreaterThan(0);
    } finally {
      await session?.close();
      await fixture.close();
    }
  });
  it('enumerates full contacts, sends to a single matching prefix, and preserves the on-air ACK', async () => {
    const radio = await startMeshcoreRadio();
    const peer = radio.addChatContact(34, 'Neighbor');
    radio.setRoomPosition('Zulu Room', 47.62, -122.3);
    const onAck = vi.fn();
    let session: MeshcoreTcpSession | undefined;
    try {
      session = await connectMeshcoreTcp(
        { host: '127.0.0.1', port: radio.port },
        { onMessage: vi.fn(), onDisconnect: vi.fn(), onAck },
      );
      const inventory = await session.contacts();
      expect(inventory).toHaveLength(3);
      expect(inventory).toContainEqual(
        expect.objectContaining({ publicKey: peer, type: 1, name: 'Neighbor' }),
      );
      expect(inventory.find((contact) => contact.name === 'Zulu Room')).toMatchObject({
        latitude: 47.62,
        longitude: -122.3,
        type: 3,
      });
      await session.startReceiving();
      const sent = await session.sendDirect(peer, 'copy', 123);
      expect(sent).toEqual({ ackCode: 1, timeoutMs: 2000, flood: false });
      radio.confirmDirect(sent.ackCode, 321);
      await vi.waitFor(() => {
        expect(onAck).toHaveBeenCalledOnce();
      });
      expect(onAck.mock.calls[0][0]).toMatchObject({
        ackCode: 1,
        radioId: session.radioId,
        roundTripMs: 321,
      });
      radio.addChatContactKey(peer.slice(0, 12) + 'ff'.repeat(26), 'Collision');
      await expect(session.sendDirect(peer, 'collision', 124)).rejects.toMatchObject({
        code: 'rejected',
      });
      expect(radio.directSends).toEqual([{ prefix: '220000000000', text: 'copy' }]);
    } finally {
      await session?.close();
      await radio.close();
    }
  });
  it('discovers real fixture identity and channels, buffers chat until ready and proves a repeat on the wire', async () => {
    const radio = await startMeshcoreRadio();
    const handlers = { onMessage: vi.fn(), onRxLog: vi.fn(), onDisconnect: vi.fn() };
    let session: MeshcoreTcpSession | undefined;
    try {
      session = await connectMeshcoreTcp({ host: '127.0.0.1', port: radio.port }, handlers);
      const fingerprint = createHash('sha256').update(Buffer.alloc(16, 2)).digest('hex');
      expect(session.radioId).toBe('ab' + '00'.repeat(31));
      expect(session.name).toBe('Test Radio');
      expect(session.frequencyHz).toBe(902000000);
      expect(session.bandwidthHz).toBe(250000);
      await expect(session.pollRadioStats()).resolves.toEqual({
        kind: 'sample',
        rxAirtimeSeconds: 0,
        txAirtimeSeconds: 0,
        rxPackets: 0,
        uptimeSeconds: 0,
      });
      expect(session.channels.map((ch) => ch.name)).toEqual(['Zulu', 'Alpha', 'Beta']);
      expect(session.channels[1]).toEqual({
        name: 'Alpha',
        slot: 1,
        fingerprint,
        legacyKey: computeChannelIdentityKey('meshcore', 'Alpha', Buffer.alloc(16, 2)),
      });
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
      await session.startReceiving();
      await session.startReceiving();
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
      await session.close();
      expect(handlers.onDisconnect).not.toHaveBeenCalled();
    } finally {
      await session?.close();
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
      await session.startReceiving();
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
      await session?.close();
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
    const link = new MeshcoreLink(
      meshcoreSocketTransport('127.0.0.1', address.port),
      () => {},
      ended,
    );
    try {
      await link.connect();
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
