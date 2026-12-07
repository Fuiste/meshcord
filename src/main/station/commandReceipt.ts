import type { StatementSync } from 'node:sqlite';

import { Schema } from 'effect';

import { CommandReceipt } from '../../shared/stationContract';

const decode = Schema.decodeUnknownSync(CommandReceipt);

/** Both ledgers reserve command ids globally. Use the latest radio or board evidence if present. */
export function commandReceipt(sql: (query: string) => StatementSync, id: string): CommandReceipt {
  const row = sql(`SELECT 'complete' AS status, operation_id, message_id, state AS evidence,
      NULL AS request_id, NULL AS artifact_id, NULL AS code FROM operation WHERE command_id=?
    UNION ALL
    SELECT c.state, json_extract(c.result,'$.operation_id'), o.message_id,
      coalesce(b.state,o.state,json_extract(c.result,'$.state')), b.request_id,
      json_extract(c.result,'$.artifact_id'), c.code
    FROM control c
    LEFT JOIN board_request b ON b.operation_id=json_extract(c.result,'$.operation_id')
    LEFT JOIN operation o ON o.operation_id=json_extract(c.result,'$.operation_id')
    WHERE c.command_id=?`).get(id, id);
  if (!row) return { command_id: id, status: 'missing' };
  return decode({
    command_id: id,
    ...Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null)),
  });
}
