import type { StationSearchHit } from './stationDesktop';

export interface StationNotificationApi {
  notify(profile: string, conversation: string, message: string, contents: boolean): Promise<void>;
  clearNotifications(profile: string, conversation?: string): Promise<void>;
  onNotificationOpen(handler: (profile: string, hit: StationSearchHit) => void): () => void;
}
