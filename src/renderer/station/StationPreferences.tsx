import { useState } from 'react';

import type {
  accessModes,
  CompanionPreferences,
  PreferenceChange,
} from '../../shared/stationPreferences';
import {
  contactFilterBit,
  filterNames,
  preferenceNames,
  privacyKinds,
  telemetryAccess,
} from '../../shared/stationPreferences';

export function PreferenceOptions({ p }: { p: CompanionPreferences }) {
  const supported: Record<PreferenceChange['type'], boolean> = {
    privacy: p.telemetry_modes !== null,
    advert_location: p.advert_location !== null,
    contact_mode: true,
    contact_filter: p.auto_add !== null,
    contact_hops: p.auto_add?.max_hops != null,
    default_scope: p.default_scope !== null,
  };
  return Object.entries(preferenceNames).map(([key, name]) =>
    supported[key as PreferenceChange['type']] ? (
      <option key={key} value={key}>
        {name}
      </option>
    ) : null,
  );
}
function Toggle({ enabled, label }: { enabled: boolean; label: string }) {
  return (
    <label>
      {label}
      <select defaultValue={enabled ? 'on' : 'off'} name="enabled" aria-label={label}>
        <option value="off">off</option>
        <option value="on">on</option>
      </select>
    </label>
  );
}
export function PreferenceFields({
  type,
  p,
}: {
  type: PreferenceChange['type'];
  p: CompanionPreferences;
}) {
  const [category, setCategory] = useState<(typeof privacyKinds)[number]>('base');
  const [filter, setFilter] = useState<(typeof filterNames)[number]>('chats');
  switch (type) {
    case 'privacy':
      return (
        <>
          <label>
            telemetry category
            <select
              name="category"
              value={category}
              onChange={(e) => {
                setCategory(e.target.value as typeof category);
              }}
            >
              {privacyKinds.map((kind) => (
                <option key={kind}>{kind}</option>
              ))}
            </select>
          </label>
          <label>
            who can request it
            <select
              name="access"
              key={category}
              defaultValue={telemetryAccess(p, category) ?? ''}
              required
            >
              <option value="" disabled>
                choose access
              </option>
              <option value="deny">nobody</option>
              <option value="selected">permitted contacts</option>
              <option value="all">all contacts</option>
            </select>
          </label>
        </>
      );
    case 'advert_location':
      return <Toggle enabled={p.advert_location === true} label="include coordinates" />;
    case 'contact_mode':
      return (
        <label>
          add incoming adverts
          <select name="mode" defaultValue={p.manual_flags & 1 ? 'selected' : 'all'}>
            <option value="all">all contact types</option>
            <option value="selected">selected types only</option>
          </select>
        </label>
      );
    case 'contact_filter':
      return (
        <>
          <label>
            automatic action
            <select
              name="filter"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value as typeof filter);
              }}
            >
              {filterNames.map((f) => (
                <option key={f} value={f}>
                  {f === 'overwrite' ? 'replace oldest non-favourite when full' : f}
                </option>
              ))}
            </select>
          </label>
          <Toggle
            key={filter}
            enabled={Boolean((p.auto_add?.flags ?? 0) & contactFilterBit(filter))}
            label="enable action"
          />
        </>
      );
    case 'contact_hops':
      return (
        <label>
          maximum hops
          <input
            name="hops"
            type="number"
            min={0}
            max={64}
            step={1}
            required
            defaultValue={p.auto_add?.max_hops ?? 0}
          />
        </label>
      );
    case 'default_scope':
      return (
        <label>
          region hashtag (empty clears)
          <input
            name="scope"
            maxLength={30}
            defaultValue={p.default_scope?.name ?? ''}
            placeholder="#region"
          />
        </label>
      );
  }
}
export function preferenceInput(type: PreferenceChange['type'], form: FormData): PreferenceChange {
  const enabled = form.get('enabled') === 'on';
  switch (type) {
    case 'privacy':
      return {
        type,
        category: form.get('category') as (typeof privacyKinds)[number],
        access: form.get('access') as (typeof accessModes)[number],
      };
    case 'advert_location':
      return { type, enabled };
    case 'contact_mode':
      return { type, mode: form.get('mode') === 'all' ? 'all' : 'selected' };
    case 'contact_filter':
      return { type, filter: form.get('filter') as (typeof filterNames)[number], enabled };
    case 'contact_hops':
      return { type, hops: Number(form.get('hops')) };
    case 'default_scope': {
      const scope = form.get('scope');
      return { type, name: typeof scope === 'string' ? scope : '' };
    }
  }
}
