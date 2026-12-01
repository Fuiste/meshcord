import {
  MESHCORE_CAPABILITIES,
  MESHTASTIC_CAPABILITIES,
  RETICULUM_CAPABILITIES,
} from '../radio/BaseRadioProvider';
import { meshcoreProtocol } from './MeshCoreProtocol';
import { meshtasticProtocol } from './MeshtasticProtocol';
import { registerProtocol } from './protocolRegistrations';
import { reticulumProtocol } from './ReticulumProtocol';

// MeshCom registers via `ensureMeshcomProtocolLoaded()` so App entry stays under budget.

registerProtocol({
  type: 'meshtastic',
  protocol: meshtasticProtocol,
  capabilities: MESHTASTIC_CAPABILITIES,
});

registerProtocol({
  type: 'meshcore',
  protocol: meshcoreProtocol,
  capabilities: MESHCORE_CAPABILITIES,
});

registerProtocol({
  type: 'reticulum',
  protocol: reticulumProtocol,
  capabilities: RETICULUM_CAPABILITIES,
});

export * from './protocolRegistrations';
