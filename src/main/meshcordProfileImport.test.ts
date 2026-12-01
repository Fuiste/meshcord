// @vitest-environment node
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ClassicLevel } from 'classic-level';
import { Effect } from 'effect';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { NodeSqliteDB } from './db-compat';
import { importMeshcordProfile } from './meshcordProfileImport';
import { readMeshcordProfileStorage } from './meshcordProfileStorage';

const setupSql =
  'CREATE TABLE meshcore_contacts(node_id INTEGER PRIMARY KEY, public_key TEXT NOT NULL); CREATE TABLE meshcore_messages(id INTEGER PRIMARY KEY, payload TEXT NOT NULL); CREATE TABLE app_settings(key TEXT PRIMARY KEY,value TEXT);';
describe('side-by-side profile import', () => {
  let directory: string;
  let sourceDir: string;
  let ownDir: string;
  let source: NodeSqliteDB;
  let target: NodeSqliteDB;
  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'meshcord-import-test-'));
    sourceDir = path.join(directory, 'cascadia');
    ownDir = path.join(directory, 'meshcord');
    await mkdir(sourceDir);
    await mkdir(ownDir);
    source = new NodeSqliteDB(path.join(sourceDir, 'mesh-client.db'));
    target = new NodeSqliteDB(':memory:');
    source.execScript(setupSql);
    target.execScript(setupSql);
    source.prepare('INSERT INTO meshcore_contacts VALUES(?,?)').run(1, 'test-key');
    source.prepare('INSERT INTO meshcore_messages VALUES(?,?)').run(9, 'test message');
    source.prepare('INSERT INTO app_settings VALUES(?,?)').run('auto-connect', '1');
    source
      .prepare('INSERT INTO app_settings VALUES(?,?)')
      .run('chatLastRead:meshcore', '{"chan:0":9}');
  });
  afterEach(async () => {
    source.close();
    target.close();
    await rm(directory, { force: true, recursive: true });
  });
  it('keeps IDs, skips connection settings and is recoverable after an interrupted renderer import', async () => {
    const run = () => Effect.runPromise(importMeshcordProfile(sourceDir, ownDir, target));
    await expect(run()).resolves.toMatchObject({
      messages: 1,
      contacts: 1,
      boardEntries: [['mesh-client:lastRead:meshcore', '{"chan:0":9}']],
    });
    await expect(run()).resolves.toMatchObject({ messages: 0, contacts: 0 });
    expect(target.prepare('SELECT payload FROM meshcore_messages WHERE id=9').get()).toMatchObject({
      payload: 'test message',
    });
    expect(
      target.prepare('SELECT value FROM app_settings WHERE key=?').get('auto-connect'),
    ).toBeUndefined();
    expect(
      target.prepare('SELECT value FROM app_settings WHERE key=?').get('chatLastRead:meshcore'),
    ).toMatchObject({ value: '{"chan:0":9}' });
    expect(source.prepare('SELECT count(*) AS n FROM app_settings').get()).toMatchObject({ n: 2 });
  });
  it('rolls back every table if existing history would be overwritten', async () => {
    target.prepare('INSERT INTO meshcore_messages VALUES(?,?)').run(1, 'new profile history');
    await expect(
      Effect.runPromise(importMeshcordProfile(sourceDir, ownDir, target)),
    ).rejects.toThrow();
    expect(target.prepare('SELECT count(*) AS n FROM meshcore_contacts').get()).toMatchObject({
      n: 0,
    });
    expect(target.prepare('SELECT count(*) AS n FROM app_settings').get()).toMatchObject({ n: 0 });
  });
  it('unions durable and Chromium read marks on first import and repeated import', async () => {
    const key = 'chatLastRead:meshcore';
    target.prepare('INSERT INTO app_settings VALUES(?,?)').run(key, '{"dm:2":20,"chan:0":6}');
    const location = path.join(sourceDir, 'Local Storage', 'leveldb');
    await mkdir(location, { recursive: true });
    const chromium = new ClassicLevel<Buffer, Buffer>(location, {
      keyEncoding: 'buffer',
      valueEncoding: 'buffer',
    });
    await chromium.put(
      Buffer.from('_mesh-client://renderer\0\x01mesh-client:lastRead:meshcore', 'latin1'),
      Buffer.from('\x01{"dm:2":10,"ch:5":15}', 'latin1'),
    );
    await chromium.close();
    const run = () => Effect.runPromise(importMeshcordProfile(sourceDir, ownDir, target));
    const stored = () =>
      JSON.parse(
        (target.prepare('SELECT value FROM app_settings WHERE key=?').get(key) as { value: string })
          .value,
      );
    const imported = await run();
    expect(
      JSON.parse(new Map(imported.boardEntries).get('mesh-client:lastRead:meshcore')!),
    ).toEqual({ 'chan:0': 9, 'dm:2': 10, 'ch:5': 15 });
    expect(stored()).toEqual({ 'chan:0': 9, 'dm:2': 20, 'ch:5': 15 });
    source.prepare('UPDATE app_settings SET value=? WHERE key=?').run('{"chan:0":11}', key);
    await run();
    expect(stored()).toEqual({ 'chan:0': 11, 'dm:2': 20, 'ch:5': 15 });
  });
  it('imports operator preferences without restoring automatic connections or overwriting a current theme', async () => {
    const key = 'rendererPreferences';
    const old = {
      values: {
        'mesh-client:chatMacros': 'field note',
        'mesh-client:themeSurface': 'forest',
        'mesh-client:lastConnection:meshcore': 'private target',
      },
    };
    const current = { values: { 'mesh-client:themeSurface': 'dark' } };
    source.prepare('INSERT INTO app_settings VALUES(?,?)').run(key, JSON.stringify(old));
    target.prepare('INSERT INTO app_settings VALUES(?,?)').run(key, JSON.stringify(current));
    await Effect.runPromise(importMeshcordProfile(sourceDir, ownDir, target));
    const row = target.prepare('SELECT value FROM app_settings WHERE key=?').get(key) as {
      value: string;
    };
    expect(JSON.parse(row.value)).toMatchObject({
      values: { 'mesh-client:themeSurface': 'dark', 'mesh-client:chatMacros': 'field note' },
    });
    expect(row.value).not.toContain('private target');
  });
  it('includes a stable wal and leaves the selected files byte-identical', async () => {
    source.execScript('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;');
    source.prepare('INSERT INTO meshcore_messages VALUES(?,?)').run(10, 'in wal');
    const files = ['mesh-client.db', 'mesh-client.db-wal'].map((name) =>
      path.join(sourceDir, name),
    );
    const before = await Promise.all(files.map((file) => readFile(file)));
    await expect(
      Effect.runPromise(importMeshcordProfile(sourceDir, ownDir, target)),
    ).resolves.toMatchObject({ messages: 2 });
    expect(await Promise.all(files.map((file) => readFile(file)))).toEqual(before);
  });
  it('imports only board and draft keys from a copy, retaining unicode and current-origin precedence', async () => {
    const location = path.join(sourceDir, 'Local Storage', 'leveldb');
    await mkdir(location, { recursive: true });
    const old = new ClassicLevel<Buffer, Buffer>(location, {
      keyEncoding: 'buffer',
      valueEncoding: 'buffer',
    });
    const key = (origin: string, s: string) => Buffer.from('_' + origin + '\0\x01' + s, 'latin1');
    const value = (s: string) => Buffer.concat([Buffer.from([0]), Buffer.from(s, 'utf16le')]);
    await old.put(key('file://', 'mesh-client:drafts:meshcore'), value('old'));
    await old.put(key('mesh-client://renderer', 'mesh-client:drafts:meshcore'), value('📡'));
    await old.put(
      key('mesh-client://renderer', 'mesh-client:board-cache:v2:test:writes'),
      value('receipt'),
    );
    await old.put(key('mesh-client://renderer', 'radio-auto-connect'), value('secret'));
    await old.close();
    expect(new Map(await Effect.runPromise(readMeshcordProfileStorage(sourceDir)))).toEqual(
      new Map([
        ['mesh-client:drafts:meshcore', '📡'],
        ['mesh-client:board-cache:v2:test:writes', 'receipt'],
      ]),
    );
  });
});
