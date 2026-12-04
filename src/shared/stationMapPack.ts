export interface MapPack {
  name: string;
  attribution: string;
  format: 'png' | 'jpg';
  revision: string;
  bytes: number;
  minZoom: number;
  maxZoom: number;
  center?: [number, number, number];
}

export interface MapPackApi {
  mapPack(profile: string): Promise<MapPack | null>;
  chooseMapPack(profile: string): Promise<MapPack | null>;
  removeMapPack(profile: string): Promise<void>;
  mapTile(
    profile: string,
    revision: string,
    zoom: number,
    column: number,
    row: number,
  ): Promise<Uint8Array | null>;
}
