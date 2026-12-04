import type { FloodJournalApi } from './meshcordFlood';
import type { MeshcordProfileResult } from './meshcordProfile';

export interface MeshcordDesktop {
  readonly openStation: () => Promise<void>;
  readonly profile: { readonly importCascadia: () => Promise<MeshcordProfileResult> };
  readonly flood: FloodJournalApi;
}
