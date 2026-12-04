import { useEffect, useState } from 'react';

import type { StationDesktopApi } from '../../shared/stationDesktop';
import { trafficWindow } from './trafficWindow';

export function StationTraffic({
  api,
  profile,
  radio,
  open,
}: {
  api: StationDesktopApi;
  profile: string;
  radio: string;
  open: () => void;
}) {
  const [traffic, setTraffic] = useState<ReturnType<typeof trafficWindow>>();
  useEffect(() => {
    const wide = matchMedia('(min-width: 751px)');
    let live = true;
    let reading = false;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      clearTimeout(timer);
      if (document.hidden || !wide.matches || reading || !live) return;
      reading = true;
      try {
        const page = await api.packets(profile, radio);
        if (live) setTraffic(page.packets.length ? trafficWindow(page, Date.now()) : undefined);
      } catch {
        // catch-no-log-ok a missing receiver reading is shown as unavailable in the header.
        if (live) setTraffic(undefined);
      } finally {
        reading = false;
        if (live && wide.matches && !document.hidden)
          timer = setTimeout(() => {
            void read();
          }, 5000);
      }
    }
    const visible = () => {
      void read();
    };
    visible();
    wide.addEventListener('change', visible);
    document.addEventListener('visibilitychange', visible);
    return () => {
      live = false;
      clearTimeout(timer);
      wide.removeEventListener('change', visible);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [api, profile, radio]);
  const count = traffic ? (traffic.limited ? '≥' : '') + String(traffic.count) : '—';
  const detail = traffic ? count + ' packets in the last minute' : 'packet count unavailable';
  return (
    <button
      className="station-traffic"
      type="button"
      onClick={open}
      title={[
        detail,
        traffic?.latest !== undefined && 'last ' + String(traffic.latest) + ' dBm',
        traffic?.strongest !== undefined && 'peak ' + String(traffic.strongest) + ' dBm',
        'open packet inspector',
      ]
        .filter(Boolean)
        .join(' · ')}
      aria-label={'open packet inspector · ' + detail}
    >
      <svg viewBox="0 0 60 20" width="60" height="20" aria-hidden="true">
        <path d="M0 19.5h60" stroke="var(--rule)" />
        {traffic?.peaks.map((peak, index) => {
          if (peak === null) return null;
          const height = Math.max(2, Math.min(19, ((peak + 125) / 90) * 19));
          return (
            <rect key={index} x={index * 3} y={19 - height} width="2" height={height} rx=".6" />
          );
        })}
      </svg>
      <span>
        {count}
        <small>/min</small>
      </span>
    </button>
  );
}
