import type {
  AppearanceSettings,
  AppearanceTheme,
  AutostartStatus,
  HotkeySettingsPayload,
  HotkeySettingsState,
  HotkeyStatus,
  SettingsSnapshot,
} from './native/types'
import {
  DEFAULT_HOTKEY_ACCELERATOR,
  DEFAULT_HOTKEY_SETTINGS,
  extractHotkeyDraft,
  isSameHotkeyDraft,
  normalizeAccelerator,
  normalizeHotkeySettingsState,
} from './hotkey.ts'

export const DEFAULT_APPEARANCE: Readonly<AppearanceSettings> = Object.freeze({
  theme: 'deep_space',
  accent: null,
  stardust_density: 50,
  soft_motion: true,
})

export const DEFAULT_AUTOSTART: Readonly<AutostartStatus> = Object.freeze({
  enabled: false,
  supported: false,
  conflict: false,
  error: null,
})

export const HEX_ACCENT_REGEX = /^#[0-9a-fA-F]{6}$/

export type AppearanceThemePreset = {
  readonly id: AppearanceTheme
  readonly name: string
  readonly subtitle: string
  readonly defaultAccent: string
  readonly secondaryHex: string
  readonly surfaceDarkHex: string
  readonly swatchBg: string
  readonly swatchOrb: string
  readonly swatchRing: string
  readonly bodyBg: string
  readonly shellBg: string
  readonly railBg: string
  readonly canvasBg: string
  readonly pillBg: string
  readonly dockBg: string
  readonly stagingBg: string
  readonly drawerBg: string
  readonly modalBg: string
  readonly canvasGlowInner: string
  readonly canvasGlowMid: string
  readonly canvasGlowOuter: string
  readonly deepStarPalette: readonly [string, string]
  readonly ringPalette: readonly [string, string, string, string]
}

export const APPEARANCE_THEMES: readonly AppearanceThemePreset[] = [
  {
    id: 'deep_space',
    name: '深空',
    subtitle: '默认经典舰桥',
    defaultAccent: '#38bdf8',
    secondaryHex: '#a855f7',
    surfaceDarkHex: '#0a1022',
    swatchBg: 'radial-gradient(circle at 32% 30%, #172554 0%, #070c1c 62%, #03050e 100%)',
    swatchOrb: 'radial-gradient(circle at 35% 32%, #7dd3fc 0%, #2563eb 52%, #581c87 100%)',
    swatchRing: 'rgba(56, 189, 248, 0.72)',
    bodyBg: 'radial-gradient(circle at 50% 42%, #0f1938 0%, #050814 58%, #020308 100%)',
    shellBg: 'linear-gradient(155deg, rgba(8, 13, 28, 0.96), rgba(4, 7, 17, 0.99))',
    railBg: 'linear-gradient(180deg, rgba(9, 14, 29, 0.88) 0%, rgba(5, 9, 20, 0.95) 100%)',
    canvasBg:
      'radial-gradient(circle at 42% 46%, rgba(56, 189, 248, 0.12) 0%, rgba(139, 92, 246, 0.09) 34%, rgba(4, 7, 17, 0.98) 76%), #040711',
    pillBg: 'linear-gradient(135deg, rgba(12, 19, 38, 0.72), rgba(8, 13, 28, 0.82))',
    dockBg: 'linear-gradient(150deg, rgba(13, 21, 42, 0.74) 0%, rgba(7, 11, 24, 0.86) 100%)',
    stagingBg: 'linear-gradient(180deg, rgba(10, 16, 34, 0.78) 0%, rgba(6, 10, 22, 0.88) 100%)',
    drawerBg: 'linear-gradient(155deg, rgba(11, 18, 38, 0.93), rgba(6, 10, 23, 0.97))',
    modalBg: 'rgba(2, 6, 23, 0.96)',
    canvasGlowInner: 'rgba(139, 92, 246, 0.13)',
    canvasGlowMid: 'rgba(56, 189, 248, 0.06)',
    canvasGlowOuter: 'rgba(4, 7, 17, 0)',
    deepStarPalette: ['125, 211, 252', '192, 132, 252'],
    ringPalette: ['56, 189, 248', '168, 85, 247', '45, 212, 191', '245, 208, 138'],
  },
  {
    id: 'aurora',
    name: '极光青',
    subtitle: '极夜翡翠微光',
    defaultAccent: '#2dd4bf',
    secondaryHex: '#38bdf8',
    surfaceDarkHex: '#071821',
    swatchBg: 'radial-gradient(circle at 32% 30%, #0f3d44 0%, #061b23 62%, #020a0e 100%)',
    swatchOrb: 'radial-gradient(circle at 35% 32%, #99f6e4 0%, #0d9488 52%, #155e75 100%)',
    swatchRing: 'rgba(45, 212, 191, 0.78)',
    bodyBg: 'radial-gradient(circle at 50% 42%, #0a313a 0%, #04141b 58%, #02080c 100%)',
    shellBg: 'linear-gradient(155deg, rgba(6, 24, 31, 0.96), rgba(3, 12, 18, 0.99))',
    railBg: 'linear-gradient(180deg, rgba(7, 26, 33, 0.9) 0%, rgba(4, 15, 21, 0.96) 100%)',
    canvasBg:
      'radial-gradient(circle at 42% 46%, rgba(45, 212, 191, 0.16) 0%, rgba(14, 165, 233, 0.09) 36%, rgba(3, 12, 18, 0.98) 76%), #030c12',
    pillBg: 'linear-gradient(135deg, rgba(8, 29, 38, 0.78), rgba(5, 18, 25, 0.86))',
    dockBg: 'linear-gradient(150deg, rgba(8, 30, 39, 0.78) 0%, rgba(4, 17, 24, 0.9) 100%)',
    stagingBg: 'linear-gradient(180deg, rgba(7, 25, 34, 0.82) 0%, rgba(4, 15, 22, 0.9) 100%)',
    drawerBg: 'linear-gradient(155deg, rgba(7, 28, 37, 0.94), rgba(4, 15, 21, 0.98))',
    modalBg: 'rgba(4, 17, 24, 0.97)',
    canvasGlowInner: 'rgba(45, 212, 191, 0.16)',
    canvasGlowMid: 'rgba(56, 189, 248, 0.08)',
    canvasGlowOuter: 'rgba(3, 12, 18, 0)',
    deepStarPalette: ['153, 246, 228', '125, 211, 252'],
    ringPalette: ['45, 212, 191', '56, 189, 248', '52, 211, 153', '165, 243, 252'],
  },
  {
    id: 'nebula',
    name: '星云紫',
    subtitle: '幻紫星云深境',
    defaultAccent: '#c084fc',
    secondaryHex: '#818cf8',
    surfaceDarkHex: '#150c2c',
    swatchBg: 'radial-gradient(circle at 32% 30%, #3b196b 0%, #140a2b 62%, #070312 100%)',
    swatchOrb: 'radial-gradient(circle at 35% 32%, #f0abfc 0%, #9333ea 52%, #312e81 100%)',
    swatchRing: 'rgba(192, 132, 252, 0.78)',
    bodyBg: 'radial-gradient(circle at 50% 42%, #241046 0%, #0d071d 58%, #05030d 100%)',
    shellBg: 'linear-gradient(155deg, rgba(18, 10, 38, 0.96), rgba(9, 5, 22, 0.99))',
    railBg: 'linear-gradient(180deg, rgba(20, 11, 41, 0.9) 0%, rgba(10, 6, 24, 0.96) 100%)',
    canvasBg:
      'radial-gradient(circle at 42% 46%, rgba(192, 132, 252, 0.15) 0%, rgba(99, 102, 241, 0.1) 36%, rgba(9, 5, 22, 0.98) 76%), #090516',
    pillBg: 'linear-gradient(135deg, rgba(24, 14, 50, 0.78), rgba(13, 8, 30, 0.86))',
    dockBg: 'linear-gradient(150deg, rgba(25, 14, 52, 0.78) 0%, rgba(12, 7, 28, 0.9) 100%)',
    stagingBg: 'linear-gradient(180deg, rgba(21, 12, 44, 0.82) 0%, rgba(11, 6, 26, 0.9) 100%)',
    drawerBg: 'linear-gradient(155deg, rgba(22, 13, 46, 0.94), rgba(10, 6, 24, 0.98))',
    modalBg: 'rgba(12, 7, 28, 0.97)',
    canvasGlowInner: 'rgba(192, 132, 252, 0.16)',
    canvasGlowMid: 'rgba(129, 140, 248, 0.08)',
    canvasGlowOuter: 'rgba(9, 5, 22, 0)',
    deepStarPalette: ['233, 213, 255', '165, 180, 252'],
    ringPalette: ['192, 132, 252', '129, 140, 248', '244, 114, 182', '196, 181, 253'],
  },
  {
    id: 'amber',
    name: '暖琥珀',
    subtitle: '恒星暖金微辉',
    defaultAccent: '#f59e0b',
    secondaryHex: '#fb923c',
    surfaceDarkHex: '#20140b',
    swatchBg: 'radial-gradient(circle at 32% 30%, #4a2b0d 0%, #1c1108 62%, #0a0603 100%)',
    swatchOrb: 'radial-gradient(circle at 35% 32%, #fef08a 0%, #d97706 52%, #7c2d12 100%)',
    swatchRing: 'rgba(245, 158, 11, 0.78)',
    bodyBg: 'radial-gradient(circle at 50% 42%, #331e0a 0%, #140c06 58%, #090503 100%)',
    shellBg: 'linear-gradient(155deg, rgba(28, 17, 9, 0.96), rgba(15, 9, 5, 0.99))',
    railBg: 'linear-gradient(180deg, rgba(30, 18, 10, 0.9) 0%, rgba(16, 10, 5, 0.96) 100%)',
    canvasBg:
      'radial-gradient(circle at 42% 46%, rgba(245, 158, 11, 0.14) 0%, rgba(234, 88, 12, 0.08) 36%, rgba(15, 9, 5, 0.98) 76%), #0f0905',
    pillBg: 'linear-gradient(135deg, rgba(36, 22, 12, 0.8), rgba(20, 12, 7, 0.88))',
    dockBg: 'linear-gradient(150deg, rgba(37, 23, 12, 0.8) 0%, rgba(19, 11, 6, 0.9) 100%)',
    stagingBg: 'linear-gradient(180deg, rgba(32, 20, 11, 0.84) 0%, rgba(17, 10, 6, 0.92) 100%)',
    drawerBg: 'linear-gradient(155deg, rgba(34, 21, 11, 0.95), rgba(17, 10, 6, 0.98))',
    modalBg: 'rgba(20, 12, 7, 0.97)',
    canvasGlowInner: 'rgba(245, 158, 11, 0.15)',
    canvasGlowMid: 'rgba(251, 146, 60, 0.07)',
    canvasGlowOuter: 'rgba(15, 9, 5, 0)',
    deepStarPalette: ['253, 230, 138', '253, 186, 116'],
    ringPalette: ['245, 158, 11', '251, 191, 36', '251, 146, 60', '254, 240, 138'],
  },
]

export const ACCENT_SWATCHES: readonly { readonly hex: string; readonly label: string }[] = [
  { hex: '#38bdf8', label: '天空蓝' },
  { hex: '#2dd4bf', label: '极光青' },
  { hex: '#c084fc', label: '星云紫' },
  { hex: '#f59e0b', label: '暖琥珀' },
  { hex: '#fb7185', label: '玫瑰辉' },
  { hex: '#60a5fa', label: '星海蓝' },
]

export type Rgb = { r: number; g: number; b: number }

export function parseHexRgb(hex: string): Rgb | null {
  if (!HEX_ACCENT_REGEX.test(hex)) return null
  const r = Number.parseInt(hex.slice(1, 3), 16)
  const g = Number.parseInt(hex.slice(3, 5), 16)
  const b = Number.parseInt(hex.slice(5, 7), 16)
  return { r, g, b }
}

export function rgbToHex({ r, g, b }: Rgb): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)))
  return `#${clamp(r).toString(16).padStart(2, '0')}${clamp(g).toString(16).padStart(2, '0')}${clamp(b).toString(16).padStart(2, '0')}`
}

export function relativeLuminance({ r, g, b }: Rgb): number {
  const channel = (v: number) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  const lighter = Math.max(la, lb)
  const darker = Math.min(la, lb)
  return (lighter + 0.05) / (darker + 0.05)
}

function roundRgb({ r, g, b }: Rgb): Rgb {
  return {
    r: Math.max(0, Math.min(255, Math.round(r))),
    g: Math.max(0, Math.min(255, Math.round(g))),
    b: Math.max(0, Math.min(255, Math.round(b))),
  }
}

export function compositeRgb(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  const a = Math.max(0, Math.min(1, alpha))
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
  }
}

export function parseCssColor(color: string): { rgb: Rgb; alpha: number } | null {
  const hex = parseHexRgb(color.trim())
  if (hex) return { rgb: hex, alpha: 1 }
  const match = color
    .trim()
    .match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([\d.]+))?\s*\)$/i)
  if (!match) return null
  return {
    rgb: {
      r: Math.max(0, Math.min(255, Number.parseInt(match[1], 10))),
      g: Math.max(0, Math.min(255, Number.parseInt(match[2], 10))),
      b: Math.max(0, Math.min(255, Number.parseInt(match[3], 10))),
    },
    alpha: match[4] === undefined ? 1 : Math.max(0, Math.min(1, Number.parseFloat(match[4]))),
  }
}

function mixRgb(a: Rgb, b: Rgb, weightB: number): Rgb {
  const w = Math.max(0, Math.min(1, weightB))
  return {
    r: a.r + (b.r - a.r) * w,
    g: a.g + (b.g - a.g) * w,
    b: a.b + (b.b - a.b) * w,
  }
}

export type AccentSurfaceSpec = {
  readonly label: string
  readonly base: Rgb
  readonly selfTintAlpha?: number
}

// Worst-case pixel behind .settings-overlay.is-appearance-preview (rgba(2, 6, 18, 0.36) over #ffffff)
const PREVIEW_OVERLAY_WORST_BACKDROP: Rgb = compositeRgb(
  { r: 2, g: 6, b: 18 },
  0.36,
  { r: 255, g: 255, b: 255 },
)

/**
 * Computes actual composited background surfaces where accent-colored text/icons render
 * for a theme preset (including translucent preview badge, card boxes, alert hover buttons,
 * and quick-assign chips).
 */
export function getThemeAccentSurfaces(preset: AppearanceThemePreset): readonly AccentSurfaceSpec[] {
  const surfaceDark = parseHexRgb(preset.surfaceDarkHex) ?? { r: 10, g: 16, b: 34 }
  const modalParsed = parseCssColor(preset.modalBg) ?? { rgb: surfaceDark, alpha: 0.97 }
  const modalDark = compositeRgb(modalParsed.rgb, modalParsed.alpha, surfaceDark)
  const modalWorst = compositeRgb(modalParsed.rgb, modalParsed.alpha, PREVIEW_OVERLAY_WORST_BACKDROP)
  const cardBox = compositeRgb({ r: 15, g: 23, b: 42 }, 0.62, modalWorst)
  const warnAlert = compositeRgb({ r: 120, g: 53, b: 15 }, 0.34, cardBox)
  const errAlert = compositeRgb({ r: 127, g: 29, b: 29 }, 0.38, cardBox)
  const inlineBtnWarn = compositeRgb({ r: 15, g: 23, b: 42 }, 0.72, warnAlert)
  const inlineBtnErr = compositeRgb({ r: 15, g: 23, b: 42 }, 0.72, errAlert)
  const stagingBase = compositeRgb({ r: 15, g: 23, b: 42 }, 0.5, surfaceDark)

  return [
    { label: 'surfaceDark', base: surfaceDark },
    { label: 'modalDark', base: modalDark },
    { label: 'modalWorst', base: modalWorst },
    { label: 'previewBadgeDark', base: modalDark, selfTintAlpha: 0.16 },
    { label: 'previewBadgeWorst', base: modalWorst, selfTintAlpha: 0.16 },
    { label: 'settingsCardBox', base: cardBox },
    { label: 'inlineBtnWarn', base: inlineBtnWarn },
    { label: 'inlineBtnErr', base: inlineBtnErr },
    { label: 'quickPut', base: stagingBase, selfTintAlpha: 0.14 },
    { label: 'quickPutDirect', base: surfaceDark, selfTintAlpha: 0.14 },
  ]
}

export function evaluateSurfaceContrast(candidate: Rgb, surface: AccentSurfaceSpec): number {
  const effectiveBg =
    surface.selfTintAlpha && surface.selfTintAlpha > 0
      ? compositeRgb(candidate, surface.selfTintAlpha, surface.base)
      : surface.base
  return contrastRatio(candidate, effectiveBg)
}

export function ensureReadableAccentOnSurfaces(
  hex: string,
  surfaces: readonly AccentSurfaceSpec[],
  minRatio = 4.5,
): string {
  const accentRgb = parseHexRgb(hex)
  if (!accentRgb) return '#38bdf8'
  const passesAll = (candidate: Rgb) =>
    surfaces.every(surface => evaluateSurfaceContrast(candidate, surface) >= minRatio)

  if (passesAll(accentRgb)) {
    return rgbToHex(accentRgb)
  }
  const white: Rgb = { r: 248, g: 250, b: 252 }
  for (let step = 1; step <= 256; step++) {
    const candidate = roundRgb(mixRgb(accentRgb, white, step / 256))
    if (passesAll(candidate)) {
      return rgbToHex(candidate)
    }
  }
  return '#ffffff'
}

/**
 * Guarantees >= 4.5:1 contrast for accent text & borders on dark/composited surfaces,
 * even when the user inputs a very dark or mid-tone custom #RRGGBB accent.
 */
export function ensureReadableAccentOnDark(
  hex: string,
  surfaceHex = '#0a1022',
  minRatio = 4.5,
  selfTintAlpha = 0,
): string {
  const surfaceRgb = parseHexRgb(surfaceHex) ?? { r: 10, g: 16, b: 34 }
  const surfaces: AccentSurfaceSpec[] =
    selfTintAlpha > 0
      ? [
          { label: 'surface', base: surfaceRgb },
          { label: 'tintedSurface', base: surfaceRgb, selfTintAlpha },
        ]
      : [{ label: 'surface', base: surfaceRgb }]
  return ensureReadableAccentOnSurfaces(hex, surfaces, minRatio)
}

/**
 * Guarantees readable foreground text (>= 4.5:1) on solid accent-filled buttons/badges.
 */
export function pickContrastTextOnAccent(hex: string): '#040711' | '#000000' | '#ffffff' {
  const rgb = parseHexRgb(hex)
  if (!rgb) return '#040711'
  const dark: Rgb = { r: 4, g: 7, b: 17 }
  const pureBlack: Rgb = { r: 0, g: 0, b: 0 }
  const light: Rgb = { r: 255, g: 255, b: 255 }
  const darkRatio = contrastRatio(rgb, dark)
  const lightRatio = contrastRatio(rgb, light)
  if (Math.max(darkRatio, lightRatio) >= 4.5) {
    return darkRatio >= lightRatio ? '#040711' : '#ffffff'
  }
  return contrastRatio(rgb, pureBlack) >= lightRatio ? '#000000' : '#ffffff'
}

export function getThemePreset(theme: AppearanceTheme): AppearanceThemePreset {
  return APPEARANCE_THEMES.find(t => t.id === theme) ?? APPEARANCE_THEMES[0]
}

export function normalizeAppearance(
  value?: Partial<AppearanceSettings> | null,
): AppearanceSettings {
  const theme: AppearanceTheme =
    value?.theme && APPEARANCE_THEMES.some(t => t.id === value.theme)
      ? value.theme
      : DEFAULT_APPEARANCE.theme
  const accent =
    typeof value?.accent === 'string' && HEX_ACCENT_REGEX.test(value.accent)
      ? value.accent.toLowerCase()
      : null
  const rawDensity = value?.stardust_density
  const stardust_density =
    typeof rawDensity === 'number' && Number.isFinite(rawDensity)
      ? Math.max(0, Math.min(100, Math.round(rawDensity)))
      : DEFAULT_APPEARANCE.stardust_density
  const soft_motion =
    typeof value?.soft_motion === 'boolean' ? value.soft_motion : DEFAULT_APPEARANCE.soft_motion

  return { theme, accent, stardust_density, soft_motion }
}

export function isSameAppearance(a: AppearanceSettings, b: AppearanceSettings): boolean {
  return (
    a.theme === b.theme &&
    a.accent === b.accent &&
    a.stardust_density === b.stardust_density &&
    a.soft_motion === b.soft_motion
  )
}

export type StardustDistribution = {
  deepCount: number
  ringCount: number
  extraDeepCount: number
  extraRingCount: number
}

/**
 * Maps integer stardust_density (0..100, default 50) to rendered particle counts.
 * At default 50, renders exact baseline counts (zero drift from original Deep Space).
 */
export function computeStardustCounts(
  density: number,
  baseDeepCount: number,
  baseRingCount: number,
): StardustDistribution {
  const clamped = Math.max(0, Math.min(100, Math.round(density)))
  if (clamped === 0) {
    return { deepCount: 0, ringCount: 0, extraDeepCount: 0, extraRingCount: 0 }
  }
  if (clamped <= 50) {
    const ratio = clamped / 50
    return {
      deepCount: Math.round(baseDeepCount * ratio),
      ringCount: Math.round(baseRingCount * ratio),
      extraDeepCount: 0,
      extraRingCount: 0,
    }
  }
  const extraRatio = (clamped - 50) / 50
  return {
    deepCount: baseDeepCount,
    ringCount: baseRingCount,
    extraDeepCount: Math.round(baseDeepCount * extraRatio),
    extraRingCount: Math.round(baseRingCount * 0.75 * extraRatio),
  }
}

export type ResolvedAppearance = {
  preset: AppearanceThemePreset
  isDefaultDeepSpace: boolean
  effectiveAccent: string
  readableAccent: string
  accentRgbString: string
  readableAccentRgbString: string
  secondaryRgbString: string
  onAccentText: '#040711' | '#000000' | '#ffffff'
  canvasGlowInner: string
  canvasGlowMid: string
  canvasGlowOuter: string
  deepStarPalette: readonly [string, string]
  ringPalette: readonly [string, string, string, string]
  cssVars: Record<string, string>
}

const resolvedAppearanceCache = new Map<string, ResolvedAppearance>()
const MAX_APPEARANCE_CACHE = 32

export function resolveAppearance(appearance: AppearanceSettings): ResolvedAppearance {
  const normalized = normalizeAppearance(appearance)
  const cacheKey = `${normalized.theme}|${normalized.accent ?? ''}`
  const cached = resolvedAppearanceCache.get(cacheKey)
  if (cached) return cached

  const preset = getThemePreset(normalized.theme)
  const isDefaultDeepSpace = normalized.theme === 'deep_space' && normalized.accent === null
  const effectiveAccent = normalized.accent ?? preset.defaultAccent
  const readableAccent = ensureReadableAccentOnSurfaces(
    effectiveAccent,
    getThemeAccentSurfaces(preset),
    4.5,
  )
  const accentRgb = parseHexRgb(effectiveAccent) ?? { r: 56, g: 189, b: 248 }
  const readableRgb = parseHexRgb(readableAccent) ?? accentRgb
  const secondaryRgb = parseHexRgb(preset.secondaryHex) ?? { r: 168, g: 85, b: 247 }
  const accentRgbString = `${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}`
  const readableAccentRgbString = `${readableRgb.r}, ${readableRgb.g}, ${readableRgb.b}`
  const secondaryRgbString = `${secondaryRgb.r}, ${secondaryRgb.g}, ${secondaryRgb.b}`
  const onAccentText = pickContrastTextOnAccent(readableAccent)

  // Deep Space default preserves exact original visual tokens with zero drift.
  const canvasBg = isDefaultDeepSpace
    ? preset.canvasBg
    : normalized.accent
      ? `radial-gradient(circle at 42% 46%, rgba(${readableAccentRgbString}, 0.15) 0%, rgba(${secondaryRgbString}, 0.09) 36%, ${preset.surfaceDarkHex}fa 76%), ${preset.surfaceDarkHex}`
      : preset.canvasBg

  const canvasGlowMid = isDefaultDeepSpace
    ? preset.canvasGlowMid
    : normalized.accent
      ? `rgba(${readableAccentRgbString}, 0.08)`
      : preset.canvasGlowMid

  const deepStarPalette: readonly [string, string] = isDefaultDeepSpace
    ? preset.deepStarPalette
    : normalized.accent
      ? [readableAccentRgbString, preset.deepStarPalette[1]]
      : preset.deepStarPalette

  const ringPalette: readonly [string, string, string, string] = isDefaultDeepSpace
    ? preset.ringPalette
    : normalized.accent
      ? [readableAccentRgbString, preset.ringPalette[1], preset.ringPalette[2], preset.ringPalette[3]]
      : preset.ringPalette

  const cssVars: Record<string, string> = {
    '--ub-accent': readableAccent,
    '--ub-accent-raw': effectiveAccent,
    '--ub-accent-rgb': readableAccentRgbString,
    '--ub-accent-on-solid': onAccentText,
    '--ub-accent-secondary': preset.secondaryHex,
    '--ub-accent-secondary-rgb': secondaryRgbString,
    '--ub-body-bg': preset.bodyBg,
    '--ub-shell-bg': preset.shellBg,
    '--ub-rail-bg': preset.railBg,
    '--ub-canvas-bg': canvasBg,
    '--ub-pill-bg': preset.pillBg,
    '--ub-dock-bg': preset.dockBg,
    '--ub-staging-bg': preset.stagingBg,
    '--ub-drawer-bg': preset.drawerBg,
    '--ub-modal-bg': preset.modalBg,
  }

  const resolved: ResolvedAppearance = {
    preset,
    isDefaultDeepSpace,
    effectiveAccent,
    readableAccent,
    accentRgbString,
    readableAccentRgbString,
    secondaryRgbString,
    onAccentText,
    canvasGlowInner: preset.canvasGlowInner,
    canvasGlowMid,
    canvasGlowOuter: preset.canvasGlowOuter,
    deepStarPalette,
    ringPalette,
    cssVars,
  }

  if (resolvedAppearanceCache.size >= MAX_APPEARANCE_CACHE) {
    const oldestKey = resolvedAppearanceCache.keys().next().value
    if (oldestKey !== undefined) resolvedAppearanceCache.delete(oldestKey)
  }
  resolvedAppearanceCache.set(cacheKey, resolved)
  return resolved
}

export type SettingsApiAdapter = {
  getSettings?: () => Promise<SettingsSnapshot>
  setAutostart?: (enabled: boolean) => Promise<SettingsSnapshot>
  saveAppearance?: (appearance: AppearanceSettings) => Promise<SettingsSnapshot>
  resetAppearance?: () => Promise<SettingsSnapshot>
  getHotkeySettings?: () => Promise<HotkeySettingsState>
  setHotkeySettings?: (payload: HotkeySettingsPayload) => Promise<HotkeySettingsState>
}

export type SettingsTab = 'general' | 'appearance' | 'backup'

export type SettingsControllerState = {
  supported: boolean
  loaded: boolean
  open: boolean
  activeTab: SettingsTab
  savedAppearance: AppearanceSettings
  draftAppearance: AppearanceSettings
  autostart: AutostartStatus
  busyAutostart: boolean
  busyAppearance: boolean
  autostartError: string | null
  appearanceError: string | null
  hotkeySupported: boolean
  hotkeyLoaded: boolean
  savedHotkey: HotkeySettingsState
  draftHotkey: HotkeySettingsPayload
  busyHotkey: boolean
  hotkeyError: string | null
}

function getErrorCode(reason: unknown): string {
  return reason && typeof reason === 'object' && 'code' in reason
    ? String((reason as { code?: unknown }).code)
    : ''
}

function formatSettingsError(reason: unknown, fallback: string): string {
  if (reason && typeof reason === 'object') {
    const code = getErrorCode(reason)
    if (code === 'NOT_READY') return '应用尚未就绪，请稍后重试'
    if (code === 'INVALID_ARGUMENT') return '设置参数无效，已保留实际状态'
    if (code === 'ACCESS_DENIED') {
      if ('message' in reason && typeof (reason as { message?: unknown }).message === 'string') {
        const msg = (reason as { message: string }).message.trim()
        if (msg) return msg
      }
      return '系统拒绝写入启动项或设置，已恢复实际状态'
    }
    if (code === 'IO_ERROR') return '设置写入失败，已重读并恢复实际状态'
    if (code === 'BRIDGE_ERROR' || code === 'PYWEBVIEW_UNAVAILABLE') {
      return '当前宿主暂不支持该设置操作，已保留现有状态'
    }
    if ('message' in reason && typeof (reason as { message?: unknown }).message === 'string') {
      const msg = (reason as { message: string }).message.trim()
      if (msg) return msg
    }
  }
  return fallback
}

function formatHotkeyError(reason: unknown, fallback: string): string {
  if (reason && typeof reason === 'object') {
    const code = getErrorCode(reason)
    const rawMsg =
      'message' in reason && typeof (reason as { message?: unknown }).message === 'string'
        ? (reason as { message: string }).message.trim()
        : ''
    if (code === 'INVALID_ARGUMENT') {
      return rawMsg || '快捷键参数无效，请重新录制合法组合键'
    }
    if (code === 'NOT_READY') return '应用尚未就绪，请稍后重试'
    if (code === 'IO_ERROR') {
      return rawMsg || '全局快捷键保存失败，已重读实际状态'
    }
    if (code === 'BRIDGE_ERROR' || code === 'PYWEBVIEW_UNAVAILABLE') {
      return '当前运行环境未接入桌面快捷键桥接，暂不可修改全局快捷键'
    }
    if (rawMsg) return rawMsg
  }
  return fallback
}

/**
 * Pure settings state controller coordinating live appearance preview (zero disk writes),
 * cancel/Esc revert, save + restart restore, reset-appearance-only isolation,
 * explicit autostart toggle, conflict protection, global hotkey settings, and automatic re-read recovery on errors.
 */
export function createSettingsController(
  api: SettingsApiAdapter,
  onChange?: (state: SettingsControllerState) => void,
) {
  const supported = Boolean(api.getSettings)
  const initialHotkeySupported = Boolean(api.getHotkeySettings && api.setHotkeySettings)
  let state: SettingsControllerState = {
    supported,
    loaded: false,
    open: false,
    activeTab: 'general',
    savedAppearance: { ...DEFAULT_APPEARANCE },
    draftAppearance: { ...DEFAULT_APPEARANCE },
    autostart: { ...DEFAULT_AUTOSTART },
    busyAutostart: false,
    busyAppearance: false,
    autostartError: null,
    appearanceError: null,
    hotkeySupported: initialHotkeySupported,
    hotkeyLoaded: false,
    savedHotkey: { ...DEFAULT_HOTKEY_SETTINGS },
    draftHotkey: extractHotkeyDraft(DEFAULT_HOTKEY_SETTINGS),
    busyHotkey: false,
    hotkeyError: null,
  }

  function emit(next: SettingsControllerState) {
    state = next
    onChange?.(state)
  }

  function getState(): SettingsControllerState {
    return state
  }

  function getEffectiveAppearance(): AppearanceSettings {
    return state.open ? state.draftAppearance : state.savedAppearance
  }

  function isAppearanceDirty(): boolean {
    return !isSameAppearance(state.draftAppearance, state.savedAppearance)
  }

  function isHotkeyDirty(): boolean {
    return state.hotkeySupported && !isSameHotkeyDraft(state.draftHotkey, state.savedHotkey)
  }

  function isDirty(): boolean {
    return isAppearanceDirty() || isHotkeyDirty()
  }

  async function syncFromBackend(preserveDirtyDraft = true): Promise<SettingsSnapshot | null> {
    if (!api.getSettings) return null
    const snapshot = await api.getSettings()
    const normalizedAppearance = normalizeAppearance(snapshot.appearance)
    const keepDraft = preserveDirtyDraft && state.open && isAppearanceDirty()
    emit({
      ...state,
      loaded: true,
      savedAppearance: normalizedAppearance,
      draftAppearance: keepDraft ? state.draftAppearance : { ...normalizedAppearance },
      autostart: { ...snapshot.autostart },
    })
    return snapshot
  }

  async function syncHotkeyFromBackend(
    preserveDirtyDraft = true,
  ): Promise<HotkeySettingsState | null> {
    if (!api.getHotkeySettings) return null
    const raw = await api.getHotkeySettings()
    const normalizedHotkey = normalizeHotkeySettingsState(raw)
    const keepDraft = preserveDirtyDraft && state.open && isHotkeyDirty()
    emit({
      ...state,
      hotkeySupported: Boolean(api.setHotkeySettings),
      hotkeyLoaded: true,
      savedHotkey: normalizedHotkey,
      draftHotkey: keepDraft ? state.draftHotkey : extractHotkeyDraft(normalizedHotkey),
    })
    return normalizedHotkey
  }

  let inFlightLoad: { promise: Promise<boolean>; silent: boolean } | null = null

  async function load(silentNotReady = false): Promise<boolean> {
    if (!api.getSettings && !api.getHotkeySettings) return false
    if (inFlightLoad) {
      if (!silentNotReady) inFlightLoad.silent = false
      return inFlightLoad.promise
    }
    const entry = {
      silent: silentNotReady,
      promise: Promise.resolve(false),
    }
    entry.promise = (async () => {
      try {
        let settingsOk = !api.getSettings
        let hotkeyOk = !api.getHotkeySettings

        const tasks: Array<Promise<void>> = []

        if (api.getSettings) {
          tasks.push(
            (async () => {
              try {
                await syncFromBackend(true)
                emit({
                  ...state,
                  autostartError: null,
                  appearanceError: null,
                })
                settingsOk = true
              } catch (err) {
                const code = getErrorCode(err)
                if (entry.silent && (code === 'NOT_READY' || code === 'PYWEBVIEW_UNAVAILABLE')) {
                  settingsOk = false
                  return
                }
                const msg = formatSettingsError(err, '读取设置失败，请稍后重试')
                emit({
                  ...state,
                  autostartError: msg,
                  appearanceError: msg,
                })
                settingsOk = false
              }
            })(),
          )
        }

        if (api.getHotkeySettings) {
          tasks.push(
            (async () => {
              try {
                await syncHotkeyFromBackend(true)
                emit({
                  ...state,
                  hotkeyError: null,
                })
                hotkeyOk = true
              } catch (err) {
                const code = getErrorCode(err)
                if (code === 'BRIDGE_ERROR' || code === 'PYWEBVIEW_UNAVAILABLE') {
                  emit({
                    ...state,
                    hotkeySupported: false,
                    hotkeyError: null,
                  })
                  hotkeyOk = true
                  return
                }
                if (entry.silent && code === 'NOT_READY') {
                  hotkeyOk = false
                  return
                }
                const msg = formatHotkeyError(err, '读取全局快捷键状态失败，请稍后重试')
                emit({
                  ...state,
                  hotkeyError: msg,
                })
                hotkeyOk = false
              }
            })(),
          )
        }

        await Promise.all(tasks)
        return settingsOk && hotkeyOk
      } finally {
        if (inFlightLoad === entry) {
          inFlightLoad = null
        }
      }
    })()
    inFlightLoad = entry
    return entry.promise
  }

  function open(tab: SettingsTab = 'general') {
    emit({
      ...state,
      open: true,
      activeTab: tab,
      draftAppearance: { ...state.savedAppearance },
      draftHotkey: extractHotkeyDraft(state.savedHotkey),
      autostartError: null,
      appearanceError: null,
      hotkeyError: null,
    })
  }

  function setTab(tab: SettingsTab) {
    if (state.activeTab === tab) return
    emit({ ...state, activeTab: tab })
  }

  function hydrateFromImport(
    appearance?: AppearanceSettings | null,
    hotkey?: HotkeySettingsState | null,
  ) {
    const patch: Partial<SettingsControllerState> = {}
    if (appearance) {
      const normalizedAppearance = normalizeAppearance(appearance)
      patch.loaded = true
      patch.savedAppearance = normalizedAppearance
      patch.draftAppearance = { ...normalizedAppearance }
      patch.appearanceError = null
    }
    if (hotkey) {
      const normalizedHotkey = normalizeHotkeySettingsState(hotkey)
      patch.hotkeyLoaded = true
      patch.savedHotkey = normalizedHotkey
      patch.draftHotkey = extractHotkeyDraft(normalizedHotkey)
      patch.hotkeyError = null
    }
    if (Object.keys(patch).length > 0) {
      emit({ ...state, ...patch })
    }
  }

  function updateDraft(patch: Partial<AppearanceSettings>) {
    const nextDraft = normalizeAppearance({
      ...state.draftAppearance,
      ...patch,
    })
    emit({
      ...state,
      draftAppearance: nextDraft,
      appearanceError: null,
    })
  }

  function updateHotkeyDraft(patch: Partial<HotkeySettingsPayload>) {
    const merged: HotkeySettingsPayload = {
      enabled: typeof patch.enabled === 'boolean' ? patch.enabled : state.draftHotkey.enabled,
      accelerator:
        typeof patch.accelerator === 'string' && patch.accelerator.trim().length > 0
          ? patch.accelerator.trim()
          : state.draftHotkey.accelerator,
      focus_search:
        typeof patch.focus_search === 'boolean'
          ? patch.focus_search
          : state.draftHotkey.focus_search,
    }
    const norm = normalizeAccelerator(merged.accelerator)
    emit({
      ...state,
      draftHotkey: {
        ...merged,
        accelerator: norm.ok ? norm.accelerator : merged.accelerator,
      },
      hotkeyError: null,
    })
  }

  function resetHotkeyDraftToDefault() {
    const def = state.savedHotkey.default_accelerator || DEFAULT_HOTKEY_ACCELERATOR
    updateHotkeyDraft({ accelerator: def })
  }

  function cancel() {
    emit({
      ...state,
      open: false,
      draftAppearance: { ...state.savedAppearance },
      draftHotkey: extractHotkeyDraft(state.savedHotkey),
      autostartError: null,
      appearanceError: null,
      hotkeyError: null,
    })
  }

  async function rereadActualState(preserveDirtyDraft: boolean): Promise<boolean> {
    if (!api.getSettings) return false
    try {
      await syncFromBackend(preserveDirtyDraft)
      return true
    } catch {
      return false
    }
  }

  async function rereadHotkeyActualState(preserveDirtyDraft: boolean): Promise<boolean> {
    if (!api.getHotkeySettings) return false
    try {
      await syncHotkeyFromBackend(preserveDirtyDraft)
      return true
    } catch {
      return false
    }
  }

  async function toggleAutostart(nextEnabled: boolean): Promise<{ ok: boolean; message?: string }> {
    if (typeof nextEnabled !== 'boolean') {
      const msg = '自启动参数必须为布尔值'
      emit({ ...state, autostartError: msg })
      return { ok: false, message: msg }
    }
    if (!api.setAutostart) {
      const msg = '当前宿主暂不支持修改开机自启动'
      emit({ ...state, autostartError: msg })
      return { ok: false, message: msg }
    }
    if (!state.autostart.supported) {
      const msg = '当前环境不支持 Windows 当前用户登录自启动'
      emit({ ...state, autostartError: msg })
      return { ok: false, message: msg }
    }
    if (state.autostart.conflict && nextEnabled) {
      const msg = '检测到同名冲突启动项，已开启冲突保护，未覆盖现有启动项'
      emit({ ...state, autostartError: msg })
      return { ok: false, message: msg }
    }

    emit({ ...state, busyAutostart: true, autostartError: null })
    try {
      const snapshot = await api.setAutostart(nextEnabled)
      const normalizedAppearance = normalizeAppearance(snapshot.appearance)
      const keepDraft = state.open && isAppearanceDirty()
      emit({
        ...state,
        loaded: true,
        busyAutostart: false,
        autostartError: snapshot.autostart.error ?? null,
        savedAppearance: normalizedAppearance,
        draftAppearance: keepDraft ? state.draftAppearance : { ...normalizedAppearance },
        autostart: { ...snapshot.autostart },
      })
      return { ok: true }
    } catch (err) {
      const msg = formatSettingsError(err, '切换开机自启动失败，已重读实际状态')
      await rereadActualState(true)
      emit({
        ...state,
        busyAutostart: false,
        autostartError: msg,
      })
      return { ok: false, message: msg }
    }
  }

  async function saveAppearanceInternal(
    closeOnSuccess: boolean,
  ): Promise<{ ok: boolean; message?: string }> {
    if (!api.saveAppearance) {
      const msg = '当前宿主暂不支持保存外观设置'
      emit({ ...state, appearanceError: msg })
      return { ok: false, message: msg }
    }

    const payload = normalizeAppearance(state.draftAppearance)
    emit({ ...state, busyAppearance: true, appearanceError: null })
    try {
      const snapshot = await api.saveAppearance(payload)
      const normalizedAppearance = normalizeAppearance(snapshot.appearance)
      emit({
        ...state,
        loaded: true,
        open: closeOnSuccess ? false : state.open,
        busyAppearance: false,
        appearanceError: null,
        savedAppearance: normalizedAppearance,
        draftAppearance: { ...normalizedAppearance },
        autostart: { ...snapshot.autostart },
      })
      return { ok: true }
    } catch (err) {
      const msg = formatSettingsError(err, '保存外观失败，已重读实际状态')
      await rereadActualState(false)
      emit({
        ...state,
        busyAppearance: false,
        appearanceError: msg,
      })
      return { ok: false, message: msg }
    }
  }

  async function saveDraft(): Promise<{ ok: boolean; message?: string }> {
    return saveAppearanceInternal(true)
  }

  async function saveHotkeyInternal(
    closeOnSuccess: boolean,
  ): Promise<{ ok: boolean; status?: HotkeyStatus; message?: string }> {
    if (!api.setHotkeySettings || !state.hotkeySupported) {
      const msg = '当前运行环境未接入桌面快捷键桥接，暂不可保存全局快捷键'
      emit({ ...state, open: true, hotkeyError: msg })
      return { ok: false, message: msg }
    }

    const validation = normalizeAccelerator(state.draftHotkey.accelerator)
    if (!validation.ok) {
      emit({ ...state, open: true, hotkeyError: validation.message })
      return { ok: false, message: validation.message }
    }

    const payload: HotkeySettingsPayload = {
      enabled: state.draftHotkey.enabled,
      accelerator: validation.accelerator,
      focus_search: state.draftHotkey.focus_search,
    }

    emit({ ...state, busyHotkey: true, hotkeyError: null })
    try {
      const nextRaw = await api.setHotkeySettings(payload)
      const next = normalizeHotkeySettingsState(nextRaw)

      if (next.status === 'conflict' || next.status === 'error') {
        const msg =
          next.error ??
          (next.status === 'conflict'
            ? `快捷键 ${payload.accelerator} 与系统或其他软件冲突，已保留原快捷键 ${next.accelerator}`
            : '全局快捷键注册失败，请重试或更换组合键')
        emit({
          ...state,
          hotkeyLoaded: true,
          open: true,
          busyHotkey: false,
          savedHotkey: next,
          hotkeyError: msg,
        })
        return { ok: false, status: next.status, message: msg }
      }

      emit({
        ...state,
        hotkeyLoaded: true,
        open: closeOnSuccess ? false : state.open,
        busyHotkey: false,
        savedHotkey: next,
        draftHotkey: extractHotkeyDraft(next),
        hotkeyError: null,
      })
      return { ok: true, status: next.status }
    } catch (err) {
      const code = getErrorCode(err)
      const msg = formatHotkeyError(err, '保存全局快捷键失败，已重读实际状态')
      if (code === 'BRIDGE_ERROR' || code === 'PYWEBVIEW_UNAVAILABLE') {
        emit({
          ...state,
          open: true,
          hotkeySupported: false,
          busyHotkey: false,
          hotkeyError: msg,
        })
        return { ok: false, message: msg }
      }
      await rereadHotkeyActualState(true)
      emit({
        ...state,
        open: true,
        busyHotkey: false,
        hotkeyError: msg,
      })
      return { ok: false, message: msg }
    }
  }

  async function saveHotkey(): Promise<{ ok: boolean; status?: HotkeyStatus; message?: string }> {
    return saveHotkeyInternal(true)
  }

  async function saveAll(): Promise<{
    ok: boolean
    savedAppearance: boolean
    savedHotkey: boolean
    status?: HotkeyStatus
    message?: string
  }> {
    const appearanceDirty = isAppearanceDirty()
    const hotkeyDirty = isHotkeyDirty()

    if (!appearanceDirty && !hotkeyDirty) {
      if (state.activeTab === 'appearance' && api.saveAppearance) {
        const res = await saveAppearanceInternal(true)
        return { ok: res.ok, savedAppearance: res.ok, savedHotkey: false, message: res.message }
      }
      if (
        state.activeTab === 'general' &&
        state.hotkeySupported &&
        api.setHotkeySettings &&
        (state.savedHotkey.status === 'conflict' || state.savedHotkey.status === 'error')
      ) {
        const res = await saveHotkeyInternal(true)
        return {
          ok: res.ok,
          savedAppearance: false,
          savedHotkey: res.ok,
          status: res.status,
          message: res.message,
        }
      }
      cancel()
      return { ok: true, savedAppearance: false, savedHotkey: false }
    }

    let didSaveAppearance = false
    if (appearanceDirty) {
      const appRes = await saveAppearanceInternal(!hotkeyDirty)
      if (!appRes.ok) {
        emit({ ...state, open: true, activeTab: 'appearance' })
        return {
          ok: false,
          savedAppearance: false,
          savedHotkey: false,
          message: appRes.message,
        }
      }
      didSaveAppearance = true
    }

    if (hotkeyDirty) {
      const hkRes = await saveHotkeyInternal(true)
      if (!hkRes.ok) {
        emit({ ...state, open: true, activeTab: 'general' })
        return {
          ok: false,
          savedAppearance: didSaveAppearance,
          savedHotkey: false,
          status: hkRes.status,
          message: hkRes.message,
        }
      }
    }

    return {
      ok: true,
      savedAppearance: didSaveAppearance,
      savedHotkey: hotkeyDirty,
    }
  }

  async function resetAppearance(): Promise<{ ok: boolean; message?: string }> {
    if (!api.resetAppearance) {
      const msg = '当前宿主暂不支持重置外观设置'
      emit({ ...state, appearanceError: msg })
      return { ok: false, message: msg }
    }

    emit({ ...state, busyAppearance: true, appearanceError: null })
    try {
      const snapshot = await api.resetAppearance()
      const normalizedAppearance = normalizeAppearance(snapshot.appearance)
      emit({
        ...state,
        loaded: true,
        busyAppearance: false,
        appearanceError: null,
        savedAppearance: normalizedAppearance,
        draftAppearance: { ...normalizedAppearance },
        autostart: { ...snapshot.autostart },
      })
      return { ok: true }
    } catch (err) {
      const msg = formatSettingsError(err, '重置外观失败，已重读实际状态')
      await rereadActualState(false)
      emit({
        ...state,
        busyAppearance: false,
        appearanceError: msg,
      })
      return { ok: false, message: msg }
    }
  }

  return {
    getState,
    getEffectiveAppearance,
    isAppearanceDirty,
    isHotkeyDirty,
    isDirty,
    load,
    open,
    setTab,
    hydrateFromImport,
    updateDraft,
    updateHotkeyDraft,
    resetHotkeyDraftToDefault,
    cancel,
    toggleAutostart,
    saveDraft,
    saveHotkey,
    saveAll,
    resetAppearance,
  }
}
