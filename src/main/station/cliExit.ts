import type { StationFailureCode } from '../../shared/stationContract';

const remoteStatuses = {
  invalid_input: 2,
  denied: 3,
  unavailable: 4,
  conflict: 5,
  busy: 5,
  resync_required: 5,
  not_found: 5,
  outcome_unknown: 6,
  unsupported: 7,
  internal: 1,
} satisfies Record<StationFailureCode, number>;
export const stationExitStatus = (code: StationFailureCode) => remoteStatuses[code];
export class IncompatibleStation extends Error {}
export class CliUsageError extends Error {}
