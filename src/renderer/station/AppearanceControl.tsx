import './appearance.css';

import { useEffect, useRef, useState } from 'react';

import {
  type Appearance,
  appearanceColors,
  applyAppearance,
  type Colors,
  defaultReception,
  defaults,
  loadAppearance,
  parseTheme,
  receptionFields,
  saveAppearance,
  verifyColors,
} from './appearance';
import { StationIcon } from './StationIcon';

export function AppearanceControl({ profile }: { profile: string }) {
  const [stored, setStored] = useState(() => loadAppearance(profile));
  const [draft, setDraft] = useState(stored);
  const [opened, setOpened] = useState(false);
  const [error, setError] = useState('');
  const [light, setLight] = useState(() => matchMedia('(prefers-color-scheme: light)').matches);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const current = opened ? draft : stored;
  const colors = appearanceColors(current, light);
  useEffect(() => {
    const query = matchMedia('(prefers-color-scheme: light)');
    const change = () => {
      setLight(query.matches);
    };
    query.addEventListener('change', change);
    return () => {
      query.removeEventListener('change', change);
    };
  }, []);
  useEffect(() => {
    try {
      verifyColors(colors);
      applyAppearance(current, light);
    } catch {
      // catch-no-log-ok invalid previews retain the previous readable colors; validation appears beside the inputs.
      return;
    }
  }, [current, light, colors]);
  useEffect(() => {
    if (opened && !dialog.current?.open) dialog.current?.showModal();
  }, [opened]);
  const close = () => {
    dialog.current?.close();
    setOpened(false);
    setError('');
    opener.current?.focus();
  };
  const change = (next: Appearance) => {
    setDraft(next);
    try {
      verifyColors(appearanceColors(next, light));
      setError('');
    } catch (cause) {
      // catch-no-log-ok custom validation error is displayed beside the inputs
      setError(cause instanceof Error ? cause.message : 'invalid theme');
    }
  };
  const theme = (next: Partial<Appearance['theme']>) => {
    change({ ...draft, theme: { ...draft.theme, ...next } });
  };
  const palette = (key: keyof Colors, value: string) => {
    change({
      ...draft,
      preset: 'custom',
      theme: { ...draft.theme, name: 'custom', colors: { ...colors, [key]: value } },
    });
  };
  const exportTheme = () => {
    const result = {
      ...draft.theme,
      name: draft.preset === 'custom' ? draft.theme.name : draft.preset,
      colors,
    };
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = 'meshcord-theme.json';
    link.click();
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
  };
  return (
    <>
      <button
        ref={opener}
        className="station-icon-button"
        aria-label="appearance"
        title="appearance"
        onClick={() => {
          setDraft(stored);
          setOpened(true);
        }}
      >
        <StationIcon name="settings" />
      </button>
      {opened && (
        <dialog
          className="station-appearance"
          ref={dialog}
          aria-labelledby="appearance-title"
          onCancel={(event) => {
            event.preventDefault();
            close();
          }}
        >
          <aside className="appearance-navigation">
            <h2>desktop</h2>
            <button
              type="button"
              onClick={() =>
                dialog.current
                  ?.querySelector<HTMLInputElement>('input[name="theme"]:checked')
                  ?.focus()
              }
            >
              <StationIcon name="settings" />
              theme
            </button>
            <button
              type="button"
              onClick={() =>
                dialog.current?.querySelector<HTMLInputElement>('input[type="range"]')?.focus()
              }
            >
              <StationIcon name="tools" />
              type and layout
            </button>
            <button
              type="button"
              onClick={() =>
                dialog.current
                  ?.querySelector<HTMLSelectElement>('.appearance-options select')
                  ?.focus()
              }
            >
              <StationIcon name="chat" />
              messages
            </button>
            <span className="appearance-profile">
              <StationIcon name="radio" />
              {profile}
            </span>
          </aside>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (error) return;
              const next = { ...draft, theme: { ...draft.theme, colors } };
              saveAppearance(profile, next);
              setStored(next);
              close();
            }}
          >
            <header>
              <div>
                <small>{profile} / desktop</small>
                <h1 id="appearance-title">appearance</h1>
                <p>colors, type and spacing for this desktop profile</p>
              </div>
              <div className="appearance-files">
                <button type="button" onClick={() => file.current?.click()}>
                  import theme
                </button>
                <button type="button" disabled={!!error} onClick={exportTheme}>
                  export theme
                </button>
                <input
                  ref={file}
                  type="file"
                  className="station-visually-hidden"
                  tabIndex={-1}
                  aria-label="theme json file"
                  accept=".json,application/json"
                  onChange={async (e) => {
                    const input = e.currentTarget;
                    const data = input.files?.[0];
                    if (!data) return;
                    try {
                      if (data.size > 8192) throw new Error('theme exceeds 8 kb');
                      change({ ...draft, preset: 'custom', theme: parseTheme(await data.text()) });
                    } catch (cause) {
                      // catch-no-log-ok the import failure is displayed, the active palette stays readable
                      setError(cause instanceof Error ? cause.message : 'invalid theme file');
                    } finally {
                      input.value = '';
                    }
                  }}
                />
              </div>
              <button type="button" onClick={close} aria-label="close appearance">
                ×
              </button>
            </header>
            <div className="appearance-body">
              <div className="appearance-editor">
                <fieldset>
                  <legend>theme</legend>
                  <div className="appearance-presets">
                    {(
                      [
                        ['system', 'system'],
                        ['day', 'daylight'],
                        ['night', 'night'],
                        ['contrast', 'high contrast'],
                        ['custom', 'custom'],
                      ] as const
                    ).map(([id, label]) => (
                      <label key={id} className="appearance-swatch" data-preset={id}>
                        <span aria-hidden className="appearance-miniature">
                          <i />
                          <i />
                          <i />
                        </span>
                        <input
                          type="radio"
                          name="theme"
                          checked={draft.preset === id}
                          onChange={() => {
                            change({
                              ...draft,
                              preset: id,
                              theme: {
                                ...draft.theme,
                                colors: id === 'custom' ? colors : draft.theme.colors,
                              },
                            });
                          }}
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                </fieldset>
                {draft.preset === 'custom' && (
                  <fieldset>
                    <legend>palette</legend>
                    <div className="appearance-colors">
                      {(Object.keys(colors) as (keyof Colors)[]).map((key) => (
                        <label key={key}>
                          {key}
                          <input
                            type="color"
                            aria-label={key + ' color'}
                            value={colors[key]}
                            onChange={(e) => {
                              palette(key, e.target.value);
                            }}
                          />
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
                <label>
                  font scale · {draft.theme.scale}%
                  <input
                    type="range"
                    min={90}
                    max={140}
                    step={5}
                    value={draft.theme.scale}
                    onChange={(e) => {
                      theme({ scale: Number(e.target.value) });
                    }}
                  />
                </label>
                <label>
                  sidebar width · {draft.sidebarWidth} px
                  <input
                    type="range"
                    min={185}
                    max={360}
                    value={draft.sidebarWidth}
                    onChange={(e) => {
                      change({ ...draft, sidebarWidth: Number(e.target.value) });
                    }}
                  />
                </label>
                <div className="appearance-options">
                  <label>
                    density
                    <select
                      value={draft.theme.density}
                      onChange={(e) => {
                        theme({ density: e.target.value as Appearance['theme']['density'] });
                      }}
                    >
                      <option>comfortable</option>
                      <option>compact</option>
                    </select>
                  </label>
                  <label>
                    timestamps
                    <select
                      value={draft.theme.timestamps}
                      onChange={(e) => {
                        theme({ timestamps: e.target.value as Appearance['theme']['timestamps'] });
                      }}
                    >
                      <option value="system">system</option>
                      <option>12h</option>
                      <option>24h</option>
                    </select>
                  </label>
                </div>
                <fieldset className="station-reading-settings">
                  <legend>message reception labels</legend>
                  {receptionFields.map((field) => {
                    const enabled = draft.reception ?? defaultReception;
                    return (
                      <label key={field}>
                        <input
                          type="checkbox"
                          checked={enabled.some((f) => f === field)}
                          onChange={(event) => {
                            setDraft({
                              ...draft,
                              reception: event.target.checked
                                ? [...enabled, field]
                                : enabled.filter((f) => f !== field),
                            });
                          }}
                        />
                        {
                          {
                            hops: 'hop count',
                            snr: 'signal-to-noise ratio (snr)',
                            rssi: 'signal strength (rssi)',
                            heard: 'times heard',
                          }[field]
                        }
                      </label>
                    );
                  })}
                </fieldset>
                <label className="appearance-check">
                  <input
                    type="checkbox"
                    checked={draft.theme.reducedMotion}
                    onChange={(e) => {
                      theme({ reducedMotion: e.target.checked });
                    }}
                  />{' '}
                  reduce motion
                </label>
              </div>
              <aside className="appearance-preview" aria-label="live appearance preview">
                <small>preview</small>
                <h2>
                  # trailhead <b className="station-count">2</b>
                </h2>
                <div className="preview-chat">
                  <strong>juniper</strong>
                  <time>16:40</time>
                  <p>anyone at the footbridge?</p>
                </div>
                <div className="preview-chat">
                  <strong>you</strong>
                  <time>16:41</time>
                  <p>at the south crossing.</p>
                  <small>listening for repeats</small>
                </div>
                <div className="preview-compose">message #trailhead…</div>
                <div className="preview-instrument">
                  <small>example packet strength</small>
                  <span aria-hidden>▂▄▃▅▃▆▄▃▂</span>
                  <p>−96 dBm</p>
                </div>
              </aside>
            </div>
            {error && (
              <p role="alert" className="station-error">
                {error}
              </p>
            )}
            <footer>
              <button
                type="button"
                onClick={() => {
                  change(defaults);
                }}
              >
                restore defaults
              </button>
              <span />
              <button type="button" onClick={close}>
                cancel
              </button>
              <button className="station-primary" type="submit" disabled={!!error}>
                save appearance
              </button>
            </footer>
          </form>
        </dialog>
      )}
    </>
  );
}
