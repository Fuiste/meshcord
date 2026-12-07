import type { SQLOutputValue } from 'node:sqlite';

import type {
  NodeHistory,
  NodeObservations,
  NodePin,
  NodeSeries,
  NodeWatchlist,
} from '../../shared/stationNodes';
import { type NodeSql, updateNodeRevision } from './nodeProjection';
import { finishCommand, reserveCommand } from './storeControl';
import { StationStoreError } from './storeTypes';

type Row = Record<string, SQLOutputValue>;
function series(row: Row): NodeSeries {
  return {
    series_id: String(row.series_id),
    source: row.source === 'status' ? 'status' : 'telemetry',
    metric: String(row.metric),
    channel: row.channel === null ? null : Number(row.channel),
    field: String(row.field),
    unit: String(row.unit),
    value: Number(row.value),
    observed_at: Number(row.observed),
    pinned: row.pinned === 1,
  };
}

export function nodeStore(
  sql: NodeSql,
  transaction: <A>(run: () => A) => A,
  changed: (radio: string, peer: string) => void,
) {
  function nodeObservations(radio_id: string, peer_key: string): NodeObservations {
    const all = sql(
      'SELECT * FROM node_series WHERE radio=? AND peer=? ORDER BY source,channel,metric,field',
    ).all(radio_id, peer_key);
    const newest = sql(
      'SELECT observed,partial FROM node_receipt WHERE radio=? AND peer=? AND source=? ORDER BY observed DESC,id DESC LIMIT 1',
    );
    const status = newest.get(radio_id, peer_key, 'status'),
      telemetry = newest.get(radio_id, peer_key, 'telemetry');
    return {
      radio_id,
      peer_key,
      series: all.map(series),
      status_at: status ? Number(status.observed) : null,
      telemetry_at: telemetry ? Number(telemetry.observed) : null,
      telemetry_truncated: telemetry?.partial === 1,
    };
  }

  function nodeHistory(
    radio_id: string,
    peer_key: string,
    series_id: string,
    since = 0,
    until = Number.MAX_SAFE_INTEGER,
  ): NodeHistory {
    if (!Number.isSafeInteger(since) || !Number.isSafeInteger(until) || since < 0 || until < since)
      throw new StationStoreError('invalid_input', 'Invalid observation time range');
    const record = sql('SELECT * FROM node_series WHERE radio=? AND peer=? AND series_id=?').get(
      radio_id,
      peer_key,
      series_id,
    );
    if (!record)
      throw new StationStoreError('not_found', 'Unknown reading for this node and radio');
    const history = sql(`SELECT r.observed,s.value FROM node_receipt r LEFT JOIN node_sample s
      ON s.receipt=r.id AND s.series_id=? WHERE r.radio=? AND r.peer=? AND r.source=?
      AND r.observed BETWEEN ? AND ? AND (s.value IS NOT NULL OR (r.source='telemetry' AND r.partial=0))
      ORDER BY r.observed DESC,r.id DESC LIMIT 501`).all(
      series_id,
      radio_id,
      peer_key,
      record.source,
      Math.max(Number(record.first_at), since),
      until,
    );
    return {
      radio_id,
      peer_key,
      series: series(record),
      truncated: history.length > 500,
      samples: history
        .slice(0, 500)
        .reverse()
        .map((row) => ({
          observed_at: Number(row.observed),
          value: row.value === null ? null : Number(row.value),
        })),
    };
  }

  function nodeWatchlist(radio_id: string, after = ''): NodeWatchlist {
    const rows = sql(`SELECT f.peer_key,coalesce(c.name,d.name,substr(f.peer_key,1,12)) AS name,
      coalesce(c.type,0) AS type,c.active,c.last_advert,d.conversation_id,
      coalesce(d.inbound_total-d.read_total,0) unread_count FROM friend f
      LEFT JOIN contact c ON c.radio_id=f.radio_id AND c.public_key=f.peer_key
      LEFT JOIN conversation d ON d.radio_id=f.radio_id AND d.peer_key=f.peer_key AND d.kind='direct'
      WHERE f.radio_id=? AND f.peer_key>? ORDER BY f.peer_key LIMIT 51`).all(radio_id, after);
    const nodes = rows.slice(0, 50).map((row) => ({
      peer_key: String(row.peer_key),
      name: String(row.name),
      type: Number(row.type),
      active: row.active === 1,
      last_advert_seconds: Number(row.last_advert ?? 0),
      conversation_id: typeof row.conversation_id === 'string' ? row.conversation_id : null,
      unread_count: Number(row.unread_count),
      pins: [] as NodeSeries[],
    }));
    const byPeer = new Map(nodes.map((node) => [node.peer_key, node]));
    if (nodes.length) {
      const pins = sql(`SELECT * FROM node_series WHERE radio=? AND pinned=1 AND peer IN
        (SELECT value FROM json_each(?)) ORDER BY peer,source,channel,metric,field`).all(
        radio_id,
        JSON.stringify([...byPeer.keys()]),
      );
      for (const pin of pins) byPeer.get(String(pin.peer))?.pins.push(series(pin));
    }
    return { radio_id, nodes, next: rows.length > 50 ? nodes[49].peer_key : null };
  }

  function nodePin(cmd: NodePin) {
    return transaction(() => {
      const { command_id, kind, radio_id, peer_key, series_id, pinned } = cmd;
      const ticket = reserveCommand(
        sql,
        command_id,
        JSON.stringify([kind, radio_id, peer_key, series_id, pinned]),
      );
      if (!ticket.created) return { pinned };
      const row = sql(
        'SELECT pinned FROM node_series WHERE radio=? AND peer=? AND series_id=?',
      ).get(radio_id, peer_key, series_id);
      if (!row) throw new StationStoreError('not_found', 'Unknown reading for this node and radio');
      if ((row.pinned === 1) !== pinned) {
        if (
          pinned &&
          Number(
            sql(
              'SELECT count(*) AS count FROM node_series WHERE radio=? AND peer=? AND pinned=1',
            ).get(radio_id, peer_key)?.count,
          ) >= 32
        )
          throw new StationStoreError('invalid_input', 'A node can have up to 32 pinned readings');
        sql('UPDATE node_series SET pinned=? WHERE radio=? AND peer=? AND series_id=?').run(
          Number(pinned),
          radio_id,
          peer_key,
          series_id,
        );
        updateNodeRevision(sql);
        changed(radio_id, peer_key);
      }
      finishCommand(sql, command_id, { state: 'complete', result: { pinned } });
      return { pinned };
    });
  }
  return { nodeObservations, nodeHistory, nodeWatchlist, nodePin };
}
