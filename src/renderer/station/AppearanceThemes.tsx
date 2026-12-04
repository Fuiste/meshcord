import type { CSSProperties } from 'react';

import { type Appearance, type Colors, palettes, themeIds } from './appearance';
import { StationIcon } from './StationIcon';

const names = { day: 'daylight', contrast: 'high contrast' } as const;

interface Props {
  readonly preset: Appearance['preset'];
  readonly custom: Colors;
  readonly light: boolean;
  readonly onChange: (preset: Appearance['preset']) => void;
}

export function AppearanceThemes({ preset, custom, light, onChange }: Props) {
  return (
    <section className="appearance-themes" aria-labelledby="theme-heading">
      <div className="appearance-theme-heading">
        <h2 id="theme-heading">theme</h2>
        <label>
          <input
            type="checkbox"
            checked={preset === 'system'}
            onChange={(event) => {
              onChange(event.target.checked ? 'system' : light ? 'day' : 'night');
            }}
          />
          follow system
        </label>
      </div>
      <div className="appearance-presets" role="radiogroup" aria-labelledby="theme-heading">
        {([...themeIds, 'custom'] as const).map((id) => {
          const colors = id === 'custom' ? custom : palettes[id];
          const swatch = {
            '--sample-bg': colors.canvas,
            '--sample-rail': colors.surface,
            '--sample-ink': colors.text,
            '--sample-rule': colors.divider,
            '--sample-action': colors.action,
          } as CSSProperties;
          return (
            <label key={id} className="appearance-swatch" data-preset={id} style={swatch}>
              <span aria-hidden className="appearance-miniature">
                {id === 'custom' ? (
                  <StationIcon name="settings" />
                ) : (
                  <>
                    <i />
                    <i />
                    <i />
                  </>
                )}
              </span>
              <span className="appearance-swatch-name">
                <input
                  type="radio"
                  name="theme"
                  checked={preset === id}
                  onChange={() => {
                    onChange(id);
                  }}
                />
                {id === 'day' || id === 'contrast' ? names[id] : id}
              </span>
            </label>
          );
        })}
      </div>
    </section>
  );
}
