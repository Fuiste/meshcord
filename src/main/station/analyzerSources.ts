import type { StatementSync } from 'node:sqlite';

import type {
  AnalyzerObservation,
  AnalyzerSource,
  AnalyzerSourceInput,
  AnalyzerSourceState,
} from '../../shared/stationAnalyzer';
import { analyzerChannelFingerprint } from './analyzerChannelIdentity';
import { finishCommand, reserveCommand } from './storeControl';
import { type StationConversation, StationStoreError } from './storeTypes';

type Sql = (query: string) => StatementSync;
interface Dependencies {
  sql: Sql;
  transaction: <A>(f: () => A) => A;
  channel: (id: string) => StationConversation;
  now: () => number;
  changed: (radio: string, id: string) => void;
  observe: (source: string, conversation: StationConversation, o: AnalyzerObservation) => void;
}

export function analyzerRegistry({
  sql,
  transaction,
  channel,
  now,
  changed,
  observe,
}: Dependencies) {
  function analyzerSources(): { sources: AnalyzerSource[] } {
    const configs = sql(
      'SELECT * FROM analyzer_source WHERE removed=0 ORDER BY name,source_id',
    ).all();
    return {
      sources: configs.map((row) => {
        const bindings = sql(
          'SELECT conversation_id,channel,fingerprint,cursor,enabled_since,gap FROM analyzer_binding WHERE source_id=? ORDER BY channel,conversation_id',
        ).all(row.source_id);
        return {
          source_id: String(row.source_id),
          radio_id: String(row.radio_id),
          name: String(row.name),
          base_url: String(row.base_url),
          enabled: Boolean(row.enabled),
          revision: Number(row.revision),
          state: row.state as AnalyzerSourceState,
          error: row.error === null ? null : String(row.error),
          last_success_at: row.last_success_at === null ? null : Number(row.last_success_at),
          gap: bindings.some((b) => Boolean(b.gap)),
          bindings: bindings.map((b) => ({
            conversation_id: String(b.conversation_id),
            channel: String(b.channel),
            fingerprint: String(b.fingerprint),
            cursor: Number(b.cursor),
            enabled_since: Number(b.enabled_since),
          })),
        };
      }),
    };
  }

  function command(commandId: string, key: string, source: string, apply: () => void) {
    return transaction(() => {
      const { created, entry } = reserveCommand(sql, commandId, key);
      if (created) {
        apply();
        finishCommand(sql, commandId, { state: 'complete', result: { source_id: source } });
      } else if (entry.state !== 'complete') {
        throw new StationStoreError('conflict', 'Analyzer command is incomplete');
      }
      return { source_id: source };
    });
  }

  function saveAnalyzerSource(input: AnalyzerSourceInput, commandId: string) {
    const bindings = [...input.bindings].sort((a, b) =>
      a.conversation_id.localeCompare(b.conversation_id),
    );
    const { source_id: id, radio_id: radio, base_url: base, name, enabled } = input;
    return command(
      commandId,
      JSON.stringify([
        'analyzer.save',
        id,
        radio,
        base,
        name,
        enabled,
        bindings.map((b) => [b.conversation_id, b.channel]),
      ]),
      id,
      () => {
        const prior = sql(
          'SELECT base_url,radio_id,enabled,removed FROM analyzer_source WHERE source_id=?',
        ).get(id);
        if (prior && (prior.base_url !== base || prior.radio_id !== radio))
          throw new StationStoreError(
            'conflict',
            'Use a new source id for a different analyzer or radio',
          );
        if (
          !prior &&
          Number(sql('SELECT count(*) AS n FROM analyzer_source WHERE removed=0').get()?.n) >= 32
        )
          throw new StationStoreError('invalid_input', 'Too many active observation sources');
        if (new Set(bindings.map((b) => b.conversation_id)).size !== bindings.length)
          throw new StationStoreError(
            'invalid_input',
            'Each channel can be bound only once per source',
          );
        sql(`INSERT INTO analyzer_source(source_id,radio_id,base_url,name,enabled,revision,state) VALUES (?,?,?,?,?,1,?)
        ON CONFLICT(source_id) DO UPDATE SET name=excluded.name,enabled=excluded.enabled,state=excluded.state,
        revision=analyzer_source.revision+1,error=NULL,removed=0`).run(
          id,
          radio,
          base,
          name,
          Number(enabled),
          enabled ? 'connecting' : 'paused',
        );
        // Re-enabling begins a new live enrollment; ordinary edits preserve each retained cursor.
        if (enabled && !prior?.enabled)
          sql('DELETE FROM analyzer_binding WHERE source_id=?').run(id);
        sql(
          'DELETE FROM analyzer_binding WHERE source_id=? AND conversation_id NOT IN (SELECT value FROM json_each(?))',
        ).run(id, JSON.stringify(bindings.map((b) => b.conversation_id)));
        for (const b of bindings) {
          const local = channel(b.conversation_id);
          if (
            local.kind !== 'channel' ||
            !local.active ||
            local.radio_id !== radio ||
            analyzerChannelFingerprint(b.channel) !== local.fingerprint
          )
            throw new StationStoreError(
              'invalid_input',
              'Select an active matching public channel on this radio',
            );
          const start = now();
          sql(`INSERT INTO analyzer_binding(source_id,conversation_id,channel,fingerprint,enabled_since,cursor) VALUES (?,?,?,?,?,?)
          ON CONFLICT(source_id,conversation_id) DO UPDATE SET channel=excluded.channel,fingerprint=excluded.fingerprint,
          enabled_since=excluded.enabled_since,cursor=excluded.cursor,gap=0 WHERE channel<>excluded.channel OR fingerprint<>excluded.fingerprint`).run(
            id,
            b.conversation_id,
            b.channel,
            local.fingerprint,
            start,
            start,
          );
        }
        changed(radio, id);
      },
    );
  }
  function removeAnalyzerSource(id: string, commandId: string) {
    return command(commandId, JSON.stringify(['analyzer.remove', id]), id, () => {
      const row = sql(
        "UPDATE analyzer_source SET removed=1,enabled=0,state='paused',error=NULL,revision=revision+1 WHERE source_id=? AND removed=0 RETURNING radio_id",
      ).get(id);
      if (!row) throw new StationStoreError('not_found', 'Unknown analyzer source');
      sql('DELETE FROM analyzer_binding WHERE source_id=?').run(id);
      changed(String(row.radio_id), id);
    });
  }

  function analyzerStatus(
    id: string,
    revision: number,
    state: AnalyzerSourceState,
    error: string | null,
  ) {
    transaction(() => {
      const row =
        sql(`UPDATE analyzer_source SET state=?,error=? WHERE source_id=? AND revision=? AND enabled
        AND (state<>? OR error IS NOT ?) RETURNING radio_id`).get(
          state,
          error,
          id,
          revision,
          state,
          error,
        );
      if (row) changed(String(row.radio_id), id);
    });
  }
  function analyzerBatch(
    id: string,
    conversationId: string,
    revision: number,
    observations: readonly AnalyzerObservation[],
    checkpoint: number,
    gap: boolean,
  ) {
    transaction(() => {
      const binding =
        sql(`SELECT b.fingerprint,b.enabled_since,s.radio_id FROM analyzer_binding b JOIN analyzer_source s USING(source_id)
        JOIN conversation c USING(conversation_id) WHERE b.source_id=? AND b.conversation_id=? AND s.revision=? AND s.enabled
        AND c.active AND c.fingerprint=b.fingerprint AND c.radio_id=s.radio_id`).get(
          id,
          conversationId,
          revision,
        );
      if (!binding) return;
      const destination = channel(conversationId);
      for (const o of observations)
        if (o.observed_at >= Number(binding.enabled_since)) observe(id, destination, o);
      sql(
        'UPDATE analyzer_binding SET cursor=max(cursor,?),gap=max(gap,?) WHERE source_id=? AND conversation_id=?',
      ).run(checkpoint, Number(gap), id, conversationId);
      sql('UPDATE analyzer_source SET last_success_at=? WHERE source_id=?').run(now(), id);
    });
  }
  return {
    analyzerSources,
    saveAnalyzerSource,
    removeAnalyzerSource,
    analyzerStatus,
    analyzerBatch,
  };
}
