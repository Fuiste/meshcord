import { Schema } from 'effect';

import { NodeHistory, NodeSeriesId } from './stationNodes';
import { RepeaterCommand, RepeaterOperation } from './stationRepeater';
import { RoomOperation } from './stationRoomWire';

const radioKey = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));
const time = Schema.String.check(
  Schema.isPattern(/^\d{1,16}$/u),
  Schema.makeFilter((s) => Number.isSafeInteger(Number(s))),
);

function readEndpoint<P extends Record<string, string | undefined>, R, const Name extends string>(
  path: string,
  query: readonly string[],
  response: Name,
  input: Schema.Decoder<P>,
  output: Schema.Decoder<R>,
) {
  const parts = path.split('/');
  const decode = Schema.decodeUnknownSync(input, { onExcessProperty: 'error' });
  return {
    method: 'get' as const,
    path,
    query,
    response,
    input,
    authorization: 'stationToken' as const,
    decode: Schema.decodeUnknownSync(output),
    url(params: P) {
      const checked = decode(params);
      const url = parts
        .map((part) =>
          part.startsWith('{') ? encodeURIComponent(checked[part.slice(1, -1)]!) : part,
        )
        .join('/');
      const search = new URLSearchParams();
      for (const field of query) {
        const key = field.replace(/^!/, '');
        if (checked[key] !== undefined) search.set(key, checked[key]);
      }
      return search.size ? url + '?' + search.toString() : url;
    },
    parse(url: URL) {
      const actual = url.pathname.split('/');
      if (actual.length !== parts.length) throw new Error('invalid route');
      const parameters: Record<string, string> = {};
      parts.forEach((part, i) => {
        if (part.startsWith('{')) parameters[part.slice(1, -1)] = decodeURIComponent(actual[i]);
        else if (part !== actual[i]) throw new Error('invalid route');
      });
      for (const [key, value] of url.searchParams) {
        if (Object.hasOwn(parameters, key) || !query.some((q) => q.replace(/^!/, '') === key))
          throw new Error('unexpected or repeated query parameter');
        parameters[key] = value;
      }
      return decode(parameters);
    },
  };
}

export const nodeHistoryEndpoint = readEndpoint(
  '/v1/nodes/{radio}/{peer}/history',
  ['!series', 'since', 'until'],
  'NodeHistory',
  Schema.Struct({
    radio: radioKey,
    peer: radioKey,
    series: NodeSeriesId,
    since: Schema.optional(time),
    until: Schema.optional(time),
  }).check(
    Schema.makeFilter(
      ({ since, until }) =>
        since === undefined || until === undefined || Number(since) <= Number(until),
    ),
  ),
  NodeHistory,
);
export const repeaterReceiptEndpoint = readEndpoint(
  '/v1/repeaters/operations/{id}',
  [],
  'RepeaterOperation',
  Schema.Struct({ id: Schema.String.check(Schema.isPattern(/^[-\w.:]{1,128}$/u)) }),
  RepeaterOperation,
);
export const repeaterCommandEndpoint = {
  method: 'post' as const,
  path: '/v1/commands',
  authorization: 'stationToken' as const,
  body: RepeaterCommand,
  result: Schema.Struct({ operation_id: Schema.String, state: RoomOperation.fields.state }),
};
