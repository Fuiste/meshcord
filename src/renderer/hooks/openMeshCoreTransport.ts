import type { Connection } from '@liamcottle/meshcore.js';

import { meshcoreTransportParams } from '../lib/meshcoreIdentityBridge';
import type { IdentityId } from '../lib/types';
import { openCompanion, runCompanion } from '../runtime/meshcordCompanion';

export interface OpenMeshCoreTransportResult {
  conn: Connection;
  driverIdentityId: IdentityId;
}

/**
 * Opens a MeshCore transport via `ConnectionDriver.connect` (protocol subscribe → PacketRouter).
 * Post-connect handshake (`initConn`) and hook-only listeners remain in `useMeshcoreRuntime`.
 */
export async function openMeshCoreTransport(
  type: 'ble' | 'serial' | 'tcp',
  opts: {
    blePeripheralId?: string;
    host?: string;
    portSignature?: string | null;
    /** OpenHop user-TX reopen: skip ConnectionDriver discoverSelf so user RPC is first. */
    skipDiscoverSelf?: boolean;
  },
): Promise<OpenMeshCoreTransportResult> {
  const params = meshcoreTransportParams(type, {
    peripheralId: opts.blePeripheralId,
    host: opts.host,
    portSignature: opts.portSignature ?? undefined,
  });
  return runCompanion(openCompanion(params, opts.skipDiscoverSelf === true));
}
