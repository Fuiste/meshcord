import { DURABLE_RENDERER_STORAGE_KEYS } from '@/shared/rendererOrigin';

import { observeSavedChatReceivedAt } from './chatReceiveOrder';
import { createDurableRendererSetting } from './durableRendererSetting';
import { isMeshcordRadioScope } from './meshcordRadioScope';
import { parseStoredJson } from './parseStoredJson';

export const unassociatedReadScope = 'unassociated';
type Marks = Record<string, number>;
type Feed = 'chat' | 'rooms';
interface ReadState {
  legacyOwner?: string;
  radios?: Record<string, Partial<Record<Feed, Marks>>>;
}

const key = DURABLE_RENDERER_STORAGE_KEYS.meshcordReadMarks;
const store = createDurableRendererSetting(key, key);
const read = (): ReadState => parseStoredJson<ReadState>(store.read(), 'Meshcord read marks') ?? {};
const listeners = new Set<(scope: string, feed: Feed, marks: Marks) => void>();
export function subscribeMeshcordReadMarks(
  listener: (scope: string, feed: Feed, marks: Marks) => void,
) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function hydrateMeshcordReadMarks(settings: Partial<Record<string, string>>) {
  return store.hydrate(settings);
}

/** Snapshot only after historical sender-time marks are converted and before the radio connects. */
export async function migrateMeshcordReadMarks(legacy: Record<Feed, Marks>) {
  if (!store.isHydrated()) return;
  const state = read();
  if (state.legacyOwner) return;
  const radios = new Set<string>();
  for (let i = 0; i < localStorage.length; ++i) {
    const name = localStorage.key(i);
    if (!name?.startsWith('meshcord:radio-for-offline-view:')) continue;
    const scope = localStorage.getItem(name);
    if (scope && isMeshcordRadioScope(scope)) radios.add(scope.toLowerCase());
  }
  const [only] = radios;
  const legacyOwner = radios.size === 1 ? only : unassociatedReadScope;
  store.write(
    JSON.stringify({
      ...state,
      legacyOwner,
      radios: { ...state.radios, [legacyOwner]: { ...legacy, ...state.radios?.[legacyOwner] } },
    }),
  );
  await store.flush();
}

/** Resume the inbound receipt clock above every saved valid mark, even when its messages are unloaded. */
export function observeMeshcordReadMarks(nowMs: number) {
  if (!store.isHydrated()) return;
  for (const owner of Object.values(read().radios ?? {})) {
    for (const [view, mark] of Object.entries(owner.chat ?? {}))
      if (view.startsWith('ch:') || view.startsWith('dm:')) observeSavedChatReceivedAt(mark, nowMs);
    for (const mark of Object.values(owner.rooms ?? {})) observeSavedChatReceivedAt(mark, nowMs);
  }
}

/** An imported Cascadia profile does not authenticate a physical radio owner. */
export function mergeUnassociatedReadMarks(feed: Feed, incoming: Marks) {
  const scope = unassociatedReadScope;
  const existing = loadMeshcordReadMarks(scope, feed, () => ({}));
  const merged = { ...existing };
  for (const [id, stamp] of Object.entries(incoming))
    if (Number.isFinite(stamp) && stamp > (existing[id] ?? 0)) merged[id] = stamp;
  saveMeshcordReadMarks(scope, feed, merged, () => ({}));
}

export function loadMeshcordReadMarks(scope: string, feed: Feed, legacy: () => Marks): Marks {
  const state = read();
  return (
    state.radios?.[scope]?.[feed] ??
    (scope === (state.legacyOwner ?? unassociatedReadScope) ? legacy() : {})
  );
}

export function saveMeshcordReadMarks(
  scope: string,
  feed: Feed,
  marks: Marks,
  legacy: () => Marks,
) {
  const before = loadMeshcordReadMarks(scope, feed, legacy);
  if (
    Object.keys(before).length === Object.keys(marks).length &&
    Object.entries(marks).every(([id, ts]) => before[id] === ts)
  )
    return;
  const state = read();
  store.write(
    JSON.stringify({
      ...state,
      radios: {
        ...state.radios,
        [scope]: { ...state.radios?.[scope], [feed]: marks },
      },
    }),
  );
  for (const listener of listeners) listener(scope, feed, marks);
}
