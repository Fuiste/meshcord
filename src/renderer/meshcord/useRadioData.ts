import { useEffect, useMemo } from 'react';

import { useResolvedIdentityId } from '../hooks/useActiveMeshIdentity';
import { useProtocolDbRefresh } from '../hooks/useDbRefresh';
import { useLiveChannelKeysSync } from '../hooks/useLiveChannelKeysSync';
import { useMeshcoreChannelsDeviceSync } from '../hooks/useMeshcoreChannelsDeviceSync';
import { useProtocolChatMessages } from '../hooks/useProtocolChatMessages';
import { useRetainedChannelRemapContext } from '../hooks/useRetainedChannelRemapContext';
import { buildMeshcoreChannelKeyByIndex } from '../lib/channelIdentity';
import { meshcordHistoryOwner } from '../lib/meshcordHistory';
import { rememberMeshcordRadioScope } from '../lib/meshcordRadioScope';
import { hasMeshcoreColdStoreHydrated } from '../lib/meshcoreColdStoreHydration';
import { nodeRecordsToMeshNodeMap } from '../lib/storeRecordAdapters';
import { useMeshcordRuntime } from '../runtime/useMeshcordRuntime';
import { useIdentityStore } from '../stores/identityStore';
import { useNodeStore } from '../stores/nodeStore';
import { useMeshcordReadScope } from './useMeshcordReadScope';

export function useRadioData() {
  const runtime = useMeshcordRuntime();
  const identity = useResolvedIdentityId('meshcore');
  const owner = meshcordHistoryOwner(useMeshcordReadScope(identity));
  const record = useIdentityStore((s) => (identity ? s.identities[identity] : undefined));
  const records = useNodeStore((s) => (identity ? s.nodes[identity] : undefined));
  const nodes = useMemo(() => nodeRecordsToMeshNodeMap(Object.values(records ?? {})), [records]);
  const keys = useMemo(() => buildMeshcoreChannelKeyByIndex(runtime.channels), [runtime.channels]);
  const radioNodeId = runtime.state.myNodeNum;
  const remap = useRetainedChannelRemapContext(keys, radioNodeId > 0 ? radioNodeId : null);
  useLiveChannelKeysSync({
    protocol: 'meshcore',
    identityId: identity,
    radioNodeId,
    keyByIndex: keys,
  });
  useMeshcoreChannelsDeviceSync({ identityId: identity, channels: runtime.channels });
  const messages = useProtocolChatMessages('meshcore', identity, {
    remap,
    meshcordHistoryOwner: owner,
    meshcoreSelfNodeId: runtime.selfNodeId,
  });
  const { refreshAllFromDb } = useProtocolDbRefresh('meshcore', identity);
  useEffect(() => {
    if (identity) rememberMeshcordRadioScope(identity, record?.signature);
  }, [identity, record?.signature]);
  useEffect(() => {
    if (identity && !hasMeshcoreColdStoreHydrated(identity))
      void refreshAllFromDb().catch(console.error);
  }, [identity, refreshAllFromDb]);
  return {
    runtime,
    identity,
    nodes,
    messages,
    refreshAllFromDb,
    operational: runtime.state.status === 'configured' || runtime.state.status === 'stale',
  };
}
