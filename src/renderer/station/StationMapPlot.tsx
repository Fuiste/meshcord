import 'leaflet/dist/leaflet.css';

import type { MultiPolygon } from 'geojson';
import L from 'leaflet';
import { useEffect, useRef, useState } from 'react';

import type { DesktopContact, MapBounds } from '../../shared/stationContacts';
import { type PackLayer, rasterLayer } from './mapRaster';
import coastText from './natural-earth-land.geojson?raw';

const land = JSON.parse(coastText) as MultiPolygon;
function wrap(lng: number) {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}
export function mapBounds(bounds: L.LatLngBounds): MapBounds {
  const all = bounds.getEast() - bounds.getWest() >= 360;
  const clip = (lat: number) => Math.max(-90, Math.min(90, lat));
  return [
    all ? -180 : wrap(bounds.getWest()),
    clip(bounds.getSouth()),
    all ? 180 : wrap(bounds.getEast()),
    clip(bounds.getNorth()),
  ].map((v) => Number(v.toFixed(5))) as unknown as MapBounds;
}
function fit(map: L.Map, box: MapBounds) {
  const [w, s, e, n] = box;
  map.fitBounds(
    [
      [s, w],
      [n, e < w ? e + 360 : e],
    ],
    { padding: [28, 28], maxZoom: 12, animate: false },
  );
}

export default function StationMapPlot({
  contacts,
  extent,
  selected,
  onBounds,
  onSelect,
  fitVersion,
  tiles,
  packFocus,
}: {
  contacts: readonly DesktopContact[];
  extent: MapBounds | null;
  selected: DesktopContact | undefined;
  onBounds: (bounds: MapBounds) => void;
  onSelect: (peer: DesktopContact) => void;
  fitVersion: number;
  tiles?: PackLayer;
  packFocus: number;
}) {
  const [tileError, setTileError] = useState<{ revision: string; message: string }>();
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const callbacks = useRef({ onBounds, onSelect });
  useEffect(() => {
    callbacks.current = { onBounds, onSelect };
  }, [onBounds, onSelect]);
  const initial = useRef(false);
  useEffect(() => {
    if (!host.current) return;
    const m = L.map(host.current, {
      preferCanvas: true,
      worldCopyJump: true,
      minZoom: 0,
      maxZoom: 22,
      attributionControl: false,
      zoomAnimation: false,
      fadeAnimation: false,
    }).setView([20, 0], 1);
    map.current = m;
    m.createPane('station-raster').style.zIndex = '410';
    m.createPane('station-contacts').style.zIndex = '430';
    L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(m);
    const vector = L.svg({ padding: 0.1 }).addTo(m);
    // Local public-domain geometry. Loading the map never sends a contact location to a tile host.
    L.geoJSON(land, {
      interactive: false,
      style: {
        className: 'station-map-land',
        stroke: true,
        color: 'var(--map-shore)',
        weight: 1,
        fillColor: 'var(--map-land)',
        fillOpacity: 1,
      },
      renderer: vector,
    } as L.GeoJSONOptions).addTo(m);
    const grid = L.layerGroup().addTo(m);
    const moved = () => {
      const bounds = m.getBounds(),
        b = mapBounds(bounds);
      callbacks.current.onBounds(b);
      grid.clearLayers();
      const zoom = m.getZoom();
      const spacing =
        zoom <= 2
          ? 30
          : zoom <= 4
            ? 10
            : zoom <= 6
              ? 2
              : zoom <= 8
                ? 0.5
                : zoom <= 10
                  ? 0.1
                  : 0.025;
      const south = Math.max(-85, bounds.getSouth()),
        north = Math.min(85, bounds.getNorth());
      const west = Math.max(bounds.getWest(), m.getCenter().lng - 180),
        east = Math.min(bounds.getEast(), m.getCenter().lng + 180);
      const style = {
        color: 'var(--map-grid)',
        weight: 1,
        opacity: 0.45,
        interactive: false,
        renderer: vector,
      };
      for (let lat = Math.ceil(south / spacing) * spacing; lat <= north; lat += spacing)
        L.polyline(
          [
            [lat, west],
            [lat, east],
          ],
          style,
        ).addTo(grid);
      for (let lng = Math.ceil(west / spacing) * spacing; lng <= east; lng += spacing)
        L.polyline(
          [
            [south, lng],
            [north, lng],
          ],
          style,
        ).addTo(grid);
    };
    m.on('moveend', moved);
    const observer = new ResizeObserver(() => {
      m.invalidateSize({ pan: false });
    });
    observer.observe(host.current);
    moved();
    return () => {
      observer.disconnect();
      m.remove();
      map.current = null;
      initial.current = false;
    };
  }, []);
  useEffect(() => {
    const m = map.current;
    if (!m || !extent || initial.current) return;
    initial.current = true;
    fit(m, extent);
  }, [extent]);
  const reset = useRef(fitVersion);
  useEffect(() => {
    if (reset.current !== fitVersion && extent && map.current) fit(map.current, extent);
    reset.current = fitVersion;
  }, [extent, fitVersion]);
  const source = tiles?.pack;
  const api = tiles?.api;
  const profile = tiles?.profile;
  useEffect(() => {
    if (!map.current || !source || !api || !profile) return;
    const raster = rasterLayer({ pack: source, api, profile }, (message) => {
      setTileError({ revision: source.revision, message });
    });
    raster.layer.addTo(map.current);
    return () => {
      raster.close();
    };
  }, [source, api, profile]);
  const previousFocus = useRef(0);
  useEffect(() => {
    if (source?.center && packFocus !== previousFocus.current)
      map.current?.setView([source.center[1], source.center[0]], source.center[2], {
        animate: false,
      });
    previousFocus.current = packFocus;
  }, [source, packFocus]);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const layer = L.layerGroup().addTo(m);
    // SVG picks up theme colors live without recreating the map or moving the viewport.
    const renderer = L.svg({ padding: 0.1, pane: 'station-contacts' }).addTo(m);
    for (const peer of contacts) {
      if (peer.latitude === null || peer.longitude === null) continue;
      const active = peer.public_key === selected?.public_key;
      const lng = peer.longitude + 360 * Math.round((m.getCenter().lng - peer.longitude) / 360);
      const marker = L.circleMarker([peer.latitude, lng], {
        renderer,
        radius: active ? 9 : 6,
        color: 'var(--map-pin-edge)',
        weight: active ? 3 : 2,
        fillColor: active ? 'var(--map-selected)' : 'var(--map-pin)',
        fillOpacity: 1,
      }).addTo(layer);
      const label = document.createElement('span');
      label.textContent = peer.name || peer.public_key.slice(0, 12);
      marker.bindTooltip(label, { direction: 'top', offset: [0, -6], permanent: active });
      marker.on('click', () => {
        callbacks.current.onSelect(peer);
      });
    }
    return () => {
      layer.remove();
      renderer.remove();
    };
  }, [contacts, selected]);
  return (
    <>
      <div
        ref={host}
        className="station-map-canvas"
        role="region"
        aria-label="offline station map, use arrow keys to pan and plus or minus to zoom"
      />
      {tileError && tileError.revision === source?.revision && (
        <p role="alert" className="station-error">
          local map detail unavailable · {tileError.message}
        </p>
      )}
    </>
  );
}
