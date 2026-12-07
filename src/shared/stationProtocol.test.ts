import { Effect } from 'effect';
import { expect, it, vi } from 'vitest';

import { nodeHistoryEndpoint, repeaterReceiptEndpoint } from './stationNodeEndpoints';
import { queryStation, readChangePages, type StationResponse } from './stationProtocol';

function response(text: string, statusCode = 200): StationResponse {
  const body = new TextEncoder().encode(text);
  return {
    statusCode,
    close: vi.fn(),
    bytes: (async function* () {
      for (const byte of body) yield await Promise.resolve(Uint8Array.of(byte));
    })(),
  };
}
it('closes responses once and preserves the station error for a fixture transport', async () => {
  const ok = response('{"name":"møsh"}');
  expect(await Effect.runPromise(queryStation(() => Promise.resolve(ok), '/v1/example'))).toEqual({
    name: 'møsh',
  });
  expect(ok.close).toHaveBeenCalledTimes(1);
  const denied = response('', 401);
  await expect(
    Effect.runPromise(queryStation(() => Promise.resolve(denied), '/v1/example')),
  ).rejects.toMatchObject({ code: 'denied' });
  expect(denied.close).toHaveBeenCalledTimes(1);
});
it('decodes a split utf-8 event and releases the response when a consumer detaches', async () => {
  const event = {
    cursor: 's:2',
    kind: 'message.created',
    radio_id: 'r',
    conversation_id: 'thread',
    entity_id: 'møsh',
  };
  const stream = response('id: s:2\nevent: change\ndata: ' + JSON.stringify(event) + '\n\n');
  const pages = readChangePages(() => Promise.resolve(stream), 's:1', new AbortController().signal);
  expect((await pages.next()).value).toEqual([event]);
  await pages.return(undefined);
  expect(stream.close).toHaveBeenCalledTimes(1);
});
it('skips a duplicate, advances across a filtered checkpoint, and requests resync for a missing event', async () => {
  const change = (cursor: string, previous_cursor: string) => {
    const data = {
      cursor,
      previous_cursor,
      radio_id: 'r',
      conversation_id: 'c',
      entity_id: 'm',
      kind: 'message.created',
    };
    return 'id: ' + cursor + '\nevent: change\ndata: ' + JSON.stringify(data) + '\n\n';
  };
  const stream = response(
    change('one', 'start') +
      change('one', 'start') +
      'id: hidden\nevent: checkpoint\ndata: {"cursor":"hidden","previous_cursor":"one"}\n\n' +
      change('three', 'hidden') +
      change('five', 'missing'),
  );
  const pages = readChangePages(
    () => Promise.resolve(stream),
    'start',
    new AbortController().signal,
    'r',
  );
  for (const cursor of ['one', 'hidden', 'three'])
    expect((await pages.next()).value).toMatchObject([{ cursor }]);
  await expect(pages.next()).rejects.toMatchObject({ code: 'resync_required' });
  expect(stream.close).toHaveBeenCalledOnce();
});
it('round-trips the node history contract and rejects repeated or reversed input', () => {
  const p = {
    radio: '12'.repeat(32),
    peer: 'ab'.repeat(32),
    series: 'temperature:2',
    since: '1',
    until: '4',
  };
  const url = new URL(nodeHistoryEndpoint.url(p), 'http://fixture');
  expect(nodeHistoryEndpoint.parse(url)).toEqual(p);
  url.searchParams.append('series', 'extra');
  expect(() => nodeHistoryEndpoint.parse(url)).toThrow();
  expect(() => nodeHistoryEndpoint.url({ ...p, since: '5' })).toThrow();
  expect(
    repeaterReceiptEndpoint.parse(
      new URL(repeaterReceiptEndpoint.url({ id: 'old-id' }), 'http://fixture'),
    ),
  ).toEqual({ id: 'old-id' });
});
