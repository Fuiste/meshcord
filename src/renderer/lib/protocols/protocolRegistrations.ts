import type { ProtocolCapabilities } from '../radio/BaseRadioProvider';
import { isMeshProtocol, type MeshProtocol } from '../types';
import type { Protocol } from './Protocol';

export interface ProtocolRegistration {
  type: MeshProtocol;
  protocol: Protocol;
  capabilities: ProtocolCapabilities;
}

const registrations = new Map<string, ProtocolRegistration>();

export function registerProtocol(entry: ProtocolRegistration): void {
  registrations.set(entry.type, entry);
}

export function getProtocolRegistration(type: string): ProtocolRegistration | null {
  if (!isMeshProtocol(type)) return null;
  return registrations.get(type) ?? null;
}

export function listRegisteredProtocols(): ProtocolRegistration[] {
  return [...registrations.values()];
}

export function getProtocolForType(type: string): Protocol | null {
  return getProtocolRegistration(type)?.protocol ?? null;
}

/** Register an additional protocol at runtime (tests / future stacks). */
export function registerRuntimeProtocol(entry: ProtocolRegistration): void {
  if (!isMeshProtocol(entry.type)) {
    throw new Error(`registerRuntimeProtocol: unsupported type ${entry.type}`);
  }
  registerProtocol(entry);
}
