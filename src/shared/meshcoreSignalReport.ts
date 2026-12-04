export interface MessageReceptionStats {
  snr?: number;
  rssi?: number;
  hops?: number;
  path?: string[];
}

export function isRadioReceptionTransport(via?: string): boolean {
  return via === 'both' || !!via?.split('+').some((atom) => atom === 'rf' || atom === 'ble');
}

const wireEncoder = new TextEncoder();

/** Fixed wire copy keeps signal reports readable by other clients, regardless of UI language. */
export function formatChatSignalReport(
  stats: MessageReceptionStats,
  byteBudget: number,
  receivedVia?: string,
): string | null {
  const parts: string[] = [];
  if (stats.snr != null && Number.isFinite(stats.snr)) parts.push(`SNR ${stats.snr.toFixed(1)} dB`);
  if (stats.rssi != null && Number.isFinite(stats.rssi))
    parts.push(`RSSI ${Math.round(stats.rssi)} dBm`);
  if (stats.hops != null && Number.isInteger(stats.hops) && stats.hops >= 0)
    parts.push(`${stats.hops} ${stats.hops === 1 ? 'hop' : 'hops'}`);
  if (parts.length === 0) {
    if (!isRadioReceptionTransport(receivedVia)) return null;
    parts.push(`received via ${receivedVia === 'both' ? 'RF' : receivedVia?.toUpperCase()}`);
  }
  const body = `ack: ${parts.join(', ')}`;
  if (wireEncoder.encode(body).length > byteBudget) return null;
  if (
    stats.path?.length &&
    stats.path.every((hash) => [2, 4, 6].includes(hash.length) && /^[0-9A-Fa-f]+$/.test(hash))
  ) {
    const withPath = `${body} via ${stats.path.join(', ')}`;
    if (wireEncoder.encode(withPath).length <= byteBudget) return withPath;
  }
  return body;
}
