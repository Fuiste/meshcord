import { useEffect } from 'react';

import { POWER_RESUME_RECOVERY_DELAY_MS, usePowerRecovery } from '../hooks/usePowerRecovery';
import { ensureOfflineIdentity } from '../lib/offlineIdentitySlots';
import { meshcoreProtocol } from '../lib/protocols/MeshCoreProtocol';
import { type MeshcoreRuntime, useMeshcoreRuntime } from './useMeshcoreRuntime';

const companionResumeSchedule = [
  { protocol: 'meshcore', delayMs: POWER_RESUME_RECOVERY_DELAY_MS },
] as const;

export function ensureOfflineMeshcoreIdentity() {
  ensureOfflineIdentity('meshcore', meshcoreProtocol);
}

/** One live companion runtime owns the renderer's radio session and event subscriptions. */
export function useMeshcordRuntime(): MeshcoreRuntime {
  useEffect(ensureOfflineMeshcoreIdentity, []);
  const runtime = useMeshcoreRuntime();
  usePowerRecovery({
    callbacksByProtocol: { meshcore: runtime },
    resumeSchedule: companionResumeSchedule,
  });
  return runtime;
}
