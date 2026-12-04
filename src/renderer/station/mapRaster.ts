import L from 'leaflet';

import type { MapPack, MapPackApi } from '../../shared/stationMapPack';

export interface PackLayer {
  pack: MapPack;
  api: MapPackApi;
  profile: string;
}

/** Leaflet owns visible cells; this layer retains no images after a cell unloads. */
export function rasterLayer(
  { pack, api, profile }: PackLayer,
  onError: (reason: string) => void,
): { layer: L.GridLayer; close(): void } {
  const pending = new Map<HTMLElement, () => Promise<void>>();
  const urls = new Map<HTMLElement, string>();
  const retired = new WeakSet<HTMLElement>();
  let active = 0;
  let live = true;
  function drain() {
    while (live && active < 4 && pending.size) {
      const [tile, job] = pending.entries().next().value!;
      pending.delete(tile);
      active++;
      void job().finally(() => {
        active--;
        drain();
      });
    }
  }
  class OfflineTiles extends L.GridLayer {
    override createTile(coords: L.Coords, done: L.DoneCallback) {
      const tile = document.createElement('img');
      tile.alt = '';
      tile.decoding = 'async';
      if (pending.size >= 64) {
        queueMicrotask(() => {
          done(undefined, tile);
        });
        return tile;
      }
      pending.set(tile, async () => {
        try {
          const bytes = await api.mapTile(profile, pack.revision, coords.z, coords.x, coords.y);
          if (!live || retired.has(tile)) return;
          if (!bytes) {
            done(undefined, tile);
            return;
          }
          const url = URL.createObjectURL(
            new Blob([new Uint8Array(bytes).buffer], {
              type: 'image/' + (pack.format === 'jpg' ? 'jpeg' : 'png'),
            }),
          );
          urls.set(tile, url);
          tile.onload = () => {
            tile.dataset.localRaster = 'ready';
            done(undefined, tile);
          };
          tile.onerror = () => {
            tile.removeAttribute('src');
            done(undefined, tile);
          };
          tile.src = url;
        } catch (error) {
          // catch-no-log-ok the map remains usable and reports the failed local lookup.
          if (live && !retired.has(tile)) {
            onError(error instanceof Error ? error.message : 'map tile could not open');
            done(undefined, tile);
          }
        }
      });
      drain();
      return tile;
    }
  }
  const layer = new OfflineTiles({
    pane: 'station-raster',
    tileSize: 256,
    minZoom: pack.minZoom,
    maxZoom: pack.maxZoom,
    keepBuffer: 0,
    updateWhenIdle: true,
    updateWhenZooming: false,
  });
  layer.on('tileunload', (e: L.TileEvent) => {
    retired.add(e.tile);
    pending.delete(e.tile);
    if (e.tile instanceof HTMLImageElement) {
      e.tile.onload = null;
      e.tile.onerror = null;
    }
    const url = urls.get(e.tile);
    if (url) {
      URL.revokeObjectURL(url);
      urls.delete(e.tile);
    }
  });
  return {
    layer,
    close() {
      live = false;
      pending.clear();
      layer.remove();
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    },
  };
}
