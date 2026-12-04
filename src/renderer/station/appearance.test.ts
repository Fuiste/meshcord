import { describe, expect, it } from 'vitest';

import {
  appearanceColors,
  applyAppearance,
  defaults,
  loadAppearance,
  palettes,
  parseTheme,
  saveAppearance,
  themeIds,
  verifyColors,
} from './appearance';

describe('portable station appearance', () => {
  it('ships readable presets and round-trips the appearance-only format', () => {
    for (const colors of Object.values(palettes)) {
      expect(() => {
        verifyColors(colors);
      }).not.toThrow();
      const exported = { ...defaults.theme, colors };
      expect(parseTheme(JSON.stringify(exported))).toEqual(exported);
    }
  });
  it('retains every preset id and an independent custom palette per profile', () => {
    const theme = { ...defaults.theme, colors: { ...palettes.night, canvas: '#101c22' } };
    expect(themeIds).toHaveLength(9);
    for (const preset of ['system', ...themeIds, 'custom'] as const) {
      const value = { ...defaults, preset, theme };
      saveAppearance('preset-fixture', value);
      expect(loadAppearance('preset-fixture')).toEqual(value);
      expect(appearanceColors(value, true)).toEqual(
        preset === 'custom' ? theme.colors : palettes[preset === 'system' ? 'day' : preset],
      );
      expect(appearanceColors(value, false)).toEqual(
        preset === 'custom' ? theme.colors : palettes[preset === 'system' ? 'night' : preset],
      );
    }
    expect(loadAppearance('other-theme-profile')).toEqual(defaults);
  });
  it('defaults to hops and saves the selected readings only for the active profile', () => {
    const profile = 'fixture-A';
    const legacy = loadAppearance(profile);
    applyAppearance(legacy, false);
    expect(document.documentElement.dataset.reception).toBe('hops');
    saveAppearance(profile, { ...legacy, reception: ['rssi', 'heard'] });
    const restored = loadAppearance(profile);
    expect(restored.reception).toEqual(['rssi', 'heard']);
    applyAppearance(restored, false);
    expect(document.documentElement.dataset.reception).toBe('rssi heard');
    expect(loadAppearance('fixture-B')).toEqual(defaults);
    expect(parseTheme(JSON.stringify(restored.theme))).not.toHaveProperty('reception');
    saveAppearance(profile, { ...legacy, reception: [] });
    applyAppearance(loadAppearance(profile), false);
    expect(document.documentElement.dataset.reception).toBe('');
  });
  it('rejects unreadable text, executable or extra fields, unsupported versions and oversized themes', () => {
    for (const override of [
      { colors: { ...palettes.night, text: palettes.night.surface } },
      { colors: { ...palettes.day, canvas: 'url(https://invalid.example/image.png)' } },
      { profile: 'private' },
      { version: 2 },
      { scale: 1000 },
    ])
      expect(() => parseTheme(JSON.stringify({ ...defaults.theme, ...override }))).toThrow();
    expect(() => parseTheme(' '.repeat(8193))).toThrow('8 kb');
  });
});
