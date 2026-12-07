import { useSyncExternalStore } from 'react';

import type { NodeSeries } from '../../shared/stationNodes';

export type NodeReadingUnits = 'reported' | 'imperial';
const labels = new Map(
  Object.entries({
    batt_milli_volts: 'battery voltage',
    curr_tx_queue_len: 'transmit queue',
    noise_floor: 'noise floor',
    last_rssi: 'last received signal',
    last_snr: 'last signal-to-noise ratio',
    n_packets_recv: 'packets received',
    n_packets_sent: 'packets sent',
    total_up_time_secs: 'uptime',
    total_air_time_secs: 'transmit airtime',
    err_events: 'error flags',
    n_direct_dups: 'direct duplicates',
    n_flood_dups: 'flood duplicates',
    n_sent_flood: 'flood packets sent',
    n_sent_direct: 'direct packets sent',
    n_recv_flood: 'flood packets received',
    n_recv_direct: 'direct packets received',
    barometer: 'barometric pressure',
  }),
);
function words(value: string) {
  return value
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replaceAll('_', ' ')
    .toLowerCase();
}
export function nodeReadingLabel(series: NodeSeries) {
  const metric = labels.get(series.metric) ?? words(series.metric);
  if (!series.field || series.field === 'value' || series.field === series.metric) return metric;
  if (series.metric === 'gps') {
    if (series.field === 'lat') return 'latitude';
    if (series.field === 'lon') return 'longitude';
    if (series.field === 'alt') return 'altitude';
  }
  return metric + ' · ' + words(series.field);
}
export function nodeReadingSource(series: NodeSeries) {
  return series.channel === null ? series.source : 'channel ' + String(series.channel);
}
export function readingQuantity(value: number, unit: string, units: NodeReadingUnits) {
  if (unit === 'mV') return { value: value / 1000, unit: 'V' };
  if (units === 'imperial') {
    if (unit === '°C') return { value: Number(((value * 9) / 5 + 32).toFixed(2)), unit: '°F' };
    if (unit === 'hPa') return { value: Number((value / 33.8638866667).toFixed(2)), unit: 'inHg' };
    if (unit === 'm') return { value: Number((value / 0.3048).toFixed(2)), unit: 'ft' };
  }
  return { value, unit };
}
export function formatReadingValue(value: number, series: NodeSeries, units: NodeReadingUnits) {
  const display = readingQuantity(value, series.unit, units);
  let text = String(display.value);
  if (series.unit === 'mV' && Number.isInteger(value)) text = display.value.toFixed(3);
  if (
    series.metric === 'voltage' &&
    display.unit === 'V' &&
    Number(display.value.toFixed(2)) === display.value
  )
    text = display.value.toFixed(2);
  if (display.unit === 'inHg') text = display.value.toFixed(2);
  return [text, display.unit].filter(Boolean).join(' ');
}
export function formatNodeReading(series: NodeSeries, units: NodeReadingUnits = 'reported') {
  return formatReadingValue(series.value, series, units);
}
const unitEvent = 'station-node-reading-units';
const unitKey = (profile: string) => 'meshcord.readings.units.' + profile;
function subscribe(changed: () => void) {
  window.addEventListener(unitEvent, changed);
  window.addEventListener('storage', changed);
  return () => {
    window.removeEventListener(unitEvent, changed);
    window.removeEventListener('storage', changed);
  };
}
export function useNodeReadingUnits(
  profile: string,
): [NodeReadingUnits, (units: NodeReadingUnits) => void] {
  const current = useSyncExternalStore(subscribe, (): NodeReadingUnits =>
    localStorage.getItem(unitKey(profile)) === 'imperial' ? 'imperial' : 'reported',
  );
  return [
    current,
    (units) => {
      localStorage.setItem(unitKey(profile), units);
      window.dispatchEvent(new Event(unitEvent));
    },
  ];
}
