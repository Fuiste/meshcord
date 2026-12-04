import { describe, expect, it } from 'vitest';

import { defaults, palettes, parseTheme, verifyColors } from './appearance';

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
