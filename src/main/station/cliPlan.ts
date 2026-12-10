import { parseArgs } from 'node:util';

import { Schema } from 'effect';

import type { reportDraft } from '../../shared/mecp/reportDraft';
import { BluetoothEndpoint } from '../../shared/stationBluetooth';
import { isChannelScope } from '../../shared/stationChannelScope';
import type { StationCommand } from '../../shared/stationContract';
import { analyzerUsage, planAnalyzer } from './analyzerCli';
import { boardUsage, planBoard } from './boardCli';
import { directoryUsage, planDirectory } from './directoryCli';
import { firmwareUsage } from './firmwareCli';
import { identityUsage, planIdentity } from './identityCli';
import { incidentUsage, planIncident } from './incidentCli';
import { type MediaFilePlan, mediaUsage, planMedia } from './mediaCli';
import { nodeUsage, planNode } from './nodeCli';
import { validProfileName } from './profile';
import { planRadioAccess, radioAccessUsage } from './radioAccessCli';
import { planRepeater, type RepeaterCredentialPlan, repeaterUsage } from './repeaterCli';
import { planSchedule, type ScheduleFilePlan, scheduleUsage } from './scheduleCli';
import { type KeyFilePlan, planSettings, settingsUsage } from './settingsCli';

const options = {
  paused: { type: 'boolean' },
  handles: { type: 'boolean' },
  provider: { type: 'string' },
  index: { type: 'boolean' },
  remember: { type: 'boolean' },
  unattended: { type: 'boolean' },
  saved: { type: 'boolean' },
  'password-stdin': { type: 'boolean' },
  expect: { type: 'string' },
  'value-file': { type: 'string' },
  'key-file': { type: 'string' },
  revision: { type: 'string' },
  role: { type: 'string' },
  self: { type: 'boolean' },
  'on-roster': { type: 'boolean' },
  scope: { type: 'string' },
  profile: { type: 'string', default: 'default' },
  digest: { type: 'string' },
  window: { type: 'string' },
  search: { type: 'string' },
  located: { type: 'boolean' },
  type: { type: 'string' },
  inventory: { type: 'string' },
  name: { type: 'string' },
  subject: { type: 'string' },
  section: { type: 'string' },
  entry: { type: 'string' },
  offset: { type: 'string' },
  'allow-cleartext': { type: 'boolean' },
  'serve-days': { type: 'string' },
  kind: { type: 'string' },
  mode: { type: 'string' },
  measure: { type: 'string' },
  caption: { type: 'string' },
  conversation: { type: 'string' },
  radio: { type: 'string' },
  text: { type: 'string' },
  attempt: { type: 'string' },
  through: { type: 'string' },
  before: { type: 'string' },
  since: { type: 'string' },
  until: { type: 'string' },
  after: { type: 'string' },
  limit: { type: 'string' },
  'command-id': { type: 'string' },
  json: { type: 'boolean' },
  ndjson: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
} as const;

import { CliUsageError } from './cliExit';

export { CliUsageError } from './cliExit';

type CommandPlan =
  | {
      action: 'report-draft';
      report: ReturnType<typeof reportDraft>;
    }
  | { action: 'device-list' }
  | { action: 'inspect-firmware'; file: string; bootloader: boolean }
  | { action: 'export-wifi'; targetRadio: string; file: string }
  | KeyFilePlan
  | RepeaterCredentialPlan
  | ScheduleFilePlan
  | { action: 'export-selection'; kind: 'waypoint' | 'incident'; id: string; file: string }
  | { action: 'map-pack' | 'map-clear-pack' }
  | { action: 'map-install-pack'; file: string }
  | MediaFilePlan
  | { action: 'archive-record'; seq: number; collection: 'records' | 'conflicts' }
  | { action: 'profile-preview' | 'profile-export'; path: string }
  | { action: 'serve' | 'stop' | 'help' }
  | {
      action: 'scoped-query';
      path: (radio: string) => string;
      decode?: (value: unknown) => unknown;
    }
  | { action: 'query'; path: string; decode?: (value: unknown) => unknown }
  | { action: 'pending-commands' }
  | {
      action: 'room-client-credential';
      peer: string;
      kind: 'status' | 'forget' | 'migrate' | 'saved' | 'remember';
      passwordStdin: boolean;
    }
  | { action: 'dismiss-command'; id: string }
  | {
      action: 'spectrum';
      view: 'status' | 'history' | 'histogram' | 'watch' | 'export';
      params: URLSearchParams;
    }
  | { action: 'watch'; after?: string; radio?: string }
  | {
      action: 'mutate';
      command: (radio: string) => StationCommand;
      passwordStdin?: boolean;
      needsRadio: boolean;
    };

export const cliHelp = `meshcord — local meshcore station

  meshcord serve                              start the station in this terminal
  meshcord station status                     inspect the current station
  meshcord radio add-tcp <host> <port>         register a tcp companion
  meshcord radio bluetooth [--handles]        scan for devices or provider-specific handles
  meshcord radio add-ble <handle> --provider <provider>   register a discovered endpoint
  meshcord radio pair-ble <handle> --provider <provider>  pair a discovered endpoint
  meshcord radio pair-ble <address>            request Windows pairing for one device
  meshcord radio add-ble <address>             register a bluetooth companion
  meshcord station diagnostics                inspect the station process and database counts
  meshcord monitor activity [--before <seq>]   inspect recent committed changes
  meshcord monitor packets [--kind <type>]     page received packets on this radio
  meshcord monitor packet <sequence>           inspect its bytes, path hashes and signal readings
  meshcord monitor paths                      count adjacent path hashes in recent packets
  meshcord station stop                       shut down this profile and release its radios
  meshcord radio ports                         list serial ports on the station host
  meshcord radio add-serial <path>             register a usb companion
  meshcord radio list                         list configured devices and active radios
  meshcord radio connect <device-id>           connect a registered device
  meshcord radio disconnect --radio <key>      release a connected companion
  meshcord room list                          show cached room servers and current roles
  meshcord room login <public-key>             join as a guest or pipe a password with --password-stdin
  meshcord room login <public-key> --remember  remember a successful login on this client
  meshcord room login <public-key> --saved     join with the client password
  meshcord room login <public-key> --remember --unattended  save on station for unattended rejoin
  meshcord room saved|forget-local <public-key> --radio <key>  inspect or clear the client copy
  meshcord room migrate <public-key>           verify a client copy and disable unattended rejoin
  meshcord room forget <public-key>            disable the station's unattended rejoin
  meshcord room leave <public-key>             disconnect the room session
  meshcord room operation <id>                 inspect the room server's login or logout outcome
${repeaterUsage}
${firmwareUsage}
  meshcord settings export-wifi <new-private-file> --radio <full-key>
${radioAccessUsage}
${identityUsage}
${settingsUsage}
${scheduleUsage}
${directoryUsage}
${incidentUsage}
  meshcord map export-point <contact-key> <new-file.gpx> --radio <key>
  meshcord incident export <incident-id> <new-file.json> --radio <key>
  meshcord map pack                             inspect the selected local raster pack
  meshcord map install-pack <local.mbtiles>      copy and activate a local offline map
  meshcord map clear-pack                       remove this profile's local map copy
  meshcord chat list                          list conversations and unread counts
  meshcord chat history <conversation>         read a page without marking it read
  meshcord chat search <phrase>                search message text and senders
  meshcord chat send <conversation> --text <message> [--scope <default|unscoped|#region>]
  meshcord contacts list [--search <name>] [--located] [--type <0-255>] [--inventory radio|archive|heard]
  meshcord contacts save <public-key>           save a retained signed advert on the selected radio
  meshcord contacts get <public-key>           inspect a contact and its conversation
  meshcord contacts refresh                    read the selected companion's address book
  meshcord chat open-direct <public-key>       open a direct conversation
  meshcord profile preview <donor-folder>        capture a donor and show import counts
  meshcord profile apply <capture-id> --digest <sha256>
  meshcord profile archive [--kind messages]     browse preserved source records (--index for previews)
  meshcord profile record <seq> [--kind conflicts]  stream a complete archived json record
  meshcord profile export <new-filename>         export a private SQLite snapshot
  meshcord chat retry <message> --attempt <n>
  meshcord chat mute|unmute <conversation>      change shared notification eligibility
  meshcord chat read <conversation> --through <message>
  meshcord chat watch --ndjson                 follow station changes
  meshcord operation get <id>                  inspect send evidence
  meshcord operation pending                   reconcile unanswered cli commands
  meshcord operation dismiss <command-id>      clear one local reminder after review

  meshcord spectrum status                     inspect the receiver and freshness
  meshcord spectrum history --window 15m        query observations (15m, 1h, 24h)
  meshcord spectrum histogram --window 1h       count measured packet rssi by bin
  meshcord spectrum watch --ndjson              follow the selected receiver
  meshcord spectrum export --window 24h --ndjson

${boardUsage}
${mediaUsage}
${analyzerUsage}
${nodeUsage}
  --profile <name>   select a local profile (default: default)
  --radio <key>      target the verified public key of the companion
  --command-id <id>  reuse this id to recover the same mutation after a lost reply
  --json             machine-readable result
  --limit <count>    page size (1–200); --before <cursor> for older messages
  --after <cursor>   resume a watch after this committed change
`;

function required(value: string | undefined, name: string): string {
  if (!value) throw new CliUsageError(`missing ${name}`);
  return value;
}

function natural(value: string | undefined, name: string, max: number): number {
  const raw = required(value, name);
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(n) || n < 1 || n > max)
    throw new CliUsageError(`${name} must be an integer from 1 to ${max}`);
  return n;
}

function pathWithQuery(path: string, params: URLSearchParams) {
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

export function planCli(args: string[], newId: () => string) {
  const { values, positionals } = parseArgs({ args, options, allowPositionals: true });
  const [area, verb, argument, last] = positionals;
  const profile = values.profile;
  if (!validProfileName(profile)) throw new CliUsageError('invalid profile name');
  const radio = values.radio;
  if (radio && !/^[a-f0-9]{64}$/.test(radio)) throw new CliUsageError('invalid radio public key');
  const format = values.ndjson ? 'ndjson' : values.json ? 'json' : 'human';
  if (values.json && values.ndjson) throw new CliUsageError('choose one output format');
  const params = new URLSearchParams();
  if (radio) params.set('radio', radio);
  if (values.limit) params.set('limit', String(natural(values.limit, '--limit', 200)));
  const commandId = values['command-id'] ?? newId();
  const action = (): CommandPlan => {
    if (!area || values.help || area === 'help') return { action: 'help' };
    if (area === 'settings' && verb === 'export-wifi') {
      if (
        positionals.length !== 3 ||
        !positionals[2] ||
        typeof values.radio !== 'string' ||
        !/^[a-f0-9]{64}$/.test(values.radio) ||
        Object.keys(values).some((k) => !['radio', 'profile', 'json'].includes(k))
      )
        throw new CliUsageError('choose a new file in a private directory and one explicit radio');
      return { action: 'export-wifi', targetRadio: values.radio, file: positionals[2] };
    }
    if (
      (area === 'contacts' && verb === 'permission') ||
      (area === 'settings' && verb === 'clear-wifi')
    )
      return planRadioAccess(positionals, values, commandId);
    if (area === 'settings' || area === 'channel')
      return planSettings(area, verb, positionals.slice(2), values, commandId);
    if (area === 'contacts' && verb === 'telemetry') {
      if (
        positionals.length !== 3 ||
        !/^[a-f0-9]{64}$/.test(argument) ||
        Object.keys(values).some((key) => !['radio', 'profile', 'json', 'command-id'].includes(key))
      )
        throw new CliUsageError('select one contact by full public key');
      return {
        action: 'mutate' as const,
        needsRadio: true,
        command: (radio_id: string) => ({
          kind: 'node.telemetry' as const,
          radio_id,
          peer_key: argument,
          command_id: commandId,
        }),
      };
    }
    if (area === 'repeater') return planRepeater(verb, positionals.slice(2), values, commandId);
    if (area === 'node') return planNode(verb, positionals.slice(2), values, commandId);
    if (area === 'schedule') return planSchedule(verb, positionals.slice(2), values, commandId);
    if (area === 'friend' || area === 'team')
      return planDirectory(area, verb, positionals.slice(2), values, commandId);
    if ((area === 'map' && verb === 'export-point') || (area === 'incident' && verb === 'export')) {
      if (
        positionals.length !== 4 ||
        !radio ||
        Object.keys(values).some((k) => !['profile', 'radio', 'json'].includes(k))
      )
        throw new CliUsageError('select a radio, record and new output file');
      return {
        action: 'export-selection',
        kind: area === 'map' ? 'waypoint' : 'incident',
        id: argument,
        file: last,
      };
    }
    if (area === 'incident') return planIncident(verb, positionals.slice(2), values, commandId);
    if (area === 'map' && ['pack', 'install-pack', 'clear-pack'].includes(verb)) {
      if (
        positionals.length !== (verb === 'install-pack' ? 3 : 2) ||
        Object.keys(values).some((k) => !['json', 'profile'].includes(k))
      )
        throw new CliUsageError('use map pack, map install-pack <file.mbtiles> or map clear-pack');
      if (verb === 'install-pack') return { action: 'map-install-pack', file: argument };
      return { action: verb === 'pack' ? 'map-pack' : 'map-clear-pack' };
    }
    if (area === 'incident') return planIncident(verb, positionals.slice(2), values, commandId);
    if (area === 'firmware') {
      if (
        (verb !== 'inspect' && verb !== 'bootloader') ||
        !argument ||
        positionals.length !== 3 ||
        Object.keys(values).some((k) => !['profile', 'json', 'help'].includes(k))
      )
        throw new CliUsageError(
          'expected firmware inspect <release-file> or firmware bootloader <INFO_UF2.TXT>',
        );
      return { action: 'inspect-firmware', file: argument, bootloader: verb === 'bootloader' };
    }
    if (area === 'identity') return planIdentity(verb, positionals.slice(2), values, commandId);
    if (area === 'media') return planMedia(verb, positionals.slice(2), values, commandId);
    if (area === 'analyzer') return planAnalyzer(verb, positionals.slice(2), values, commandId);
    if (area === 'board') return planBoard(verb, positionals.slice(2), values, commandId);
    const command = verb ? area + ' ' + verb : area;
    const arities: Record<string, number> = {
      serve: 1,
      'profile preview': 3,
      'profile export': 3,
      'profile apply': 3,
      'profile archive': 2,
      'profile record': 3,
      'spectrum status': 2,
      'spectrum history': 2,
      'spectrum histogram': 2,
      'spectrum watch': 2,
      'spectrum export': 2,
      'station status': 2,
      'radio bluetooth': 2,
      'radio add-ble': 3,
      'radio pair-ble': 3,
      'station diagnostics': 2,
      'monitor activity': 2,
      'monitor packets': 2,
      'monitor paths': 2,
      'monitor packet': 3,
      'station stop': 2,
      'radio list': 2,
      'radio ports': 2,
      'radio add-serial': 3,
      'radio add-tcp': 4,
      'radio connect': 3,
      'radio disconnect': 2,
      'chat search': 3,
      'chat mute': 3,
      'chat unmute': 3,
      'room list': 2,
      'room forget': 3,
      'room login': 3,
      'room saved': 3,
      'room forget-local': 3,
      'room migrate': 3,
      'room leave': 3,
      'room operation': 3,
      'chat list': 2,
      'contacts list': 2,
      'contacts get': 3,
      'contacts refresh': 2,
      'contacts save': 3,
      'chat open-direct': 3,
      'chat history': 3,
      'chat send': 3,
      'chat retry': 3,
      'chat read': 3,
      'chat watch': 2,
      'operation get': 3,
      'operation pending': 2,
      'operation dismiss': 3,
    };
    if (!Object.hasOwn(arities, command) || positionals.length !== arities[command])
      throw new CliUsageError('unknown command or wrong number of arguments; see meshcord --help');
    const switches: Record<string, readonly string[]> = {
      'spectrum status': ['radio'],
      'spectrum history': ['radio', 'window', 'before', 'limit'],
      'spectrum histogram': ['radio', 'window'],
      'spectrum watch': ['radio', 'after', 'ndjson'],
      'spectrum export': ['radio', 'window', 'ndjson'],
      'chat watch': ['radio', 'after', 'ndjson'],
      'chat list': ['radio', 'limit', 'after'],
      'contacts list': ['radio', 'limit', 'after', 'search', 'located', 'type', 'inventory'],
      'contacts get': ['radio'],
      'contacts refresh': ['radio', 'command-id'],
      'contacts save': ['radio', 'command-id'],
      'chat open-direct': ['radio', 'command-id'],
      'chat search': ['radio', 'conversation', 'limit', 'before'],
      'profile apply': ['digest', 'command-id'],
      'profile archive': ['kind', 'limit', 'after', 'index'],
      'profile record': ['kind'],
      'chat mute': ['radio', 'command-id'],
      'chat unmute': ['radio', 'command-id'],
      'monitor activity': ['before'],
      'monitor packets': ['radio', 'limit', 'before', 'kind'],
      'monitor packet': ['radio'],
      'monitor paths': ['radio'],
      'room list': ['radio', 'after'],
      'room login': ['radio', 'password-stdin', 'command-id', 'remember', 'saved', 'unattended'],
      'room saved': ['radio'],
      'room forget-local': ['radio'],
      'room migrate': ['radio'],
      'room forget': ['radio', 'command-id'],
      'room leave': ['radio', 'command-id'],
      'chat history': ['limit', 'before'],
      'chat send': ['radio', 'text', 'command-id', 'scope'],
      'chat retry': ['radio', 'attempt', 'command-id'],
      'chat read': ['radio', 'through', 'command-id'],
      'radio bluetooth': ['handles'],
      'radio add-ble': ['command-id', 'provider'],
      'radio pair-ble': ['command-id', 'provider'],
      'radio connect': ['command-id'],
      'radio disconnect': ['radio', 'command-id'],
      'radio add-serial': ['command-id'],
      'radio add-tcp': ['command-id'],
    };
    const allowed = new Set([
      'profile',
      'help',
      ...(command !== 'serve' && command !== 'chat watch' ? ['json'] : []),
      ...(switches[command] ?? []),
    ]);
    for (const key of Object.keys(values))
      if (!allowed.has(key)) throw new CliUsageError('--' + key + ' is unsupported for ' + command);
    if (values.after) params.set('after', values.after);
    if (area === 'spectrum') {
      if (values.json && (verb === 'watch' || verb === 'export'))
        throw new CliUsageError('use --ndjson for streaming output');
      if (values.window && !['15m', '1h', '24h'].includes(values.window))
        throw new CliUsageError('window must be 15m, 1h or 24h');
      params.delete('radio');
      if (values.window) params.set('window', values.window);
      if (values.before) params.set('before', values.before);
      return {
        action: 'spectrum',
        view: verb as 'status' | 'history' | 'histogram' | 'watch' | 'export',
        params,
      };
    }
    switch (command) {
      case 'contacts list':
        if (values.type !== undefined) {
          if (!/^\d{1,3}$/.test(values.type) || Number(values.type) > 255)
            throw new CliUsageError('expected a contact type from 0 to 255');
          params.set('type', values.type);
        }
        if (values.inventory !== undefined) {
          if (!['radio', 'archive', 'heard'].includes(values.inventory))
            throw new CliUsageError('expected inventory radio, archive or heard');
          params.set('inventory', values.inventory);
        }
        if (values.search) params.set('search', values.search);
        if (values.located) params.set('located', 'true');
        return { action: 'query', path: pathWithQuery('/v1/contacts', params) };
      case 'contacts get':
      case 'contacts save':
      case 'chat open-direct':
        if (!/^[a-f0-9]{64}$/.test(argument))
          throw new CliUsageError('expected the full contact public key');
        if (command === 'contacts get')
          return { action: 'query', path: pathWithQuery('/v1/contacts/' + argument, params) };
        return {
          action: 'mutate',
          needsRadio: true,
          command: (radio_id) => ({
            kind: command === 'contacts save' ? 'contacts.save_advert' : 'chat.open_direct',
            command_id: commandId,
            radio_id,
            peer_key: argument,
          }),
        };
      case 'contacts refresh':
        return {
          action: 'mutate',
          needsRadio: true,
          command: (radio_id) => ({ kind: 'contacts.refresh', command_id: commandId, radio_id }),
        };
      case 'profile preview':
        return { action: 'profile-preview', path: argument };
      case 'profile export':
        return { action: 'profile-export', path: argument };
      case 'profile apply': {
        const digest = required(values.digest, '--digest');
        return {
          action: 'mutate',
          needsRadio: false,
          command: () => ({
            kind: 'profile.apply',
            command_id: commandId,
            capture_id: argument,
            digest,
          }),
        };
      }
      case 'profile record': {
        const seq = Number(argument);
        if (
          !/^\d+$/.test(argument) ||
          !Number.isSafeInteger(seq) ||
          seq < 1 ||
          (values.kind && values.kind !== 'conflicts')
        )
          throw new CliUsageError('expected an archive sequence and optional --kind conflicts');
        return {
          action: 'archive-record',
          seq,
          collection: values.kind === 'conflicts' ? 'conflicts' : 'records',
        };
      }
      case 'profile archive':
        if (values.kind) params.set('kind', values.kind);
        return {
          action: 'query',
          path: pathWithQuery(
            values.index ? '/v1/profile/archive-index' : '/v1/profile/archive',
            params,
          ),
        };
      case 'serve':
        return { action: 'serve' };
      case 'station status':
        return { action: 'query', path: '/v1/snapshot' };
      case 'radio list':
        return { action: 'query', path: '/v1/radios' };
      case 'radio bluetooth':
        return {
          action: 'query',
          path: values.handles ? '/v1/bluetooth/discovery' : '/v1/bluetooth',
        };
      case 'radio add-ble':
      case 'radio pair-ble': {
        if (values.provider !== undefined) {
          const endpoint = { provider: values.provider, handle: argument };
          if (!Schema.is(BluetoothEndpoint)(endpoint))
            throw new CliUsageError('choose a provider and handle from radio bluetooth --handles');
          return {
            action: 'mutate',
            needsRadio: false,
            command: () => ({
              kind: verb === 'add-ble' ? 'radio.add_bluetooth' : 'radio.pair_bluetooth',
              command_id: commandId,
              endpoint,
            }),
          };
        }
        const address = argument.replace(/[:-]/g, '').toLowerCase();
        if (!/^[0-9a-f]{12}$/.test(address))
          throw new CliUsageError('choose a bluetooth address from radio bluetooth');
        return {
          action: 'mutate',
          needsRadio: false,
          command: () => ({
            kind: verb === 'add-ble' ? 'radio.add_ble' : 'radio.pair_ble',
            command_id: commandId,
            address,
          }),
        };
      }
      case 'chat mute':
      case 'chat unmute':
        return {
          action: 'mutate',
          needsRadio: true,
          command: (radio_id) => ({
            kind: 'chat.mute',
            command_id: commandId,
            radio_id,
            conversation_id: argument,
            muted: verb === 'mute',
          }),
        };
      case 'station diagnostics':
        return { action: 'query', path: '/v1/diagnostics' };
      case 'monitor activity': {
        if (values.before)
          params.set(
            'before',
            String(natural(values.before, 'event sequence', Number.MAX_SAFE_INTEGER)),
          );
        return { action: 'query', path: pathWithQuery('/v1/monitor/activity', params) };
      }
      case 'monitor packet':
      case 'monitor packets':
      case 'monitor paths': {
        params.delete('radio');
        if (values.before) params.set('before', values.before);
        if (values.kind) params.set('kind', values.kind.toUpperCase());
        const page =
          verb === 'packet'
            ? 'packets/' + String(natural(argument, 'packet number', Number.MAX_SAFE_INTEGER))
            : verb;
        return {
          action: 'scoped-query',
          path: (receiver) => pathWithQuery('/v1/monitor/' + receiver + '/' + page, params),
        };
      }
      case 'station stop':
        return { action: 'stop' };
      case 'room list':
        return {
          action: 'scoped-query',
          path: (receiver) => {
            const filter = new URLSearchParams(params);
            filter.set('radio', receiver);
            return pathWithQuery('/v1/rooms', filter);
          },
        };
      case 'room operation':
        return { action: 'query', path: '/v1/rooms/operations/' + encodeURIComponent(argument) };
      case 'room login':
      case 'room saved':
      case 'room forget-local':
      case 'room migrate':
      case 'room forget':
      case 'room leave': {
        if (!/^[a-f0-9]{64}$/.test(argument))
          throw new CliUsageError('expected the full room public key');
        if (values.saved && (values.remember || values['password-stdin']))
          throw new CliUsageError('--saved uses a stored credential');
        if (values.unattended && !values.remember && !values.saved)
          throw new CliUsageError('select --remember or --saved with --unattended');
        if (
          verb === 'saved' ||
          verb === 'forget-local' ||
          verb === 'migrate' ||
          (verb === 'login' && !values.unattended && (values.remember || values.saved))
        ) {
          const kind =
            verb === 'saved'
              ? 'status'
              : verb === 'forget-local'
                ? 'forget'
                : verb === 'migrate'
                  ? 'migrate'
                  : values.saved
                    ? 'saved'
                    : 'remember';
          return {
            action: 'room-client-credential',
            peer: argument,
            kind,
            passwordStdin: values['password-stdin'] === true,
          };
        }
        const kind =
          verb === 'login' ? 'room.login' : verb === 'forget' ? 'room.forget' : 'room.leave';
        return {
          action: 'mutate',
          needsRadio: true,
          passwordStdin: values['password-stdin'],
          command: (radio_id) =>
            kind === 'room.login'
              ? {
                  kind,
                  command_id: commandId,
                  radio_id,
                  peer_key: argument,
                  credential_mode: values.saved
                    ? 'saved'
                    : values.remember
                      ? 'remember'
                      : undefined,
                }
              : { kind, command_id: commandId, radio_id, peer_key: argument },
        };
      }
      case 'chat list':
        return { action: 'query', path: pathWithQuery('/v1/conversations', params) };
      case 'chat search': {
        if (values.before) params.set('before', values.before);
        params.set('q', argument);
        if (values.conversation) params.set('conversation', values.conversation);
        return {
          action: 'scoped-query',
          path: (radio) => {
            params.set('radio', radio);
            return pathWithQuery('/v1/search', params);
          },
        };
      }
      case 'chat history':
        if (values.before) params.set('before', values.before);
        return {
          action: 'query',
          path: pathWithQuery(
            '/v1/conversations/' + encodeURIComponent(argument) + '/messages',
            params,
          ),
        };
      case 'operation get':
        return { action: 'query', path: '/v1/operations/' + encodeURIComponent(argument) };
      case 'operation pending':
        return { action: 'pending-commands' };
      case 'operation dismiss':
        return { action: 'dismiss-command', id: argument };
      case 'chat watch':
        return { action: 'watch', after: values.after, radio };
      case 'radio ports':
        return { action: 'query', path: '/v1/serial-ports' };
      case 'radio add-serial':
        return {
          action: 'mutate',
          needsRadio: false,
          command: () => ({ kind: 'radio.add_serial', command_id: commandId, path: argument }),
        };
      case 'radio add-tcp': {
        const port = natural(last, 'port', 65535);
        return {
          action: 'mutate',
          needsRadio: false,
          command: () => ({ kind: 'radio.add_tcp', command_id: commandId, host: argument, port }),
        };
      }
      case 'radio connect':
        return {
          action: 'mutate',
          needsRadio: false,
          command: () => ({ kind: 'radio.connect', command_id: commandId, device_id: argument }),
        };
      case 'radio disconnect':
        return {
          action: 'mutate',
          needsRadio: true,
          command: (radio_id) => ({ kind: 'radio.disconnect', command_id: commandId, radio_id }),
        };
      case 'chat send': {
        const text = required(values.text, '--text');
        const channel_scope = values.scope === 'default' ? undefined : values.scope;
        if (channel_scope !== undefined && !isChannelScope(channel_scope))
          throw new CliUsageError('choose default, unscoped, or a #region up to 31 utf-8 bytes');
        return {
          action: 'mutate',
          needsRadio: true,
          command: (radio_id) => ({
            kind: 'chat.send',
            command_id: commandId,
            radio_id,
            conversation_id: argument,
            text,
            ...(channel_scope ? { channel_scope } : {}),
          }),
        };
      }
      case 'chat retry': {
        const expected_attempt = natural(values.attempt, '--attempt', Number.MAX_SAFE_INTEGER);
        return {
          action: 'mutate',
          needsRadio: true,
          command: (radio_id) => ({
            kind: 'chat.retry',
            command_id: commandId,
            radio_id,
            message_id: argument,
            expected_attempt,
          }),
        };
      }
      default: {
        const message_id = required(values.through, '--through');
        return {
          action: 'mutate',
          needsRadio: true,
          command: (radio_id) => ({
            kind: 'chat.read',
            command_id: commandId,
            radio_id,
            conversation_id: argument,
            message_id,
          }),
        };
      }
    }
  };
  return {
    ...action(),
    profile,
    radio,
    format,
    commandId,
    explicitId: values['command-id'] !== undefined,
  };
}
