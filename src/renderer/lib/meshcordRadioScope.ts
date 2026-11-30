import { getIdentity } from '../stores/identityStore';

const radioKey = /^meshcore:pk:[a-f0-9]{64}$/i;
export const isMeshcordRadioScope = (value: string) => radioKey.test(value);
const remembered = (slot: string) => 'meshcord:radio-for-offline-view:' + slot;

export function currentMeshcordRadioScope(slot: string) {
  const signature = getIdentity(slot)?.signature;
  return signature && isMeshcordRadioScope(signature) ? signature.toLowerCase() : undefined;
}

export function rememberMeshcordRadioScope(slot: string, signature: string | undefined) {
  if (!signature || !isMeshcordRadioScope(signature)) return;
  try {
    localStorage.setItem(remembered(slot), signature.toLowerCase());
  } catch {
    // catch-no-log-ok The verified live scope still works without an offline preference.
  }
}

/** A remembered key selects an offline cache. Radio writes require currentMeshcordRadioScope. */
export function offlineMeshcordRadioScope(slot: string): string | undefined {
  const live = currentMeshcordRadioScope(slot);
  if (live) return live;
  try {
    const cached =
      typeof localStorage === 'undefined' ? null : localStorage.getItem(remembered(slot));
    return cached && isMeshcordRadioScope(cached) ? cached.toLowerCase() : undefined;
  } catch {
    // catch-no-log-ok No cached identity is selected when storage cannot be read.
    return undefined;
  }
}
