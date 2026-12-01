import { ensureOfflineIdentity } from './offlineIdentitySlots';
import { meshcoreProtocol } from './protocols/MeshCoreProtocol';
import { meshtasticProtocol } from './protocols/MeshtasticProtocol';
import type { Protocol } from './protocols/Protocol';
import { reticulumProtocol } from './protocols/ReticulumProtocol';
import { MESHCOM_CAPABILITIES } from './radio/BaseRadioProvider';
import { type MeshProtocol, REGISTERED_MESH_PROTOCOLS } from './types';

export * from './offlineIdentitySlots';

/**
 * Offline MeshCom stand-in — type + capabilities only. ConnectionDriver replaces this
 * with the real protocol after {@link ensureMeshcomProtocolLoaded} (keeps codecs out of App).
 */
const meshcomOfflineProtocolStub = {
  type: 'meshcom',
  capabilities: MESHCOM_CAPABILITIES,
} as Protocol;

/** Resolved at call time: protocol modules import this file transitively (circular import). */
function offlineProtocolAdapter(protocol: MeshProtocol): Protocol {
  const adapters: Record<MeshProtocol, Protocol> = {
    meshtastic: meshtasticProtocol,
    meshcore: meshcoreProtocol,
    reticulum: reticulumProtocol,
    meshcom: meshcomOfflineProtocolStub,
  };
  return adapters[protocol];
}

export function ensureOfflineProtocolIdentities(): void {
  for (const protocol of REGISTERED_MESH_PROTOCOLS) {
    ensureOfflineIdentity(protocol, offlineProtocolAdapter(protocol));
  }
}
