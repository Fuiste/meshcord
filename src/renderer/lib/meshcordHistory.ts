import { hexToBytesExactOrThrow } from '@/shared/hexBytes';

import { isGroupChannelRecord, type MessageRecord } from '../stores/messageStore';
import { isMeshcordRadioScope } from './meshcordRadioScope';
import { unassociatedReadScope } from './meshcordReadMarks';
import { pubkeyToNodeId } from './meshcoreUtils';
import type { ChannelRemapContext } from './remapChannelMessagesToLiveSlots';

/** Existing MeshCore SQL rows identify their local receiver by the companion's numeric node id. */
export function meshcordHistoryOwner(scope: string): number | undefined {
  if (scope === unassociatedReadScope) return undefined;
  if (!isMeshcordRadioScope(scope)) return 0;
  return pubkeyToNodeId(hexToBytesExactOrThrow(scope.slice('meshcore:pk:'.length), 32));
}

/** Keep legacy rows. A shared keyed channel can show another radio's archive without counting it as incoming traffic. */
export function meshcordHistoryForRadio(
  rows: MessageRecord[],
  owner: number | undefined,
  remap?: ChannelRemapContext | null,
) {
  if (owner === undefined) return rows;
  const shared = new Set(remap?.radioNodeId === owner ? Object.values(remap.keyByIndex) : []);
  return rows.flatMap((row) => {
    if (!row.radioNodeId || row.radioNodeId >>> 0 === owner) return [row];
    if (row.channelKey && isGroupChannelRecord(row) && shared.has(row.channelKey))
      return [{ ...row, isHistory: true }];
    return [];
  });
}
