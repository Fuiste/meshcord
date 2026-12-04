import { createHash } from 'node:crypto';

import {
  accessModes,
  type CompanionPreferences,
  contactFilterBit,
  type PreferenceChange,
  privacyKinds,
  telemetryAccess,
} from '../../shared/stationPreferences';
import { MeshcoreCompanionError, type MeshcoreLink } from './meshcoreByteLink';

const reject = (message: string) => new MeshcoreCompanionError({ code: 'rejected', message });
const unsupported = () => reject('Companion did not report support for this setting');
const scopeKey = (name: string) => createHash('sha256').update(name).digest().subarray(0, 16);
const fingerprint = (key: Buffer) => createHash('sha256').update(key).digest('hex');

async function optionalInfo(link: MeshcoreLink, command: number, reply: number) {
  try {
    return await link.request(Buffer.from([command]), (code) => code === reply);
  } catch (error) {
    if (
      error instanceof MeshcoreCompanionError &&
      error.code === 'rejected' &&
      (error.radioError === undefined || error.radioError === 1)
    )
      return null;
    throw error;
  }
}
export async function readPreferences(
  link: MeshcoreLink,
  protocol: number,
  self: Buffer,
): Promise<CompanionPreferences> {
  const auto = protocol >= 8 ? await optionalInfo(link, 59, 25) : null;
  const scope = protocol >= 12 ? await optionalInfo(link, 64, 28) : null;
  if (auto && (auto.length < 2 || (auto.length >= 3 && auto[2] > 64)))
    throw reject('Invalid contact filter readback');
  if (scope && scope.length !== 1 && scope.length !== 48)
    throw reject('Invalid flood scope readback');
  try {
    return {
      manual_flags: self[47],
      telemetry_modes: protocol >= 5 ? self[46] : null,
      advert_location: protocol >= 5 && self[45] <= 1 ? Boolean(self[45]) : null,
      auto_add: auto ? { flags: auto[1], max_hops: auto.length >= 3 ? auto[2] : null } : null,
      default_scope: scope
        ? {
            name: scope.length === 1 ? '' : scope.toString('utf8', 1, 32).split('\0')[0],
            fingerprint: scope.length === 1 ? null : fingerprint(scope.subarray(32, 48)),
          }
        : null,
    };
  } finally {
    if (scope && scope.length > 32) scope.fill(0, 32);
  }
}
export function preferenceCommand(c: PreferenceChange, p: CompanionPreferences) {
  switch (c.type) {
    case 'privacy': {
      if (p.telemetry_modes === null) throw unsupported();
      const shift = privacyKinds.indexOf(c.category) * 2;
      return Buffer.from([
        38,
        p.manual_flags,
        (p.telemetry_modes & ~(3 << shift)) | (accessModes.indexOf(c.access) << shift),
      ]);
    }
    case 'advert_location':
      if (p.telemetry_modes === null || p.advert_location === null) throw unsupported();
      return Buffer.from([38, p.manual_flags, p.telemetry_modes, Number(c.enabled)]);
    case 'contact_mode':
      return Buffer.from([38, (p.manual_flags & ~1) | Number(c.mode === 'selected')]);
    case 'contact_filter': {
      if (!p.auto_add) throw unsupported();
      const bit = contactFilterBit(c.filter);
      return Buffer.from([58, c.enabled ? p.auto_add.flags | bit : p.auto_add.flags & ~bit]);
    }
    case 'contact_hops':
      if (p.auto_add?.max_hops == null) throw unsupported();
      return Buffer.from([58, p.auto_add.flags, c.hops]);
    case 'default_scope': {
      if (!p.default_scope) throw unsupported();
      if (!c.name) return Buffer.from([63]);
      if (Buffer.byteLength(c.name) > 30)
        throw new MeshcoreCompanionError({
          code: 'invalid',
          message: 'Scope names fit 30 UTF-8 bytes',
        });
      const frame = Buffer.alloc(48);
      frame[0] = 63;
      frame.write(c.name, 1, 30, 'utf8');
      scopeKey(c.name).copy(frame, 32);
      return frame;
    }
  }
}
export function preferenceMatches(c: PreferenceChange, p: CompanionPreferences) {
  switch (c.type) {
    case 'privacy':
      return telemetryAccess(p, c.category) === c.access;
    case 'advert_location':
      return p.advert_location === c.enabled;
    case 'contact_mode':
      return Boolean(p.manual_flags & 1) === (c.mode === 'selected');
    case 'contact_filter':
      return (
        p.auto_add !== null && Boolean(p.auto_add.flags & contactFilterBit(c.filter)) === c.enabled
      );
    case 'contact_hops':
      return p.auto_add?.max_hops === c.hops;
    case 'default_scope':
      return (
        p.default_scope?.name === c.name &&
        p.default_scope.fingerprint === (c.name ? fingerprint(scopeKey(c.name)) : null)
      );
  }
}
