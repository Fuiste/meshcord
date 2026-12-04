import { useSyncExternalStore } from 'react';

const subscribe = (changed: () => void) => {
  window.addEventListener('station-clock-changed', changed);
  return () => {
    window.removeEventListener('station-clock-changed', changed);
  };
};
const formatters = {
  system: new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }),
  '12h': new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', hour12: true }),
  '24h': new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }),
};
export function useClockFormat() {
  const clock = useSyncExternalStore(subscribe, () => document.documentElement.dataset.clock);
  return formatters[clock === '12h' || clock === '24h' ? clock : 'system'];
}
