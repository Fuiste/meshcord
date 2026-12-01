import { expect, it, vi } from 'vitest';

// Use actual imports from the shipping route. A legacy dependency fails immediately if evaluated.
vi.mock('../lib/protocols/MeshtasticProtocol', () => {
  throw new Error('Meshtastic loaded');
});
vi.mock('../lib/protocols/ReticulumProtocol', () => {
  throw new Error('Reticulum loaded');
});
vi.mock('../lib/protocols/MeshComProtocol', () => {
  throw new Error('MeshCom loaded');
});
vi.mock('./useMeshtasticRuntime', () => {
  throw new Error('Meshtastic runtime loaded');
});
vi.mock('./useReticulumRuntime', () => {
  throw new Error('Reticulum runtime loaded');
});
vi.mock('./useMeshcomRuntime', () => {
  throw new Error('MeshCom runtime loaded');
});
vi.mock('../App', () => {
  throw new Error('Legacy App loaded');
});

it('loads the standalone session, companion protocol and device routes independently', async () => {
  const [runtime, device, protocol] = await Promise.all([
    import('./useMeshcordRuntime'),
    import('../meshcord/DeviceRoutes'),
    import('../lib/protocols/MeshCoreProtocol'),
  ]);
  expect(runtime.useMeshcordRuntime).toBeTypeOf('function');
  expect(device.DeviceRoutes).toBeTypeOf('function');
  expect(protocol.MeshCoreProtocol).toBeTypeOf('function');
}, 30_000);
