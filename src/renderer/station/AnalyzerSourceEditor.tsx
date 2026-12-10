import { useState } from 'react';

import type {
  AnalyzerPreview,
  AnalyzerSource,
  AnalyzerSourceInput,
} from '../../shared/stationAnalyzer';
import type {
  StationConversationRow,
  StationDesktopApi,
  StationDesktopSnapshot,
} from '../../shared/stationDesktop';
import { conversationLabel } from './conversationLabel';
import { describeFailure } from './describeFailure';
import { radioChoices } from './radioChoices';
import type { AnalyzerSettingsProps } from './StationAnalyzerSources';

const cascadia = 'https://analyzer.cascadiamesh.org';
type Binding = AnalyzerSourceInput['bindings'][number];
type Channel = typeof StationConversationRow.Type;

async function localChannels(
  api: StationDesktopApi,
  profile: string,
  snapshot: StationDesktopSnapshot,
  radio: string,
) {
  const rows = new Map<string, Channel>();
  let page = snapshot;
  const cursors = new Set<string>();
  for (;;) {
    for (const c of page.conversations) {
      if (c.radio_id === radio && c.active && c.kind !== 'direct' && c.fingerprint)
        rows.set(c.conversation_id, c);
    }
    if (!page.next || cursors.has(page.next)) return [...rows.values()];
    cursors.add(page.next);
    page = await api.snapshot(profile, page.next);
  }
}

export function AnalyzerSourceEditor({
  api,
  profile,
  snapshot,
  preferredRadio,
  initial,
  disabled,
  save,
  cancel,
}: AnalyzerSettingsProps & {
  initial?: AnalyzerSource;
  save: (source: AnalyzerSourceInput) => Promise<void>;
  cancel: () => void;
}) {
  const radios = radioChoices(snapshot);
  if (initial && !radios.has(initial.radio_id))
    radios.set(initial.radio_id, initial.radio_id.slice(0, 12));
  const [radio, setRadio] = useState(
    initial?.radio_id ?? preferredRadio ?? [...radios.keys()][0] ?? '',
  );
  const [sourceId] = useState(() => initial?.source_id ?? crypto.randomUUID());
  const [preset, setPreset] = useState(
    initial && initial.base_url !== cascadia ? 'custom' : 'cascadia',
  );
  const [address, setAddress] = useState(initial?.base_url ?? cascadia);
  const [name, setName] = useState(initial?.name ?? '');
  const [preview, setPreview] = useState<AnalyzerPreview>();
  const [channels, setChannels] = useState<Channel[]>([]);
  const [selected, setSelected] = useState<readonly Binding[]>(initial?.bindings ?? []);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function discover() {
    setBusy(true);
    setError('');
    try {
      const [result, available] = await Promise.all([
        api.analyzerPreview(profile, address.trim()),
        localChannels(api, profile, snapshot, radio),
      ]);
      setPreview(result);
      setChannels(available);
      setName((current) => current || result.name);
    } catch (cause) {
      setError(describeFailure(cause));
    } finally {
      setBusy(false);
    }
  }
  const matches = (preview?.channels ?? []).flatMap((remote) =>
    channels
      .filter((c) => c.fingerprint === remote.fingerprint)
      .map((c) => ({
        channel: remote.channel,
        conversation_id: c.conversation_id,
        label: conversationLabel(c.name, true),
      })),
  );
  const options = [...matches];
  for (const existing of initial?.bindings ?? []) {
    if (
      options.every(
        (b) => b.conversation_id !== existing.conversation_id || b.channel !== existing.channel,
      )
    )
      options.push({ ...existing, label: existing.channel + ' (previously mapped)' });
  }
  function toggle(binding: Binding, checked: boolean) {
    setSelected((prior) => {
      const others = prior.filter(
        (b) => b.conversation_id !== binding.conversation_id && b.channel !== binding.channel,
      );
      return checked
        ? [...others, { conversation_id: binding.conversation_id, channel: binding.channel }]
        : others;
    });
  }
  return (
    <form
      className="station-source-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!preview) {
          void discover();
          return;
        }
        if (!selected.length || !name.trim() || disabled || busy) return;
        void save({
          source_id: sourceId,
          radio_id: radio,
          name: name.trim(),
          base_url: preview.base_url,
          enabled: initial?.enabled ?? true,
          bindings: selected.map(({ channel, conversation_id }) => ({ channel, conversation_id })),
        });
      }}
    >
      <h3>{initial ? 'edit observation source' : 'add analyzer'}</h3>
      <fieldset disabled={busy || disabled}>
        <label>
          analyzer
          <select
            value={preset}
            disabled={!!initial}
            onChange={(e) => {
              setPreset(e.target.value);
              setAddress(e.target.value === 'cascadia' ? cascadia : '');
              setName('');
              setPreview(undefined);
              setSelected([]);
              setError('');
            }}
          >
            <option value="cascadia">cascadia mesh</option>
            <option value="custom">custom corescope instance</option>
          </select>
        </label>
        <label>
          instance url
          <input
            type="url"
            required
            maxLength={2048}
            value={address}
            readOnly={!!initial || preset === 'cascadia'}
            placeholder="https://analyzer.example.org"
            onChange={(e) => {
              setAddress(e.target.value);
              setName('');
              setPreview(undefined);
              setSelected([]);
              setError('');
            }}
          />
        </label>
        <label>
          local radio
          <select
            required
            value={radio}
            disabled={!!initial}
            onChange={(e) => {
              setRadio(e.target.value);
              setPreview(undefined);
              setSelected([]);
              setError('');
            }}
          >
            {radios.size === 0 && <option value="">no registered radio</option>}
            {[...radios].map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {preview && (
          <>
            <label>
              source name
              <input
                required
                maxLength={100}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                }}
              />
            </label>
            <fieldset className="station-source-bindings">
              <legend>channels for {radios.get(radio)}</legend>
              {options.length === 0 ? (
                <p>
                  no matching public channels. sync this radio's channels, then preview the source
                  again.
                </p>
              ) : (
                options.map((binding) => (
                  <label key={binding.channel + ':' + binding.conversation_id}>
                    <input
                      type="checkbox"
                      checked={selected.some(
                        (b) =>
                          b.conversation_id === binding.conversation_id &&
                          b.channel === binding.channel,
                      )}
                      onChange={(e) => {
                        toggle(binding, e.target.checked);
                      }}
                    />{' '}
                    #{binding.label.replace(/^#/u, '')}
                  </label>
                ))
              )}
            </fieldset>
          </>
        )}
      </fieldset>
      {error && (
        <p role="alert" className="station-error">
          {error}
        </p>
      )}
      <div className="station-source-actions">
        <button
          type="submit"
          className="station-primary"
          disabled={
            busy ||
            disabled ||
            !radio ||
            !address.trim() ||
            (!!preview && (!selected.length || !name.trim()))
          }
        >
          {busy ? 'checking…' : preview ? 'save source' : 'preview channels'}
        </button>
        {preview && (
          <button type="button" disabled={busy || disabled} onClick={() => void discover()}>
            refresh preview
          </button>
        )}
        <button type="button" onClick={cancel}>
          cancel
        </button>
      </div>
    </form>
  );
}
