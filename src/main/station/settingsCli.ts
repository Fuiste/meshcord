import { open } from 'node:fs/promises';

import {
  getMeshcoreCompanionSetting,
  MESHCORE_COMPANION_SETTINGS,
} from '../../shared/meshcoreDeviceDescriptors';
import { accessModes, filterNames, privacyKinds } from '../../shared/stationPreferences';
import type { ChannelChange, RadioChange, SettingsCommand } from '../../shared/stationSettings';
import { CliUsageError } from './cliPlan';

export const settingsUsage = `  meshcord settings show --radio <key>           live identity, tuning and channel slots
  meshcord settings name <name>                 change advertised radio name
  meshcord settings power <dBm>                 set radio output power
  meshcord settings tune <Hz> <bandwidth-Hz> <SF> <CR>
  meshcord settings position <latitude> <longitude>
  meshcord settings path-hash <1–3> | sync-clock | advertise <zero-hop|flood>
  meshcord settings privacy <base|location|environment> <deny|selected|all>
  meshcord settings advert-location <on|off> | contact-mode <all|selected>
  meshcord settings contact-filter <chats|repeaters|rooms|sensors|overwrite> <on|off>
  meshcord settings contact-hops <0–64> | default-scope <#region|clear>
  meshcord settings device-list                  list available firmware setting names
  meshcord settings device-get <setting>         read one setting and its own revision
  meshcord settings device-set <setting> <value> --expect <setting-revision>
  meshcord settings device-set <secret> --value-file <file> --expect <setting-revision>
  meshcord channel list                         read slots and key fingerprints
  meshcord channel unresolved                   inspect slot-only frames from a key change
  meshcord channel hashtag <slot> <#name>       derive the standard hashtag channel key
  meshcord channel private <slot> <name> --key-file <file-with-32-hex-digits>
  meshcord channel rename <slot> <name> | remove <slot>
  writes require --expect <revision>, or --expect empty for a free channel slot`;

type Flags = Record<string, string | boolean | undefined>;
export interface KeyFilePlan {
  action: 'channel-key-file';
  deviceSecret?: boolean;
  file: string;
  command: (radio: string, secret: string) => SettingsCommand;
}
export function planSettings(area: string, verb: string, args: string[], flags: Flags, id: string) {
  if (area === 'settings' && verb.startsWith('device-')) {
    const knows = new Set([
      'profile',
      'help',
      'radio',
      'json',
      ...(verb === 'device-set' ? ['value-file', 'expect', 'command-id'] : []),
    ]);
    for (const key of Object.keys(flags))
      if (!knows.has(key)) throw new CliUsageError('unsupported firmware setting flag');
    if (verb === 'device-list' && args.length === 0) return { action: 'device-list' as const };
    const spec = getMeshcoreCompanionSetting(args[0]);
    if (!spec) throw new CliUsageError('choose a setting from settings device-list');
    if (verb === 'device-get' && args.length === 1)
      return {
        action: 'scoped-query' as const,
        path: (r: string) => '/v1/radios/' + r + '/device-settings/' + spec.key,
      };
    const expect = flags.expect;
    if (
      verb !== 'device-set' ||
      !spec.setCommand ||
      typeof expect !== 'string' ||
      !/^[0-9a-f]{64}$/.test(expect)
    )
      throw new CliUsageError('choose a writable setting and its current --expect revision');
    const command = (radio: string, value: string): SettingsCommand => ({
      kind: 'device.configure',
      radio_id: radio,
      command_id: id,
      expected_revision: expect,
      change: { key: spec.key, value },
    });
    if (spec.kind === 'secret') {
      if (args.length !== 1 || typeof flags['value-file'] !== 'string')
        throw new CliUsageError('supply this credential only with --value-file');
      return {
        action: 'channel-key-file' as const,
        deviceSecret: true,
        file: flags['value-file'],
        command,
      };
    }
    if (args.length !== 2 || flags['value-file'])
      throw new CliUsageError('supply one setting value');
    return {
      action: 'mutate' as const,
      needsRadio: true,
      command: (radio: string) => command(radio, args[1]),
    };
  }
  const read = (area === 'settings' && verb === 'show') || (area === 'channel' && verb === 'list');
  const unresolved = area === 'channel' && verb === 'unresolved';
  const allowed = new Set([
    'profile',
    'help',
    'radio',
    'json',
    ...(unresolved ? ['before', 'limit'] : read ? [] : ['expect', 'command-id']),
    ...(area === 'channel' && verb === 'private' ? ['key-file'] : []),
  ]);
  for (const key of Object.keys(flags))
    if (!allowed.has(key)) throw new CliUsageError('unsupported setting flag');
  if (unresolved) {
    if (args.length) throw new CliUsageError('unexpected unresolved inbox arguments');
    const query = new URLSearchParams();
    for (const key of ['before', 'limit'])
      if (typeof flags[key] === 'string') query.set(key, flags[key]);
    return {
      action: 'scoped-query' as const,
      path: (radio: string) =>
        '/v1/radios/' + encodeURIComponent(radio) + '/unassigned-channels?' + query.toString(),
    };
  }
  if (read) {
    if (args.length) throw new CliUsageError('unexpected settings arguments');
    return {
      action: 'scoped-query' as const,
      path: (key: string) => '/v1/radios/' + encodeURIComponent(key) + '/settings',
    };
  }
  const expected = flags.expect;
  if (
    typeof expected !== 'string' ||
    !(/^[a-f0-9]{64}$/.test(expected) || (area === 'channel' && expected === 'empty'))
  )
    throw new CliUsageError(
      'supply the current --expect revision from settings show, or empty for a new channel',
    );
  const check = (n: number) => {
    if (args.length !== n) throw new CliUsageError('wrong number of configuration arguments');
  };
  if (area === 'channel') {
    const slot = Number(args[0]);
    if (!Number.isInteger(slot) || slot < 1 || slot > 255)
      throw new CliUsageError('choose a channel slot from 1 to 255');
    const make = (radio_id: string, change: ChannelChange): SettingsCommand => ({
      kind: 'channel.configure',
      command_id: id,
      radio_id,
      slot,
      expected_slot: expected,
      change,
    });
    if (verb === 'private') {
      check(2);
      if (typeof flags['key-file'] !== 'string' || !flags['key-file'])
        throw new CliUsageError('supply a private key with --key-file');
      return {
        action: 'channel-key-file' as const,
        file: flags['key-file'],
        command: (radio: string, secret: string) =>
          make(radio, { type: 'private', name: args[1], secret }),
      };
    }
    if (verb !== 'remove' && verb !== 'rename' && verb !== 'hashtag')
      throw new CliUsageError('unknown channel command');
    check(verb === 'remove' ? 1 : 2);
    const change: ChannelChange =
      verb === 'remove' ? { type: 'remove' } : { type: verb, name: args[1] };
    return { action: 'mutate' as const, needsRadio: true, command: (r: string) => make(r, change) };
  }
  let change: RadioChange;
  function choice<T extends string>(value: string, choices: readonly T[]): T {
    const match = choices.find((c) => c === value);
    if (match === undefined) throw new CliUsageError('choose one of ' + choices.join(', '));
    return match;
  }
  switch (verb) {
    case 'privacy':
      check(2);
      change = {
        type: 'privacy',
        category: choice(args[0], privacyKinds),
        access: choice(args[1], accessModes),
      };
      break;
    case 'advert-location':
      check(1);
      change = { type: 'advert_location', enabled: choice(args[0], ['on', 'off']) === 'on' };
      break;
    case 'contact-mode':
      check(1);
      change = { type: 'contact_mode', mode: choice(args[0], ['all', 'selected'] as const) };
      break;
    case 'contact-filter':
      check(2);
      change = {
        type: 'contact_filter',
        filter: choice(args[0], filterNames),
        enabled: choice(args[1], ['on', 'off']) === 'on',
      };
      break;
    case 'contact-hops':
      check(1);
      change = { type: 'contact_hops', hops: Number(args[0]) };
      break;
    case 'default-scope':
      check(1);
      change = { type: 'default_scope', name: args[0] === 'clear' ? '' : args[0] };
      break;
    case 'name':
      check(1);
      change = { type: 'name', name: args[0] };
      break;
    case 'power':
      check(1);
      change = { type: 'power', dbm: Number(args[0]) };
      break;
    case 'position':
      check(2);
      change = { type: 'position', latitude: Number(args[0]), longitude: Number(args[1]) };
      break;
    case 'tune':
      check(4);
      change = {
        type: 'tune',
        frequency_hz: Number(args[0]),
        bandwidth_hz: Number(args[1]),
        spreading: Number(args[2]),
        coding: Number(args[3]),
      };
      break;
    case 'sync-clock':
      check(0);
      change = { type: 'clock_sync' };
      break;
    case 'path-hash':
      check(1);
      change = { type: 'path_hash', bytes: Number(args[0]) };
      break;
    case 'advertise':
      check(1);
      if (args[0] !== 'flood' && args[0] !== 'zero-hop')
        throw new CliUsageError('choose zero-hop or flood');
      change = { type: 'advertise', route: args[0] === 'flood' ? 'flood' : 'zero_hop' };
      break;
    default:
      throw new CliUsageError('unknown settings command');
  }
  return {
    action: 'mutate' as const,
    needsRadio: true,
    command: (radio_id: string): SettingsCommand => ({
      kind: 'radio.configure',
      radio_id,
      command_id: id,
      expected_revision: expected,
      change,
    }),
  };
}
export function deviceSettingNames() {
  return MESHCORE_COMPANION_SETTINGS.map(({ key, group, kind, rebootRequired }) => ({
    key,
    group,
    kind,
    reboot_required: rebootRequired,
  }));
}
async function readSettingFile(file: string, max: number) {
  const input = await open(file, 'r').catch(() => {
    throw new CliUsageError('could not open the setting file');
  });
  try {
    const st = await input.stat();
    if (!st.isFile() || st.size > max + 2) throw new CliUsageError('invalid setting file length');
    const bytes = Buffer.alloc(max + 3);
    try {
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await input.read(bytes, offset, bytes.length - offset, null);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      if (offset > 0 && bytes[offset - 1] === 10) {
        offset--;
        if (offset > 0 && bytes[offset - 1] === 13) offset--;
      }
      if (offset > max || bytes.subarray(0, offset).some((b) => b === 0 || b === 10 || b === 13))
        throw new CliUsageError('expected one setting value');
      try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, offset));
      } catch {
        throw new CliUsageError('invalid utf-8 setting file');
      }
    } finally {
      bytes.fill(0);
    }
  } finally {
    await input.close();
  }
}
export const readDeviceSecretFile = (file: string) => readSettingFile(file, 63);
export async function readChannelKey(file: string) {
  const key = await readSettingFile(file, 32);
  if (!/^[a-fA-F0-9]{32}$/.test(key)) throw new CliUsageError('invalid channel key file');
  return key.toLowerCase();
}
