import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { describe, expect, it } from 'vitest';

import { MEDIA_IDLE_TIMEOUT_MS } from '../../shared/meshcordMedia/station';
import { encodeData, envelopeText } from '../../shared/meshcordMedia/wire';
import { openStationStore } from './store';

const radio = 'ab'.repeat(32);

function setup(path = ':memory:') {
  let clock = Date.UTC(2026, 0, 1),
    sequence = 0;
  const store = openStationStore(path, { now: () => clock });
  const { conversation_id } = store.saveChannel({
    radio_id: radio,
    name: 'test',
    fingerprint: 'fixture',
    channel_index: 0,
  });
  function sendOffer(sid: number, kind: 'photo' | 'voice' = 'photo', age = 0) {
    const text = envelopeText({
      kind,
      sid,
      packets: 2,
      mode: kind === 'photo' ? 40 : 1,
      caption: '',
      measure: 100,
    });
    store.receive({
      conversation_id,
      sender: 'fixture peer',
      frame_id: 'frame-' + String(++sequence),
      text,
      timestamp: clock - age,
    });
    return store.mediaList(conversation_id, undefined, sid).artifacts[0];
  }
  function policy(enabled: boolean) {
    return store.setMediaAutoDownload({
      kind: 'media.auto_download',
      command_id: 'policy-' + String(++sequence),
      radio_id: radio,
      conversation_id,
      enabled,
    });
  }
  function fetch(artifact_id: string, automatic = false) {
    const command_id = 'fetch-' + String(++sequence);
    const result = store.reserveMedia(
      { kind: 'media.fetch', command_id, artifact_id, radio_id: radio, allow_cleartext: false },
      automatic,
    );
    return { command_id, ...result };
  }
  function part(sid: number, i: number) {
    store.mediaFrame(
      radio,
      conversation_id,
      encodeData(sid, i, i === 0 ? Buffer.alloc(156, 1) : Buffer.from([2])),
    );
  }
  return {
    store,
    sendOffer,
    policy,
    fetch,
    part,
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

describe('channel photo reception', () => {
  it('requests only new opted-in offers, persists actual receipt states and resumes a partial photo once', () => {
    const { store, sendOffer, policy, fetch, part, tick } = setup();
    try {
      sendOffer(1);
      policy(true);
      sendOffer(2, 'photo', 60 * 60_000);
      sendOffer(20, 'photo', 30_000);
      sendOffer(3, 'voice');
      const item = sendOffer(4);
      tick(4000);
      expect(store.nextAutoPhoto(radio)?.sid).toBe(4);
      const request = fetch(item.artifact_id, true);
      expect(request.missing).toEqual([0, 1]);
      expect(store.mediaGet(item.artifact_id).status).toBe('requesting');
      store.finishMedia(request.command_id, { state: 'complete', result: {} }, item.artifact_id);
      expect(store.mediaGet(item.artifact_id).status).toBe('waiting');
      expect(store.outstanding()).toContainEqual({
        kind: 'media',
        id: item.artifact_id,
        state: 'waiting',
      });
      tick(MEDIA_IDLE_TIMEOUT_MS);
      expect(store.mediaGet(item.artifact_id).status).toBe('no_reply');
      expect(store.outstanding().some((item) => item.kind === 'media')).toBe(false);
      expect(store.nextAutoPhoto(radio)?.artifact_id).toBe(item.artifact_id);
      part(4, 1);
      expect(store.mediaGet(item.artifact_id)).toMatchObject({ status: 'fetching', received: 1 });
      expect(store.nextAutoPhoto(radio)).toBeNull();
      tick(MEDIA_IDLE_TIMEOUT_MS);
      expect(store.mediaGet(item.artifact_id).status).toBe('paused');
      expect(store.nextAutoPhoto(radio)?.sid).toBe(4);
      const resumed = fetch(item.artifact_id, true);
      expect(resumed.missing).toEqual([0]);
      store.finishMedia(
        resumed.command_id,
        { state: 'failed', code: 'conflict', message: 'route offline' },
        item.artifact_id,
      );
      expect(store.mediaGet(item.artifact_id)).toMatchObject({ status: 'failed', received: 1 });
      tick(MEDIA_IDLE_TIMEOUT_MS);
      expect(store.nextAutoPhoto(radio)).toBeNull();
      const manual = fetch(item.artifact_id);
      expect(manual.missing).toEqual([0]);
      part(4, 0);
      expect(store.mediaContent(item.artifact_id).artifact).toMatchObject({
        received: 2,
        status: 'available',
      });
    } finally {
      store.close();
    }
  });
  it('retries an unanswered handoff once after the full quiet period and leaves manual retry available', () => {
    const { store, sendOffer, policy, fetch, tick } = setup();
    try {
      policy(true);
      const { artifact_id } = sendOffer(11);
      tick(4000);
      const first = fetch(artifact_id, true);
      expect(first).toMatchObject({ fetchAttempt: 1, missing: [0, 1] });
      tick(MEDIA_IDLE_TIMEOUT_MS + 1);
      expect(fetch(artifact_id).replay).toMatchObject({ state: 'failed', code: 'busy' });
      expect(store.mediaGet(artifact_id).status).toBe('requesting');
      store.finishMedia(first.command_id, { state: 'complete', result: {} }, artifact_id);
      tick(MEDIA_IDLE_TIMEOUT_MS - 1);
      expect(store.nextAutoPhoto(radio)).toBeNull();
      tick(1);
      expect(store.nextAutoPhoto(radio)?.artifact_id).toBe(artifact_id);
      const retry = fetch(artifact_id, true);
      expect(retry).toMatchObject({ fetchAttempt: 2, missing: [0, 1] });
      store.finishMedia(retry.command_id, { state: 'complete', result: {} }, artifact_id);
      tick(MEDIA_IDLE_TIMEOUT_MS);
      expect(store.nextAutoPhoto(radio)).toBeNull();
      expect(fetch(artifact_id, true).replay?.state).toBe('failed');
      expect(fetch(artifact_id)).toMatchObject({ fetchAttempt: 3, missing: [0, 1] });
    } finally {
      store.close();
    }
  });
  it('releases an interrupted handoff on restart without resending its command', () => {
    const folder = mkdtempSync(join(tmpdir(), 'meshcord-photo-handoff-'));
    const path = join(folder, 'station.sqlite');
    try {
      const original = setup(path);
      const { artifact_id } = original.sendOffer(12);
      let command_id: string;
      try {
        const first = original.fetch(artifact_id);
        command_id = first.command_id;
        expect(first.fetchAttempt).toBe(1);
      } finally {
        original.store.close();
      }
      const current = setup(path);
      try {
        expect(current.store.mediaGet(artifact_id).status).toBe('paused');
        const command = {
          kind: 'media.fetch' as const,
          command_id,
          artifact_id,
          radio_id: radio,
          allow_cleartext: false,
        };
        expect(current.store.reserveMedia(command).replay?.code).toBe('outcome_unknown');
        expect(current.store.reserveMedia({ ...command, command_id: 'retry' })).toMatchObject({
          fetchAttempt: 2,
          missing: [0, 1],
        });
      } finally {
        current.store.close();
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
  it('collects overheard channel photos and rechecks a revoked preference at reservation', () => {
    const { store, sendOffer, policy, fetch, part, tick } = setup();
    try {
      policy(true);
      const item = sendOffer(7),
        voice = sendOffer(8, 'voice');
      tick(4000);
      expect(store.nextAutoPhoto(radio)?.sid).toBe(7);
      policy(false);
      expect(fetch(item.artifact_id, true).replay?.state).toBe('failed');
      policy(true);
      expect(store.nextAutoPhoto(radio)).toBeNull();
      part(8, 1);
      expect(store.mediaGet(voice.artifact_id).received).toBe(0);
      part(7, 1);
      part(7, 1);
      expect(store.mediaGet(item.artifact_id).received).toBe(1);
      expect(fetch(item.artifact_id).missing).toEqual([0]);
    } finally {
      store.close();
    }
  });
  it('preserves earlier requested parts when upgrading a station with stalled v29 fetches', () => {
    const folder = mkdtempSync(join(tmpdir(), 'meshcord-photo-upgrade-')),
      path = join(folder, 'store.sqlite');
    try {
      const original = setup(path);
      let partial: string, empty: string;
      try {
        partial = original.sendOffer(101).artifact_id;
        empty = original.sendOffer(102).artifact_id;
        original.fetch(partial);
        original.part(101, 1);
        original.fetch(empty);
      } finally {
        original.store.close();
      }
      const legacy = new DatabaseSync(path);
      try {
        legacy.exec(
          'DROP TABLE media_reception; DROP TABLE media_photo_policy; PRAGMA user_version=29',
        );
      } finally {
        legacy.close();
      }
      const current = setup(path);
      try {
        current.policy(true);
        current.tick(4000);
        expect(current.store.mediaGet(partial)).toMatchObject({ status: 'paused', received: 1 });
        expect(current.store.mediaGet(empty)).toMatchObject({ status: 'paused', received: 0 });
        expect(current.store.outstanding().some((item) => item.kind === 'media')).toBe(false);
        expect(current.store.nextAutoPhoto(radio)).toBeNull();
        expect(
          current.store.reserveMedia({
            kind: 'media.fetch',
            command_id: 'retry-after-upgrade',
            artifact_id: partial,
            radio_id: radio,
            allow_cleartext: false,
          }),
        ).toMatchObject({ fetchAttempt: 2, missing: [0] });
      } finally {
        current.store.close();
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
  it('bounds passive caching while preserving manually requested partials', () => {
    const { store, sendOffer, part, tick, fetch } = setup();
    try {
      const pinned = sendOffer(1);
      fetch(pinned.artifact_id);
      part(1, 1);
      const oldest = sendOffer(2);
      part(2, 1);
      for (let sid = 3; sid <= 129; sid++) {
        sendOffer(sid);
        part(sid, 1);
      }
      const fresh = sendOffer(130);
      part(130, 1);
      expect(store.mediaGet(fresh.artifact_id).received).toBe(0);
      tick(MEDIA_IDLE_TIMEOUT_MS + 1);
      part(130, 1);
      expect(store.mediaGet(pinned.artifact_id).received).toBe(1);
      expect(store.mediaGet(fresh.artifact_id).received).toBe(1);
      const retained = store.mediaForMessages(
        Array.from({ length: 129 }, (_, i) => ({
          conversation_id: oldest.conversation_id,
          sid: i + 2,
        })),
      );
      expect(retained.filter((item) => item.received === 1)).toHaveLength(128);
    } finally {
      store.close();
    }
  });
});
