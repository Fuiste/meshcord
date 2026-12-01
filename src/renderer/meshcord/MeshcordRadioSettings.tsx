import { lazy, useRef, useState } from 'react';

import { hexToBytesExact } from '@/shared/hexBytes';

import type { useMeshcorePanelActions } from '../hooks/useMeshcorePanelActions';
import { getAppSettingsRaw, mergeAppSettingsPartial } from '../lib/appSettingsStorage';
import { connectionDriver } from '../lib/drivers/ConnectionDriver';
import { currentMeshcordRadioScope, offlineMeshcordRadioScope } from '../lib/meshcordRadioScope';
import {
  readMeshcoreAutoOffloadWhenFull,
  writeMeshcoreAutoOffloadWhenFull,
} from '../lib/meshcore/meshcoreContactCapacityPush';
import {
  loadMeshcoreFloodScopePresets,
  saveMeshcoreFloodScopePresets,
} from '../lib/meshcoreFloodScopePresetsStorage';
import {
  discoverMeshcoreRegions,
  type MeshcoreRegionDiscoveryProgress,
  selectMeshcoreRegionDiscoveryCandidates,
  shouldPersistDiscoveredMeshcoreRegions,
} from '../lib/meshcoreRegionDiscovery';
import {
  loadDiscoveredMeshcoreRegions,
  saveDiscoveredMeshcoreRegions,
} from '../lib/meshcoreRegionDiscoveryStorage';
import { parseStoredJson } from '../lib/parseStoredJson';
import { MESHCORE_CAPABILITIES } from '../lib/radio/BaseRadioProvider';
import type { MeshcordSession } from './session';

const RadioPanel = lazy(() => import('../components/RadioPanel'));

interface Props {
  session: MeshcordSession;
  actions: ReturnType<typeof useMeshcorePanelActions>;
}

function useContactPreference(key: string) {
  const [value, setValue] = useState(() => localStorage.getItem(key) === 'true');
  function save(next: boolean) {
    localStorage.setItem(key, String(next));
    setValue(next);
  }
  return [value, save] as const;
}

export function MeshcordRadioSettings({ session, actions }: Props) {
  const { identity } = session;
  const scope = identity ? offlineMeshcordRadioScope(identity) : undefined;
  return (
    <CompanionRadioSettings
      key={scope ?? identity}
      session={session}
      actions={actions}
      scope={scope}
    />
  );
}

function CompanionRadioSettings({ session, actions, scope }: Props & { scope?: string }) {
  const { runtime, identity, nodes, operational } = session;
  const [autoOffload, setAutoOffload] = useState(readMeshcoreAutoOffloadWhenFull);
  const [showKeys, setShowKeys] = useContactPreference(
    'mesh-client:meshcoreContactsShowPublicKeys',
  );
  const [showRefresh, setShowRefresh] = useContactPreference(
    'mesh-client:meshcoreContactsShowRefreshControl',
  );
  const [presets, setPresets] = useState(loadMeshcoreFloodScopePresets);
  const [scopeTag, setScopeTag] = useState(() => {
    const stored = parseStoredJson<{ meshcoreFloodScopeHashtag?: unknown }>(
      getAppSettingsRaw(),
      'meshcord radio scope',
    );
    return typeof stored?.meshcoreFloodScopeHashtag === 'string'
      ? stored.meshcoreFloodScopeHashtag
      : '';
  });
  const [regions, setRegions] = useState(() => loadDiscoveredMeshcoreRegions(scope));
  const loading = useRef(false);
  const self = runtime.selfInfo;
  async function discover(
    signal: AbortSignal,
    onProgress: (progress: MeshcoreRegionDiscoveryProgress) => void,
  ) {
    const companion = identity && connectionDriver.getHandle(identity);
    const current = () =>
      !!identity &&
      !!scope &&
      !!companion &&
      connectionDriver.getHandle(identity) === companion &&
      currentMeshcordRadioScope(identity) === scope;
    if (!operational || !current() || loading.current) {
      return {
        entries: regions?.entries ?? [],
        readAt: regions?.readAt ?? Date.now(),
        truncatedSources: [],
        skipped: [],
        failed: [],
        cancelled: true,
      };
    }
    loading.current = true;
    try {
      const { candidates, skipped } = selectMeshcoreRegionDiscoveryCandidates(nodes.values(), {
        selfNodeId: runtime.state.myNodeNum || null,
        resolvePublicKey: (id) => hexToBytesExact(nodes.get(id)?.public_key_hex, 32) ?? null,
      });
      const run = await discoverMeshcoreRegions({
        candidates,
        query: runtime.queryAnonRegions,
        isCurrent: current,
        signal,
        onProgress,
      });
      if (scope && current() && !run.cancelled && shouldPersistDiscoveredMeshcoreRegions(run)) {
        const cache = {
          version: 1 as const,
          readAt: run.readAt,
          entries: [...run.entries],
          truncatedSources: [...run.truncatedSources],
        };
        saveDiscoveredMeshcoreRegions(scope, cache);
        setRegions(cache);
      }
      return { ...run, skipped };
    } finally {
      loading.current = false;
    }
  }
  return (
    <RadioPanel
      capabilities={MESHCORE_CAPABILITIES}
      identityId={identity}
      isConnected={operational}
      onSetConfig={actions.setConfig}
      onCommit={actions.commitConfig}
      channelConfigs={[]}
      onSetChannel={actions.setDeviceChannel}
      onClearChannel={actions.clearChannel}
      ourPosition={runtime.ourPosition}
      onSendPositionToDevice={actions.sendPositionToDevice}
      deviceOwner={runtime.deviceOwner}
      onSetOwner={actions.setOwner}
      meshcoreChannels={runtime.channels}
      onMeshcoreSetChannel={actions.meshcoreSetChannel}
      onMeshcoreDeleteChannel={actions.meshcoreDeleteChannel}
      onImportContactFromQr={actions.importContactFromQr}
      onApplyLoraParams={actions.setRadioParams}
      loraConfig={
        self
          ? {
              freq: self.radioFreq,
              bw: self.radioBw,
              sf: self.radioSf,
              cr: self.radioCr,
              txPower: self.txPower,
            }
          : undefined
      }
      meshcoreSelfInfo={self}
      meshcoreContactsForTelemetry={runtime.meshcoreContactsForTelemetry}
      onApplyMeshcoreTelemetryPrivacy={actions.applyMeshcoreTelemetryPrivacy}
      meshcoreCompanionCli={actions.companionCli}
      meshcoreAutoadd={runtime.meshcoreAutoadd}
      onApplyMeshcoreContactAutoAdd={actions.applyMeshcoreContactAutoAdd}
      onRefreshMeshcoreAutoaddFromDevice={actions.refreshMeshcoreAutoaddFromDevice}
      meshcoreContactsShowPublicKeys={showKeys}
      onMeshcoreContactsShowPublicKeysChange={setShowKeys}
      meshcoreContactsShowRefreshControl={showRefresh}
      onMeshcoreContactsShowRefreshControlChange={setShowRefresh}
      meshcoreAutoOffloadWhenFull={autoOffload}
      onMeshcoreAutoOffloadWhenFullChange={(value) => {
        writeMeshcoreAutoOffloadWhenFull(value);
        setAutoOffload(value);
      }}
      onClearAllMeshcoreContacts={actions.clearAllMeshcoreContacts}
      onSendAdvert={actions.sendAdvert}
      onSendZeroHopAdvert={actions.sendZeroHopAdvert}
      onApplyMeshcoreFloodScopeHashtag={actions.applyMeshcoreFloodScopeHashtag}
      meshcoreFloodScopeHashtag={scopeTag}
      onMeshcoreFloodScopeHashtagChange={(value) => {
        mergeAppSettingsPartial({ meshcoreFloodScopeHashtag: value }, 'meshcord radio scope');
        setScopeTag(value);
      }}
      meshcoreFloodScopePresets={presets}
      onMeshcoreFloodScopePresetsChange={(values) => {
        setPresets(saveMeshcoreFloodScopePresets(values));
      }}
      meshcoreDiscoveredRegions={regions?.entries}
      meshcoreDiscoveredRegionsReadAt={regions?.readAt}
      onDiscoverMeshcoreRegions={discover}
      onSyncClock={actions.syncClock}
      deviceReportedPathHashMode={runtime.state.pathHashMode}
      onApplyMeshcorePathHashMode={actions.applyMeshcorePathHashMode}
      onRefreshContacts={actions.refreshContacts}
      onOffloadContactsFromRadio={actions.offloadContactsFromRadio}
    />
  );
}
