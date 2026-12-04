import { type MeshcoreTcpTarget, validateMeshcoreTcpTarget } from './meshcoreLink';
import {
  connectMeshcoreTransport,
  type MeshcoreHandlers,
  scopedMeshcoreSession,
} from './meshcoreSession';
import { meshcoreSocketTransport } from './meshcoreTransport';

export type { MeshcoreStationChannel, MeshcoreStationMessage } from './meshcoreFrames';
export {
  MeshcoreTcpError,
  type MeshcoreTcpTarget,
  validateMeshcoreTcpTarget,
} from './meshcoreLink';
export { meshcoreRxGroupDigest } from './meshcoreRepeat';
export type {
  MeshcoreStationRxLog,
  MeshcoreHandlers as MeshcoreTcpHandlers,
  MeshcoreSession as MeshcoreTcpSession,
} from './meshcoreSession';

export async function connectMeshcoreTcp(
  target: MeshcoreTcpTarget,
  handlers: MeshcoreHandlers,
  signal?: AbortSignal,
) {
  validateMeshcoreTcpTarget(target);
  return connectMeshcoreTransport(
    meshcoreSocketTransport(target.host, target.port),
    handlers,
    signal,
  );
}

export function openMeshcoreTcp(target: MeshcoreTcpTarget, handlers: MeshcoreHandlers) {
  return scopedMeshcoreSession((signal) => connectMeshcoreTcp(target, handlers, signal));
}
