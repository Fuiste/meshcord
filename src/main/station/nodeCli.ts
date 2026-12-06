import { Schema } from 'effect';

import { type NodePin, NodeSeriesId } from '../../shared/stationNodes';
import { CliUsageError } from './cliExit';

export const nodeUsage = `  meshcord node watchlist [--after <peer>]            favorites with pinned readings
  meshcord node observations <peer>                   latest saved readings for one node
  meshcord node paths <peer>                          saved repeater discoveries and traces
  meshcord node history <peer> <series> [--since <ms>] [--until <ms>]
  meshcord node pin|unpin <peer> <series>             update this node's watchlist readings`;
const peerKey = /^[a-f0-9]{64}$/u;
const isSeries = Schema.is(NodeSeriesId);
export function planNode(
  verb: string,
  args: string[],
  flags: Record<string, string | boolean | undefined>,
  id: string,
) {
  const pin = verb === 'pin' || verb === 'unpin';
  const extra =
    verb === 'watchlist'
      ? ['after']
      : verb === 'history'
        ? ['since', 'until']
        : pin
          ? ['command-id']
          : [];
  if (
    Object.keys(flags).some((key) => !['radio', 'profile', 'json', 'help', ...extra].includes(key))
  )
    throw new CliUsageError('unsupported node option');
  if (verb === 'watchlist') {
    if (args.length || (flags.after !== undefined && !peerKey.test(String(flags.after))))
      throw new CliUsageError('invalid watchlist cursor');
    return {
      action: 'scoped-query' as const,
      path: (radio: string) =>
        '/v1/nodes/' + radio + '/watchlist' + (flags.after ? '?after=' + String(flags.after) : ''),
    };
  }
  const [peer, series] = args;
  if (!peerKey.test(peer)) throw new CliUsageError('select a node by its full public key');
  if (verb === 'paths' && args.length === 1)
    return {
      action: 'scoped-query' as const,
      path: (radio: string) => '/v1/repeaters/' + radio + '/' + peer + '/paths',
    };
  if (verb === 'observations' && args.length === 1)
    return {
      action: 'scoped-query' as const,
      path: (radio: string) => '/v1/nodes/' + radio + '/' + peer + '/observations',
    };
  if (args.length !== 2 || !isSeries(series))
    throw new CliUsageError('supply a series id from node observations');
  if (pin)
    return {
      action: 'mutate' as const,
      needsRadio: true,
      command: (radio_id: string): NodePin => ({
        kind: 'node.pin',
        command_id: id,
        radio_id,
        peer_key: peer,
        series_id: series,
        pinned: verb === 'pin',
      }),
    };
  if (verb !== 'history') throw new CliUsageError('unknown node command');
  const params = new URLSearchParams({ series });
  for (const key of ['since', 'until']) {
    if (flags[key] === undefined) continue;
    const ms = String(flags[key]);
    if (!/^\d+$/u.test(ms) || !Number.isSafeInteger(Number(ms)))
      throw new CliUsageError('supply an observation time in unix milliseconds');
    params.set(key, ms);
  }
  if (
    flags.since !== undefined &&
    flags.until !== undefined &&
    Number(flags.since) > Number(flags.until)
  )
    throw new CliUsageError('observation time range is reversed');
  return {
    action: 'scoped-query' as const,
    path: (radio: string) => '/v1/nodes/' + radio + '/' + peer + '/history?' + params.toString(),
  };
}
