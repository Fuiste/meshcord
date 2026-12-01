import { Option, Schema } from 'effect';

export const meshcordLegacyReadKeys = [
  ['mesh-client:lastRead:meshcore', 'chatLastRead:meshcore', 'chat'],
  ['mesh-client:roomsLastRead:meshcore', 'roomsLastRead:meshcore', 'rooms'],
] as const;

const decodeReadMap = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

/** A read watermark is monotonic for each conversation within the same legacy profile. */
export function mergeMeshcordReadMarks(
  existing: string | null,
  ...sources: readonly unknown[]
): string | null {
  const local = existing === null ? Option.some({}) : decodeReadMap(existing);
  if (Option.isNone(local)) return existing;
  const merged = new Map<string, unknown>(Object.entries(local.value));
  let advanced = false;
  for (const source of sources) {
    const incoming = decodeReadMap(source);
    if (Option.isNone(incoming)) continue;
    for (const [key, mark] of Object.entries(incoming.value)) {
      if (typeof mark !== 'number' || !Number.isFinite(mark) || mark <= 0) continue;
      const previous = merged.get(key);
      if (typeof previous === 'number' && previous >= mark) continue;
      merged.set(key, mark);
      advanced = true;
    }
  }
  return advanced ? JSON.stringify(Object.fromEntries(merged)) : existing;
}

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
