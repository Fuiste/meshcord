import type { BoardCommand } from '../../shared/stationBoards';

export const boardUsage = `  meshcord board list
  meshcord board enroll <host-key> --name <name>
  meshcord board cache <host-key> [--section discussion|bulletin] [--entry <id>] [--offset 0]
  meshcord board fetch <host-key> [--section discussion|bulletin] [--entry <id>] [--offset 0]
  meshcord board create <host-key> --subject <subject> --text <post> [--section bulletin]
  meshcord board reply <host-key> --entry <discussion-id> --text <post>
  meshcord board activity <host-key>
  meshcord board retry <host-key> <operation-id> --attempt <n>
  meshcord board operation <operation-id>`;
type Flags = Readonly<Record<string, string | boolean | undefined>>;
type Plan =
  | { action: 'query'; path: string }
  | { action: 'scoped-query'; path: (radio: string) => string }
  | { action: 'mutate'; needsRadio: true; command: (radio: string) => BoardCommand };
export function planBoard(verb: string, args: string[], flags: Flags, commandId: string): Plan {
  const arities: Record<string, number> = {
    list: 0,
    enroll: 1,
    cache: 1,
    fetch: 1,
    create: 1,
    reply: 1,
    activity: 1,
    retry: 2,
    operation: 1,
  };
  if (!Object.hasOwn(arities, verb) || args.length !== arities[verb])
    throw new Error('unknown board command or wrong number of arguments');
  const common = ['profile', 'json', 'radio'];
  const mutation = ['command-id'];
  const extra: Record<string, string[]> = {
    list: [],
    enroll: [...mutation, 'name'],
    cache: ['section', 'entry', 'offset'],
    fetch: [...mutation, 'section', 'entry', 'offset'],
    create: [...mutation, 'section', 'subject', 'text'],
    reply: [...mutation, 'entry', 'text'],
    activity: [],
    retry: [...mutation, 'attempt'],
    operation: [],
  };
  for (const key of Object.keys(flags))
    if (!common.includes(key) && !extra[verb].includes(key))
      throw new Error('unsupported --' + key + ' for board ' + verb);
  const [host, op] = args;
  if (verb !== 'list' && verb !== 'operation' && !/^[a-f0-9]{64}$/.test(host))
    throw new Error('board host requires its full public key');
  const get = (key: string) => {
    const value = flags[key];
    if (typeof value !== 'string' || !value.length) throw new Error('missing --' + key);
    return value;
  };
  const section = flags.section ?? 'discussion';
  if (section !== 'discussion' && section !== 'bulletin') throw new Error('invalid board section');
  const offset = Number(flags.offset ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000)
    throw new Error('invalid board offset');
  const entry = typeof flags.entry === 'string' ? flags.entry : undefined;
  if (verb === 'operation')
    return { action: 'query', path: '/v1/boards/operations/' + encodeURIComponent(host) };
  if (verb === 'list' || verb === 'activity' || verb === 'cache')
    return {
      action: 'scoped-query',
      path: (radio) => {
        const query = new URLSearchParams({ radio });
        if (verb === 'cache') {
          query.set('section', section);
          query.set('offset', String(offset));
          if (entry) query.set('entry', entry);
        }
        return (
          '/v1/boards' +
          (verb === 'list' ? '' : '/' + host + '/' + (verb === 'cache' ? 'page' : 'activity')) +
          '?' +
          query.toString()
        );
      },
    };
  return {
    action: 'mutate',
    needsRadio: true,
    command: (radio_id) => {
      const scope = { command_id: commandId, radio_id, host_key: host };
      switch (verb) {
        case 'enroll':
          return { ...scope, kind: 'board.enroll', name: get('name') };
        case 'fetch':
          return { ...scope, kind: 'board.fetch', section, entry, offset };
        case 'create':
          return {
            ...scope,
            kind: 'board.create',
            section,
            subject: get('subject'),
            body: get('text'),
          };
        case 'reply':
          return { ...scope, kind: 'board.reply', entry: get('entry'), body: get('text') };
        default:
          return {
            ...scope,
            kind: 'board.retry',
            operation_id: op,
            expected_attempt: Number(get('attempt')),
          };
      }
    },
  };
}
