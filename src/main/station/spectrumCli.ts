import { setTimeout as delay } from 'node:timers/promises';

import { stationQuery } from './clientApi';

interface SpectrumPlan {
  readonly view: 'status' | 'history' | 'histogram' | 'watch' | 'export';
  readonly params: URLSearchParams;
  readonly format: string;
}

/** The export follows the server's anchored keyset pages so arrivals cannot shift its bounds. */
export async function runSpectrum(
  dir: string,
  radio: string,
  plan: SpectrumPlan,
  signal: AbortSignal,
  line: (text: string) => Promise<void>,
) {
  const base = '/v1/instruments/radio/' + radio + '/';
  const fetch = <T>(view: string, query: URLSearchParams) =>
    stationQuery<T>(dir, base + view + '?' + query.toString(), { signal });
  const query = new URLSearchParams(plan.params);
  if (plan.view === 'watch') {
    const status = await fetch<{ cursor: string }>('status', new URLSearchParams());
    const initial = query.get('after') ?? status.cursor;
    query.set('after', initial);
    await line(JSON.stringify({ kind: 'checkpoint', cursor: initial, radio_id: radio }));
    while (!signal.aborted) {
      const page = await fetch<{ observations: unknown[]; cursor: string }>('changes', query);
      for (const item of page.observations) await line(JSON.stringify(item));
      if (page.observations.length) {
        query.set('after', page.cursor);
        await line(JSON.stringify({ kind: 'checkpoint', cursor: page.cursor, radio_id: radio }));
      } else await delay(750, undefined, { signal });
    }
    return;
  }
  if (plan.view === 'export') {
    let first = true;
    do {
      const { items, next, ...metadata } = await fetch<{ items: unknown[]; next: string | null }>(
        'history',
        query,
      );
      if (first) {
        await line(JSON.stringify({ kind: 'export', ...metadata }));
        first = false;
      }
      for (const row of items) await line(JSON.stringify(row));
      if (!next) break;
      query.set('before', next);
    } while (!signal.aborted);
    return;
  }
  const value = await fetch(plan.view, query);
  await line(JSON.stringify(value, null, plan.format === 'json' ? undefined : 2));
}
