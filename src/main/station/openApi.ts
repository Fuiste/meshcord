import { JsonSchema, Schema, SchemaRepresentation } from 'effect';

import type { StationCommand } from '../../shared/stationContract';
import { STATION_API_VERSION } from '../../shared/stationContract';
import { commandHttpStatus, commandReplies } from './commandReplies';
import { type Route, stationRoutes, wireSchemas } from './routeCatalog';

const ref = (name: string) => ({ $ref: '#/components/schemas/' + name });
const content = (name: string) => ({ 'application/json': { schema: ref(name) } });
const pathPattern: Record<string, string> = {
  capture: '^[a-f0-9-]{36}$',
  device_id: '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$',
  radio: '^[a-f0-9]{64}$',
  peer: '^[a-f0-9]{64}$',
  slot: '^(1[0-2]|[1-9])$',
  sequence: '^[0-9]{1,16}$',
  key: '^[a-z][a-z0-9.]{0,31}$',
  id: '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$',
};
function operation(route: Route) {
  const parts = route.path.split('/');
  const input = route.input ? Schema.toJsonSchemaDocument(route.input).schema : undefined;
  const properties =
    input && typeof input === 'object'
      ? (input.properties as Record<string, JsonSchema.JsonSchema> | undefined)
      : undefined;
  const parameters = parts
    .filter((part) => part.startsWith('{'))
    .map((part) => {
      const name = part.slice(1, -1);
      return {
        name,
        in: 'path',
        required: true,
        schema: properties?.[name] ?? { type: 'string', pattern: pathPattern[name] },
      };
    });
  const query = route.query.map((field) => ({
    name: field.replace(/^!/, ''),
    in: 'query',
    required: field.startsWith('!'),
    schema: properties?.[field.replace(/^!/, '')] ?? { type: 'string' },
  }));
  const binary = { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } };
  const success = route.path === '/v1/stop' ? '202' : '200';
  const replyKinds =
    route.body === 'Command'
      ? Object.fromEntries(
          (Object.keys(commandReplies) as StationCommand['kind'][]).map((kind) => [
            kind,
            {
              status: commandHttpStatus(kind),
              schema: ref(commandReplies[kind]),
            },
          ]),
        )
      : undefined;
  return {
    ...(route.authorization ? { security: [{ [route.authorization]: [] }] } : {}),
    ...(replyKinds ? { 'x-command-results': replyKinds } : {}),
    operationId:
      route.method +
      '_' +
      parts
        .slice(2)
        .map((part) => part.replace(/[{}]/g, '').replace(/[^a-zA-Z0-9]+/g, '_'))
        .join('_'),
    parameters: [
      ...parameters,
      ...query,
      ...(route.events
        ? [{ name: 'Last-Event-ID', in: 'header', required: false, schema: { type: 'string' } }]
        : []),
    ],
    ...(route.body
      ? {
          requestBody: {
            required: true,
            content: route.binary === 'upload' ? binary : content(route.body),
          },
        }
      : {}),
    responses: {
      [success]: route.events
        ? {
            description:
              'SSE frames have event names change or checkpoint. The id matches data.cursor.',
            content: {
              'text/event-stream': {
                schema: { type: 'string' },
                'x-event-data': { change: ref('ChangeEvent'), checkpoint: ref('CheckpointEvent') },
              },
            },
          }
        : {
            description:
              route.path === '/v1/commands'
                ? 'Immediate command result, selected by command kind.'
                : 'Successful response.',
            content: route.binary === 'download' ? binary : content(route.response),
          },
      ...(route.accepted
        ? {
            '202': {
              description:
                'Accepted chat transmission. Reuse the command id to recover its receipt.',
              content: content(route.accepted),
            },
          }
        : {}),
      '401': {
        description: 'The local bearer token is absent or invalid.',
        content: content('Unauthorized'),
      },
      default: { description: 'Station error.', content: content('Error') },
    },
  };
}
function componentsFor(
  entries: [string, (typeof wireSchemas)[keyof typeof wireSchemas]][],
  input: boolean,
) {
  const [head, ...tail] = entries;
  if (!head) return {};
  const model = SchemaRepresentation.toRepresentations(
    [head[1].ast, ...tail.map(([, schema]) => schema.ast)],
    {
      referencePolicy: ({ identifier }) =>
        identifier === undefined ? undefined : (input ? 'Input.' : 'Output.') + identifier,
    },
  );
  const shared = JsonSchema.toMultiDocumentOpenApi3_1(
    SchemaRepresentation.toJsonSchemaMultiDocument(model, {
      onExcessProperty: input ? 'error' : 'ignore',
    }),
  );
  const named = Object.fromEntries(entries.map(([name], i) => [name, shared.schemas[i]]));
  for (const name of Object.keys(named))
    if (Object.hasOwn(shared.definitions, name))
      throw new Error('Duplicate OpenAPI component ' + name);
  return { ...shared.definitions, ...named };
}
export function generateStationOpenApi() {
  const bodies = new Set<string>(stationRoutes.flatMap((r) => (r.body ? [r.body] : [])));
  const entries = Object.entries(wireSchemas);
  const schemas: JsonSchema.Definitions = {
    ...componentsFor(
      entries.filter(([k]) => bodies.has(k)),
      true,
    ),
    ...componentsFor(
      entries.filter(([k]) => !bodies.has(k) && k !== 'CommandResult'),
      false,
    ),
    // Each possible command receipt already has a named component.
    CommandResult: { anyOf: Array.from(new Set(Object.values(commandReplies)), ref) },
  };
  const paths: Record<string, Partial<Record<Route['method'], ReturnType<typeof operation>>>> = {};
  for (const route of stationRoutes) (paths[route.path] ??= {})[route.method] = operation(route);
  return {
    openapi: '3.1.0',
    info: { title: 'Meshcord station', version: String(STATION_API_VERSION) + '.0.0' },
    security: [{ stationToken: [] }],
    paths,
    components: {
      securitySchemes: { stationToken: { type: 'http', scheme: 'bearer' } },
      schemas,
    },
  };
}

let cached: ReturnType<typeof generateStationOpenApi> | undefined;
export function stationOpenApi() {
  return (cached ??= generateStationOpenApi());
}
