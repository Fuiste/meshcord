import { decodeMeshcoreGroupText } from '@/shared/meshcoreGroupText';
import { parseMeshCoreRfPacket } from '@/shared/meshcoreRfPacketParse';
import {
  isRadioReceptionTransport,
  type MessageReceptionStats,
} from '@/shared/meshcoreSignalReport';

import type { RxPacketEntry } from './meshcore/meshcoreHookTypes';
import { normalizeMeshcoreIncomingText } from './meshcoreChannelText';
import type { MeshcoreChatChannelSource } from './meshcoreConfiguredChatChannels';
import type { ChatMessage } from './types';

export { formatChatSignalReport, type MessageReceptionStats } from '@/shared/meshcoreSignalReport';

/** Reticulum's display transport can come from its peer route; require frame evidence. */
export function radioMessageReceptionTransport(
  message: Pick<
    ChatMessage,
    'receivedVia' | 'rxRadioTransport' | 'reticulum_message_hash' | 'reticulum_sender_hash'
  >,
): ChatMessage['receivedVia'] {
  if (message.rxRadioTransport) return message.rxRadioTransport;
  if (message.reticulum_message_hash || message.reticulum_sender_hash) return undefined;
  const via = message.receivedVia;
  return isRadioReceptionTransport(via) ? via : undefined;
}

export function hasRfMessageReception(
  message: Parameters<typeof radioMessageReceptionTransport>[0],
): boolean {
  return radioMessageReceptionTransport(message) != null;
}

export function messageReceptionStats(
  message: ChatMessage,
  captured?: MessageReceptionStats,
): MessageReceptionStats {
  const snr = captured?.snr;
  const rssi = captured?.rssi;
  return {
    snr: snr != null && Number.isFinite(snr) ? snr : message.rxSnr,
    rssi: rssi != null && Number.isFinite(rssi) ? rssi : message.rxRssi,
    hops: captured?.hops ?? message.rxHops,
    path: captured?.path,
  };
}

/** Match captured channel text exactly; timing proximity alone cannot identify an RF packet. */
export function meshcoreMessageReceptionStats(
  message: ChatMessage,
  packets: readonly RxPacketEntry[],
  channels: readonly MeshcoreChatChannelSource[],
): MessageReceptionStats | undefined {
  if (message.to != null || message.roomServerId != null) return undefined;
  const secret = channels.find((channel) => channel.index === message.channel)?.secret;
  if (!secret) return undefined;
  // The first matching reception is stable even when later rebroadcasts take different routes.
  for (const packet of packets) {
    if (packet.source !== 'rf' || !packet.parseOk || packet.payloadTypeString !== 'GRP_TXT')
      continue;
    const parsed = parseMeshCoreRfPacket(packet.raw);
    if (!parsed.ok || parsed.payloadTypeString !== 'GRP_TXT') continue;
    const decoded = decodeMeshcoreGroupText(secret, parsed.innerPayload);
    if (decoded?.timestampSec !== Math.floor(message.timestamp / 1000)) continue;
    const normalized = normalizeMeshcoreIncomingText(decoded.text);
    if (normalized.senderName !== message.sender_name || normalized.payload !== message.payload)
      continue;
    const path: string[] = [];
    for (let i = 0; i < parsed.pathBytes.length; i += parsed.pathHashSizeBytes) {
      path.push(
        parsed.pathBytes
          .slice(i, i + parsed.pathHashSizeBytes)
          .map((byte) => byte.toString(16).padStart(2, '0'))
          .join('')
          .toUpperCase(),
      );
    }
    return { snr: packet.snr, rssi: packet.rssi, hops: parsed.hopCount, path };
  }
  return undefined;
}
