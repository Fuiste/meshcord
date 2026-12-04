import {
  computeMeshcoreOpenReactionHash,
  formatMeshcoreOpenReactionWire,
  meshcoreOpenEmojiToIndex,
  type MeshcoreOpenReactionWire,
} from '../../shared/meshcoreOpenReactionWire';
import { normalizeReactionEmoji } from './reactions';
import { truncateReplyPreviewText } from './replyPreview';
import type { ChatMessage } from './types';

export * from '../../shared/meshcoreOpenReactionWire';

export function buildMeshcoreOpenReactionWire(
  targetMessage: ChatMessage,
  glyph: string,
  opts: { isDm: boolean },
): string | null {
  const emojiIndex = meshcoreOpenEmojiToIndex(glyph);
  if (emojiIndex == null) return null;
  const timestampSecs = Math.floor(targetMessage.timestamp / 1000);
  const senderName = opts.isDm ? null : targetMessage.sender_name;
  const hash = computeMeshcoreOpenReactionHash(timestampSecs, senderName, targetMessage.payload);
  return formatMeshcoreOpenReactionWire(hash, emojiIndex);
}

export interface MeshcoreOpenReactionParentLookup {
  channel: number;
  beforeTimestamp: number;
  isDm: boolean;
}

/** Resolve parent message for inbound `r:HASH:INDEX` (newest match in thread). */
export function findMeshcoreOpenReactionParent(
  messages: readonly ChatMessage[],
  targetHash: string,
  opts: MeshcoreOpenReactionParentLookup,
): ChatMessage | undefined {
  const wantHash = targetHash.toLowerCase();
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.timestamp >= opts.beforeTimestamp) continue;
    if (opts.isDm) {
      if (m.channel !== -1) continue;
    } else if (m.channel !== opts.channel || m.to != null) {
      continue;
    }
    if (m.emoji != null && m.replyId != null) continue;
    const tsSec = Math.floor(m.timestamp / 1000);
    const senderName = opts.isDm ? null : m.sender_name;
    const hash = computeMeshcoreOpenReactionHash(tsSec, senderName, m.payload);
    if (hash.toLowerCase() === wantHash) return m;
  }
  return undefined;
}

export function buildMeshcoreOpenReactionIncomingMessage(
  messages: readonly ChatMessage[],
  base: Pick<
    ChatMessage,
    'sender_id' | 'sender_name' | 'channel' | 'timestamp' | 'status' | 'receivedVia' | 'to'
  > & { meshcoreDedupeKey: string },
  wire: MeshcoreOpenReactionWire,
  lookup: MeshcoreOpenReactionParentLookup,
): ChatMessage {
  const emojiScalar = normalizeReactionEmoji(undefined, wire.emoji);
  const parent = findMeshcoreOpenReactionParent(messages, wire.targetHash, lookup);
  const previewFields = parent
    ? {
        replyPreviewText: truncateReplyPreviewText(parent.payload),
        replyPreviewSender: parent.sender_name,
      }
    : undefined;
  const replyId = parent ? (parent.packetId ?? parent.timestamp) : undefined;
  return {
    ...base,
    payload: wire.emoji,
    ...(emojiScalar != null ? { emoji: emojiScalar } : {}),
    ...(replyId != null ? { replyId } : {}),
    ...previewFields,
  };
}
