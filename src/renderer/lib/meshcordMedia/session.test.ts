import { Effect } from 'effect';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { directDestination, type DirectPeer } from '@/shared/meshcordMedia/direct';
import {
  encodeData,
  encodeFetch,
  MEDIA_CHANNEL_TYPE,
  parseFetch,
} from '@/shared/meshcordMedia/wire';

import { setLiveChannelKeys } from '../../stores/liveChannelKeyStore';
import { runMeshcoreCompanionCli } from '../meshcore/meshcoreCompanionCli';
import type { MeshCoreConnection } from '../meshcore/meshcoreHookTypes';
import { directAddress, loadMedia, registerMedia, type StoredMedia, storePart } from './cache';
import { getMediaCapability } from './route';
import {
  bindMediaSession,
  checkedRadio,
  fetchMedia,
  mediaAddress,
  rememberMediaAnnouncement,
} from './session';

vi.mock('../meshcore/meshcoreCompanionCli', () => ({
  MESHCORE_COMPANION_CLI_MIN_VER: 14,
  runMeshcoreCompanionCli: vi.fn(),
}));
vi.mock(import('./cache'), async (importOriginal) => ({
  ...(await importOriginal()),
  directAddress: vi.fn(),
  loadMedia: vi.fn(),
  storePart: vi.fn(),
  registerMedia: vi.fn(),
}));

const address = {
  identity: 'meshcore:pk:' + '41'.repeat(32),
  channelKey: 'channel-fingerprint',
  sid: 3,
};
const profile = '> 911.150,250.000,7,5,rxtx,16 (auto)';
const policy = '> tx.media radio2; active=radio2';
const key = new Uint8Array(32).fill(65);
const contact = { key: new Uint8Array(32).fill(71), packedLength: 1, path: new Uint8Array([13]) };
const dm = { ...address, channelKey: directDestination(contact.key)! };
const rawSend = vi.fn<MeshCoreConnection['sendToRadioFrame']>();
const directText = vi.fn<MeshCoreConnection['sendTextMessage']>();
const peer = vi.fn<(destination: string) => DirectPeer | undefined>();
const send = vi.fn<MeshCoreConnection['sendChannelData']>();
const on = vi.fn<MeshCoreConnection['on']>();
const off = vi.fn<MeshCoreConnection['off']>();
const conn = {
  sendChannelData: send,
  sendToRadioFrame: rawSend,
  sendTextMessage: directText,
  on,
  off,
} as unknown as MeshCoreConnection;
const clip: StoredMedia = {
  key: '',
  envelope: { kind: 'photo', sid: 3, mode: 40, packets: 3, measure: 100, caption: '' },
  author: 'peer',
  touched: 0,
  outbound: false,
  parts: [null, new Uint8Array(156), null],
};
let release: () => void;
beforeEach(async () => {
  vi.resetAllMocks();
  rawSend.mockImplementation(() => {
    on.mock.calls.findLast(([event]) => event === 0)?.[1]({});
    return Promise.resolve();
  });
  directText.mockResolvedValue({});
  send.mockResolvedValue();
  vi.mocked(storePart).mockResolvedValue();
  setLiveChannelKeys('meshcore', { radioNodeId: 1, keyByIndex: { 0: address.channelKey } });
  vi.mocked(runMeshcoreCompanionCli).mockImplementation((_conn, command) =>
    Promise.resolve({
      kind: 'ok',
      reply: command === 'get radio2' ? profile : command === 'get tx.media' ? policy : '> off',
    }),
  );
  vi.mocked(loadMedia).mockResolvedValue(clip);
  peer.mockImplementation((destination) => (destination === dm.channelKey ? contact : undefined));
  vi.mocked(registerMedia).mockResolvedValue();
  release = bindMediaSession({
    identity: 'alpha',
    key,
    active: () => true,
    conn,
    peer,
    peerKey: (node) => (node === 10 ? contact.key : undefined),
  });
  await vi.waitFor(() => {
    expect(getMediaCapability().state).toBe('ready');
  });
  expect(vi.mocked(runMeshcoreCompanionCli).mock.calls.map((call) => call[1])).toEqual([
    'get radio2',
    'get tx.media',
    'get radio2.cross',
  ]);
  vi.mocked(runMeshcoreCompanionCli).mockClear();
});
afterEach(() => {
  release();
  setLiveChannelKeys('meshcore', null);
});

describe('companion media routing', () => {
  it('binds cache records to the radio public key when the same desktop slot is reused', async () => {
    expect(mediaAddress('alpha', 0, 3)).toEqual(address);
    release();
    release = bindMediaSession({
      identity: 'alpha',
      key: new Uint8Array(32).fill(98),
      active: () => true,
      conn,
      peer,
      peerKey: () => contact.key,
    });
    const next = mediaAddress('alpha', 0, 3);
    expect(next?.identity).toBe('meshcore:pk:' + '62'.repeat(32));
    await expect(Effect.runPromise(fetchMedia(address, 0))).rejects.toThrow('original');
    await expect(Effect.runPromise(fetchMedia(dm, -1))).rejects.toThrow('original');
    const receive = on.mock.calls.findLast(([event]) => event === 0x84)![1];
    receive({ payload: encodeFetch(dm.sid, contact.key) });
    await vi.waitFor(() => {
      expect(directAddress).toHaveBeenCalledWith(next!.identity, dm.sid);
    });
    expect(rawSend).not.toHaveBeenCalled();
  });
  it('interrupts a serving fiber when the physical connection closes', async () => {
    vi.mocked(loadMedia).mockResolvedValue({
      ...clip,
      outbound: true,
      touched: Date.now(),
      parts: [new Uint8Array([11]), new Uint8Array([22]), null],
    });
    const receive = on.mock.calls.find(([event]) => event === 27)![1];
    receive({ channelIdx: 0, dataType: MEDIA_CHANNEL_TYPE, data: encodeFetch(address.sid, key) });
    await vi.waitFor(() => {
      expect(send).toHaveBeenCalledOnce();
    });
    release();
    const probesAtDisconnect = vi.mocked(runMeshcoreCompanionCli).mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(send).toHaveBeenCalledOnce();
    expect(vi.mocked(runMeshcoreCompanionCli).mock.calls).toHaveLength(probesAtDisconnect);
  });
  it('marks legacy stock companions read-only without issuing a media command', async () => {
    release();
    release = bindMediaSession({
      identity: 'alpha',
      key,
      active: () => true,
      conn,
      peer,
      peerKey: () => undefined,
      protocolVersion: 13,
    });
    await vi.waitFor(() => {
      expect(getMediaCapability().state).toBe('unavailable');
    });
    expect(runMeshcoreCompanionCli).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it('discovers a missing direct route using VR3 after verifying media-only discovery', async () => {
    peer.mockReturnValue({ key: contact.key });
    await Effect.runPromise(fetchMedia(dm, -1));
    expect(directText).toHaveBeenCalledExactlyOnceWith(contact.key, 'VR3:3:m0.2:414141414141');
    expect(rawSend).not.toHaveBeenCalled();
    vi.mocked(runMeshcoreCompanionCli)
      .mockResolvedValueOnce({ kind: 'ok', reply: profile })
      .mockResolvedValueOnce({ kind: 'ok', reply: policy })
      .mockResolvedValueOnce({ kind: 'ok', reply: '> off' })
      .mockResolvedValueOnce({ kind: 'ok', reply: '> on' });
    await expect(Effect.runPromise(fetchMedia(dm, -1))).rejects.toThrow('radio2-only discovery');
    expect(directText).toHaveBeenCalledOnce();
  });
  it('fetches partial direct media using the confirmed peer route and wire format', async () => {
    await Effect.runPromise(fetchMedia(dm, -1));
    const bytes = rawSend.mock.calls[0][0];
    expect([...bytes.subarray(0, 3)]).toEqual([25, 1, 13]);
    expect(parseFetch(bytes.subarray(3))?.indices).toEqual([0, 2]);
    expect(send).not.toHaveBeenCalled();
  });
  it('associates raw data only with a unique known direct announcement', async () => {
    const receive = on.mock.calls.find(([event]) => event === 0x84)![1];
    const body = new Uint8Array([91]),
      frame = { payload: encodeData(3, 2, body) };
    vi.mocked(directAddress).mockResolvedValueOnce(undefined).mockResolvedValueOnce(dm);
    receive(frame);
    receive(frame);
    await vi.waitFor(() => {
      expect(storePart).toHaveBeenCalledExactlyOnceWith(dm, 2, body);
    });
  });
  it('ignores requests from a different DM peer, serves a matching VR3 request offscreen', async () => {
    vi.mocked(loadMedia).mockResolvedValue({
      ...clip,
      outbound: true,
      touched: Date.now(),
      parts: [null, new Uint8Array([91]), null],
    });
    const message = {
      channel: -1,
      sender_id: 10,
      sender_name: 'peer',
      to: 2,
      timestamp: 50,
      receivedVia: 'rf' as const,
    };
    rememberMediaAnnouncement('alpha', { ...message, payload: 'VR3:3:m1:ffffffffffff' });
    expect(rawSend).not.toHaveBeenCalled();
    rememberMediaAnnouncement('alpha', { ...message, payload: 'VR3:3:m1:474747474747' });
    await vi.waitFor(() => {
      expect(rawSend).toHaveBeenCalledOnce();
    });
    expect([...rawSend.mock.calls[0][0]]).toEqual([25, 1, 13, 0x56, 0, 0, 0, 3, 1, 91]);
  });
  it('remembers direct announcements on receipt before opening the conversation', () => {
    rememberMediaAnnouncement('alpha', {
      channel: -1,
      to: 2,
      sender_id: 10,
      sender_name: 'peer',
      timestamp: 1,
      payload: 'VE3:3:1:1:1',
      receivedVia: 'rf',
    });
    expect(registerMedia).toHaveBeenCalledWith(
      dm,
      expect.objectContaining({ sid: 3, kind: 'voice' }),
      '10',
    );
  });
  it('requests only missing parts on the original channel', async () => {
    await Effect.runPromise(fetchMedia(address, 0));
    expect(vi.mocked(runMeshcoreCompanionCli).mock.calls.map((call) => call[1])).toEqual([
      'get radio2',
      'get tx.media',
      'get radio2.cross',
    ]);
    const [ch, pathLen, path, type, packet] = send.mock.calls[0];
    expect([ch, pathLen, path.length, type]).toEqual([0, 255, 0, MEDIA_CHANNEL_TYPE]);
    expect(parseFetch(packet)?.indices).toEqual([0, 2]);
  });
  it('fails before sending after disconnect or a channel slot rebind', async () => {
    setLiveChannelKeys('meshcore', { radioNodeId: 1, keyByIndex: { 0: 'different' } });
    await expect(Effect.runPromise(fetchMedia(address, 0))).rejects.toThrow('original');
    release();
    await expect(Effect.runPromise(checkedRadio(address, 0))).rejects.toThrow('connect');
    expect(runMeshcoreCompanionCli).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it('fails closed when the companion has cross-band repeating enabled', async () => {
    vi.mocked(runMeshcoreCompanionCli)
      .mockResolvedValueOnce({ kind: 'ok', reply: profile })
      .mockResolvedValueOnce({ kind: 'ok', reply: policy })
      .mockResolvedValueOnce({ kind: 'ok', reply: '> on' });
    await expect(Effect.runPromise(fetchMedia(address, 0))).rejects.toThrow('radio2.cross');
    expect(send).not.toHaveBeenCalled();
  });
  it('stores unsolicited matching group data and never serves a received clip', async () => {
    const receive = on.mock.calls.find(([event]) => event === 27)![1];
    const body = new Uint8Array([7]);
    const frame = { channelIdx: 0, dataType: MEDIA_CHANNEL_TYPE, data: encodeData(3, 2, body) };
    receive({ ...frame, dataType: 1 });
    receive(frame);
    expect(storePart).toHaveBeenCalledExactlyOnceWith(address, 2, body);
    receive({ ...frame, data: encodeFetch(3, key) });
    await vi.waitFor(() => {
      expect(loadMedia).toHaveBeenCalledOnce();
    });
    expect(send).not.toHaveBeenCalled();
    release();
    expect(off).toHaveBeenCalledWith(27, receive);
  });
});
