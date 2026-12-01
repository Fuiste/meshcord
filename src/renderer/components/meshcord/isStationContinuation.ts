import { chatReceivedAtMs } from '@/renderer/lib/chatReceiveOrder';
import { MESHCORE_UNKNOWN_SENDER_STUB_ID } from '@/renderer/lib/meshcoreUtils';
import type { ChatMessage } from '@/renderer/lib/types';
import { CHAT_COMPACT_CONTINUATION_TIME_GAP_MS } from '@/shared/timeConstants';

/** A grouped row still has its own packet, timestamp, route and delivery evidence. */
export function isStationContinuation(previous: ChatMessage, next: ChatMessage) {
  return (
    previous.sender_id !== 0 &&
    previous.sender_id !== MESHCORE_UNKNOWN_SENDER_STUB_ID &&
    previous.sender_id === next.sender_id &&
    previous.sender_name === next.sender_name &&
    previous.channel === next.channel &&
    previous.channelKey === next.channelKey &&
    previous.to === next.to &&
    previous.roomServerId === next.roomServerId &&
    Math.abs(chatReceivedAtMs(next) - chatReceivedAtMs(previous)) <
      CHAT_COMPACT_CONTINUATION_TIME_GAP_MS &&
    Math.abs(next.timestamp - previous.timestamp) < CHAT_COMPACT_CONTINUATION_TIME_GAP_MS
  );
}
