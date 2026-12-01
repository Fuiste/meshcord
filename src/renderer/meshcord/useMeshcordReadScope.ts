import { isMeshcordRadioScope, offlineMeshcordRadioScope } from '../lib/meshcordRadioScope';
import { unassociatedReadScope } from '../lib/meshcordReadMarks';
import { OFFLINE_MESHCORE_IDENTITY_ID } from '../lib/offlineIdentitySlots';
import { useIdentityStore } from '../stores/identityStore';

export function useMeshcordReadScope(identity: string | null) {
  const signature = useIdentityStore((s) =>
    identity ? s.identities[identity]?.signature : undefined,
  );
  if (signature && isMeshcordRadioScope(signature)) return signature.toLowerCase();
  if (signature) return 'virtual:' + signature;
  if (identity) {
    const radio = offlineMeshcordRadioScope(identity);
    if (radio) return radio;
    if (identity !== OFFLINE_MESHCORE_IDENTITY_ID) return 'slot:' + identity;
  }
  return unassociatedReadScope;
}
