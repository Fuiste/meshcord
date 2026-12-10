import {
  computeMeshcoreOpenReactionHash,
  formatMeshcoreOpenReactionWire,
  meshcoreOpenEmojiToIndex,
  parseMeshcoreOpenReactionWire,
} from '../../shared/meshcoreOpenReactionWire';
import {
  buildMeshcoreOutboundTapbackWire,
  formatMeshcoreWireReplyPrefix,
} from '../../shared/meshcoreReplyWire';
import { formatChatSignalReport } from '../../shared/meshcoreSignalReport';
import type { StationDesktopHistory } from '../../shared/stationDesktop';

export type ChatRow = StationDesktopHistory['messages'][number];

export function isAnalyzerOnly(row: ChatRow) {
  return row.direction === 'inbound' && row.observation?.local_heard === false;
}

export function replyPrefix(row: Pick<ChatRow, 'timestamp'>, author: string) {
  return formatMeshcoreWireReplyPrefix(author, Math.floor(row.timestamp / 1000));
}

export function reactionHash(row: ChatRow, author: string, direct: boolean) {
  return computeMeshcoreOpenReactionHash(
    Math.floor(row.timestamp / 1000),
    direct ? null : author,
    row.text,
  );
}

export function reactionText(row: ChatRow, author: string, direct: boolean, glyph: string) {
  const index = meshcoreOpenEmojiToIndex(glyph);
  return index === null
    ? buildMeshcoreOutboundTapbackWire(author, glyph)
    : formatMeshcoreOpenReactionWire(reactionHash(row, author, direct), index);
}

export function signalText(row: ChatRow, author: string, budget: number) {
  if (row.direction !== 'inbound' || !row.reception || isAnalyzerOnly(row)) return null;
  const prefix = replyPrefix(row, author) + ' ';
  const report = formatChatSignalReport(
    { snr: row.reception.snr_db, hops: row.reception.hops },
    budget - new TextEncoder().encode(prefix).length,
    'rf',
  );
  return report ? prefix + report : null;
}

/** A 16-bit reaction hash is ambiguous when several messages in view share it. */
export function reactionParents(
  messages: readonly ChatRow[],
  authorOf: (row: ChatRow) => string,
  direct: boolean,
) {
  const parents = new Map<string, ChatRow | null>();
  for (const row of messages) {
    if (parseMeshcoreOpenReactionWire(row.text)) continue;
    const hash = reactionHash(row, authorOf(row), direct);
    parents.set(hash, parents.has(hash) ? null : row);
  }
  return parents;
}
