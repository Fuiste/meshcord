/** Leaflet world copies can center on longitudes outside [-180,180]. Use the same copy for coastlines and pins. */
export function worldCopies(west: number, east: number): number[] {
  const first = Math.floor((west + 180) / 360),
    last = Math.floor((east + 180) / 360);
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}
export function nearestLongitude(longitude: number, center: number) {
  return longitude + 360 * Math.round((center - longitude) / 360);
}
