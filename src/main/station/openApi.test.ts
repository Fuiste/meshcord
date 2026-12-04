import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Schema } from 'effect';
import { format, resolveConfig } from 'prettier';
import { expect, it } from 'vitest';

import { decodeEvent } from './clientApi';
import { generateStationOpenApi } from './openApi';
import { lookupRoute, stationRoutes, wireSchemas } from './routeCatalog';

it('publishes the registered HTTP surface and indexed Effect schemas as OpenAPI 3.1', async () => {
  const doc = generateStationOpenApi();
  for (const route of stationRoutes) {
    const sample = route.path.replace(/\{[^}]+\}/g, 'fixture');
    expect(lookupRoute(route.method, sample)).toBe(route);
    expect(doc.paths[route.path][route.method]).toBeDefined();
  }
  expect(lookupRoute('GET', '/v1/absent')).toBeUndefined();
  expect(lookupRoute('DELETE', '/v1/commands')).toBeUndefined();
  expect(doc.paths['/v1/commands'].post?.['x-command-results']).toMatchObject({
    'chat.send': { status: 202, schema: { $ref: '#/components/schemas/ChatOperation' } },
    'repeater.regions': { status: 200, schema: { $ref: '#/components/schemas/HostReceipt' } },
    'contact.permission': {
      status: 200,
      schema: { $ref: '#/components/schemas/ContactPermissionReceipt' },
    },
    'device.wifi_clear': { status: 200, schema: { $ref: '#/components/schemas/WifiClearReceipt' } },
    'incident.respond': { status: 200, schema: { $ref: '#/components/schemas/ChatOperation' } },
    'profile.apply': { status: 200, schema: { $ref: '#/components/schemas/ProfileImportResult' } },
  });
  expect(doc.components.schemas.Command).toMatchObject({
    anyOf: expect.arrayContaining([
      expect.objectContaining({
        additionalProperties: false,
        properties: expect.objectContaining({
          kind: { type: 'string', enum: ['chat.send'] },
          radio_id: { type: 'string', pattern: '^[a-f0-9]{64}$' },
        }),
      }),
    ]),
  });
  expect(doc.components.schemas.Snapshot).toMatchObject({ additionalProperties: true });
  const refs = Array.from(
    JSON.stringify(doc).matchAll(/"\$ref":"#\/components\/schemas\/([^"]+)"/g),
    (m) => m[1],
  );
  expect(refs.length).toBeGreaterThan(stationRoutes.length);
  for (const name of refs) expect(Object.hasOwn(doc.components.schemas, name)).toBe(true);
  const formatted = await format(JSON.stringify(doc), {
    ...(await resolveConfig('docs/rebuild/api/openapi.json')),
    parser: 'json',
  });
  await expect(formatted).toMatchFileSnapshot('../../../docs/rebuild/api/openapi.json');
});

it('reads the v1 wire fixtures with the same schemas as the desktop, cli and station', async () => {
  const src = await readFile(
    join(import.meta.dirname, '../../../docs/rebuild/api/wire-fixtures.json'),
    'utf8',
  );
  const json = Schema.decodeUnknownSync(
    Schema.Struct({
      command: Schema.Unknown,
      acceptance: Schema.Unknown,
      error: Schema.Unknown,
      unauthorized: Schema.Unknown,
      snapshot: Schema.Unknown,
      events: Schema.Array(
        Schema.Struct({ id: Schema.String, event: Schema.String, data: Schema.String }),
      ),
    }),
  )(JSON.parse(src));
  expect(Schema.is(wireSchemas.Command)(json.command)).toBe(true);
  expect(Schema.is(wireSchemas.ChatOperation)(json.acceptance)).toBe(true);
  expect(Schema.is(wireSchemas.Error)(json.error)).toBe(true);
  expect(Schema.is(wireSchemas.Unauthorized)(json.unauthorized)).toBe(true);
  expect(Schema.is(wireSchemas.Snapshot)(json.snapshot)).toBe(true);
  for (const row of json.events) {
    expect(decodeEvent(row.data, row.event, row.id).cursor).toBe(row.id);
    expect(() => decodeEvent(row.data, row.event, row.id + 'invalid')).toThrow();
  }
  expect(Schema.is(wireSchemas.Snapshot)({ api_version: 2 })).toBe(false);
});
