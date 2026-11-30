export const isMeshcordOperatorPreference = (key: string) =>
  key === 'mesh-client:chatMacros' ||
  key === 'mesh-client:themeColors' ||
  key === 'mesh-client:themeSurface';

/** Only passive MeshCore preferences are eligible for a side-by-side profile import. */
export function isMeshcordProfileStorageKey(key: string): boolean {
  return (
    isMeshcordOperatorPreference(key) ||
    key === 'mesh-client:drafts:meshcore' ||
    key === 'mesh-client:lastRead:meshcore' ||
    key === 'mesh-client:roomsLastRead:meshcore' ||
    key.startsWith('mesh-client:board-hosts:v1:') ||
    key.startsWith('mesh-client:board-cache:v2:') ||
    key.startsWith('mesh-client:cascadia-board:v1:')
  );
}

export interface MeshcordProfileResult {
  cancelled: boolean;
  messages: number;
  contacts: number;
  boardEntries: (readonly [string, string])[];
}
