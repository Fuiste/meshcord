import { createHash, randomBytes } from 'node:crypto';

import {
  getMeshcoreCompanionSetting,
  stripCliValueMarker,
} from '../../shared/meshcoreDeviceDescriptors';
import type { DeviceValue } from '../../shared/stationDeviceSetting';
import { MeshcoreCompanionError, type MeshcoreLink } from './meshcoreByteLink';
import { firmwareText } from './meshcoreLocalCli';

function reject(message: string, code: 'rejected' | 'unknown' | 'invalid' = 'rejected') {
  return new MeshcoreCompanionError({ code, message });
}
export function firmwareSettings(link: MeshcoreLink, radioId: string) {
  const epoch = randomBytes(24).toString('hex');
  const revisions = new Map<string, number>();
  const bump = (key: string) => revisions.set(key, (revisions.get(key) ?? 0) + 1);
  async function read(key: string, protocol: number): Promise<DeviceValue> {
    const spec = getMeshcoreCompanionSetting(key);
    if (!spec) throw reject('Unknown firmware setting', 'invalid');
    const secret = spec.kind === 'secret';
    let supported = protocol >= 14,
      value: string | null = null;
    const command = spec.getCommand ?? (key === 'wifi.pwd' ? 'get wifi.enabled' : undefined);
    if (supported && command) {
      const reply = await firmwareText(link, command);
      supported = !/^(?:unknown command|error\b)/i.test(stripCliValueMarker(reply));
      if (supported && !secret) {
        const raw = stripCliValueMarker(reply);
        if (spec.kind === 'toggle' && !/^(?:on|off|0|1)$/i.test(raw))
          throw reject('Unexpected firmware toggle readback');
        value = (spec.parse ?? stripCliValueMarker)(reply);
        if (spec.kind === 'number' && (!value || !Number.isFinite(Number(value))))
          throw reject('Unexpected firmware number readback');
      }
    }
    const revision = createHash('sha256')
      .update(JSON.stringify([epoch, radioId, key, supported, value, revisions.get(key) ?? 0]))
      .digest('hex');
    return {
      radio_id: radioId,
      key,
      value,
      revision,
      supported,
      writable: supported && !!spec.setCommand,
      secret,
      reboot_required: spec.rebootRequired,
    };
  }
  async function write(key: string, value: string, expect: string, protocol: number) {
    const current = await read(key, protocol);
    if (current.revision !== expect)
      throw reject('Firmware setting changed; read its current revision');
    const spec = getMeshcoreCompanionSetting(key);
    if (!current.writable || !spec?.setCommand)
      throw reject('This firmware setting is unavailable or read-only');
    if (
      (spec.kind === 'toggle' && value !== 'on' && value !== 'off') ||
      spec.validate?.(value) ||
      /[\r\n\0]/.test(value)
    )
      throw reject('Invalid value for the selected firmware setting', 'invalid');
    const reply = stripCliValueMarker(await firmwareText(link, spec.setCommand(value), true));
    if (!reply || /^(?:unknown command|error\b|invalid\b|unsupported\b)/i.test(reply))
      throw reject('Firmware rejected the selected setting');
    const reboot_required = spec.rebootRequired || /reboot to apply|then reboot/i.test(reply);
    bump(key);
    if (key === 'wifi.pwd') bump('wifi.ssid');
    try {
      const verified = await read(key, protocol);
      if (!current.secret) {
        const expected =
          spec.kind === 'number'
            ? Number(value)
            : key === 'retry.preset'
              ? value.trim().toLowerCase()
              : value;
        const actual = spec.kind === 'number' ? Number(verified.value) : verified.value;
        if (!verified.supported || verified.value === null || actual !== expected)
          throw reject('Firmware setting readback did not match');
      }
      return {
        state: current.secret ? 'accepted' : 'verified',
        reboot_required,
        setting: verified,
      };
    } catch {
      // catch-no-log-ok The reply may contain an echoed credential; expose only handoff certainty.
      link.close();
      throw reject(
        'Firmware accepted the setting but verification did not finish; reconnect to inspect',
        'unknown',
      );
    }
  }
  async function clearWifi(expected: string, protocol: number) {
    const before = await read('wifi.ssid', protocol);
    if (!before.supported) throw reject('This companion does not expose wi-fi configuration');
    if (before.revision !== expected) throw reject('Wi-fi configuration changed; inspect it again');
    const reply = stripCliValueMarker(await firmwareText(link, 'set wifi.clear', true));
    if (/^(?:unknown command|error\b|invalid\b|unsupported\b)/i.test(reply))
      throw reject('Firmware rejected clearing the stored wi-fi configuration');
    if (reply !== 'wifi config cleared (reboot to apply)') {
      link.close();
      throw reject('Firmware did not confirm clearing wi-fi configuration', 'unknown');
    }
    bump('wifi.ssid');
    bump('wifi.pwd');
    return { radio_id: radioId, state: 'accepted' as const, reboot_required: true as const };
  }
  async function revealWifi(protocol: number) {
    if (protocol < 14) throw reject('This firmware does not support local wi-fi controls');
    const reply = await firmwareText(link, 'get wifi.pwd');
    // The protocol uses a literal marker and a space, including for an empty stored value.
    if (
      !reply.startsWith('> ') ||
      /^(?:> )?(?:unknown command|unsupported command|error)(?:$|:)/i.test(reply)
    )
      throw reject('This firmware does not support a saved wi-fi credential read');
    const value = reply.slice(2);
    if (Buffer.byteLength(value) > 63 || /[\r\n\0]/.test(value))
      throw reject('Unexpected wi-fi credential reply');
    return { value };
  }
  return { read, write, clearWifi, revealWifi };
}
