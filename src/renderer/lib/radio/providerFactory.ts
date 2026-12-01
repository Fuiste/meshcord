import { useMemo } from 'react';

import { getProtocolRegistration } from '../protocols/protocolRegistrations';
import type { MeshProtocol } from '../types';
import type { ProtocolCapabilities } from './BaseRadioProvider';
import {
  MESHCOM_CAPABILITIES,
  MESHCORE_CAPABILITIES,
  MESHTASTIC_CAPABILITIES,
  RETICULUM_CAPABILITIES,
} from './BaseRadioProvider';

export type { ProtocolCapabilities };

const builtInCapabilities: Readonly<Partial<Record<string, ProtocolCapabilities>>> = {
  meshcom: MESHCOM_CAPABILITIES,
  meshcore: MESHCORE_CAPABILITIES,
  meshtastic: MESHTASTIC_CAPABILITIES,
  reticulum: RETICULUM_CAPABILITIES,
};

/** Non-hook capability lookup for lib/hooks that cannot call `useRadioProvider`. */
export function getRadioCapabilities(protocol: MeshProtocol): ProtocolCapabilities {
  const capabilities =
    getProtocolRegistration(protocol)?.capabilities ?? builtInCapabilities[protocol];
  if (capabilities) return capabilities;
  if (process.env.NODE_ENV === 'development') {
    console.warn(
      `mcL1003 [getRadioCapabilities] Unknown protocol "${protocol}", falling back to Meshtastic capabilities`,
    );
  }
  return MESHTASTIC_CAPABILITIES;
}

/**
 * Returns the ProtocolCapabilities for the active protocol.
 * Memoized on protocol identity — stable across renders unless protocol changes.
 */
export function useRadioProvider(protocol: MeshProtocol): ProtocolCapabilities {
  return useMemo(() => getRadioCapabilities(protocol), [protocol]);
}
