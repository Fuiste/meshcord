import { repeaterReceiptEndpoint } from '../../shared/stationNodeEndpoints';
import {
  type RepeaterCommand,
  type RepeaterCredentialRole,
  repeaterFields,
} from '../../shared/stationRepeater';
import { CliUsageError } from './cliExit';

export const repeaterUsage = `  meshcord repeater list --radio <radio>                cached repeater contacts
  meshcord repeater login <peer> [--password-stdin]    request a guest or credentialed session
  meshcord repeater login <peer> --password-stdin --remember   save the password after a confirmed login
  meshcord repeater login <peer> --saved --role admin|guest    use one saved password
  meshcord repeater saved <peer> --radio <radio>       list saved roles on this client
  meshcord repeater forget <peer> --radio <radio> --role admin|guest
  meshcord repeater logout|status|telemetry <peer>    close access or request fresh readings
  meshcord repeater regions <peer>                     query public channel scopes on a direct route
  meshcord repeater discover|trace <peer>             discover a route or trace that round trip
  meshcord repeater access-list|advert|sync-clock|reboot <peer>  admin controls; advert is zero-hop
  meshcord contacts telemetry <peer>                  request companion or sensor readings
  meshcord repeater get <peer> <field>                inspect a named setting
  meshcord repeater set <peer> <field> <value> --expect <revision>
  meshcord repeater operation <id>                    inspect a durable remote receipt`;

export type RepeaterCredentialPlan =
  | {
      action: 'repeater-credentials';
      targetRadio: string;
      peer: string;
      forgetRole?: RepeaterCredentialRole;
    }
  | {
      action: 'repeater-credential-login';
      peer: string;
      credential: { mode: 'remember' } | { mode: 'saved'; role: RepeaterCredentialRole };
    };

function credentialRole(role: string | boolean | undefined): RepeaterCredentialRole {
  if (role !== 'admin' && role !== 'guest') throw new CliUsageError('choose --role admin or guest');
  return role;
}

export function planRepeater(
  verb: string,
  args: string[],
  flags: Record<string, string | boolean | undefined>,
  id: string,
) {
  const allowed = new Set([
    'profile',
    'help',
    'radio',
    'json',
    ...(verb === 'saved' || verb === 'forget' ? [] : ['command-id']),
    ...(verb === 'login' ? ['password-stdin', 'remember', 'saved', 'role'] : []),
    ...(verb === 'forget' ? ['role'] : []),
    ...(verb === 'set' ? ['expect'] : []),
    ...(verb === 'list' ? ['after'] : []),
  ]);
  for (const key of Object.keys(flags))
    if (!allowed.has(key)) throw new CliUsageError('unsupported repeater option');
  const [peer, field, value] = args;
  const simple = new Map<string, Exclude<RepeaterCommand['kind'], 'repeater.get' | 'repeater.set'>>(
    [
      ['login', 'repeater.login'],
      ['logout', 'repeater.logout'],
      ['status', 'repeater.status'],
      ['telemetry', 'repeater.telemetry'],
      ['regions', 'repeater.regions'],
      ['discover', 'repeater.discover'],
      ['trace', 'repeater.trace'],
      ['access-list', 'repeater.access_list'],
      ['advert', 'repeater.advert'],
      ['sync-clock', 'repeater.sync_clock'],
      ['reboot', 'repeater.reboot'],
    ],
  );
  if (verb === 'list' && !args.length)
    return {
      action: 'scoped-query' as const,
      path: (radio: string) => {
        const q = new URLSearchParams({ radio });
        if (typeof flags.after === 'string') q.set('after', flags.after);
        return '/v1/repeaters?' + q.toString();
      },
    };
  if (verb === 'operation' && args.length === 1)
    return {
      action: 'query' as const,
      path: repeaterReceiptEndpoint.url({ id: peer }),
      decode: repeaterReceiptEndpoint.decode,
    };
  if (!/^[a-f0-9]{64}$/.test(peer)) throw new CliUsageError('select the full repeater public key');
  if (verb === 'saved' || verb === 'forget') {
    if (args.length !== 1 || typeof flags.radio !== 'string')
      throw new CliUsageError('select one repeater and its receiving radio with --radio <key>');
    return {
      action: 'repeater-credentials',
      targetRadio: flags.radio,
      peer,
      ...(verb === 'forget' ? { forgetRole: credentialRole(flags.role) } : {}),
    } satisfies RepeaterCredentialPlan;
  }
  if (verb === 'login') {
    if (args.length !== 1) throw new CliUsageError('select one repeater for login');
    if (flags.role !== undefined && !flags.saved)
      throw new CliUsageError('--role selects a saved repeater password');
    if (flags.saved && (flags.remember || flags['password-stdin']))
      throw new CliUsageError('choose a saved password or supply one on stdin');
    if ((flags.saved || flags.remember) && flags['command-id'] !== undefined)
      throw new CliUsageError('saved logins and password verification require a fresh command id');
    if (flags.remember && !flags['password-stdin'])
      throw new CliUsageError('supply a password with --password-stdin to remember it');
    if (flags.saved || flags.remember)
      return {
        action: 'repeater-credential-login',
        peer,
        credential: flags.saved
          ? { mode: 'saved', role: credentialRole(flags.role) }
          : { mode: 'remember' },
      } satisfies RepeaterCredentialPlan;
  }
  const named = repeaterFields.find((k) => k === field);
  if (verb === 'get' && (!named || args.length !== 2))
    throw new CliUsageError('choose ' + repeaterFields.join(', '));
  if (
    verb === 'set' &&
    (args.length !== 3 ||
      !['name', 'flood.max', 'loop.detect'].includes(field) ||
      typeof flags.expect !== 'string' ||
      !/^[a-f0-9]{64}$/.test(flags.expect))
  )
    throw new CliUsageError('supply a writable repeater field, value and --expect revision');
  if (!['get', 'set'].includes(verb) && (!simple.has(verb) || args.length !== 1))
    throw new CliUsageError('invalid repeater command');
  return {
    action: 'mutate' as const,
    needsRadio: true,
    passwordStdin: flags['password-stdin'] === true,
    command: (radio_id: string): RepeaterCommand => {
      const common = { radio_id, command_id: id, peer_key: peer };
      if (verb === 'get') return { ...common, kind: 'repeater.get', field: named! };
      if (verb === 'set')
        return {
          ...common,
          kind: 'repeater.set',
          field: field as 'name' | 'flood.max' | 'loop.detect',
          value,
          expected_revision: flags.expect as string,
        };
      return { ...common, kind: simple.get(verb)! };
    },
  };
}
