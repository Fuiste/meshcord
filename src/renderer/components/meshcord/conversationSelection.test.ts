import { AtomRegistry } from 'effect/reactivity';
import { describe, expect, it } from 'vitest';

import { conversationSelection, workspaceDestination } from './conversationSelection';

describe('identity-scoped conversation preferences', () => {
  it('reads the existing v1 envelope and keeps two identities distinct after a registry restart', () => {
    const key = 'meshcord:conversations:v1';
    localStorage.setItem(
      key,
      JSON.stringify({ version: 0, state: { byIdentity: { first: { kind: 'dm', id: 42 } } } }),
    );
    const registry = AtomRegistry.make();
    try {
      expect(registry.get(conversationSelection('first'))).toEqual({ kind: 'dm', id: 42 });
      registry.set(workspaceDestination('first'), { kind: 'board' });
      registry.set(workspaceDestination('second'), { kind: 'room', id: 17 });
      registry.set(conversationSelection('second'), { kind: 'channel', id: 3 });
      expect(registry.get(conversationSelection('first'))).toEqual({ kind: 'dm', id: 42 });
    } finally {
      registry.dispose();
    }
    const restored = AtomRegistry.make();
    try {
      expect(restored.get(workspaceDestination('first'))).toEqual({ kind: 'board' });
      expect(restored.get(workspaceDestination('second'))).toEqual({ kind: 'room', id: 17 });
      expect(restored.get(conversationSelection('first'))).toEqual({ kind: 'dm', id: 42 });
      expect(restored.get(conversationSelection('second'))).toEqual({ kind: 'channel', id: 3 });
      expect(restored.get(conversationSelection(null))).toBeNull();
    } finally {
      restored.dispose();
      localStorage.removeItem(key);
    }
  });
});
