import { type ComponentProps, lazy, Suspense, useEffect, useState } from 'react';

import type { MapPack, MapPackApi } from '../../shared/stationMapPack';

const MapPlot = lazy(() => import('./StationMapPlot'));
type Props = Omit<ComponentProps<typeof MapPlot>, 'tiles' | 'packFocus'> & {
  api: MapPackApi;
  profile: string;
};

export function StationMapDetail({ api, profile, ...plot }: Props) {
  const [pack, setPack] = useState<MapPack | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState(0);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    let live = true;
    void api.mapPack(profile).then(
      (next) => {
        if (live) setPack(next);
      },
      (error: unknown) => {
        if (live) setMessage(String(error));
      },
    );
    return () => {
      live = false;
    };
  }, [api, profile]);
  async function change(remove: boolean) {
    setBusy(true);
    setMessage('');
    try {
      if (remove) {
        await api.removeMapPack(profile);
        setPack(null);
        return;
      }
      const next = await api.chooseMapPack(profile);
      if (next) {
        setPack(next);
        setVisible(true);
        if (next.center) setFocus((x) => x + 1);
      }
    } catch (cause) {
      // catch-no-log-ok the selected pack's failure is displayed beside its controls.
      setMessage(
        cause instanceof Error
          ? cause.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
          : 'map pack could not be loaded',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="station-map-frame" aria-label="offline map">
      <div className="station-map-pack">
        <button type="button" disabled={busy} onClick={() => void change(false)}>
          {busy ? 'opening map pack…' : pack ? 'replace map pack' : 'add offline map pack'}
        </button>
        {pack && (
          <>
            <label>
              <input
                type="checkbox"
                checked={visible}
                onChange={(e) => {
                  setVisible(e.target.checked);
                }}
              />
              {pack.name}
            </label>
            {pack.center && (
              <button
                type="button"
                onClick={() => {
                  setVisible(true);
                  setFocus((x) => x + 1);
                }}
              >
                view pack area
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => void change(true)}>
              remove local pack
            </button>
          </>
        )}
      </div>
      {message && (
        <p className="station-error" role="alert">
          {message}
        </p>
      )}
      <Suspense fallback={<p className="station-net-empty">loading offline map…</p>}>
        <MapPlot
          {...plot}
          tiles={visible && pack ? { pack, api, profile } : undefined}
          packFocus={focus}
        />
      </Suspense>
      <p className="station-map-credit">
        offline land, lakes and places · natural earth 1:10m
        {pack && visible
          ? ' · ' + pack.name + (pack.attribution ? ' · ' + pack.attribution : '')
          : ''}
      </p>
    </section>
  );
}
