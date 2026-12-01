import { useMemo } from 'react';

import { resolveMeshcoreOwnNodeIdSet } from '../lib/meshcoreOwnNodeIds';
import { useIdentityStore } from '../stores/identityStore';
import type { MeshcordSession } from './session';

export type MeshcordRadioContext = Pick<MeshcordSession, 'identity'> & {
  runtime: Pick<MeshcordSession['runtime'], 'selfNodeId'> & {
    state: Pick<MeshcordSession['runtime']['state'], 'myNodeNum'>;
  };
};

/** Identify the active radio even when its companion is currently disconnected. */
export function useMeshcordSelf({ runtime, identity }: MeshcordRadioContext) {
  const stored = useIdentityStore((state) =>
    identity ? state.identities[identity]?.selfNodeNum : undefined,
  );
  const {
    selfNodeId,
    state: { myNodeNum },
  } = runtime;
  return useMemo(() => {
    const radio = selfNodeId || stored || myNodeNum || 0;
    const ids = resolveMeshcoreOwnNodeIdSet({
      runtimeSelfNodeId: selfNodeId,
      identitySelfNodeNum: stored,
      connectionMyNodeNum: myNodeNum,
      persistedSelfNodeId: radio,
    });
    return { radio, ids };
  }, [selfNodeId, stored, myNodeNum]);
}
