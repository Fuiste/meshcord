import { Option, Schema } from 'effect';

import { contrastRatio } from '../../shared/wcagContrast';

const hex = Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/i));
const colorSchema = Schema.Struct({
  canvas: hex,
  surface: hex,
  selection: hex,
  text: hex,
  muted: hex,
  divider: hex,
  action: hex,
  actionText: hex,
  warning: hex,
});
export type Colors = typeof colorSchema.Type;
const portable = Schema.Struct({
  version: Schema.Literal(1),
  name: Schema.String.check(Schema.isPattern(/^[\p{L}\p{M}\p{N} ._'’-]{1,48}$/u)),
  colors: colorSchema,
  scale: Schema.Int.check(Schema.isBetween({ minimum: 90, maximum: 140 })),
  density: Schema.Literals(['comfortable', 'compact']),
  timestamps: Schema.Literals(['system', '12h', '24h']),
  reducedMotion: Schema.Boolean,
});
export type PortableTheme = typeof portable.Type;
export const receptionFields = ['hops', 'snr', 'rssi', 'heard'] as const;
export const defaultReception = ['hops'] as const;
export const themeIds = [
  'day',
  'linen',
  'glacier',
  'orchid',
  'night',
  'forest',
  'midnight',
  'ember',
  'contrast',
] as const;
const settings = Schema.Struct({
  reception: Schema.optional(Schema.Array(Schema.Literals(receptionFields))),
  preset: Schema.Literals(['system', ...themeIds, 'custom']),
  theme: portable,
  sidebarWidth: Schema.Int.check(Schema.isBetween({ minimum: 185, maximum: 360 })),
});
export type Appearance = typeof settings.Type;
export const palettes = {
  day: {
    canvas: '#faf7ee',
    surface: '#f1f0e6',
    selection: '#e0e8db',
    text: '#24312a',
    muted: '#465c51',
    divider: '#cfcec0',
    action: '#00675d',
    actionText: '#ffffff',
    warning: '#833819',
  },
  night: {
    canvas: '#111d22',
    surface: '#16262c',
    selection: '#223b3e',
    text: '#e5eeeb',
    muted: '#b2c7c2',
    divider: '#34474c',
    action: '#69d6c0',
    actionText: '#082f2b',
    warning: '#ffc277',
  },
  linen: {
    canvas: '#fff7e8',
    surface: '#f5e9d5',
    selection: '#e9d8bd',
    text: '#382b23',
    muted: '#65523e',
    divider: '#d3c1a9',
    action: '#884023',
    actionText: '#ffffff',
    warning: '#743a15',
  },
  glacier: {
    canvas: '#f1f7fc',
    surface: '#e4eff7',
    selection: '#d0e2ef',
    text: '#102d44',
    muted: '#405b71',
    divider: '#b7cedd',
    action: '#065486',
    actionText: '#ffffff',
    warning: '#793b00',
  },
  orchid: {
    canvas: '#fcf4fa',
    surface: '#f3e8f1',
    selection: '#e8d8e7',
    text: '#392835',
    muted: '#675164',
    divider: '#d7c2d2',
    action: '#803872',
    actionText: '#ffffff',
    warning: '#843516',
  },
  forest: {
    canvas: '#17231e',
    surface: '#203028',
    selection: '#2c4032',
    text: '#f0f3dd',
    muted: '#bccab0',
    divider: '#425746',
    action: '#bfd779',
    actionText: '#1c3217',
    warning: '#ffbe7c',
  },
  midnight: {
    canvas: '#151a30',
    surface: '#1e2542',
    selection: '#2d3558',
    text: '#e9ebff',
    muted: '#c1c7e6',
    divider: '#434d70',
    action: '#b5b4ff',
    actionText: '#262443',
    warning: '#ffbd94',
  },
  ember: {
    canvas: '#251b1a',
    surface: '#322422',
    selection: '#45312c',
    text: '#f9eae1',
    muted: '#d5bcb0',
    divider: '#61463f',
    action: '#ffab80',
    actionText: '#462114',
    warning: '#f9cf77',
  },
  contrast: {
    canvas: '#080808',
    surface: '#131313',
    selection: '#212121',
    text: '#ffffff',
    muted: '#e6e6e6',
    divider: '#a5a5a5',
    action: '#ffd65c',
    actionText: '#080808',
    warning: '#ffb7a0',
  },
} as const satisfies Record<(typeof themeIds)[number], Colors>;
export const defaults: Appearance = {
  preset: 'system',
  sidebarWidth: 248,
  theme: {
    version: 1,
    name: 'meshcord',
    colors: palettes.night,
    scale: 100,
    density: 'comfortable',
    timestamps: 'system',
    reducedMotion: false,
  },
};
export function appearanceColors(settings: Appearance, light: boolean): Colors {
  return settings.preset === 'custom'
    ? settings.theme.colors
    : palettes[settings.preset === 'system' ? (light ? 'day' : 'night') : settings.preset];
}
export function verifyColors(colors: Colors): void {
  for (const foreground of ['text', 'muted', 'action', 'warning'] as const) {
    for (const background of ['canvas', 'surface', 'selection'] as const) {
      if (contrastRatio(colors[foreground], colors[background]) < 4.5)
        throw new Error(foreground + ' needs 4.5:1 contrast against ' + background);
    }
  }
  if (contrastRatio(colors.actionText, colors.action) < 4.5)
    throw new Error('button text needs 4.5:1 contrast against action');
}
export function parseTheme(serialized: string): PortableTheme {
  if (new TextEncoder().encode(serialized).length > 8192) throw new Error('theme exceeds 8 kb');
  const input: unknown = JSON.parse(serialized);
  const decoded = Schema.decodeUnknownOption(portable)(input, { onExcessProperty: 'error' });
  if (Option.isNone(decoded))
    throw new Error(
      'expected a version 1 meshcord theme with supported color and typography tokens',
    );
  verifyColors(decoded.value.colors);
  return decoded.value;
}
const settingKey = (profile: string) => 'meshcord.station.appearance.' + profile;
export function loadAppearance(profile: string): Appearance {
  try {
    const serialized = localStorage.getItem(settingKey(profile));
    if (serialized && serialized.length <= 9000) {
      const value = Schema.decodeUnknownOption(settings)(JSON.parse(serialized), {
        onExcessProperty: 'error',
      });
      if (Option.isSome(value)) {
        verifyColors(value.value.theme.colors);
        return value.value;
      }
    }
  } catch {
    // catch-no-log-ok fall back to readable settings for corrupted local preferences
    return defaults;
  }
  return defaults;
}
export function saveAppearance(profile: string, next: Appearance) {
  verifyColors(next.theme.colors);
  localStorage.setItem(settingKey(profile), JSON.stringify(next));
}
const cssTokens = {
  canvas: '--bg',
  surface: '--panel',
  selection: '--row',
  text: '--ink',
  muted: '--muted',
  divider: '--rule',
  action: '--accent',
  actionText: '--accent-ink',
  warning: '--alert',
} satisfies Record<keyof Colors, string>;
export function applyAppearance(value: Appearance, light: boolean) {
  const root = document.documentElement,
    colors = appearanceColors(value, light);
  for (const key of Object.keys(cssTokens) as (keyof Colors)[])
    root.style.setProperty(cssTokens[key], colors[key]);
  const caption = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (caption && caption.content !== colors.canvas) caption.content = colors.canvas;
  root.style.fontSize = String((16 * value.theme.scale) / 100) + 'px';
  root.style.setProperty('--station-sidebar', String(value.sidebarWidth) + 'px');
  root.style.colorScheme =
    contrastRatio(colors.canvas, '#ffffff') > contrastRatio(colors.canvas, '#000000')
      ? 'dark'
      : 'light';
  root.dataset.reception = (value.reception ?? defaultReception).join(' ');
  root.dataset.density = value.theme.density;
  root.dataset.motion = value.theme.reducedMotion ? 'reduced' : 'system';
  if (root.dataset.clock !== value.theme.timestamps) {
    root.dataset.clock = value.theme.timestamps;
    window.dispatchEvent(new Event('station-clock-changed'));
  }
  root.dataset.theme = value.preset;
}
