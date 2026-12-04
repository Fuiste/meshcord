import type { IdentityCommand } from '../../shared/stationIdentity';
import { CliUsageError } from './cliPlan';

export const identityUsage = `  meshcord identity list                       list this profile's sealed radio identity backups
  meshcord identity inspect <device>           read a registered device's current full public key
  meshcord identity backup --radio <key>       save the selected companion's identity for this windows user
  meshcord identity restore <device> <backup-key> --radio <current-key>`;
export function planIdentity(
  verb: string,
  args: string[],
  options: Record<string, unknown>,
  id: string,
) {
  const validKey = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
  const validDevice = (v: unknown): v is string =>
    typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(v);
  const common = ['profile', 'json', 'help'];
  if (verb === 'backup' || verb === 'restore') common.push('radio', 'command-id');
  if (Object.keys(options).some((k) => !common.includes(k)))
    throw new CliUsageError('unexpected identity option');
  if (verb === 'list' && !args.length)
    return { action: 'query' as const, path: '/v1/identity-backups' };
  if (verb === 'inspect' && args.length === 1 && validDevice(args[0]))
    return { action: 'query' as const, path: '/v1/devices/' + args[0] + '/identity' };
  const radio = options.radio;
  if (!validKey(radio)) throw new CliUsageError('select the current full public key with --radio');
  let command: IdentityCommand;
  if (verb === 'backup' && !args.length)
    command = { kind: 'identity.backup', command_id: id, radio_id: radio };
  else if (verb === 'restore' && args.length === 2 && validDevice(args[0]) && validKey(args[1]))
    command = {
      kind: 'identity.restore',
      command_id: id,
      device_id: args[0],
      radio_id: radio,
      backup_radio_id: args[1],
    };
  else throw new CliUsageError('invalid identity command or destination');
  return { action: 'mutate' as const, needsRadio: false, command: () => command };
}
