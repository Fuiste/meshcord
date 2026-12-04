import { Schema } from 'effect';

const byte = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }));
export const privacyKinds = ['base', 'location', 'environment'] as const;
export const accessModes = ['deny', 'selected', 'all'] as const;
export const filterNames = ['overwrite', 'chats', 'repeaters', 'rooms', 'sensors'] as const;
const scopeName = Schema.Union([
  Schema.Literal(''),
  Schema.String.check(Schema.isMaxLength(30), Schema.isPattern(/^#[^\s\p{Cc}#]+$/u)),
]);
export const PreferenceChange = Schema.Union([
  Schema.Struct({
    type: Schema.Literal('privacy'),
    category: Schema.Literals(privacyKinds),
    access: Schema.Literals(accessModes),
  }),
  Schema.Struct({ type: Schema.Literal('advert_location'), enabled: Schema.Boolean }),
  Schema.Struct({
    type: Schema.Literal('contact_mode'),
    mode: Schema.Literals(['all', 'selected']),
  }),
  Schema.Struct({
    type: Schema.Literal('contact_filter'),
    filter: Schema.Literals(filterNames),
    enabled: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal('contact_hops'),
    hops: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 64 })),
  }),
  Schema.Struct({ type: Schema.Literal('default_scope'), name: scopeName }),
]);
export type PreferenceChange = typeof PreferenceChange.Type;
export const preferenceNames: Record<PreferenceChange['type'], string> = {
  privacy: 'telemetry sharing',
  advert_location: 'share location in adverts',
  contact_mode: 'automatic contact mode',
  contact_filter: 'automatic contact filter',
  contact_hops: 'maximum auto-add hops',
  default_scope: 'default flood scope',
};
export function isPreference(type: string): type is PreferenceChange['type'] {
  return Object.hasOwn(preferenceNames, type);
}

export const CompanionPreferences = Schema.Struct({
  manual_flags: byte,
  telemetry_modes: Schema.NullOr(byte),
  advert_location: Schema.NullOr(Schema.Boolean),
  auto_add: Schema.NullOr(Schema.Struct({ flags: byte, max_hops: Schema.NullOr(byte) })),
  default_scope: Schema.NullOr(
    Schema.Struct({ name: Schema.String, fingerprint: Schema.NullOr(Schema.String) }),
  ),
});
export type CompanionPreferences = typeof CompanionPreferences.Type;
export function telemetryAccess(p: CompanionPreferences, category: (typeof privacyKinds)[number]) {
  if (p.telemetry_modes === null) return null;
  const index = (p.telemetry_modes >> (privacyKinds.indexOf(category) * 2)) & 3;
  return accessModes[index] ?? null;
}
export const contactFilterBit = (name: (typeof filterNames)[number]) =>
  1 << filterNames.indexOf(name);
