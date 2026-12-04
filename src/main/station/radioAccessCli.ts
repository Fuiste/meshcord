import { permissionMask, type RadioAccessCommand } from '../../shared/stationRadioAccess';
import { CliUsageError } from './cliPlan';

export const radioAccessUsage = `  meshcord contacts permission <key> <telemetry|location|environment|remote_cli> <allow|deny> --radio <key> --expect <flags>
  meshcord settings clear-wifi --radio <key> --expect <wifi.ssid revision>`;
export function planRadioAccess(parts: string[], values: Record<string, unknown>, id: string) {
  const radio = values.radio,
    expect = values.expect;
  if (
    typeof radio !== 'string' ||
    !/^[a-f0-9]{64}$/.test(radio) ||
    typeof expect !== 'string' ||
    Object.keys(values).some(
      (k) => !['expect', 'radio', 'profile', 'command-id', 'json'].includes(k),
    )
  )
    throw new CliUsageError(
      'select the explicit radio and provide --expect with the current revision or contact flags',
    );
  let cmd: RadioAccessCommand;
  if (parts[0] === 'settings') {
    if (parts.length !== 2 || !/^[a-f0-9]{64}$/.test(expect))
      throw new CliUsageError('use the current wifi.ssid revision');
    cmd = { kind: 'device.wifi_clear', command_id: id, radio_id: radio, expected_revision: expect };
  } else {
    const [, , peer, permission, decision] = parts;
    if (
      parts.length !== 5 ||
      !peer ||
      !/^[a-f0-9]{64}$/.test(peer) ||
      !permission ||
      !Object.hasOwn(permissionMask, permission) ||
      !/^\d{1,3}$/.test(expect) ||
      Number(expect) > 255 ||
      !['allow', 'deny'].includes(decision)
    )
      throw new CliUsageError(
        'choose a full contact key, named permission, allow or deny, and current flags (0–255)',
      );
    cmd = {
      kind: 'contact.permission',
      command_id: id,
      radio_id: radio,
      peer_key: peer,
      permission: permission as keyof typeof permissionMask,
      allowed: decision === 'allow',
      expected_flags: Number(expect),
    };
  }
  return { action: 'mutate' as const, needsRadio: false, command: () => cmd };
}
