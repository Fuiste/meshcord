import type { StationDesktopApi } from '../shared/stationDesktop';

declare global {
  interface Window {
    readonly station: StationDesktopApi;
  }
}
