import type { DirectoryCommand } from '../../shared/stationDirectory';
import { CliUsageError } from './cliPlan';

export const directoryUsage = `  meshcord friend list [--after <peer-key>]
  meshcord friend add|remove <peer-key>
  meshcord team list|roster [--after <unit-id>]
  meshcord team save <unit-id> --name <callsign> --revision <n> [--role <role>] [--self]
  meshcord team link <unit-id> <peer-key> --revision <n> [--on-roster]
  meshcord team unlink <unit-id> <peer-key> --revision <n>
  meshcord team remove <unit-id> --revision <n>`;
type Flags = Readonly<Record<string, string | boolean | undefined>>;
type Plan =
  | { action: 'query'; path: string }
  | { action: 'scoped-query'; path: (radio: string) => string }
  | { action: 'mutate'; needsRadio: boolean; command: (radio: string) => DirectoryCommand };
export function planDirectory(
  area: string,
  verb: string,
  args: string[],
  flags: Flags,
  id: string,
): Plan {
  const fail = (): never => {
    throw new CliUsageError('invalid ' + area + ' ' + verb + ' arguments; see meshcord --help');
  };
  const integer = (s: unknown, low: number, high: number) => {
    if (
      typeof s !== 'string' ||
      !/^\d+$/.test(s) ||
      !Number.isSafeInteger(Number(s)) ||
      Number(s) < low ||
      Number(s) > high
    )
      return fail();
    return Number(s);
  };
  const key = (s: unknown) => {
    if (typeof s !== 'string' || !/^[a-f0-9]{64}$/.test(s)) return fail();
    return s;
  };
  const allowed = (n: number, extra: string[]) => {
    if (
      args.length !== n ||
      Object.keys(flags).some((x) => !['profile', 'json', 'help', ...extra].includes(x))
    )
      fail();
  };
  if (area === 'friend') {
    if (verb === 'list') {
      allowed(0, ['radio', 'after']);
      const after = flags.after ? '&after=' + key(flags.after) : '';
      return { action: 'scoped-query', path: (radio) => '/v1/friends?radio=' + radio + after };
    }
    if (verb !== 'add' && verb !== 'remove') return fail();
    allowed(1, ['radio', 'command-id']);
    const peer_key = key(args[0]);
    return {
      action: 'mutate',
      needsRadio: true,
      command: (radio_id) => ({
        kind: 'friend.set',
        command_id: id,
        radio_id,
        peer_key,
        pinned: verb === 'add',
      }),
    };
  }
  if (verb === 'list' || verb === 'roster') {
    allowed(0, ['after']);
    const q = new URLSearchParams();
    if (verb === 'roster') q.set('roster', 'true');
    if (flags.after) q.set('after', String(integer(flags.after, 0, 65535)));
    return { action: 'query', path: '/v1/team' + (q.size ? '?' + q.toString() : '') };
  }
  const unit_id = integer(args[0], 1, 65535),
    expected_revision = integer(flags.revision, 0, Number.MAX_SAFE_INTEGER);
  const base = { unit_id, expected_revision, command_id: id };
  if (verb === 'save') {
    allowed(1, ['command-id', 'name', 'role', 'self', 'revision']);
    if (typeof flags.name !== 'string' || !flags.name.trim()) return fail();
    const callsign = flags.name;
    return {
      action: 'mutate',
      needsRadio: false,
      command: () => ({
        ...base,
        kind: 'team.save',
        callsign,
        role: String(flags.role ?? ''),
        is_self: flags.self === true,
      }),
    };
  }
  if (verb === 'remove') {
    allowed(1, ['command-id', 'revision']);
    return {
      action: 'mutate',
      needsRadio: false,
      command: () => ({ ...base, kind: 'team.remove' }),
    };
  }
  if (verb !== 'link' && verb !== 'unlink') return fail();
  allowed(
    2,
    verb === 'link'
      ? ['command-id', 'radio', 'on-roster', 'revision']
      : ['command-id', 'radio', 'revision'],
  );
  const peer_key = key(args[1]);
  return {
    action: 'mutate',
    needsRadio: true,
    command: (radio_id) =>
      verb === 'link'
        ? { ...base, kind: 'team.link', radio_id, peer_key, on_roster: flags['on-roster'] === true }
        : { ...base, kind: 'team.unlink', radio_id, peer_key },
  };
}
