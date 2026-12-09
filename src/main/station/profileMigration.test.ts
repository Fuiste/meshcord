import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { ClassicLevel } from 'classic-level';
import { expect, it } from 'vitest';

import { computeChannelIdentityKey } from '../../shared/channelIdentityKey';
import { revertTimeline } from './fixtures/version25Timeline';
import { stageLegacyProfile } from './profileCapture';
import { exportStationProfile } from './profileExport';
import { openStationStore } from './store';

it('captures committed WAL, projects verified scopes, preserves reads and drafts, and keeps old requests dormant', async () => {
  const home = await mkdtemp(join(tmpdir(), 'meshcord-migrate-test-'));
  const donor = join(home, 'donor'),
    target = join(home, 'station'),
    dbPath = join(donor, 'mesh-client.db');
  await mkdir(donor);
  await mkdir(join(donor, 'Local Storage'));
  const radio = '01000000' + '00'.repeat(28),
    peer = '02000000' + '00'.repeat(28),
    scope = 'meshcore:pk:' + radio;
  const hostKey = 'mesh-client:board-hosts:v1:' + encodeURIComponent(scope);
  const cacheKey = 'mesh-client:board-cache:v2:' + JSON.stringify(['meshcore', scope, peer, 'cc1']);
  const level = new ClassicLevel<Buffer, Buffer>(join(donor, 'Local Storage', 'leveldb'), {
    keyEncoding: 'buffer',
    valueEncoding: 'buffer',
  });
  const put = (key: string, value: unknown) =>
    level.put(Buffer.from('_file://\0\x01' + key), Buffer.from('\x01' + JSON.stringify(value)));
  await level.open();
  await put(hostKey, [{ adapterId: 'cc1', name: 'juniper', publicKey: peer }]);
  await put(cacheKey, {
    snapshot: {
      fetchedAt: 1700000000,
      entries: [
        {
          id: 'd:4',
          kind: 'discussion',
          subject: 'cached topic',
          replyCount: 0,
          updatedAt: 1700000000,
        },
      ],
      posts: {},
    },
    indexCursor: {},
  });
  await put(cacheKey + ':writes', {
    abcd01234567: JSON.stringify(['new', 'd', 'subject', 'uncertain post']),
  });
  await put('mesh-client:drafts:meshcore', { 'ch:0': 'draft only' });
  await put('mesh-client:lastRead:meshcore', { 'ch:0': 1700000000001 });
  await put('do-not-import', { secret: 'fixture-only sentinel' });
  await level.close();
  const db = new DatabaseSync(dbPath);
  let store: ReturnType<typeof openStationStore> | undefined;
  try {
    db.exec(`PRAGMA journal_mode=WAL;PRAGMA wal_autocheckpoint=0;
      CREATE TABLE meshcore_contacts(node_id INTEGER PRIMARY KEY,public_key TEXT,adv_name TEXT,contact_type INTEGER,last_synced_from_radio TEXT);
      CREATE TABLE meshcore_messages(id INTEGER PRIMARY KEY,payload TEXT,channel_idx INTEGER,sender_id INTEGER,sender_name TEXT,to_node INTEGER,timestamp INTEGER,radio_node_id INTEGER,channel_key TEXT);
      CREATE TABLE chat_outbox(protocol TEXT,identity_id TEXT,payload TEXT,status TEXT);
      PRAGMA wal_checkpoint(TRUNCATE);`);
    db.prepare('INSERT INTO meshcore_contacts VALUES(2,?,?,1,?)').run(peer, 'alder', '2026-01-01');
    const log = db.prepare("INSERT INTO meshcore_messages VALUES(?,?,?,2,'alder',?,?,?,?)");
    log.run(1, 'wal-only', 0, null, 1700000000, 1, 'original');
    log.run(2, 'verified dm', -1, 1, 1700000001, 1, null);
    db.prepare("INSERT INTO chat_outbox VALUES('meshcore',?,?,'sending')").run(scope, 'dormant');
    const walBefore = await stat(dbPath + '-wal');
    const original = await readFile(dbPath);
    const preview = await stageLegacyProfile(donor, target);
    expect(preview.counts).toMatchObject({
      messages: 2,
      contacts: 1,
      outbox: 1,
      drafts: 1,
      read_marks: 1,
      board_cache: 1,
      board_hosts: 1,
      board_requests: 1,
    });
    expect(preview.scopes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ radio_id: radio }),
        expect.objectContaining({ radio_id: null }),
      ]),
    );
    const stage = join(target, 'station.sqlite');
    store = openStationStore(stage);
    const command = {
      kind: 'profile.apply' as const,
      command_id: randomUUID(),
      capture_id: preview.capture_id,
      digest: preview.digest,
    };
    expect(() => store!.applyProfile({ ...command, digest: '0'.repeat(64) })).toThrow(/differ/);
    const cursor = store.snapshot().cursor;
    const report = store.applyProfile(command);
    expect(
      store
        .events(cursor)
        .events.filter((event) => event.kind === 'station.updated')
        .map((event) => event.radio_id),
    ).toEqual(expect.arrayContaining([radio, null]));
    expect(report).toEqual({
      capture_id: preview.capture_id,
      added: Object.values(preview.counts).reduce((a, b) => a + b, 0),
      conflicts: 0,
      unchanged: 0,
    });
    expect(store.applyProfile(command)).toEqual(report);
    const [direct, channel] = store.snapshot().conversations;
    expect(store.history(direct.conversation_id).messages[0].text).toBe('verified dm');
    expect(channel).toMatchObject({
      active: false,
      unread_count: 0,
      kind: 'channel',
      radio_id: radio,
    });
    expect(store.history(channel.conversation_id)).toMatchObject({
      imported_draft: 'draft only',
      messages: [{ text: 'wal-only', direction: 'inbound', latest_attempt: null }],
    });
    expect(store.boardPage(radio, peer, 'discussion', '', 0)).toMatchObject({
      page: { rows: [{ subject: 'cached topic' }] },
    });
    expect(store.boardActivity(radio, peer)).toMatchObject([
      { state: 'unconfirmed', request_id: 'abcd01234567' },
    ]);
    expect(store.devices()).toEqual([]);
    const first = store.profileArchive({ kind: 'messages', limit: 1 });
    expect(first.next).toBeTypeOf('number');
    expect(
      store.profileArchive({ kind: 'messages', after: first.next!, limit: 1 }).rows[0].record
        .payload,
    ).toBe('verified dm');
    expect(await readFile(dbPath)).toEqual(original);
    expect((await stat(dbPath + '-wal')).mtimeMs).toBe(walBefore.mtimeMs);
    db.exec("UPDATE meshcore_messages SET payload='edited donor version' WHERE id=1");
    log.run(3, 'no proven owner', 0, null, 1700000002, null, 'original');
    const again = await stageLegacyProfile(donor, target);
    const second = store.applyProfile({
      ...command,
      command_id: randomUUID(),
      capture_id: again.capture_id,
      digest: again.digest,
    });
    expect(second).toMatchObject({ added: 1, conflicts: 1, unchanged: report.added - 1 });
    expect(store.snapshot().conversations).toHaveLength(2);
    expect(store.profileArchive({ kind: 'conflicts' }).rows[0]).toMatchObject({
      kind: 'messages',
      record: { payload: 'edited donor version' },
    });
    expect(store.profileArchive({ kind: 'messages' }).rows.at(-1)).toMatchObject({
      radio_id: null,
      record: { payload: 'no proven owner' },
    });
    expect(() => store!.applyProfile({ ...command, digest: again.digest })).toThrow(
      /different request/,
    );
    const copy = join(home, 'export.sqlite');
    const image = await exportStationProfile(target, copy);
    const bytes = await readFile(copy);
    expect(image).toEqual({
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
    await expect(exportStationProfile(target, copy)).rejects.toThrow();
    const audit = new DatabaseSync(copy, { readOnly: true });
    try {
      expect(audit.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      expect(audit.prepare('SELECT COUNT(*) AS n FROM operation').get()?.n).toBe(0);
      expect(audit.prepare('SELECT COUNT(*) AS n FROM migration_conflict').get()?.n).toBe(1);
    } finally {
      audit.close();
    }
    const corrupt = await stageLegacyProfile(donor, target);
    const staging = new DatabaseSync(join(target, 'imports', corrupt.capture_id + '.sqlite'));
    staging.exec("UPDATE capture SET source_key='tampered' WHERE seq=1");
    staging.close();
    expect(() =>
      store!.applyProfile({
        ...command,
        command_id: randomUUID(),
        capture_id: corrupt.capture_id,
        digest: corrupt.digest,
      }),
    ).toThrow(/differ/);
    expect(store.profileArchive().rows.some((x) => x.source_key === 'tampered')).toBe(false);
  } finally {
    store?.close();
    db.close();
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 40 });
  }
}, 45000);

it('keeps folded-key collisions unassigned, partitions identical slots and exposes passive media references', async () => {
  const home = await mkdtemp(join(tmpdir(), 'meshcord-migrate-scopes-'));
  const donor = join(home, 'donor'),
    target = join(home, 'station');
  await mkdir(donor);
  const keys = ['01000000', '0000000001000000', '03000000', '04000000'].map((k) =>
    k.padEnd(64, '0'),
  );
  const source = new DatabaseSync(join(donor, 'mesh-client.db'));
  let store: ReturnType<typeof openStationStore> | undefined;
  try {
    source.exec(`CREATE TABLE meshcore_contacts(node_id INTEGER PRIMARY KEY,public_key TEXT);
      CREATE TABLE meshcord_channel_floods(radio TEXT);
      CREATE TABLE meshcore_messages(id INTEGER PRIMARY KEY,sender_id INTEGER,sender_name TEXT,channel_idx INTEGER,timestamp INTEGER,radio_node_id INTEGER,payload TEXT);`);
    for (const radio of keys)
      source.prepare('INSERT INTO meshcord_channel_floods VALUES(?)').run(radio);
    const put = source.prepare(
      "INSERT INTO meshcore_messages VALUES(NULL,99,'sender',0,1700000000,?,?)",
    );
    put.run(1, 'ambiguous');
    put.run(3, 'VE3:4:1:1:1');
    put.run(4, 'fourth receiver');
    const preview = await stageLegacyProfile(donor, target);
    expect(preview.counts.media_refs).toBe(1);
    store = openStationStore(join(target, 'station.sqlite'));
    store.applyProfile({
      kind: 'profile.apply',
      command_id: randomUUID(),
      capture_id: preview.capture_id,
      digest: preview.digest,
    });
    expect(store.profileArchive({ kind: 'messages' }).rows.map((x) => x.radio_id)).toEqual([
      null,
      keys[2],
      keys[3],
    ]);
    const conversations = store.snapshot().conversations;
    expect(conversations.map((x) => x.radio_id).sort()).toEqual(keys.slice(2));
    const db = new DatabaseSync(join(target, 'station.sqlite'), { readOnly: true });
    try {
      expect(
        db.prepare('SELECT radio_id,requested,serve_until,progress FROM media_artifact').all(),
      ).toEqual([{ radio_id: keys[2], requested: 0, serve_until: 0, progress: 0 }]);
    } finally {
      db.close();
    }
  } finally {
    source.close();
    store?.close();
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 40 });
  }
}, 30000);

it('recovers imported channel names by receiver and legacy key before or after import', async () => {
  const home = await mkdtemp(join(tmpdir(), 'meshcord-import-names-'));
  const donor = join(home, 'donor'),
    target = join(home, 'target');
  await mkdir(donor);
  const source = new DatabaseSync(join(donor, 'mesh-client.db'));
  const receiver = '01000000'.padEnd(64, '0'),
    other = '02000000'.padEnd(64, '0');
  const label = '#field';
  const legacyKey = computeChannelIdentityKey('meshcore', label, new Uint8Array(16).fill(1));
  const live = { radio_id: receiver, channel_index: 1, fingerprint: 'current', name: label };
  let store: ReturnType<typeof openStationStore> | undefined;
  try {
    source.exec(`CREATE TABLE meshcore_contacts(node_id INTEGER PRIMARY KEY,public_key TEXT);
      CREATE TABLE meshcord_channel_floods(radio TEXT);
      CREATE TABLE meshcore_messages(id INTEGER PRIMARY KEY,channel_idx INTEGER,channel_key TEXT,
        radio_node_id INTEGER,sender_id INTEGER,timestamp INTEGER,payload TEXT);`);
    for (const radio of [receiver, other])
      source.prepare('INSERT INTO meshcord_channel_floods VALUES(?)').run(radio);
    const add = source.prepare(
      "INSERT INTO meshcore_messages VALUES(NULL,?,?,?,99,1700000000,'history')",
    );
    add.run(7, legacyKey, 1); // The verified channel later moved from slot 7 to slot 1.
    add.run(1, 'abababababababab', 1); // Different old key in today's slot.
    add.run(1, null, 1);
    add.run(7, legacyKey, 2);
    const preview = await stageLegacyProfile(donor, target);
    const filename = join(target, 'station.sqlite');
    store = openStationStore(filename);
    store.applyProfile({
      kind: 'profile.apply',
      command_id: randomUUID(),
      capture_id: preview.capture_id,
      digest: preview.digest,
    });
    store.saveChannel(live);
    const initial = store
      .snapshot()
      .conversations.find((c) => !c.active && c.radio_id === receiver && c.channel_index === 7)!;
    expect(initial.name).toBe('channel 7 (imported)');
    store.close();
    // The previous desktop already imported the timeline and synchronized an identical live slot.
    const old = new DatabaseSync(filename);
    revertTimeline(old);
    old.exec(`DROP VIEW merged_channel_summary; DROP VIEW merged_channel_member; DROP INDEX channel_history_time;
      DROP TABLE air_reading; DROP TABLE air_message; DROP TABLE imported_channel_link; DROP TABLE observed_channel_key; DROP TABLE IF EXISTS message_reception;
      PRAGMA user_version=19;`);
    old.close();
    store = openStationStore(filename);
    const cursor = store.snapshot().cursor;
    const observation = { ...live, legacy_key: legacyKey };
    const canonical = store.saveChannel(observation);
    const renamed = store
      .snapshot()
      .conversations.find((c) => c.conversation_id === initial.conversation_id);
    expect(renamed).toBeUndefined();
    expect(store.history(canonical.conversation_id)).toMatchObject({
      merged_conversation_ids: [initial.conversation_id],
      messages: [{ text: 'history', conversation_id: canonical.conversation_id }],
    });
    expect(store.history(initial.conversation_id).messages).toHaveLength(1);
    expect(store.events(cursor).events.map((e) => e.kind)).toContain('station.updated');
    const refreshed = store.snapshot();
    expect(
      refreshed.conversations
        .filter((c) => !c.active && c.radio_id === receiver && c.channel_index === 1)
        .map((c) => c.name),
    ).toEqual(['channel 1 (imported)', 'channel 1 (imported)']);
    expect(refreshed.conversations.find((c) => c.radio_id === other)?.name).toBe(
      'channel 7 (imported)',
    );
    store.saveChannel(observation);
    expect(store.events(refreshed.cursor).events).toEqual([]);
    store.close();
    store = openStationStore(filename);
    // A late import stays in chronological order around existing reception and an accepted send.
    const liveMessage = store.receive({
      conversation_id: canonical.conversation_id,
      frame_id: 'fresh',
      sender: 'peer',
      text: 'history live',
      timestamp: 1_800_000_000_000,
    });
    const pending = store.accept({
      kind: 'chat.send',
      command_id: randomUUID(),
      radio_id: receiver,
      conversation_id: canonical.conversation_id,
      text: 'outgoing history',
    });
    add.run(3, legacyKey, 1);
    source.exec("UPDATE meshcore_messages SET payload='VI1:4:14:1:2s IMAGE' WHERE channel_idx=3");
    const later = await stageLegacyProfile(donor, target);
    expect(
      store.applyProfile({
        kind: 'profile.apply',
        command_id: randomUUID(),
        capture_id: later.capture_id,
        digest: later.digest,
      }),
    ).toMatchObject({ added: 2, conflicts: 0 });
    expect(store.snapshot().conversations.some((c) => c.channel_index === 3)).toBe(false);
    const attachments = store.mediaList(canonical.conversation_id).artifacts;
    expect(attachments).toHaveLength(1);
    expect(
      store.mediaList(canonical.conversation_id, undefined, attachments[0].sid).artifacts,
    ).toEqual(attachments);
    expect(store.operation(pending.operation.operation_id).state).toBe('accepted');
    const activeStore = store;
    expect(() =>
      activeStore.accept({
        kind: 'chat.send',
        command_id: randomUUID(),
        radio_id: receiver,
        conversation_id: initial.conversation_id,
        text: 'stay archived',
      }),
    ).toThrow();
    const newest = store.history(canonical.conversation_id, { limit: 2 });
    const older = store.history(canonical.conversation_id, { limit: 2, before: newest.next! });
    expect(new Set([...newest.messages, ...older.messages].map((m) => m.message_id)).size).toBe(4);
    expect(older.messages.map((m) => m.timestamp)).toEqual([1700000000000, 1700000000000]);
    expect(
      store.search({
        radio_id: receiver,
        conversation_id: canonical.conversation_id,
        query: 'history',
      }).messages,
    ).toHaveLength(3);
    const summary = store
      .snapshot({ radio_id: receiver })
      .conversations.find((c) => c.conversation_id === canonical.conversation_id);
    expect(summary?.unread_count).toBe(3);
    expect(store.read(canonical.conversation_id, liveMessage.message_id).unread_count).toBe(0);
    const allVisible = store
      .snapshot({ radio_id: receiver })
      .conversations.map((c) => c.conversation_id);
    const pages: string[] = [];
    let after: string | undefined;
    do {
      const page = store.snapshot({ radio_id: receiver, limit: 1, after });
      pages.push(...page.conversations.map((c) => c.conversation_id));
      after = page.next ?? undefined;
    } while (after);
    expect(pages).toEqual(allVisible);
    // Multiple active slots with identical key evidence are ambiguous; removing one restores the link.
    store.reconcileChannels(receiver, [observation, { ...observation, channel_index: 8 }]);
    expect(
      store.snapshot().conversations.some((c) => c.conversation_id === initial.conversation_id),
    ).toBe(true);
    store.reconcileChannels(receiver, [observation]);
    expect(store.history(canonical.conversation_id).messages).toHaveLength(4);
    expect(store.operation(pending.operation.operation_id).state).toBe('accepted');
    // The same wire session id can exist on a linked archive and on the active channel.
    const livePhoto = store.receive({
      conversation_id: canonical.conversation_id,
      frame_id: 'live-photo',
      sender: 'peer',
      text: 'VI1:4:14:2:2s IMAGE',
      timestamp: 1_800_000_001_000,
    });
    const photos = store.history(canonical.conversation_id).photo_attachments!;
    expect(photos[livePhoto.message_id]).toMatchObject({
      conversation_id: canonical.conversation_id,
      packets: 2,
    });
    expect(Object.values(photos)).toContainEqual(attachments[0]);
    const anchored = store.history(canonical.conversation_id, { before: livePhoto.message_id });
    expect(anchored.photo_attachments?.[livePhoto.message_id]).toEqual(
      photos[livePhoto.message_id],
    );
    // A collision with contradictory evidence must invalidate even previously resolved labels.
    store.saveChannel({ ...observation, name: '#elsewhere', fingerprint: 'different' });
    expect(
      store.snapshot().conversations.find((c) => c.conversation_id === initial.conversation_id)
        ?.name,
    ).toBe('channel 7 (imported)');
  } finally {
    store?.close();
    source.close();
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 40 });
  }
}, 30000);
