/** The repeater's neighbors command returns short keys, age in seconds and signed quarter-dB. */
export function parseRepeaterNeighbors(reply: string) {
  const rows: { prefix: string; ageSeconds: number; snrDb: number }[] = [];
  if (reply.trim() === '-none-') return rows;
  for (const line of reply.trim().split(/\r?\n/)) {
    const match = /^([a-f\d]{8}):(\d{1,10}):(-?\d{1,3})$/i.exec(line.trim());
    if (!match) return undefined;
    const ageSeconds = Number(match[2]);
    const snr = Number(match[3]);
    if (ageSeconds > 0xffffffff || snr < -128 || snr > 127) return undefined;
    rows.push({ prefix: match[1].toLowerCase(), ageSeconds, snrDb: snr / 4 });
  }
  return rows;
}
