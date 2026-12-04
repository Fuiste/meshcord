import {
  getMeshcoreCompanionSetting,
  MESHCORE_COMPANION_SETTINGS,
} from '../../../shared/meshcoreDeviceDescriptors';
import {
  type MeshcoreCompanionCliConnection,
  type MeshcoreCompanionCliResult,
  runMeshcoreCompanionCli,
  stripCliValueMarker,
} from './meshcoreCompanionCli';

export * from '../../../shared/meshcoreDeviceDescriptors';

export interface MeshcoreCompanionSettingsSnapshot {
  values: Record<string, string>;
  /** Keys the radio answered `Unknown command` for (e.g. no WiFi in this build). */
  unsupported: string[];
  /** False when the WiFi probe (`get wifi.enabled`) is unknown to the firmware. */
  wifiSupported: boolean;
}

export type MeshcoreCompanionCliRunner = (command: string) => Promise<MeshcoreCompanionCliResult>;

export function companionCliRunnerFor(
  conn: MeshcoreCompanionCliConnection,
): MeshcoreCompanionCliRunner {
  return (command) => runMeshcoreCompanionCli(conn, command);
}

/** Read every readable non-secret setting; WiFi keys are skipped when the probe is unsupported. */
export async function readAllMeshcoreCompanionSettings(
  run: MeshcoreCompanionCliRunner,
): Promise<MeshcoreCompanionSettingsSnapshot> {
  const values: Record<string, string> = {};
  const unsupported: string[] = [];
  let wifiSupported = true;
  for (const s of MESHCORE_COMPANION_SETTINGS) {
    if (!s.getCommand) continue;
    if (s.group === 'wifi' && !wifiSupported) {
      unsupported.push(s.key);
      continue;
    }
    const result = await run(s.getCommand);
    if (result.kind === 'unsupported') {
      unsupported.push(s.key);
      if (s.key === 'wifi.enabled') wifiSupported = false;
      continue;
    }
    values[s.key] = (s.parse ?? stripCliValueMarker)(result.reply);
  }
  return { values, unsupported, wifiSupported };
}

export interface MeshcoreCompanionApplyResult {
  ok: boolean;
  reply: string;
  rebootRequired: boolean;
}

const ERROR_REPLY = /^error\b/i;

/** Validate and write one setting; `ok` is false on validation, unsupported or firmware error. */
export async function applyMeshcoreCompanionSetting(
  run: MeshcoreCompanionCliRunner,
  key: string,
  value: string,
): Promise<MeshcoreCompanionApplyResult> {
  const s = getMeshcoreCompanionSetting(key);
  if (!s?.setCommand) throw new Error(`companion setting is not writable: ${key}`);
  const err = s.validate?.(value) ?? null;
  if (err) throw new Error(`invalid value for ${key}: ${err}`);
  const result = await run(s.setCommand(value));
  const reply = stripCliValueMarker(result.reply);
  const ok = result.kind === 'ok' && !ERROR_REPLY.test(reply);
  return {
    ok,
    reply,
    rebootRequired: ok && (s.rebootRequired || meshcoreCliReplyNeedsReboot(reply)),
  };
}

/** True when a firmware reply says the change only applies after a reboot. */
export function meshcoreCliReplyNeedsReboot(reply: string): boolean {
  return /reboot to apply|then reboot/i.test(reply);
}
