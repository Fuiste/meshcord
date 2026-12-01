import { addIdentity, getIdentity, type IdentityRecord } from '../stores/identityStore';
import type { Protocol } from './protocols/Protocol';
import type { IdentityId, MeshProtocol } from './types';

/** Stable identity bucket for SQLite hydration before the first RF connect. */
export const OFFLINE_MESHTASTIC_IDENTITY_ID = 'offline-meshtastic' as IdentityId;
export const OFFLINE_MESHCORE_IDENTITY_ID = 'offline-meshcore' as IdentityId;
export const OFFLINE_RETICULUM_IDENTITY_ID = 'offline-reticulum' as IdentityId;
export const OFFLINE_MESHCOM_IDENTITY_ID = 'offline-meshcom' as IdentityId;

export const OFFLINE_IDENTITY_BY_PROTOCOL: Record<MeshProtocol, IdentityId> = {
  meshtastic: OFFLINE_MESHTASTIC_IDENTITY_ID,
  meshcore: OFFLINE_MESHCORE_IDENTITY_ID,
  reticulum: OFFLINE_RETICULUM_IDENTITY_ID,
  meshcom: OFFLINE_MESHCOM_IDENTITY_ID,
};

export function getOfflineIdentityIdForProtocol(protocol: MeshProtocol): IdentityId {
  return OFFLINE_IDENTITY_BY_PROTOCOL[protocol];
}

/** True when the identity has never had a live transport (still the pre-connect slot). */
export function isReusableOfflineIdentity(record: IdentityRecord): boolean {
  return record.transports.length === 0;
}

/** Reuse the offline slot on first connect so hydrated chat/nodes stay in one store slice. */
export function tryReuseOfflineProtocolIdentity(protocol: MeshProtocol): IdentityId | null {
  const id = getOfflineIdentityIdForProtocol(protocol);
  const rec = getIdentity(id);
  if (rec?.protocol.type === protocol && isReusableOfflineIdentity(rec)) {
    return id;
  }
  return null;
}

export function ensureOfflineIdentity(type: MeshProtocol, protocol: Protocol): void {
  const id = getOfflineIdentityIdForProtocol(type);
  if (getIdentity(id)) return;
  addIdentity({ id, protocol, signature: '', transports: [], createdAt: 0, lastSeenAt: 0 });
}
