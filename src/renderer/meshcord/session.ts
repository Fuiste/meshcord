import type { TabSlotId } from '../lib/tabSlotIds';
import type { ChatMessage, IdentityId, MeshNode } from '../lib/types';
import type { MeshcoreRuntime } from '../runtime/runtimeTypes';

export interface MeshcordSession {
  readonly runtime: MeshcoreRuntime;
  readonly identity: IdentityId | null;
  readonly nodes: Map<number, MeshNode>;
  readonly messages: ChatMessage[];
  readonly operational: boolean;
  readonly navigate: (slot: TabSlotId) => void;
  readonly openDm: (peer: number) => void;
  readonly openNode: (peer: number) => void;
  readonly openChannel: (index: number) => void;
  readonly openRoom: (peer: number) => void;
}
