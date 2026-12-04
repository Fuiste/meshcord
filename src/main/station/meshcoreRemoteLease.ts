import { MeshcoreCompanionError } from './meshcoreByteLink';

/** Firmware clears every outstanding remote request when it accepts a new one. */
export function remoteLease() {
  let occupied = false;
  return async function run<T>(work: () => Promise<T>) {
    if (occupied)
      throw new MeshcoreCompanionError({
        code: 'rejected',
        message: 'Another remote radio request is still waiting for a reply',
      });
    occupied = true;
    try {
      return await work();
    } finally {
      occupied = false;
    }
  };
}
