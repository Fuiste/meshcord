// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DURABLE_RENDERER_STORAGE_KEYS } from '@/shared/rendererOrigin';

import type * as ChatPanelStorage from './chatPanelProtocolStorage';
import type * as ChatClock from './chatReceiveOrder';
import { computeChannelUnreadCounts, computeDmUnreadCounts } from './chatUnreadCounts';
import type * as MeshcordMarks from './meshcordReadMarks';
import { buildMeshcoreRoomIncomingMessage } from './meshcoreChannelText';
import { computeRoomUnreadCounts } from './meshcoreRoomsUnread';

const radioA = 'meshcore:pk:' + 'ab'.repeat(32);
const radioB = 'meshcore:pk:' + 'bc'.repeat(32);
const remembered = 'meshcord:radio-for-offline-view:offline-meshcore';
let sqlite: Record<string, string>;
let marks: typeof MeshcordMarks;
const old = { chat: { 'ch:0': 42, 'dm:9': 29 }, rooms: { '9': 37 } };
beforeEach(async () => {
  localStorage.clear();
  // The durable store keeps its hydration state for the renderer's lifetime.
  vi.resetModules();
  const database: Record<string, string> = {};
  sqlite = database;
  vi.stubGlobal('electronAPI', {
    appSettings: {
      set: (key: string, value: string) => {
        database[key] = value;
        return Promise.resolve();
      },
    },
  });
  marks = await import('./meshcordReadMarks');
});
afterEach(async () => {
  // On a hydrated store, hydrate waits for the outstanding SQLite write queue.
  await marks.hydrateMeshcordReadMarks(sqlite);
  vi.unstubAllGlobals();
});

describe('MeshCore read marks belong to the local radio', () => {
  describe('chat and rooms storage', () => {
    let storage: typeof ChatPanelStorage;
    let clock: typeof ChatClock;
    beforeEach(async () => {
      storage = await import('./chatPanelProtocolStorage');
      clock = await import('./chatReceiveOrder');
    });
    afterEach(async () => {
      await storage.hydrateChatLastRead(sqlite);
    });

    it('keeps all three inbox badges unread on B after the same channel, peer and server are read on A', async () => {
      await storage.hydrateChatLastRead(sqlite);
      const now = Date.now() - 1000;
      const peer = 42;
      const own = new Set([1]);
      const channel = {
        channel: 0,
        sender_id: peer,
        sender_name: 'alder',
        payload: 'forecast',
        timestamp: now,
      };
      const messages = [
        channel,
        { ...channel, channel: -1, to: 1 },
        buildMeshcoreRoomIncomingMessage({
          rawText: 'wind report',
          roomServerId: peer,
          authorId: 4,
          authorName: 'fern',
          timestamp: now,
          receivedVia: 'rf',
        }),
      ];
      storage.savePersistedLastRead(
        'meshcore',
        { 'ch:0': now, ['dm:' + String(peer)]: now },
        radioA,
      );
      storage.savePersistedRoomsLastRead({ [peer]: now }, radioA);
      function counts(scope: string) {
        const chat = storage.getSanitizedMeshcoreChatLastRead(messages, scope);
        const rooms = storage.getSanitizedMeshcoreRoomsLastRead(messages, scope);
        return [
          computeChannelUnreadCounts(messages, chat, own, 'meshcore').get(0) ?? 0,
          computeDmUnreadCounts(messages, chat, own, 'meshcore').get(peer) ?? 0,
          computeRoomUnreadCounts(messages, rooms, own).get(peer) ?? 0,
        ];
      }
      expect(counts(radioA)).toEqual([0, 0, 0]);
      expect(counts(radioB)).toEqual([1, 1, 1]);
      storage.savePersistedRoomsLastRead({ [peer]: now }, radioB);
      expect(counts(radioB)).toEqual([1, 1, 0]);
    });
    it('converts old future marks before assignment and resumes above a different radio’s valid saved clock after rollback', async () => {
      const now = Date.now();
      localStorage.setItem(remembered, radioA);
      sqlite['chatLastRead:meshcore'] = JSON.stringify({ 'ch:0': now + 80000 });
      await storage.hydrateChatLastRead(sqlite);
      storage.convertSavedReadMarksOnce(now);
      await storage.migrateMeshcordReadMarksAfterConversion();
      expect(storage.loadPersistedLastReadInitial('meshcore', radioA)['ch:0']).toBe(now);
      // A valid read made after the migration, then an OS clock rolls back before restart.
      storage.savePersistedRoomsLastRead({ 9: now + 90000 }, radioB);
      storage.savePersistedLastRead('meshcore', { 'ch:0': now + 120000 }, radioB);
      clock.resetChatReceiptClockForTests();
      storage.observeSavedReadMarks(now);
      expect(clock.nextChatReceivedAt(now)).toBe(now + 120001);
    });
  });

  it('migrates a known radio, reuses the offline slot for another and restores both after restart', async () => {
    localStorage.setItem(remembered, radioA);
    await marks.hydrateMeshcordReadMarks(sqlite);
    await marks.migrateMeshcordReadMarks(old);
    expect(marks.loadMeshcordReadMarks(radioA, 'chat', () => old.chat)).toEqual(old.chat);
    localStorage.setItem(remembered, radioB);
    expect(marks.loadMeshcordReadMarks(radioB, 'chat', () => old.chat)).toEqual({});
    expect(marks.loadMeshcordReadMarks(radioB, 'rooms', () => old.rooms)).toEqual({});
    marks.saveMeshcordReadMarks(radioB, 'chat', { 'ch:0': 83, 'dm:9': 73 }, () => old.chat);
    marks.saveMeshcordReadMarks(radioB, 'rooms', { '9': 28 }, () => old.rooms);
    await marks.hydrateMeshcordReadMarks(sqlite);
    localStorage.removeItem(DURABLE_RENDERER_STORAGE_KEYS.meshcordReadMarks);
    vi.resetModules();
    marks = await import('./meshcordReadMarks');
    await marks.hydrateMeshcordReadMarks(sqlite);
    await marks.migrateMeshcordReadMarks(old);
    expect(marks.loadMeshcordReadMarks(radioA, 'chat', () => ({}))).toEqual(old.chat);
    expect(marks.loadMeshcordReadMarks(radioA, 'rooms', () => ({}))).toEqual(old.rooms);
    expect(marks.loadMeshcordReadMarks(radioB, 'chat', () => ({}))).toEqual({
      'ch:0': 83,
      'dm:9': 73,
    });
    expect(marks.loadMeshcordReadMarks(radioB, 'rooms', () => ({}))).toEqual({ '9': 28 });
  });
  it('keeps an ambiguous imported map in offline history as new radios connect', async () => {
    await marks.hydrateMeshcordReadMarks(sqlite);
    await marks.migrateMeshcordReadMarks(old);
    localStorage.setItem(remembered, radioA);
    marks.mergeUnassociatedReadMarks('chat', { 'ch:0': 81, 'dm:9': 14 });
    expect(marks.loadMeshcordReadMarks(marks.unassociatedReadScope, 'chat', () => ({}))).toEqual({
      'ch:0': 81,
      'dm:9': 29,
    });
    expect(marks.loadMeshcordReadMarks(radioA, 'chat', () => old.chat)).toEqual({});
    expect(marks.loadMeshcordReadMarks(radioB, 'rooms', () => old.rooms)).toEqual({});
  });
});
