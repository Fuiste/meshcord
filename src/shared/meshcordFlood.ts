/** A logical outbound message is identified across DB hydration and store-id changes. */
export interface FloodKey {
  radio: string;
  channel: number;
  timestamp: number;
}

export interface FloodRoute extends FloodKey {
  channelFingerprint: string;
  scope: string;
  wireText: string;
}

export type FloodOutcome = 'listening' | 'quiet' | 'heard' | 'incomplete';

export interface FloodAttempt {
  sequence: number;
  outcome: FloodOutcome;
  channelFingerprint: string;
}

export interface FloodJournalApi {
  read: (key: FloodKey) => Promise<FloodAttempt[]>;
  begin: (route: FloodRoute, token: string) => Promise<void>;
  claim: (key: FloodKey, fingerprint: string, token: string) => Promise<FloodRoute>;
  finish: (token: string, outcome: Exclude<FloodOutcome, 'listening'>) => Promise<void>;
  bind: (token: string, digests: string[]) => Promise<void>;
  heard: (radio: string, digest: string) => Promise<(FloodKey & { token: string }) | null>;
}
