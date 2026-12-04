import { randomUUID } from 'node:crypto';
import type { StatementSync } from 'node:sqlite';

import {
  decodeBoardResponse,
  newRequestId,
  validateBoardPost,
  wireKind,
  writeCommand,
} from '../../shared/cc1BoardWire';
import type {
  BoardCommand,
  BoardRequestCommand,
  BoardRequestState,
  StationBoardHost,
  StationBoardRequest,
} from '../../shared/stationBoards';
import { boardReceipt } from './boardReceipt';
import { finishCommand, reserveCommand } from './storeControl';
import { StationStoreError } from './storeTypes';

type Sql = (query: string) => StatementSync;
interface Dependencies {
  sql: Sql;
  transaction: <A>(run: () => A) => A;
  now: () => number;
  change: (radio: string, host: string) => void;
}
const idleMs = 75000;
const conflict = (message: string) => new StationStoreError('conflict', message);

function commandWire(cmd: BoardRequestCommand) {
  if (cmd.kind === 'board.fetch') {
    if (cmd.entry && !cmd.entry.startsWith(wireKind(cmd.section) + ':'))
      throw new StationStoreError('invalid_input', 'entry belongs to a different section');
    return cmd.entry
      ? ['read', wireKind(cmd.section), cmd.entry.slice(2), cmd.offset]
      : ['list', wireKind(cmd.section), cmd.offset];
  }
  const reply = cmd.kind === 'board.reply';
  const kind = reply ? 'discussion' : cmd.section,
    title = reply ? null : cmd.subject,
    entry = reply ? cmd.entry : undefined;
  const problem = validateBoardPost(kind, title, cmd.body, entry);
  if (problem) throw new StationStoreError('invalid_input', problem);
  return writeCommand(kind, title, cmd.body, entry);
}

export function makeBoardStore({ sql, transaction, now, change }: Dependencies) {
  function request(id: string) {
    const row = sql(
      'SELECT operation_id,request_id,radio_id,host_key,attempt,state,command,updated_at,receipt FROM board_request WHERE operation_id=?',
    ).get(id);
    if (!row) throw new StationStoreError('not_found', 'unknown board operation');
    return {
      ...row,
      command: JSON.parse(String(row.command)) as BoardRequestCommand,
      receipt: row.receipt ? (JSON.parse(String(row.receipt)) as unknown) : null,
    } as StationBoardRequest & { receipt: unknown };
  }
  function setState(op: StationBoardRequest, state: BoardRequestState) {
    sql('UPDATE board_request SET state=?,updated_at=? WHERE operation_id=?').run(
      state,
      now(),
      op.operation_id,
    );
    change(op.radio_id, op.host_key);
  }
  function expire(radio?: string, closing = false) {
    const rows = sql(
      "SELECT operation_id FROM board_request WHERE state IN ('accepted','awaiting_receipt')" +
        (radio ? ' AND radio_id=?' : '') +
        (closing ? '' : ' AND updated_at<=?'),
    ).all(...(radio ? [radio] : []), ...(closing ? [] : [now() - idleMs]));
    for (const row of rows) {
      const op = request(String(row.operation_id));
      setState(op, op.state === 'accepted' ? 'failed' : 'unconfirmed');
    }
    return rows.length;
  }
  function host(radio: string, key: string) {
    const row = sql(
      'SELECT radio_id,host_key,name FROM board_host WHERE radio_id=? AND host_key=?',
    ).get(radio, key);
    if (!row) throw new StationStoreError('not_found', 'board is not enrolled for this radio');
    return row as unknown as StationBoardHost;
  }
  function run(
    cmd: BoardCommand,
    online: boolean,
  ): { created: boolean; result: StationBoardHost | StationBoardRequest } {
    return transaction(() => {
      // Schema decoding supplies a stable field order. Retain an explicit canonical order for imports.
      const payload = JSON.stringify(Object.entries(cmd).sort(([a], [b]) => a.localeCompare(b)));
      const prior = reserveCommand(sql, cmd.command_id, payload);
      if (!prior.created) {
        if (prior.entry.state !== 'complete')
          throw conflict('previous board command is incomplete');
        const result = prior.entry.result as StationBoardHost | StationBoardRequest;
        return {
          created: false,
          result: 'operation_id' in result ? request(result.operation_id) : result,
        };
      }
      let result: StationBoardHost | StationBoardRequest;
      if (cmd.kind === 'board.enroll') {
        if (
          !sql('SELECT 1 FROM contact WHERE radio_id=? AND public_key=? AND type=1').get(
            cmd.radio_id,
            cmd.host_key,
          )
        )
          throw conflict('enroll a verified chat contact');
        sql(
          'INSERT INTO board_host VALUES(?,?,?) ON CONFLICT(radio_id,host_key) DO UPDATE SET name=excluded.name',
        ).run(cmd.radio_id, cmd.host_key, cmd.name);
        result = host(cmd.radio_id, cmd.host_key);
      } else {
        host(cmd.radio_id, cmd.host_key);
        if (!online) throw conflict('the selected radio is offline');
        expire(cmd.radio_id);
        if (
          sql(
            "SELECT 1 FROM board_request WHERE radio_id=? AND host_key=? AND state IN ('accepted','awaiting_receipt')",
          ).get(cmd.radio_id, cmd.host_key)
        )
          throw new StationStoreError('busy', 'a board request is still waiting for its host');
        if (cmd.kind === 'board.retry') {
          const old = request(cmd.operation_id);
          if (
            old.radio_id !== cmd.radio_id ||
            old.host_key !== cmd.host_key ||
            old.attempt !== cmd.expected_attempt ||
            !['failed', 'unconfirmed'].includes(old.state)
          )
            throw conflict('board request is no longer eligible for retry');
          sql(
            "UPDATE board_request SET attempt=attempt+1,state='accepted',updated_at=? WHERE operation_id=?",
          ).run(now(), old.operation_id);
          result = request(old.operation_id);
        } else {
          const wire = commandWire(cmd);
          if (Buffer.byteLength('!cc1 000000000000 ' + JSON.stringify(wire)) > 150)
            throw new StationStoreError('invalid_input', 'request exceeds one board frame');
          const id = randomUUID();
          sql(
            "INSERT INTO board_request(operation_id,request_id,radio_id,host_key,attempt,state,command,updated_at) VALUES(?,?,?,?,1,'accepted',?,?)",
          ).run(id, newRequestId(), cmd.radio_id, cmd.host_key, JSON.stringify(cmd), now());
          result = request(id);
        }
      }
      finishCommand(sql, cmd.command_id, { state: 'complete', result });
      change(cmd.radio_id, cmd.host_key);
      return { created: true, result };
    });
  }
  function claim(id: string) {
    return transaction(() => {
      const op = request(id);
      if (op.state !== 'accepted') throw conflict('board operation was already claimed');
      const frame = '!cc1 ' + op.request_id + ' ' + JSON.stringify(commandWire(op.command));
      if (Buffer.byteLength(frame) > 150)
        throw new StationStoreError('invalid_input', 'board request exceeds the companion frame');
      setState(op, 'awaiting_receipt');
      return frame;
    });
  }
  function acceptFragment(radio: string, peer: string, text: string) {
    const part = /^cc1 ([a-f0-9]{12}) (\d{1,2})\/(\d{1,2}) ([\w-]{1,150})$/.exec(text);
    if (!part) return false;
    return transaction(() => {
      const row = sql(
        'SELECT operation_id FROM board_request WHERE radio_id=? AND host_key=? AND request_id=?',
      ).get(radio, peer, part[1]);
      if (!row) return false;
      const op = request(String(row.operation_id));
      if (op.state === 'saved' || op.state === 'received') return true;
      if ((op.state === 'accepted' && op.attempt === 1) || op.state === 'failed') return false;
      const index = Number(part[2]),
        total = Number(part[3]);
      const prior = sql(
        'SELECT part,total,data FROM board_fragment WHERE operation_id=? ORDER BY part',
      ).all(op.operation_id);
      const duplicate = prior.find((row) => row.part === index);
      if (
        index < 1 ||
        index > total ||
        total > 32 ||
        (prior[0] && prior[0].total !== total) ||
        (duplicate && duplicate.data !== part[4])
      ) {
        sql('DELETE FROM board_fragment WHERE operation_id=?').run(op.operation_id);
        setState(op, 'unconfirmed');
        return true;
      }
      if (duplicate) return true;
      sql('INSERT INTO board_fragment VALUES(?,?,?,?)').run(op.operation_id, index, total, part[4]);
      if (prior.length + 1 < total) {
        sql('UPDATE board_request SET updated_at=? WHERE operation_id=?').run(
          now(),
          op.operation_id,
        );
        return true;
      }
      const parts = sql('SELECT data FROM board_fragment WHERE operation_id=? ORDER BY part').all(
        op.operation_id,
      );
      sql('DELETE FROM board_fragment WHERE operation_id=?').run(op.operation_id);
      let receipt: ReturnType<typeof boardReceipt>;
      try {
        const response = decodeBoardResponse(parts.map((row) => String(row.data)));
        if (response[0] === 'error') {
          setState(op, 'failed');
          return true;
        }
        receipt = boardReceipt(op.command, response);
      } catch {
        // catch-no-log-ok malformed radio payload is captured as an unconfirmed operation.
        setState(op, 'unconfirmed');
        return true;
      }
      const raw = JSON.stringify(receipt);
      sql('UPDATE board_request SET receipt=? WHERE operation_id=?').run(raw, op.operation_id);
      if (op.command.kind === 'board.fetch') {
        const cmd = op.command;
        sql(
          'INSERT INTO board_page VALUES(?,?,?,?,?,?,?) ON CONFLICT(radio_id,host_key,section,entry,offset) DO UPDATE SET observed_at=excluded.observed_at,payload=excluded.payload',
        ).run(radio, peer, cmd.section, cmd.entry ?? '', cmd.offset, now(), raw);
      }
      setState(op, receipt.kind === 'page' ? 'received' : 'saved');
      return true;
    });
  }
  function unavailable(id: string, attempt: number) {
    transaction(() => {
      const op = request(id);
      if (op.attempt === attempt && (op.state === 'accepted' || op.state === 'awaiting_receipt'))
        setState(op, op.state === 'accepted' ? 'failed' : 'unconfirmed');
    });
  }
  function page(radio: string, peer: string, section: string, entry: string, offset: number) {
    host(radio, peer);
    const row = sql(
      'SELECT observed_at,payload FROM board_page WHERE radio_id=? AND host_key=? AND section=? AND entry=? AND offset=?',
    ).get(radio, peer, section, entry, offset);
    return {
      observed_at: row?.observed_at ?? null,
      page: row ? (JSON.parse(String(row.payload)) as unknown) : null,
    };
  }
  return {
    boardCommand: run,
    boardClaim: claim,
    boardFragment: acceptFragment,
    boardUnavailable: unavailable,
    boardPage: page,
    boardOperation: request,
    boardExpire: () => transaction(() => expire()),
    boardInterrupt: (radio?: string) => transaction(() => expire(radio, true)),
    boardHosts: (radio: string) =>
      sql(
        'SELECT radio_id,host_key,name FROM board_host WHERE radio_id=? ORDER BY name,host_key',
      ).all(radio) as unknown as StationBoardHost[],
    boardActivity: (radio: string, peer: string) =>
      sql(
        'SELECT operation_id FROM board_request WHERE radio_id=? AND host_key=? ORDER BY updated_at DESC,operation_id LIMIT 50',
      )
        .all(radio, peer)
        .map((row) => request(String(row.operation_id))),
  };
}
