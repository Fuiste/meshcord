import type { MeshDevice } from '@meshtastic/core';

import { setConnection } from '../stores/connectionStore';
import { setActiveIdentity, updateIdentity } from '../stores/identityStore';
import { connectionDriver } from './drivers/ConnectionDriver';
import { packetRouter } from './drivers/PacketRouter';
import {
  type MeshtasticProtocolIngressAttach,
  meshtasticTransportParams,
  resolveOrCreateIdentity,
} from './meshcoreIdentityBridge';
import { meshtasticProtocol } from './protocols/MeshtasticProtocol';
import type { DiscoveryInfo } from './protocols/Protocol';
import type { ConnectionType } from './types';

export * from './meshcoreIdentityBridge';

/**
 * Registers a Meshtastic identity, wires protocol ingress into PacketRouter,
 * and exposes the SDK handle to ConnectionDriver action hooks.
 */
export function attachMeshtasticProtocolIngress(
  device: MeshDevice,
  type: ConnectionType,
  opts: { peripheralId?: string; portSignature?: string; host?: string },
  discovery?: DiscoveryInfo,
): MeshtasticProtocolIngressAttach {
  const params = meshtasticTransportParams(type, opts);
  const identityId = resolveOrCreateIdentity(meshtasticProtocol, params, discovery);
  if (discovery?.myNodeNum != null && discovery.myNodeNum > 0) {
    connectionDriver.remapMeshtasticNodeSignature(identityId, params, discovery.myNodeNum);
    if (discovery.publicKey) {
      updateIdentity(identityId, { publicKey: discovery.publicKey });
    }
  }
  setConnection(identityId, { status: 'connecting', connectionType: type });
  setActiveIdentity(identityId);

  const teardown = meshtasticProtocol.subscribe(device, (event) => {
    try {
      packetRouter.dispatch(event, identityId);
    } catch (err) {
      console.error(
        'mcL0875 [meshIdentityBridge] packetRouter.dispatch failed:',
        err instanceof Error ? err.message : String(err),
      );
    }
  });
  const detachDriver = connectionDriver.registerExternalTransport(
    identityId,
    meshtasticProtocol,
    device,
    type,
    params,
    teardown,
  );

  return { identityId, detach: detachDriver };
}
