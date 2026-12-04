import type { StationDesktopSnapshot } from '../../shared/stationDesktop';

export function deviceName(device: StationDesktopSnapshot['devices'][number]): string {
  switch (device.transport) {
    case 'serial':
      return device.path;
    case 'ble':
      return device.address;
    default:
      return device.host;
  }
}

/** Connected callsigns take precedence over saved endpoints and history-only identities. */
export function radioChoices(snapshot: StationDesktopSnapshot) {
  const choices = new Map(snapshot.conversations.map((c) => [c.radio_id, c.radio_id.slice(0, 12)]));
  for (const device of snapshot.devices)
    if (device.radio_id) choices.set(device.radio_id, deviceName(device));
  for (const radio of snapshot.radios) choices.set(radio.radio_id, radio.name);
  return choices;
}
