/** Parsed repeater stats (matches meshcore.js getStatus resolve shape). */
export interface MeshcoreRepeaterStats {
  batt_milli_volts: number;
  curr_tx_queue_len: number;
  noise_floor: number;
  last_rssi: number;
  n_packets_recv: number;
  n_packets_sent: number;
  total_air_time_secs: number;
  total_up_time_secs: number;
  n_sent_flood: number;
  n_sent_direct: number;
  n_recv_flood: number;
  n_recv_direct: number;
  err_events: number;
  last_snr: number;
  n_direct_dups: number;
  n_flood_dups: number;
}

/** Parse repeater stats from StatusResponse push payload (matches meshcore.js). */
export function parseRepeaterStatsFromStatusData(statusData: Uint8Array): MeshcoreRepeaterStats {
  const view = new DataView(statusData.buffer, statusData.byteOffset, statusData.byteLength);
  let o = 0;
  const readU16 = (): number => {
    const v = view.getUint16(o, true);
    o += 2;
    return v;
  };
  const readI16 = (): number => {
    const v = view.getInt16(o, true);
    o += 2;
    return v;
  };
  const readU32 = (): number => {
    const v = view.getUint32(o, true);
    o += 4;
    return v;
  };
  return {
    batt_milli_volts: readU16(),
    curr_tx_queue_len: readU16(),
    noise_floor: readI16(),
    last_rssi: readI16(),
    n_packets_recv: readU32(),
    n_packets_sent: readU32(),
    total_air_time_secs: readU32(),
    total_up_time_secs: readU32(),
    n_sent_flood: readU32(),
    n_sent_direct: readU32(),
    n_recv_flood: readU32(),
    n_recv_direct: readU32(),
    err_events: readU16(),
    last_snr: readI16(),
    n_direct_dups: readU16(),
    n_flood_dups: readU16(),
  };
}
