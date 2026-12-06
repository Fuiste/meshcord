import type { StatementSync } from 'node:sqlite';

import { Option, Schema } from 'effect';

import { DiscoveredRoute, MeasuredTrace, NodePathAttempt } from '../../shared/stationPaths';

const parseRoute = Schema.decodeUnknownOption(DiscoveredRoute),
  parseTrace = Schema.decodeUnknownOption(MeasuredTrace);
export function nodePaths(sql: (query: string) => StatementSync, radio: string, peer: string) {
  // Keep each ordered lookup bounded, including peers with years of manual traces.
  const query = sql(`SELECT rowid,command_id,state,message,result,requested_at FROM control
    WHERE (substr(payload,1,20)='["repeater.discover"' OR substr(payload,1,17)='["repeater.trace"')
    AND payload=? ORDER BY rowid DESC LIMIT 16`);
  return (['discovery', 'trace'] as const)
    .flatMap((kind) => {
      const payload = JSON.stringify([
        kind === 'discovery' ? 'repeater.discover' : 'repeater.trace',
        radio,
        peer,
      ]);
      return query.all(payload).map((row) => {
        const parsed: unknown = row.result ? JSON.parse(String(row.result)) : null;
        const result =
          parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
        return {
          order: Number(row.rowid),
          entry: Schema.decodeUnknownSync(NodePathAttempt)({
            id: row.command_id,
            kind,
            state: row.state,
            requested_at: row.requested_at,
            observed_at: Number.isSafeInteger(result.observed_at) ? result.observed_at : null,
            route: Option.getOrNull(parseRoute(result.route)),
            trace: Option.getOrNull(parseTrace(result.trace)),
            message: row.message,
          }),
        };
      });
    })
    .sort((a, b) => b.order - a.order)
    .map((row) => row.entry);
}
