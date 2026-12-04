import { serialPortMatchesPersistedIdentity } from './serialPortRecovery';
import type { MeshProtocol } from './types';

export interface SerialDisconnectTarget {
  isSerialConnected: () => boolean;
  onDisconnected: () => void;
  /** Live Web Serial port for this protocol's RF session, when known. */
  getOpenSerialPort?: () => SerialPort | null;
  /**
   * Tear down this protocol's serial RF hold (latch explicit disconnect + driver disconnect)
   * so another protocol can open the same USB device.
   */
  releaseHold?: () => Promise<void>;
}

const serialDisconnectTargets = new Map<MeshProtocol, SerialDisconnectTarget | null>();

/** Debounce repeated service events for the same port without masking a second radio's unplug. */
const lastDisconnectByPort = new WeakMap<SerialPort, number>();
const SERIAL_DISCONNECT_DEBOUNCE_MS = 500;

export function registerSerialDisconnectTarget(
  protocol: MeshProtocol,
  target: SerialDisconnectTarget | null,
): void {
  serialDisconnectTargets.set(protocol, target);
}

export function registerMeshtasticSerialDisconnectTarget(
  target: SerialDisconnectTarget | null,
): void {
  registerSerialDisconnectTarget('meshtastic', target);
}

export function registerMeshcoreSerialDisconnectTarget(
  target: SerialDisconnectTarget | null,
): void {
  registerSerialDisconnectTarget('meshcore', target);
}

export function registerMeshcomSerialDisconnectTarget(target: SerialDisconnectTarget | null): void {
  registerSerialDisconnectTarget('meshcom', target);
}

/** Snapshot of registered serial disconnect targets (for same-port claim / yield). */
export function getRegisteredSerialDisconnectTargets(): ReadonlyMap<
  MeshProtocol,
  SerialDisconnectTarget | null
> {
  return serialDisconnectTargets;
}

export function routeSerialServiceDisconnect(port: SerialPort): void {
  const now = Date.now();
  const previous = lastDisconnectByPort.get(port);
  if (previous !== undefined && now - previous < SERIAL_DISCONNECT_DEBOUNCE_MS) return;

  const active = [...serialDisconnectTargets.values()]
    .filter((target): target is SerialDisconnectTarget => target?.isSerialConnected() === true)
    .map((target) => ({ target, open: target.getOpenSerialPort?.() }));
  let owner = active.find(({ open }) => open === port);
  // A saved identity can identify a lone session whose driver hides its port.
  // Shared VID/PID, multiple sessions, or a known different live port cannot.
  if (
    !owner &&
    active.length === 1 &&
    !active[0].open &&
    serialPortMatchesPersistedIdentity(port)
  ) {
    owner = active[0];
  }
  if (owner) {
    lastDisconnectByPort.set(port, now);
    owner.target.onDisconnected();
  }
}
