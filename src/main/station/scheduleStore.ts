import { randomUUID } from 'node:crypto';
import type { StatementSync } from 'node:sqlite';

import { computeNextDue } from '../../shared/scheduledBroadcastRecurrence';
import type {
  BroadcastDefinition,
  BroadcastTarget,
  ScheduleCommand,
  ScheduleList,
} from '../../shared/stationSchedules';
import { finishCommand, reserveCommand } from './storeControl';
import { StationStoreError } from './storeTypes';

type Sql = (query: string) => StatementSync;
type Slot = ScheduleList['slots'][number];
type NameMap = Readonly<Record<string, string>>;
export interface ScheduledRun {
  id: string;
  slot: number;
  revision: number;
  policyRevision: number;
  source: 'timer' | 'manual';
  started: number;
  deadline: number;
  definition: BroadcastDefinition;
}
const failure = (msg: string) => new StationStoreError('invalid_input', msg);
function next(def: BroadcastDefinition, now: number) {
  const at = computeNextDue(def.rule, now);
  if (at === null) throw failure('invalid schedule recurrence');
  return at;
}

export function makeScheduleStore({
  sql,
  transaction,
  notify,
}: {
  sql: Sql;
  transaction: <A>(fn: () => A) => A;
  notify: (id: string) => void;
}) {
  const policy = () => sql('SELECT enabled,revision FROM broadcast_policy WHERE id=1').get()!;
  function readSlot(slot: number): Slot {
    const row = sql('SELECT * FROM broadcast_slot WHERE slot=?').get(slot);
    return {
      slot,
      revision: Number(row?.revision ?? 0),
      next_due: typeof row?.next_due === 'number' ? row.next_due : null,
      definition: row?.definition
        ? (JSON.parse(String(row.definition)) as BroadcastDefinition)
        : null,
    };
  }
  function resolve(target: BroadcastTarget) {
    if (target.kind === 'room') {
      const contact = sql('SELECT active,type FROM contact WHERE radio_id=? AND public_key=?').get(
        target.radio_id,
        target.key,
      );
      if (contact?.type !== 3 || contact.active !== 1)
        throw new StationStoreError('conflict', 'room host is unavailable on this radio');
      const thread = sql(
        'SELECT conversation_id FROM conversation WHERE radio_id=? AND peer_key=?',
      ).get(target.radio_id, target.key);
      return thread ? String(thread.conversation_id) : null;
    }
    const matching = sql(
      "SELECT conversation_id FROM conversation WHERE radio_id=? AND fingerprint=? AND kind='channel' AND active=1 LIMIT 2",
    ).all(target.radio_id, target.key);
    if (matching.length !== 1)
      throw new StationStoreError('conflict', 'channel key is missing or ambiguous on this radio');
    return String(matching[0].conversation_id);
  }
  function validate(def: BroadcastDefinition, names: NameMap, now: number) {
    next(def, now);
    if (def.rule.interval === 'biweekly') {
      const anchor = def.rule.anchorYmd;
      if (!anchor) throw failure('a biweekly recurrence needs a reference date');
      const date = new Date(anchor + 'T12:00:00Z');
      if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== anchor)
        throw failure('invalid reference date');
    }
    if (!def.text.trim() || !def.label.trim() || def.text.includes('\0'))
      throw failure('enter a name and one-packet message');
    const seen = new Set<string>();
    for (const target of def.targets) {
      const id = [target.radio_id, target.kind, target.key].join('/');
      if (seen.has(id)) throw failure('duplicate scheduled target');
      seen.add(id);
      if (!target.enabled) continue;
      resolve(target);
      const bytes =
        Buffer.byteLength(def.text.trim()) +
        (target.kind === 'channel'
          ? Buffer.byteLength(names[target.radio_id] ?? 'x'.repeat(32)) + 2
          : 0);
      if (bytes > 160) throw failure('message exceeds the one-packet limit for a target');
    }
    if (!def.targets.some((t) => t.enabled)) throw failure('enable at least one target');
  }
  function currentRevision(actual: number, expect: number) {
    if (actual !== expect)
      throw new StationStoreError('conflict', 'schedule has changed; reload before editing');
  }
  function allocate(
    slot: Slot,
    source: 'timer' | 'manual',
    due: number | null,
    at: number,
    missed = false,
  ): ScheduledRun | null {
    if (!slot.definition) throw failure('empty broadcast slot');
    const id = randomUUID();
    const row = sql(
      'INSERT OR IGNORE INTO broadcast_run(id,slot,revision,source,due,started,finished,state) VALUES(?,?,?,?,?,?,?,?)',
    ).run(
      id,
      slot.slot,
      slot.revision,
      source,
      due,
      at,
      missed ? at : null,
      missed ? 'missed' : 'running',
    );
    if (!row.changes) return null;
    for (const [i, target] of slot.definition.targets.entries())
      sql(
        'INSERT INTO broadcast_target(run_id,ordinal,radio,kind,key,command_id,state) VALUES(?,?,?,?,?,?,?)',
      ).run(
        id,
        i,
        target.radio_id,
        target.kind,
        target.key,
        'sched-' + id + '-' + String(i),
        !target.enabled ? 'disabled' : missed ? 'missed' : 'pending',
      );
    notify(id);
    return missed
      ? null
      : {
          id,
          slot: slot.slot,
          revision: slot.revision,
          policyRevision: Number(policy().revision),
          started: at,
          deadline: (due ?? at) + 300000,
          source,
          definition: slot.definition,
        };
  }
  function advance(slot: Slot, at: number) {
    sql('UPDATE broadcast_slot SET next_due=? WHERE slot=?').run(
      next(slot.definition!, at),
      slot.slot,
    );
  }
  function skipOld(at: number) {
    for (const row of sql(
      'SELECT slot FROM broadcast_slot WHERE next_due<=? ORDER BY next_due,slot',
    ).all(at)) {
      const slot = readSlot(Number(row.slot));
      allocate(slot, 'timer', slot.next_due, at, true);
      advance(slot, at);
    }
  }
  function syncTimezone(at: number) {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const previous = sql("SELECT value FROM metadata WHERE key='broadcast.timezone'").get()?.value;
    if (previous === zone) return;
    if (previous !== undefined) {
      skipOld(at);
      for (const row of sql('SELECT slot FROM broadcast_slot WHERE next_due IS NOT NULL').all())
        advance(readSlot(Number(row.slot)), at);
      notify('timezone');
    }
    sql("INSERT OR REPLACE INTO metadata(key,value) VALUES('broadcast.timezone',?)").run(zone);
  }
  const busy = () => !!sql("SELECT 1 FROM broadcast_run WHERE state='running' LIMIT 1").get();
  // Run inside the caller's transaction. The outbox command id survives loss of the
  // schedule journal write, including sends with an unknown radio outcome.
  function finishRun(id: string, at: number) {
    if (!sql("SELECT 1 FROM broadcast_run WHERE id=? AND state='running'").get(id)) return;
    sql(`UPDATE broadcast_target SET state='queued',detail=NULL,
      operation_id=(SELECT operation_id FROM operation WHERE operation.command_id=broadcast_target.command_id)
      WHERE run_id=? AND operation_id IS NULL AND state!='disabled'
      AND EXISTS(SELECT 1 FROM operation WHERE operation.command_id=broadcast_target.command_id)`).run(
      id,
    );
    sql("UPDATE broadcast_target SET state='interrupted' WHERE run_id=? AND state='pending'").run(
      id,
    );
    const rows = sql("SELECT state FROM broadcast_target WHERE run_id=? AND state!='disabled'").all(
      id,
    );
    const queued = rows.filter((row) => row.state === 'queued').length;
    const state =
      queued === rows.length
        ? 'queued'
        : queued
          ? 'partial'
          : rows.some((row) => row.state === 'interrupted')
            ? 'interrupted'
            : rows.every((row) => row.state === 'skipped')
              ? 'skipped'
              : 'failed';
    sql('UPDATE broadcast_run SET finished=?,state=? WHERE id=?').run(at, state, id);
    notify(id);
  }
  function mutate(cmd: ScheduleCommand, at: number, names: NameMap) {
    return transaction(() => {
      const reservation = reserveCommand(sql, cmd.command_id, JSON.stringify(cmd));
      if (!reservation.created) return { receipt: reservation.entry.result, run: null };
      let run: ScheduledRun | null = null,
        receipt: unknown;
      if (cmd.kind === 'schedule.master') {
        const p = policy();
        currentRevision(Number(p.revision), cmd.expect);
        const rev = cmd.expect + 1;
        sql('UPDATE broadcast_policy SET revision=?,enabled=? WHERE id=1').run(
          rev,
          Number(cmd.enabled),
        );
        for (const s of sql('SELECT slot FROM broadcast_slot WHERE definition IS NOT NULL').all()) {
          const slot = readSlot(Number(s.slot));
          sql('UPDATE broadcast_slot SET next_due=? WHERE slot=?').run(
            cmd.enabled && slot.definition?.enabled ? next(slot.definition, at) : null,
            slot.slot,
          );
        }
        receipt = { revision: rev, enabled: cmd.enabled };
      } else {
        const row = readSlot(cmd.slot);
        currentRevision(row.revision, cmd.expect);
        if (cmd.kind === 'schedule.run_now') {
          if (busy()) throw new StationStoreError('busy', 'another broadcast run is active');
          run = allocate(row, 'manual', null, at);
          receipt = { run_id: run!.id };
        } else {
          const def = cmd.kind === 'schedule.save' ? cmd.definition : null;
          if (def) validate(def, names, at);
          const due = def?.enabled && policy().enabled === 1 ? next(def, at) : null;
          sql(
            `INSERT INTO broadcast_slot(slot,revision,definition,next_due) VALUES(?,?,?,?) ON CONFLICT(slot) DO UPDATE SET revision=excluded.revision,definition=excluded.definition,next_due=excluded.next_due`,
          ).run(
            cmd.slot,
            cmd.expect + 1,
            def ? JSON.stringify({ ...def, text: def.text.trim() }) : null,
            due,
          );
          receipt = { slot: cmd.slot, revision: cmd.expect + 1, next_due: due };
        }
      }
      finishCommand(sql, cmd.command_id, { state: 'complete', result: receipt });
      notify(cmd.command_id);
      return { run, receipt };
    });
  }
  return {
    scheduleList(): ScheduleList {
      const p = policy();
      return {
        enabled: p.enabled === 1,
        revision: Number(p.revision),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        slots: Array.from({ length: 12 }, (_, i) => readSlot(i + 1)),
      };
    },
    scheduleTargets(radio: string, after = '') {
      const rows =
        sql(`SELECT * FROM (SELECT 'channel' kind, fingerprint AS key,MIN(name) AS name FROM conversation WHERE radio_id=? AND kind='channel' AND active=1 GROUP BY fingerprint HAVING COUNT(*)=1
       UNION ALL SELECT 'room' kind,public_key AS key,name FROM contact WHERE radio_id=? AND type=3 AND active=1) WHERE kind||':'||key>? ORDER BY kind,key LIMIT 101`).all(
          radio,
          radio,
          after,
        );
      return {
        targets: rows.slice(0, 100),
        next: rows.length > 100 ? String(rows[99].kind) + ':' + String(rows[99].key) : null,
      };
    },
    scheduleMutate: mutate,
    scheduleStartup(at: number) {
      transaction(() => {
        syncTimezone(at);
        for (const row of sql("SELECT id FROM broadcast_run WHERE state='running'").all())
          finishRun(String(row.id), at);
        skipOld(at);
      });
    },
    scheduleTick(at: number, slept: boolean) {
      return transaction(() => {
        if (policy().enabled !== 1) return { run: null, wait: null };
        syncTimezone(at);
        if (slept) skipOld(at);
        const due = sql(
          'SELECT slot,next_due FROM broadcast_slot WHERE next_due IS NOT NULL ORDER BY next_due,slot LIMIT 1',
        ).get();
        if (!due) return { run: null, wait: null };
        const time = Number(due.next_due);
        if (time > at) return { run: null, wait: time - at };
        const slot = readSlot(Number(due.slot));
        if (busy() && at - time < 300000)
          return { run: null, wait: Math.min(1000, 300000 - (at - time)) };
        const missed = at - time >= 300000;
        const run = allocate(slot, 'timer', time, at, missed);
        advance(slot, at);
        return { run, wait: 0 };
      });
    },
    scheduleResolve: resolve,
    scheduleAllowed(run: ScheduledRun, at: number) {
      const slot = readSlot(run.slot);
      const master = policy();
      return (
        at >= run.started &&
        at < run.deadline &&
        slot.revision === run.revision &&
        (run.source === 'manual' ||
          (slot.definition?.enabled === true &&
            master.enabled === 1 &&
            master.revision === run.policyRevision))
      );
    },
    scheduleRecord(
      id: string,
      index: number,
      state: 'queued' | 'skipped' | 'failed',
      detail: string | null,
      operation: string | null,
    ) {
      transaction(() => {
        sql(
          "UPDATE broadcast_target SET state=?,detail=?,operation_id=? WHERE run_id=? AND ordinal=? AND state='pending'",
        ).run(state, detail, operation, id, index);
        notify(id);
      });
    },
    scheduleFinish(id: string, at: number) {
      transaction(() => {
        finishRun(id, at);
      });
    },
    scheduleHistory(slot: number) {
      const runs = sql(
        'SELECT id,slot,source,due,started,finished,state FROM broadcast_run WHERE slot=? ORDER BY started DESC,rowid DESC LIMIT 20',
      ).all(slot);
      return {
        runs: runs.map((r) => ({
          ...r,
          targets: sql(
            'SELECT t.ordinal,t.radio,t.kind,t.key,t.operation_id,t.state,t.detail,o.state AS delivery FROM broadcast_target t LEFT JOIN operation o ON t.operation_id=o.operation_id WHERE t.run_id=? ORDER BY t.ordinal',
          ).all(String(r.id)),
        })),
      };
    },
  };
}
