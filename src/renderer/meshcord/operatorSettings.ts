import { useAtomValue } from '@effect/atom-react';
import { Atom } from 'effect/reactivity';

import { APP_SETTINGS_STORAGE_KEY, getAppSettingsRaw } from '../lib/appSettingsStorage';
import { DEFAULT_APP_SETTINGS_SHARED } from '../lib/defaultAppSettings';
import { resolveMeshcoreFloodScopePresets } from '../lib/meshcoreFloodScopePresetsStorage';
import { parseStoredJson } from '../lib/parseStoredJson';

const settings = Atom.make((get) => {
  const read = () =>
    parseStoredJson<Record<string, unknown>>(getAppSettingsRaw(), 'meshcord operator settings') ??
    {};
  const refresh = () => {
    get.setSelf(read());
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === APP_SETTINGS_STORAGE_KEY || event.key === null) refresh();
  };
  window.addEventListener('mesh-client:appSettings', refresh);
  window.addEventListener('storage', onStorage);
  get.addFinalizer(() => {
    window.removeEventListener('mesh-client:appSettings', refresh);
    window.removeEventListener('storage', onStorage);
  });
  return read();
});

export function useMeshcordOperatorSettings() {
  const values = useAtomValue(settings);
  return {
    meshcoreFloodScopePresets: resolveMeshcoreFloodScopePresets(values),
    meshcoreFloodScopeHashtag:
      typeof values.meshcoreFloodScopeHashtag === 'string'
        ? values.meshcoreFloodScopeHashtag
        : DEFAULT_APP_SETTINGS_SHARED.meshcoreFloodScopeHashtag,
    locationFilter: {
      enabled: values.distanceFilterEnabled === true,
      maxDistance: Number(values.distanceFilterMax) || 500,
      unit: values.distanceUnit === 'km' ? ('km' as const) : ('miles' as const),
      hideMqttOnly: values.filterMqttOnly === true,
    },
    compactMode: values.chatCompactMode === true,
    alwaysShowMessageActions: values.alwaysShowMessageActions === true,
    advertHours:
      typeof values.autoFloodAdvertIntervalHours === 'number'
        ? values.autoFloodAdvertIntervalHours
        : DEFAULT_APP_SETTINGS_SHARED.autoFloodAdvertIntervalHours,
    zeroHopAdvert: values.autoFloodAdvertType === 'zeroHop',
  };
}
