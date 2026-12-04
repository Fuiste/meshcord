import { isIP } from 'node:net';

import { MeshcoreCompanionError as MeshcoreTcpError } from './meshcoreByteLink';

export { MeshcoreCompanionError as MeshcoreTcpError } from './meshcoreByteLink';

export interface MeshcoreTcpTarget {
  readonly host: string;
  readonly port: number;
}

export function validateMeshcoreTcpTarget({ host, port }: MeshcoreTcpTarget): void {
  const hostname =
    typeof host === 'string' &&
    host.length > 0 &&
    host.length <= 253 &&
    host
      .split('.')
      .every(
        (label) =>
          /^[a-z0-9-]{1,63}$/i.test(label) && !label.startsWith('-') && !label.endsWith('-'),
      );
  if (
    (!hostname && !(typeof host === 'string' && isIP(host))) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  )
    throw new MeshcoreTcpError({ code: 'invalid', message: 'Invalid MeshCore TCP host or port' });
}
