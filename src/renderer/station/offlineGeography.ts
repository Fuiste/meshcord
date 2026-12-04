import type { MultiPolygon } from 'geojson';
import L from 'leaflet';

import { nearestLongitude, worldCopies } from './mapGeography';
import lakesText from './natural-earth-lakes.geojson?raw';
import coastText from './natural-earth-land.geojson?raw';
import placesText from './natural-earth-places.json?raw';

const land = JSON.parse(coastText) as MultiPolygon;
const lakes = JSON.parse(lakesText) as MultiPolygon;
const places = JSON.parse(placesText) as readonly (readonly [string, number, number, number])[];

export function offlineGeography(m: L.Map, renderer: L.Renderer) {
  const copies = new Map<number, L.LayerGroup>();
  const labels = L.layerGroup().addTo(m);
  function redraw() {
    const bounds = m.getBounds(),
      center = m.getCenter();
    const needed = worldCopies(bounds.getWest(), bounds.getEast());
    for (const [copy, layer] of copies)
      if (!needed.includes(copy)) {
        layer.remove();
        copies.delete(copy);
      }
    for (const copy of needed) {
      if (copies.has(copy)) continue;
      const layer = L.layerGroup().addTo(m);
      for (const [geometry, kind] of [
        [land, 'land'],
        [lakes, 'lakes'],
      ] as const) {
        L.geoJSON(geometry, {
          coordsToLatLng: ([x, y]) => L.latLng(y, x + 360 * copy),
          style: {
            className: 'station-map-' + kind,
            stroke: false,
            fillColor: kind === 'land' ? 'var(--map-land)' : 'var(--map-water)',
            fillOpacity: 1,
          },
          interactive: false,
          renderer,
        } as L.GeoJSONOptions).addTo(layer);
      }
      copies.set(copy, layer);
    }
    labels.clearLayers();
    const drawn: L.Point[] = [];
    for (const [name, longitude, lat, rank] of places) {
      if (rank > m.getZoom() + 1 || lat < bounds.getSouth() || lat > bounds.getNorth()) continue;
      const lng = nearestLongitude(longitude, center.lng);
      if (lng < bounds.getWest() || lng > bounds.getEast()) continue;
      const point = m.latLngToContainerPoint([lat, lng]);
      if (drawn.some((p) => Math.abs(p.x - point.x) < 105 && Math.abs(p.y - point.y) < 30))
        continue;
      const label = document.createElement('span');
      label.textContent = name;
      L.marker([lat, lng], {
        pane: 'station-place-labels',
        interactive: false,
        keyboard: false,
        icon: L.divIcon({ html: label, className: 'station-map-place', iconSize: [0, 0] }),
      }).addTo(labels);
      drawn.push(point);
      if (drawn.length >= 14) break;
    }
  }
  redraw();
  m.on('moveend', redraw);
  return () => {
    m.off('moveend', redraw);
    labels.remove();
    for (const layer of copies.values()) layer.remove();
  };
}
