import { Schema } from 'effect';

const nullableNumber = Schema.NullOr(Schema.Finite);
export const MapBounds = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite]);
export type MapBounds = typeof MapBounds.Type;
export const StationContactQuery = Schema.Struct({
  search: Schema.optional(Schema.String.check(Schema.isMaxLength(128))),
  type: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }))),
  inventory: Schema.optional(Schema.Literals(['radio', 'archive', 'heard'])),
  after: Schema.optional(Schema.String.check(Schema.isMaxLength(1024))),
  located: Schema.optional(Schema.Boolean),
  bounds: Schema.optional(MapBounds),
});
export type StationContactQuery = typeof StationContactQuery.Type;
export const StationContactPage = Schema.Struct({
  radio_id: Schema.String,
  total: Schema.Int,
  on_radio: Schema.optional(Schema.Int),
  located: Schema.Int,
  updated_at: nullableNumber,
  extent: Schema.NullOr(MapBounds),
  next: Schema.NullOr(Schema.String),
  contacts: Schema.Array(
    Schema.Struct({
      public_key: Schema.String,
      name: Schema.String,
      type: Schema.Int,
      flags: Schema.Int,
      latitude: nullableNumber,
      longitude: nullableNumber,
      conversation_id: Schema.NullOr(Schema.String),
      last_advert_seconds: Schema.Int,
      updated_at: Schema.Finite,
      active: Schema.Boolean,
      favorite: Schema.optional(Schema.Boolean),
      saveable_advert: Schema.optional(Schema.Boolean),
      heard_advert: Schema.optional(Schema.Boolean),
    }),
  ),
});
export type StationContactPage = typeof StationContactPage.Type;
export type DesktopContact = StationContactPage['contacts'][number];
