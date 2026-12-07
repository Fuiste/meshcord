import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { expect, it } from 'vitest';

import { planCli } from './cliPlan';
import { revertPublication } from './fixtures/version25Timeline';
import { openStationStore } from './store';

const radio = '11'.repeat(32),
  peer = '22'.repeat(32),
  other = '33'.repeat(32);
const temperature = 'telemetry:7:temperature:value';
const reading = (channel: number, value: number) => ({
  channel,
  kind: 'temperature',
  unit: '°C',
  values: { value },
});
type Store = ReturnType<typeof openStationStore>;
function receive(
  db: Store,
  id: string,
  at: number,
  readings: unknown[],
  truncated = false,
  key = peer,
  receiver = radio,
) {
  db.beginRepeater({
    kind: 'repeater.telemetry',
    radio_id: receiver,
    peer_key: key,
    command_id: id,
  });
  db.completeControl(id, { observed_at: at, readings, truncated });
}
const pin = {
  kind: 'node.pin' as const,
  command_id: 'pin',
  radio_id: radio,
  peer_key: peer,
  series_id: temperature,
  pinned: true,
};

it('isolates nodes and sensor channels; preserves zero, explicit omissions and observed clocks', () => {
  const db = openStationStore(':memory:');
  try {
    db.reconcileContacts(radio, [
      { public_key: peer, name: 'ridge', type: 2, flags: 0, last_advert_seconds: 12 },
    ]);
    db.directoryCommand({
      kind: 'friend.set',
      command_id: 'favorite',
      radio_id: radio,
      peer_key: peer,
      pinned: true,
    });
    receive(db, 'one', 100, [reading(7, 0), reading(12, 7)]);
    receive(db, 'partial', 120, [reading(12, 10)], true);
    receive(db, 'missing', 130, []);
    receive(db, 'restored', 140, [reading(7, 4)]);
    receive(db, 'late', 90, [reading(7, 3)]);
    receive(db, 'other-peer', 130, [reading(7, 54)], false, other);
    receive(db, 'other-radio', 130, [reading(7, 77)], false, peer, other);
    db.beginRepeater({
      kind: 'repeater.status',
      radio_id: radio,
      peer_key: peer,
      command_id: 'status',
    });
    db.completeControl('status', {
      observed_at: 141,
      stats: { last_snr: -17, curr_tx_queue_len: 0 },
    });
    db.beginRepeater({
      kind: 'repeater.telemetry',
      radio_id: radio,
      peer_key: peer,
      command_id: 'failed',
    });
    db.failControl('failed', 'outcome_unknown', 'timeout');
    expect(db.nodeHistory(radio, peer, temperature).samples).toEqual([
      { observed_at: 90, value: 3 },
      { observed_at: 100, value: 0 },
      { observed_at: 130, value: null },
      { observed_at: 140, value: 4 },
    ]);
    expect(db.nodeObservations(radio, peer)).toMatchObject({
      status_at: 141,
      telemetry_at: 140,
      telemetry_truncated: false,
      series: expect.arrayContaining([
        {
          series_id: 'status:last_snr',
          source: 'status',
          metric: 'last_snr',
          channel: null,
          field: 'value',
          unit: 'dB',
          value: -4.25,
          observed_at: 141,
          pinned: false,
        },
      ]),
    });
    expect(db.nodeWatchlist(radio).nodes[0].pins).toEqual([]);
    db.nodePin(pin);
    expect(db.nodeWatchlist(radio).nodes[0].pins).toMatchObject([
      { series_id: temperature, value: 4, observed_at: 140 },
    ]);
    expect(db.nodeObservations(other, peer).series[0]).toMatchObject({ pinned: false, value: 77 });
    expect(db.nodeObservations(radio, other).series[0]).toMatchObject({ pinned: false, value: 54 });
    db.nodePin({ ...pin, pinned: false, command_id: 'unpin' });
    db.nodePin(pin); // replay acknowledges the original operation, without reverting the later unpin
    expect(db.nodeWatchlist(radio).nodes[0].pins).toEqual([]);
    expect(() => db.nodePin({ ...pin, pinned: false })).toThrow(/different/);
  } finally {
    db.close();
  }
});

it('backfills completed prior-version receipts exactly once across reopen', () => {
  const dir = mkdtempSync(join(tmpdir(), 'meshcord-node-history-')),
    file = join(dir, 'station.sqlite');
  try {
    openStationStore(file).close();
    const old = new DatabaseSync(file);
    try {
      revertPublication(old);
      old.exec(
        'DROP TABLE node_sample; DROP TABLE node_series; DROP TABLE node_receipt; PRAGMA user_version=26;',
      );
      old.exec('PRAGMA foreign_keys=OFF');
      old.prepare('INSERT INTO friend(radio_id,peer_key) VALUES(?,?)').run(radio, peer);
      old
        .prepare("INSERT INTO control(command_id,payload,state,result) VALUES(?,?,'complete',?)")
        .run('setting', 'settings:legacy-non-json', '{"state":"verified"}');
      old
        .prepare("INSERT INTO control(command_id,payload,state,result) VALUES(?,?,'complete',?)")
        .run(
          'old',
          JSON.stringify(['repeater.telemetry', radio, peer]),
          JSON.stringify({ observed_at: 50, truncated: false, readings: [reading(7, 0)] }),
        );
    } finally {
      old.close();
    }
    for (let i = 0; i < 2; i++) {
      const db = openStationStore(file);
      try {
        expect(db.nodeWatchlist(radio).nodes).toMatchObject([
          { peer_key: peer, type: 0, active: false, name: peer.slice(0, 12) },
        ]);
        expect(db.nodeHistory(radio, peer, temperature).samples).toEqual([
          { observed_at: 50, value: 0 },
        ]);
      } finally {
        db.close();
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('bounds history while keeping the requested range inclusive', () => {
  const db = openStationStore(':memory:');
  try {
    for (let at = 1; at <= 503; at++) receive(db, 'sample-' + String(at), at, [reading(7, at)]);
    const page = db.nodeHistory(radio, peer, temperature);
    expect(page.truncated).toBe(true);
    expect(page.samples).toHaveLength(500);
    expect(page.samples[0].observed_at).toBe(4);
    expect(db.nodeHistory(radio, peer, temperature, 1, 2)).toMatchObject({
      truncated: false,
      samples: [
        { observed_at: 1, value: 1 },
        { observed_at: 2, value: 2 },
      ],
    });
  } finally {
    db.close();
  }
});

it('plans scoped, offline CLI history and rejects mismatched parameters', () => {
  const run = (args: string[]) => planCli(['node', ...args, '--radio', radio], () => 'request');
  const history = run(['history', peer, temperature, '--since', '0', '--until', '42']);
  expect(history.action === 'scoped-query' && history.path(radio)).toBe(
    '/v1/nodes/' +
      radio +
      '/' +
      peer +
      '/history?series=telemetry%3A7%3Atemperature%3Avalue&since=0&until=42',
  );
  const p = run(['pin', peer, temperature]);
  const paths = run(['paths', peer]);
  expect(paths.action === 'scoped-query' && paths.path(radio)).toBe(
    '/v1/repeaters/' + radio + '/' + peer + '/paths',
  );
  expect(p.action === 'mutate' && p.command(radio)).toEqual({ ...pin, command_id: 'request' });
  expect(() => run(['history', peer, temperature, '--since', '42', '--until', '0'])).toThrow(
    /reversed/,
  );
  expect(() => run(['watchlist', '--after', 'bad'])).toThrow(/cursor/);
});
