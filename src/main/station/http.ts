import { once } from 'node:events';
import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';

import { Effect, Layer, ManagedRuntime, Option, PubSub, Schema } from 'effect';

import {
  CommandId,
  decodeStationCommand,
  type StationFailureCode,
} from '../../shared/stationContract';
import { repeaterReceiptEndpoint } from '../../shared/stationNodeEndpoints';
import { RoomCredential } from '../../shared/stationRooms';
import { WifiRevealRequest } from '../../shared/stationWifi';
import { archiveQuery } from './archiveApi';
import { boardQuery } from './boardApi';
import { commandHttpStatus } from './commandReplies';
import { contactQuery } from './contactHttp';
import { StationFailure, stationIO } from './failure';
import { incidentQuery } from './incidentApi';
import { instrumentQuery } from './instrumentApi';
import { mediaQuery } from './mediaApi';
import { monitorQuery } from './monitorApi';
import { nativeRadioLayer } from './nativeRadioLayer';
import { nodeQuery } from './nodeApi';
import { stationOpenApi } from './openApi';
import { profileWorker } from './profileTransferFiles';
import { profileTransfers } from './profileTransferHttp';
import { lookupRoute } from './routeCatalog';
import { Station } from './service';

const statuses: Record<StationFailureCode, number> = {
  invalid_input: 400,
  denied: 403,
  not_found: 404,
  conflict: 409,
  resync_required: 410,
  busy: 429,
  unavailable: 503,
  unsupported: 422,
  outcome_unknown: 409,
  internal: 500,
};
const bad = (message: string) => new StationFailure({ code: 'invalid_input', message });
function json(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(JSON.stringify(value));
}
async function jsonBody(request: IncomingMessage, maximum = 64 * 1024) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json')
    throw bad('expected application/json');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const bytes: unknown = chunk;
    if (!(bytes instanceof Uint8Array)) throw bad('expected a byte stream');
    const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    size += data.length;
    if (size > maximum) {
      request.resume();
      throw bad('request body exceeds the size limit');
    }
    chunks.push(data);
  }
  let input: unknown;
  try {
    input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw bad('malformed json');
  }
  return { input, size };
}
async function body(request: IncomingMessage) {
  const { input, size } = await jsonBody(request);
  const command = decodeStationCommand(input);
  if (!command) throw bad('invalid station command');
  if (command.kind !== 'media.publish' && size > 16 * 1024) throw bad('command exceeds 16 kib');
  return command;
}

function query(url: URL, allowed: readonly string[]) {
  for (const key of url.searchParams.keys())
    if (!allowed.includes(key) || url.searchParams.getAll(key).length !== 1)
      throw bad('unsupported or repeated query parameter');
  const get = (name: string) => url.searchParams.get(name) ?? undefined;
  const radio_id = get('radio'),
    after = get('after'),
    before = get('before'),
    raw = get('limit');
  if (radio_id !== undefined && !/^[a-f0-9]{64}$/.test(radio_id)) throw bad('invalid radio key');
  if ([after, before].some((token) => token !== undefined && (!token || token.length > 512)))
    throw bad('invalid cursor');
  const limit = raw === undefined ? undefined : Number(raw);
  if (raw !== undefined && (!/^\d+$/.test(raw) || limit! < 1 || limit! > 200))
    throw bad('limit must be from 1 to 200');
  return { radio_id, after, before, limit };
}

const writeStream = (res: ServerResponse, data: string) =>
  Effect.tryPromise({
    try: async (signal) => {
      if (res.destroyed) throw new Error('client disconnected');
      if (!res.write(data))
        await once(res, 'drain', {
          signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
        });
    },
    catch: () =>
      new StationFailure({ code: 'unavailable', message: 'event subscriber disconnected' }),
  });

const events = Effect.fn('Station.events')(function* (
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
) {
  const station = yield* Station;
  const { after, radio_id } = yield* Effect.try({
    try: () => query(url, ['after', 'radio']),
    catch: () => bad('invalid watch parameters'),
  });
  const header = req.headers['last-event-id'];
  if (header && typeof header !== 'string') return yield* bad('invalid last-event-id');
  if (after && header && after !== header) return yield* bad('conflicting event cursors');
  const sub = yield* PubSub.subscribe(station.wake);
  let cursor =
    after ?? header ?? (yield* stationIO(() => station.store.snapshot({ limit: 1 }))).cursor;
  let page = yield* stationIO(() => station.store.events(cursor, { limit: 128 }));
  const replayThrough = page.replay_through;
  let replaying = cursor !== replayThrough;
  let sent = cursor;
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-store',
    connection: 'keep-alive',
  });
  res.flushHeaders();
  while (true) {
    if (page.events.length) {
      const frames: string[] = [];
      let filtered = false;
      for (const event of page.events) {
        if (!radio_id || event.radio_id === radio_id) {
          const record = { ...event, previous_cursor: sent, replayed: replaying };
          frames.push(
            'id: ' + event.cursor + '\nevent: change\ndata: ' + JSON.stringify(record) + '\n\n',
          );
          sent = event.cursor;
        } else filtered = true;
        if (event.cursor === replayThrough) replaying = false;
      }
      cursor = page.cursor;
      if (filtered) {
        frames.push(
          'id: ' +
            cursor +
            '\nevent: checkpoint\ndata: ' +
            JSON.stringify({ cursor, previous_cursor: sent }) +
            '\n\n',
        );
        sent = cursor;
      }
      // One bounded write keeps changes from the same commit together for fast subscribers.
      yield* writeStream(res, frames.join(''));
    } else {
      const ping = yield* PubSub.take(sub).pipe(Effect.timeoutOption('15 seconds'));
      if (Option.isNone(ping)) yield* writeStream(res, ': keepalive\n\n');
    }
    page = yield* stationIO(() => station.store.events(cursor, { limit: 128 }));
  }
}, Effect.scoped);

const dispatch = Effect.fn('Station.http')(function* (
  req: IncomingMessage,
  res: ServerResponse,
  transfer: ReturnType<typeof profileTransfers>,
) {
  const url = yield* Effect.try({
    try: () => new URL(req.url ?? '/', 'http://localhost'),
    catch: () => bad('invalid url'),
  });
  const station = yield* Station;
  const path = url.pathname;
  const endpoint = lookupRoute(req.method, path);
  if (!endpoint)
    return yield* new StationFailure({ code: 'not_found', message: 'unknown station route' });
  if (endpoint.binary) {
    yield* stationIO((signal) => transfer(req, res, url, signal));
    return;
  }
  if (endpoint.response === 'OpenApi') {
    if (url.search) return yield* bad('openapi takes no parameters');
    json(res, 200, stationOpenApi());
    return;
  }
  if (
    req.method === 'POST' &&
    ['/v1/rooms/credentials', '/v1/repeaters/credentials'].includes(path) &&
    !url.searchParams.size
  ) {
    const { input } = yield* stationIO(() => jsonBody(req, 2048));
    const secret = Schema.decodeUnknownOption(RoomCredential)(input, { onExcessProperty: 'error' });
    if (Option.isNone(secret)) return yield* bad('invalid room credential input');
    yield* station.rooms.credential(secret.value);
    json(res, 200, { ready: true });
    return;
  }
  if (req.method === 'POST' && path === '/v1/commands') {
    yield* Effect.try({ try: () => query(url, []), catch: () => bad('invalid command path') });
    const command = yield* stationIO(() => body(req));
    const result = yield* station.command(command);
    json(res, commandHttpStatus(command.kind), result);
    return;
  }
  const wifi = /^\/v1\/radios\/([0-9a-f]{64})\/wifi-credential$/.exec(path);
  if (req.method === 'POST' && wifi) {
    if (req.socket.remoteAddress !== undefined)
      return yield* new StationFailure({
        code: 'denied',
        message: 'requires the current user’s local station socket',
      });
    if (url.search) return yield* bad('wi-fi credential requests take no query parameters');
    const { input } = yield* stationIO(() => jsonBody(req, 64));
    if (
      Option.isNone(
        Schema.decodeUnknownOption(WifiRevealRequest)(input, { onExcessProperty: 'error' }),
      )
    )
      return yield* bad('explicit confirmation is required');
    json(res, 200, yield* station.settings.revealWifi(wifi[1]));
    return;
  }
  if (req.method !== 'GET')
    return yield* new StationFailure({ code: 'not_found', message: 'unknown station route' });
  if (endpoint.response === 'AnalyzerSources') {
    if (url.search) return yield* bad('analyzer sources take no query parameters');
    json(res, 200, yield* stationIO(() => station.store.analyzerSources()));
    return;
  }
  if (endpoint.response === 'Message') {
    const id = yield* Effect.try({
      try: () => decodeURIComponent(path.split('/')[3]),
      catch: () => bad('invalid message id'),
    });
    if (url.search || !/^[\w.:-]{1,128}$/u.test(id)) return yield* bad('invalid message id');
    json(res, 200, yield* stationIO(() => station.store.readMessage(id)));
    return;
  }
  if (endpoint.response === 'AnalyzerPreview') {
    const address = url.searchParams.get('url');
    if (!address || address.length > 2048 || [...url.searchParams].length !== 1)
      return yield* bad('one analyzer url is required');
    json(res, 200, yield* station.previewAnalyzer(address));
    return;
  }
  if (endpoint.response === 'CommandReceipt') {
    const id = yield* Effect.try({
      try: () => decodeURIComponent(path.split('/')[3]),
      catch: () => bad('invalid command id'),
    });
    if (url.search || !Schema.is(CommandId)(id)) return yield* bad('invalid command id');
    json(res, 200, yield* stationIO(() => station.store.commandReceipt(id)));
    return;
  }
  if (path === '/v1/profile/archive') {
    const params = yield* Effect.try({
      try: () => query(url, ['kind', 'after', 'limit']),
      catch: () => bad('invalid archive query'),
    });
    if (params.after && !/^\d+$/.test(params.after)) return yield* bad('invalid archive cursor');
    json(
      res,
      200,
      yield* stationIO(() =>
        station.store.profileArchive({
          kind: url.searchParams.get('kind') ?? undefined,
          after: params.after ? Number(params.after) : undefined,
          limit: params.limit,
        }),
      ),
    );
    return;
  }
  if (path === '/v1/events') return yield* events(req, res, url);
  if (endpoint.response === 'ArchiveIndex' || endpoint.response === 'ArchiveChunk') {
    json(res, 200, yield* archiveQuery(url));
    return;
  }
  if (path.startsWith('/v1/nodes/')) {
    json(res, 200, yield* nodeQuery(url));
    return;
  }
  if (path.startsWith('/v1/instruments/')) {
    json(res, 200, yield* instrumentQuery(url));
    return;
  }
  if (path === '/v1/contacts' || path.startsWith('/v1/contacts/')) {
    json(res, 200, yield* contactQuery(url));
    return;
  }
  if (path === '/v1/boards' || path.startsWith('/v1/boards/')) {
    json(res, 200, yield* boardQuery(url));
    return;
  }
  if (path === '/v1/media' || path.startsWith('/v1/media/')) {
    json(res, 200, yield* mediaQuery(url));
    return;
  }
  const summary = /^\/v1\/conversations\/([\w.:-]{1,128})$/.exec(path);
  if (summary) {
    if (url.searchParams.size) return yield* bad('conversation lookup takes no query parameters');
    json(res, 200, yield* station.conversation(summary[1]));
    return;
  }
  if (path === '/v1/search') {
    const p = yield* Effect.try({
      try: () => query(url, ['radio', 'q', 'conversation', 'before', 'limit']),
      catch: () => bad('invalid search parameters'),
    });
    if (!p.radio_id) return yield* bad('select a radio to search');
    json(
      res,
      200,
      yield* stationIO(() =>
        station.store.search({
          radio_id: p.radio_id!,
          query: url.searchParams.get('q') ?? '',
          conversation_id: url.searchParams.get('conversation') ?? undefined,
          before: p.before,
          limit: p.limit,
        }),
      ),
    );
    return;
  }
  if (path === '/v1/bluetooth' || path === '/v1/bluetooth/discovery') {
    if (url.searchParams.size) return yield* bad('scan takes no parameters');
    json(
      res,
      200,
      path === '/v1/bluetooth' ? yield* station.bluetooth() : yield* station.bluetoothDiscovery(),
    );
    return;
  }
  if (path === '/v1/diagnostics' || path.startsWith('/v1/monitor/')) {
    json(res, 200, yield* monitorQuery(url));
    return;
  }
  if (path === '/v1/rooms') {
    const p = yield* Effect.try({
      try: () => query(url, ['radio', 'after']),
      catch: () => bad('invalid room parameters'),
    });
    if (!p.radio_id) return yield* bad('select a room radio');
    json(res, 200, yield* station.rooms.list(p.radio_id, p.after));
    return;
  }
  if (path === '/v1/repeaters') {
    const p = yield* Effect.try({
      try: () => query(url, ['radio', 'after']),
      catch: () => bad('invalid repeater parameters'),
    });
    if (!p.radio_id || (p.after && !/^[0-9a-f]{64}$/.test(p.after)))
      return yield* bad('invalid repeater directory scope');
    json(res, 200, yield* stationIO(() => station.store.repeaters(p.radio_id!, p.after)));
    return;
  }
  const repeaterRole = /^\/v1\/repeaters\/([a-f0-9]{64})\/([a-f0-9]{64})\/role$/.exec(path);
  const nodePaths = /^\/v1\/repeaters\/([a-f0-9]{64})\/([a-f0-9]{64})\/paths$/.exec(path);
  if (nodePaths && !url.searchParams.size) {
    json(res, 200, yield* stationIO(() => station.store.nodePaths(nodePaths[1], nodePaths[2])));
    return;
  }
  if (repeaterRole && !url.searchParams.size) {
    json(res, 200, {
      role: yield* station.repeaters.role(repeaterRole[1], repeaterRole[2]),
    });
    return;
  }
  if (endpoint === repeaterReceiptEndpoint) {
    const { id } = yield* Effect.try({
      try: () => repeaterReceiptEndpoint.parse(url),
      catch: () => bad('invalid repeater receipt'),
    });
    json(res, 200, yield* stationIO(() => station.store.repeaterOperation(id)));
    return;
  }
  const roomOp = /^\/v1\/rooms\/operations\/([\w.:-]{1,128})$/.exec(path);
  if (roomOp && !url.searchParams.size) {
    json(res, 200, yield* stationIO(() => station.store.roomOperation(roomOp[1])));
    return;
  }
  if (path === '/v1/schedules' && !url.searchParams.size) {
    json(res, 200, yield* stationIO(() => station.store.scheduleList()));
    return;
  }
  if (path === '/v1/schedules/targets') {
    const p = yield* Effect.try({
      try: () => query(url, ['radio', 'after']),
      catch: () => bad('invalid schedule target parameters'),
    });
    if (!p.radio_id || (p.after && !/^(channel|room):[0-9a-f]{64}$/.test(p.after)))
      return yield* bad('select a radio and valid target cursor');
    json(res, 200, yield* stationIO(() => station.store.scheduleTargets(p.radio_id!, p.after)));
    return;
  }
  const runs = /^\/v1\/schedules\/(1[0-2]|[1-9])\/runs$/.exec(path);
  if (runs && !url.searchParams.size) {
    json(res, 200, yield* stationIO(() => station.store.scheduleHistory(Number(runs[1]))));
    return;
  }
  if (path === '/v1/friends') {
    const p = yield* Effect.try({
      try: () => query(url, ['radio', 'after']),
      catch: () => bad('invalid friend query'),
    });
    if (!p.radio_id || (p.after && !/^[a-f0-9]{64}$/.test(p.after)))
      return yield* bad('select a radio and valid friend cursor');
    json(res, 200, yield* stationIO(() => station.store.friends(p.radio_id!, p.after)));
    return;
  }
  if (path === '/v1/team') {
    const p = yield* Effect.try({
      try: () => query(url, ['roster', 'after']),
      catch: () => bad('invalid team query'),
    });
    const roster = url.searchParams.get('roster');
    if (
      (roster !== null && roster !== 'true' && roster !== 'false') ||
      (p.after && (!/^\d{1,5}$/.test(p.after) || Number(p.after) > 65535))
    )
      return yield* bad('invalid roster filter or unit cursor');
    json(
      res,
      200,
      yield* stationIO(() => station.store.teamMembers(roster === 'true', Number(p.after ?? 0))),
    );
    return;
  }
  if (path.startsWith('/v1/incidents/')) {
    json(res, 200, yield* incidentQuery(url));
    return;
  }
  const allowed =
    path === '/v1/conversations' || path === '/v1/snapshot'
      ? ['radio', 'after', 'limit']
      : path.endsWith('/messages') || path.endsWith('/unassigned-channels')
        ? ['before', 'limit']
        : [];
  const params = yield* Effect.try({
    try: () => query(url, allowed),
    catch: (e) => (e instanceof StationFailure ? e : bad('invalid query')),
  });
  const setting = /^\/v1\/radios\/([0-9a-f]{64})\/device-settings\/([a-z][a-z0-9.]{0,31})$/.exec(
    path,
  );
  if (setting) {
    json(res, 200, yield* station.settings.device(setting[1], setting[2]));
    return;
  }
  if (path === '/v1/identity-backups') {
    json(res, 200, yield* station.identities.list());
    return;
  }
  const identityDevice = /^\/v1\/devices\/([a-zA-Z0-9_.:-]{1,128})\/identity$/.exec(path);
  if (identityDevice) {
    json(res, 200, yield* station.inspectIdentity(identityDevice[1]));
    return;
  }
  const settings = /^\/v1\/radios\/([0-9a-f]{64})\/settings$/.exec(path);
  const unassigned = /^\/v1\/radios\/([0-9a-f]{64})\/unassigned-channels$/.exec(path);
  if (unassigned) {
    json(
      res,
      200,
      yield* stationIO(() =>
        station.store.unassignedChannels(unassigned[1], params.before, params.limit),
      ),
    );
    return;
  }
  if (settings) {
    json(res, 200, yield* station.settings.read(settings[1]));
    return;
  }
  if (path === '/v1/snapshot') {
    json(res, 200, yield* station.snapshot(params));
    return;
  }
  if (path === '/v1/serial-ports') {
    json(res, 200, yield* station.serialPorts());
    return;
  }
  if (path === '/v1/radios') {
    json(res, 200, yield* station.inventory());
    return;
  }
  if (path === '/v1/conversations') {
    json(res, 200, yield* station.conversations(params));
    return;
  }
  const relays = /^\/v1\/messages\/([\w.:-]{1,128})\/heard-relays$/.exec(path);
  if (relays) {
    json(res, 200, yield* stationIO(() => station.store.heardRelays(relays[1])));
    return;
  }
  const operation = /^\/v1\/operations\/([\w.:-]{1,128})$/.exec(path);
  if (operation) {
    json(res, 200, yield* stationIO(() => station.store.operation(operation[1])));
    return;
  }
  const conversation = /^\/v1\/conversations\/([\w.:-]{1,128})\/messages$/.exec(path);
  if (conversation) {
    json(res, 200, yield* stationIO(() => station.store.history(conversation[1], params)));
    return;
  }
  return yield* new StationFailure({ code: 'not_found', message: 'unknown station route' });
});

export async function openStationApplication(
  profileDirectory: string,
  workerPath: string,
  requestShutdown?: () => void,
) {
  const runtime = ManagedRuntime.make(
    Station.layer(profileDirectory, workerPath).pipe(Layer.provide(nativeRadioLayer)),
  );
  try {
    await runtime.runPromise(Station);
  } catch (cause) {
    await runtime.dispose();
    throw cause;
  }
  const transfer = profileTransfers(profileDirectory, profileWorker(process.execPath, workerPath));
  const handler: RequestListener = (req, res) => {
    const abort = new AbortController();
    const cancel = () => {
      abort.abort();
    };
    res.once('close', cancel);
    void runtime
      .runPromise(
        (requestShutdown && req.method === 'POST' && req.url === '/v1/stop'
          ? Effect.gen(function* () {
              const { input } = yield* stationIO(() => jsonBody(req, 128));
              if (
                !input ||
                typeof input !== 'object' ||
                Array.isArray(input) ||
                Object.keys(input).length !== 0
              )
                return yield* bad('station stop takes an empty object');
              const station = yield* Station;
              const outstanding = yield* stationIO(() => station.store.outstanding());
              res.once('finish', () => setImmediate(requestShutdown));
              json(res, 202, {
                stopping: true,
                outstanding: outstanding.slice(0, 200),
                more_outstanding: outstanding.length > 200,
              });
            })
          : dispatch(req, res, transfer)
        ).pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              if (res.destroyed || res.writableEnded) return;
              if (res.headersSent) {
                res.destroy();
                return;
              }
              json(res, statuses[error.code], {
                error: {
                  code: error.code,
                  message: error.message,
                  ...(error.code === 'resync_required' ? { snapshot: '/v1/snapshot' } : {}),
                },
              });
            }),
          ),
        ),
        { signal: abort.signal },
      )
      .catch(() => {
        if (!res.destroyed && !res.headersSent)
          json(res, 500, { error: { code: 'internal', message: 'station request failed' } });
        else if (!res.writableEnded) res.destroy();
      })
      .finally(() => res.off('close', cancel));
  };
  return { handler, close: () => runtime.dispose() };
}
