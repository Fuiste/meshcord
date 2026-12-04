import { type ContactPermission, permissionMask } from '../../shared/stationRadioAccess';
import { MeshcoreCompanionError, type MeshcoreLink } from './meshcoreByteLink';

export async function setContactPermission(link: MeshcoreLink, change: ContactPermission) {
  const key = Buffer.from(change.peer_key, 'hex');
  const query = Buffer.concat([Buffer.from([30]), key]);
  const current = async () => {
    const row = await link.request(query, (code) => code === 3);
    if (row.length < 136 || !row.subarray(1, 33).equals(key))
      throw new MeshcoreCompanionError({
        code: 'rejected',
        message: 'contact lookup did not return the selected full public key',
      });
    return row;
  };
  const row = await current();
  if (row[34] !== change.expected_flags)
    throw new MeshcoreCompanionError({
      code: 'rejected',
      message: 'contact permissions changed; refresh the contact',
    });
  const mask = permissionMask[change.permission];
  const next = change.allowed ? row[34] | mask : row[34] & ~mask;
  if (next === row[34]) return next;
  // CMD_ADD_UPDATE_CONTACT mirrors the published contact record. Omit lastmod
  // so firmware assigns the new modification time. Preserve its native path and coordinates.
  const write = Buffer.from(row.subarray(0, row.length >= 144 ? 144 : 136));
  write[0] = 9;
  write[34] = next;
  await link.request(write, (code) => code === 0, true);
  try {
    const observed = await current();
    if (observed[34] !== next) throw new Error('contact readback mismatch');
    return next;
  } catch {
    // catch-no-log-ok The radio accepted the write. The station exposes handoff uncertainty.
    link.close();
    throw new MeshcoreCompanionError({
      code: 'unknown',
      message: 'companion accepted the permission write but readback did not confirm it',
    });
  }
}
