import type { StatementSync } from 'node:sqlite';

import { type OperationState, type StationOperation, StationStoreError } from './storeTypes';

interface Dependencies {
  sql: (query: string) => StatementSync;
  transaction: <A>(run: () => A) => A;
  operation: (id: string) => StationOperation;
  setState: (op: StationOperation, state: OperationState) => StationOperation;
}
export function makeDirectReceipts({ sql, transaction, operation, setState }: Dependencies) {
  function reserveDirectReceipt(id: string, session: string) {
    return transaction(() => {
      const op = operation(id);
      if (
        op.state !== 'dispatching' ||
        !sql("SELECT 1 FROM conversation WHERE conversation_id=? AND kind='direct'").get(
          op.conversation_id,
        )
      )
        throw new StationStoreError('conflict', 'Direct operation is not dispatching');
      sql('INSERT INTO dm_receipt(operation_id,radio_id,session_id) VALUES(?,?,?)').run(
        id,
        op.radio_id,
        session,
      );
      return op;
    });
  }
  function acknowledge(id: string, at: number, rtt: number) {
    const op = operation(id);
    if (
      !['awaiting_ack', 'dispatching', 'ack_timeout', 'outcome_unknown', 'incomplete'].includes(
        op.state,
      )
    )
      return null;
    sql('UPDATE dm_receipt SET round_trip_ms=?,observed_at=? WHERE operation_id=?').run(
      rtt,
      at,
      id,
    );
    return setState(op, 'acknowledged');
  }
  function bindDirectReceipt(id: string, session: string, code: number, timeoutMs: number) {
    return transaction(() => {
      const row = sql(
        'SELECT radio_id,code FROM dm_receipt WHERE operation_id=? AND session_id=?',
      ).get(id, session);
      if (row?.code !== null)
        throw new StationStoreError('conflict', 'Direct receipt was not reserved in this session');
      sql('UPDATE dm_receipt SET code=?,timeout_ms=? WHERE operation_id=?').run(
        code,
        timeoutMs,
        id,
      );
      const matches = sql(
        'SELECT operation_id FROM dm_receipt WHERE radio_id=? AND session_id=? AND code=?',
      ).all(row.radio_id, session, code);
      let op = operation(id);
      if (matches.length > 1) {
        for (const m of matches) {
          const other = operation(String(m.operation_id));
          if (other.state === 'awaiting_ack' || other.state === 'dispatching')
            setState(other, 'incomplete');
        }
        op = operation(id);
      } else {
        const early = sql(
          'SELECT round_trip_ms,observed_at FROM early_receipt WHERE operation_id=? AND code=?',
        ).get(id, code);
        if (early)
          op = acknowledge(id, Number(early.observed_at), Number(early.round_trip_ms)) ?? op;
        else if (op.state === 'dispatching') op = setState(op, 'awaiting_ack');
      }
      sql('DELETE FROM early_receipt WHERE operation_id=?').run(id);
      return op;
    });
  }
  function hearDirectAck(radio: string, session: string, code: number, rtt: number, at: number) {
    return transaction(() => {
      const matches = sql(
        'SELECT operation_id FROM dm_receipt WHERE radio_id=? AND session_id=? AND code=? LIMIT 2',
      ).all(radio, session, code);
      if (matches.length > 1) return null;
      if (matches.length === 1) return acknowledge(String(matches[0].operation_id), at, rtt);
      const pending =
        sql(`SELECT d.operation_id FROM dm_receipt d JOIN operation o ON d.operation_id=o.operation_id
        WHERE d.radio_id=? AND d.session_id=? AND d.code IS NULL AND o.state='dispatching' LIMIT 2`).all(
          radio,
          session,
        );
      if (pending.length === 1) {
        const id = pending[0].operation_id;
        // A bounded scratchpad covers an ACK push in the same transport read as the send response.
        sql(`INSERT OR IGNORE INTO early_receipt(operation_id,code,round_trip_ms,observed_at)
          SELECT ?,?,?,? WHERE (SELECT count(*) FROM early_receipt WHERE operation_id=?)<8`).run(
          id,
          code,
          rtt,
          at,
          id,
        );
      }
      return null;
    });
  }
  return { reserveDirectReceipt, bindDirectReceipt, hearDirectAck };
}
