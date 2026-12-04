import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./serialPortRecovery', () => ({
  serialPortMatchesPersistedIdentity: vi.fn(() => true),
}));

import {
  registerMeshcomSerialDisconnectTarget,
  registerMeshcoreSerialDisconnectTarget,
  registerMeshtasticSerialDisconnectTarget,
  routeSerialServiceDisconnect,
} from './serialDisconnectRouter';
import { serialPortMatchesPersistedIdentity } from './serialPortRecovery';

describe('serialDisconnectRouter', () => {
  let caseEpochMs = 1_700_000_000_000;

  beforeEach(() => {
    vi.useFakeTimers();
    caseEpochMs += 10_000;
    vi.setSystemTime(caseEpochMs);
    vi.mocked(serialPortMatchesPersistedIdentity).mockReturnValue(true);
    registerMeshtasticSerialDisconnectTarget(null);
    registerMeshcoreSerialDisconnectTarget(null);
    registerMeshcomSerialDisconnectTarget(null);
  });

  afterEach(() => {
    registerMeshtasticSerialDisconnectTarget(null);
    registerMeshcoreSerialDisconnectTarget(null);
    registerMeshcomSerialDisconnectTarget(null);
    vi.useRealTimers();
  });

  it('does not guess which unidentified session owns a disconnect', () => {
    const meshtasticOnDisconnected = vi.fn();
    const meshcoreOnDisconnected = vi.fn();
    registerMeshtasticSerialDisconnectTarget({
      isSerialConnected: () => true,
      onDisconnected: meshtasticOnDisconnected,
    });
    registerMeshcoreSerialDisconnectTarget({
      isSerialConnected: () => true,
      onDisconnected: meshcoreOnDisconnected,
    });

    routeSerialServiceDisconnect({} as SerialPort);

    expect(meshtasticOnDisconnected).not.toHaveBeenCalled();
    expect(meshcoreOnDisconnected).not.toHaveBeenCalled();
  });

  it('prefers the target whose open port matches the disconnected port', () => {
    vi.mocked(serialPortMatchesPersistedIdentity).mockReturnValue(false);
    const port = {} as SerialPort;
    const meshtasticOnDisconnected = vi.fn();
    const meshcoreOnDisconnected = vi.fn();
    registerMeshtasticSerialDisconnectTarget({
      isSerialConnected: () => true,
      getOpenSerialPort: () => ({}) as SerialPort,
      onDisconnected: meshtasticOnDisconnected,
    });
    registerMeshcoreSerialDisconnectTarget({
      isSerialConnected: () => true,
      getOpenSerialPort: () => port,
      onDisconnected: meshcoreOnDisconnected,
    });

    routeSerialServiceDisconnect(port);

    expect(meshcoreOnDisconnected).toHaveBeenCalledTimes(1);
    expect(meshtasticOnDisconnected).not.toHaveBeenCalled();
  });

  it('ignores a second radio with the same saved signature while the live port differs', () => {
    const onDisconnected = vi.fn();
    const heltec = {} as SerialPort;
    const deck = {} as SerialPort;
    registerMeshcoreSerialDisconnectTarget({
      isSerialConnected: () => true,
      getOpenSerialPort: () => heltec,
      onDisconnected,
    });

    routeSerialServiceDisconnect(deck);
    expect(onDisconnected).not.toHaveBeenCalled();
    routeSerialServiceDisconnect(heltec);
    expect(onDisconnected).toHaveBeenCalledOnce();
  });

  it('routes two different unplugged ports even inside the debounce window', () => {
    const first = {} as SerialPort;
    const second = {} as SerialPort;
    const a = vi.fn();
    const b = vi.fn();
    registerMeshtasticSerialDisconnectTarget({
      isSerialConnected: () => true,
      getOpenSerialPort: () => first,
      onDisconnected: a,
    });
    registerMeshcoreSerialDisconnectTarget({
      isSerialConnected: () => true,
      getOpenSerialPort: () => second,
      onDisconnected: b,
    });
    routeSerialServiceDisconnect(first);
    routeSerialServiceDisconnect(second);
    expect(a).toHaveBeenCalledOnce();
    expect(b).toHaveBeenCalledOnce();
  });

  it('skips targets that are not serial-connected', () => {
    const meshcoreOnDisconnected = vi.fn();
    registerMeshtasticSerialDisconnectTarget({
      isSerialConnected: () => false,
      onDisconnected: vi.fn(),
    });
    registerMeshcoreSerialDisconnectTarget({
      isSerialConnected: () => true,
      onDisconnected: meshcoreOnDisconnected,
    });

    routeSerialServiceDisconnect({} as SerialPort);

    expect(meshcoreOnDisconnected).toHaveBeenCalledTimes(1);
  });

  it('does nothing when the port does not match persisted identity', () => {
    vi.mocked(serialPortMatchesPersistedIdentity).mockReturnValue(false);
    const onDisconnected = vi.fn();
    registerMeshtasticSerialDisconnectTarget({
      isSerialConnected: () => true,
      onDisconnected,
    });

    routeSerialServiceDisconnect({} as SerialPort);

    expect(onDisconnected).not.toHaveBeenCalled();
  });

  it('debounces duplicate disconnect notifications within 500ms', () => {
    const onDisconnected = vi.fn();
    const port = {} as SerialPort;
    registerMeshtasticSerialDisconnectTarget({
      isSerialConnected: () => true,
      onDisconnected,
    });

    routeSerialServiceDisconnect(port);
    routeSerialServiceDisconnect(port);
    expect(onDisconnected).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(500);
    routeSerialServiceDisconnect(port);
    expect(onDisconnected).toHaveBeenCalledTimes(2);
  });

  it('accepts optional getOpenSerialPort and releaseHold on registration', async () => {
    const releaseHold = vi.fn().mockResolvedValue(undefined);
    const port = {} as SerialPort;
    registerMeshtasticSerialDisconnectTarget({
      isSerialConnected: () => true,
      getOpenSerialPort: () => port,
      onDisconnected: vi.fn(),
      releaseHold,
    });
    const { getRegisteredSerialDisconnectTargets } = await import('./serialDisconnectRouter');
    const target = getRegisteredSerialDisconnectTargets().get('meshtastic');
    expect(target?.getOpenSerialPort?.()).toBe(port);
    await target?.releaseHold?.();
    expect(releaseHold).toHaveBeenCalledTimes(1);
  });
});
