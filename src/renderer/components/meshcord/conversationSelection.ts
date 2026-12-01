import { Schema } from 'effect';
import { KeyValueStore } from 'effect/persistence';
import { Atom } from 'effect/reactivity';

const selection = Schema.Struct({ kind: Schema.Literals(['channel', 'dm']), id: Schema.Int });
export type ConversationSelection = typeof selection.Type;
/** A transient display preference; reconnecting another radio closes its archive list. */
export const showArchivedConversations = Atom.family<string | null, Atom.Writable<boolean>>(() =>
  Atom.make(false),
);
const workspace = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('chat') }),
  Schema.Struct({ kind: Schema.Literal('board') }),
  Schema.Struct({ kind: Schema.Literal('room'), id: Schema.NullOr(Schema.Int) }),
]);
type WorkspaceDestination = typeof workspace.Type;

// Keep the v1 preference envelope readable by existing meshcord profiles.
const preferences = Atom.kvs({
  runtime: Atom.runtime(KeyValueStore.layerStorage(() => window.localStorage)),
  key: 'meshcord:conversations:v1',
  schema: Schema.Struct({
    state: Schema.Struct({
      byIdentity: Schema.Record(Schema.String, selection),
      lastWorkspace: Schema.optionalKey(Schema.Record(Schema.String, workspace)),
    }),
    version: Schema.Literal(0),
  }),
  mode: 'sync',
  defaultValue: () => ({ state: { byIdentity: {} }, version: 0 as const }),
});

export const conversationSelection = Atom.family((identity: string | null) =>
  Atom.writable(
    (get) => (identity ? (get(preferences).state.byIdentity[identity] ?? null) : null),
    (ctx, next: ConversationSelection) => {
      if (!identity) return;
      const profile = ctx.get(preferences);
      const previous = profile.state.byIdentity[identity];
      if (previous?.kind === next.kind && previous.id === next.id) return;
      ctx.set(preferences, {
        ...profile,
        state: { ...profile.state, byIdentity: { ...profile.state.byIdentity, [identity]: next } },
      });
    },
  ),
);

// Channel/DM selection and the last conversation surface are independent: opening
// a board shouldn't discard the DM the operator returns to when choosing chat.
export const workspaceDestination = Atom.family((identity: string | null) =>
  Atom.writable(
    (get) => (identity ? (get(preferences).state.lastWorkspace?.[identity] ?? null) : null),
    (ctx, next: WorkspaceDestination) => {
      if (!identity) return;
      const profile = ctx.get(preferences);
      const previous = profile.state.lastWorkspace?.[identity];
      if (
        previous?.kind === next.kind &&
        (next.kind !== 'room' || (previous.kind === 'room' && previous.id === next.id))
      )
        return;
      ctx.set(preferences, {
        ...profile,
        state: {
          ...profile.state,
          lastWorkspace: { ...profile.state.lastWorkspace, [identity]: next },
        },
      });
    },
  ),
);
