import { Context } from 'effect';

import type { StationSerialPorts } from '../../shared/stationChatWire';
import type { MeshcoreHandlers, scopedMeshcoreSession } from './meshcoreSession';

export class StationSerial extends Context.Service<
  StationSerial,
  {
    list(): Promise<StationSerialPorts['ports']>;
    open(
      target: { readonly path: string },
      handlers: MeshcoreHandlers,
    ): ReturnType<typeof scopedMeshcoreSession>;
  }
>()('meshcord/StationSerial') {}
