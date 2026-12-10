import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { expect, it } from 'vitest';

import { writeCapture } from './fixtures/profileCapture';
import { exportStationProfile } from './profileExport';
import { openStationStore } from './store';

const radio = '01000000' + '00'.repeat(28),
  peer = '02000000' + '00'.repeat(28);
function capture(dir: string, count: number, prefix: string) {
  return writeCapture(dir, 'ff'.repeat(32), (add) => {
    add('radio_evidence', radio, radio, { public_key: radio });
    add('contacts', '2', null, { node_id: 2, public_key: peer, adv_name: 'peer' });
    for (let i = 0; i < count; i++)
      add('messages', String(i), radio, {
        payload: prefix + String(i),
        channel_idx: i % 2 === 0 ? 4 : -1,
        channel_key: 'old',
        sender_id: 2,
        radio_node_id: 1,
        to_node: i % 2 === 0 ? 0 : 1,
        timestamp: 1700000000 + i,
      });
  });
}

it.each(['resume', 'replace'] as const)(
  'keeps unpublished indexes private across export and %s',
  async (mode) => {
    const dir = mkdtempSync(join(tmpdir(), 'meshcord-publish-'));
    const file = join(dir, 'station.sqlite');
    let store = openStationStore(file);
    const probe = new DatabaseSync(file, { readOnly: true });
    try {
      const cmd = capture(dir, 450, 'stagedneedle');
      const live = store.saveChannel({
        radio_id: radio,
        channel_index: 0,
        fingerprint: 'live',
        name: 'public',
      });
      store.reconcileContacts(radio, [
        { public_key: peer, name: 'live peer', flags: 0, type: 1, last_advert_seconds: 1 },
      ]);
      const events = store.snapshot().cursor;
      const staging = store.applyProfile.steps(cmd);
      try {
        while (!staging.next().done) {
          if (
            Number(
              probe.prepare('SELECT message_after FROM import_progress').get()?.message_after,
            ) > 0
          )
            break;
        }
        expect(probe.prepare('SELECT count(*) AS n FROM message').get()?.n).toBeGreaterThan(0);
        expect(store.profileArchiveIndex().rows).toHaveLength(0);
        expect(store.profileArchive().rows).toHaveLength(0);
        expect(store.snapshot().conversations.map((c) => c.conversation_id)).toEqual([
          live.conversation_id,
        ]);
        expect(store.events(events).events).toHaveLength(0);
        expect(store.diagnostics().counts?.messages).toBe(0);
        expect(store.search({ radio_id: radio, query: 'stagedneedle0' }).messages).toHaveLength(0);
        const hidden = String(
          probe.prepare("SELECT conversation_id FROM conversation WHERE radio_id='@pending'").get()
            ?.conversation_id,
        );
        expect(() => store.history(hidden)).toThrow(/conversation/i);
        const dm = store.openDirect(radio, peer);
        store.receiveDirect({
          radio_id: radio,
          peer_prefix: peer.slice(0, 12),
          text: 'arrived during import',
          text_type: 0,
          timestamp: 7,
          frame_id: 'live-dm',
        });
        expect(store.history(dm.conversation_id).messages.map((m) => m.text)).toEqual([
          'arrived during import',
        ]);
        const backup = join(dir, 'portable.sqlite');
        await exportStationProfile(dir, backup);
        const exported = new DatabaseSync(backup, { readOnly: true });
        try {
          expect(exported.prepare('SELECT count(*) AS n FROM message').get()?.n).toBe(1);
          expect(exported.prepare('SELECT count(*) AS n FROM migration_record').get()?.n).toBe(0);
          expect(exported.prepare('SELECT count(*) AS n FROM import_progress').get()?.n).toBe(0);
          expect(exported.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
        } finally {
          exported.close();
        }
      } finally {
        staging[Symbol.dispose]();
      }
      store.close();
      store = openStationStore(file);
      const next = mode === 'resume' ? cmd : capture(dir, 4, 'replacement');
      const result = store.applyProfile(next);
      expect(result).toMatchObject({ added: mode === 'resume' ? 452 : 6, conflicts: 0 });
      expect(store.applyProfile(next)).toEqual(result);
      expect(
        store.history(store.openDirect(radio, peer).conversation_id).messages.map((m) => m.text),
      ).toEqual(['arrived during import']);
      expect(store.diagnostics().counts?.messages).toBe(mode === 'resume' ? 226 : 3);
      expect(
        store.search({
          radio_id: radio,
          query: mode === 'resume' ? 'stagedneedle0' : 'replacement0',
        }).messages,
      ).toHaveLength(1);
      expect(existsSync(join(dir, 'imports', cmd.capture_id + '.prepared.sqlite'))).toBe(false);
      expect(probe.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      probe.close();
      store.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 40 });
    }
  },
);
